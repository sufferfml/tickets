import { resolveTicketBoardState } from "./super-agent-board.ts"
import type { SuperMessage, SuperSnapshot, SuperTicket, SuperWorkerRequest, SuperWorkspaceId } from "./super-agent.ts"
import { resolveCanonicalMessageTicketIds, type SuperMessageTicketLinks } from "./super-agent-links.ts"

const LEGACY_MISSING_WORKER = "No configured worker provider is available for this ticket."
export const SA_MAX_EXPLICIT_READ_KEYS = 1000

export interface SaVisibleMarkerRef {
  key: string
  order: number
  messageId: string
  createdAt?: string
}

export interface SaVisibleMarker extends SaVisibleMarkerRef {
  kind: "reply" | "error" | "attention" | "follow_up"
  /** Canonical associated ticket IDs (empty for OA-only messages). */
  ticketIds: string[]
}

export interface SaReadState {
  /** Highest contiguous read marker (also used as legacy read watermark when explicit per-message state is absent). */
  lastRead?: SaVisibleMarkerRef
  /** Contiguous read order floor: every visible marker with order <= readFloorOrder is read. */
  readFloorOrder?: number
  /** Per-message read marker keys shared by OA and ticket views for the same user. */
  readMarkerKeys?: readonly string[]
  /** Actionable error keys acknowledged in the viewport. */
  readErrorKeys?: readonly string[]
}

export interface AppliedSaReadState {
  readFloorOrder: number
  readMarkerKeys: string[]
  lastRead?: SaVisibleMarkerRef
  readErrorKeys?: string[]
  changed: boolean
}

export type SuperWorkspaceActivity = "permission" | "question" | "working" | false

export interface SuperWorkspaceSummary {
  workspaceId: SuperWorkspaceId
  latestVisible?: SaVisibleMarkerRef
  lastRead?: SaVisibleMarkerRef
  /** Contiguous read order floor: every visible marker with order <= readFloorOrder is read. */
  readFloorOrder?: number
  /** Per-message read marker keys shared across OA, tickets, and the user's devices. */
  readMarkerKeys?: string[]
  /** Ordered marker keys that are still unread in this workspace. */
  unreadMarkerKeys?: string[]
  /** Active ticket IDs that currently have at least one unread marker. */
  unreadTicketIds?: string[]
  activeErrorKeys?: string[]
  readErrorKeys?: string[]
  working: SuperWorkspaceActivity
  /** True when SA itself is routing, directly answering, dispatching, or holding a pending request without relying solely on a Worker child row. */
  saActive: boolean
  /** Worker session IDs currently running SA-delegated work in this workspace. */
  activeDelegatedSessionIds: string[]
  /** Highest Worker completion sequence already represented by an SA reply/result in this workspace. */
  delegatedCompletedSeqs: Record<string, string>
  /** All Worker session IDs bound to Owner Agent tickets or active dispatches in this workspace. */
  workerSessionIds?: string[]
}

export interface SuperSessionArchiveState {
  archiveState: "active" | "archiving" | "archived"
  lastEventSeq: string
  /** Authoritative daemon activity at lastEventSeq; absent on older daemons. */
  working?: SuperWorkspaceActivity
}

export interface SuperMachineSummary {
  workspaces: SuperWorkspaceSummary[]
  /** The signed-in user's private default-agent worker workspace ID, if provisioned. */
  privateWorkspaceId?: string
  /** Authoritative daemon session archive states keyed by session ID. */
  sessionArchiveStates?: Record<string, SuperSessionArchiveState>
  generatedAt: string
}

export interface SuperMarkReadParams {
  workspaceId: SuperWorkspaceId
  /** Per-message marker keys seen in the foreground viewport. */
  markerKeys?: string[]
  /** Contiguous read watermark (optional when sending out-of-order markerKeys). */
  key?: string
  order?: number
  messageId?: string
  errorKeys?: string[]
}

function isMissingWorkerMessage(message: SuperMessage): boolean {
  return message.failureCode === "worker_unconfigured"
    || message.reason === LEGACY_MISSING_WORKER
    || (message.text === LEGACY_MISSING_WORKER && message.role === "worker")
}

function maxSeqString(left: string | undefined, right: string | undefined): string | undefined {
  if (!left) return right
  if (!right) return left
  try {
    return BigInt(right) > BigInt(left) ? right : left
  } catch {
    return right
  }
}

function toMarkerRef(marker: SaVisibleMarkerRef): SaVisibleMarkerRef {
  return {
    key: marker.key,
    order: marker.order,
    messageId: marker.messageId,
    ...(marker.createdAt ? { createdAt: marker.createdAt } : {}),
  }
}

/**
 * Extract ordered unread-eligible SA visible markers from a workspace room's durable messages.
 * Formal replies, clarifications, user-actionable errors, and background follow-up reports produce markers.
 * Streaming feedback drafts, folded dispatch/delivery markers, user prompts, user stops, and Worker-only terminal states do not.
 */
export function extractSaVisibleMarkers(
  messages: readonly SuperMessage[],
  tickets: readonly SuperTicket[],
  messageTicketLinks?: Readonly<SuperMessageTicketLinks>,
): SaVisibleMarker[] {
  const byId = new Map(messages.map(message => [message.id, message]))
  const ticketMap = new Map(tickets.map(ticket => [ticket.id, ticket]))
  const knownTicketIds = new Set(ticketMap.keys())
  const operations = new Set<string>()
  const dispatchTicketsBySource = new Map<string, string[]>()
  for (const message of messages) {
    const source = message.sourceMessageId ? byId.get(message.sourceMessageId) : undefined
    const ticket = message.ticketId ? ticketMap.get(message.ticketId) : undefined
    if (!source || source.role !== "user" || !ticket) continue
    const dispatch = message.kind === "dispatch" || (message.role === "assistant" && message.reason !== undefined && message.text === ticket.title)
    const repeatedWorkerError = message.workerEvent === "error" && message.text === source.reason
      && (source.state === "failed" || source.state === "uncertain")
    const delivery = message.kind === "delivery" || repeatedWorkerError || (message.role === "worker" && !message.workerEvent && (
      isMissingWorkerMessage(message) || message.text === source.reason || (ticket.status === "blocked" && message.text === ticket.summary)
      || message.text === "The worker journal confirmed the original delivery."
    ))
    if (dispatch || delivery) {
      operations.add(message.id)
      let list = dispatchTicketsBySource.get(source.id)
      if (!list) dispatchTicketsBySource.set(source.id, list = [])
      if (!list.includes(ticket.id)) list.push(ticket.id)
    }
  }

  const resolveTicketIds = (message: SuperMessage): string[] =>
    resolveCanonicalMessageTicketIds({
      message,
      snapshotLinks: messageTicketLinks,
      sourceMessage: message.sourceMessageId ? byId.get(message.sourceMessageId) : undefined,
      dispatchTicketIds: dispatchTicketsBySource.get(message.id),
      knownTicketIds,
    })

  const isArchivedOnly = (ticketIds: readonly string[]): boolean =>
    ticketIds.length > 0 && ticketIds.every(id => ticketMap.get(id)?.archiveState === "archived")

  const markers: Array<{ marker: SaVisibleMarker; index: number }> = []
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]!
    if (operations.has(message.id)) continue
    const order = typeof message.visibleSeq === "number" && Number.isFinite(message.visibleSeq) && message.visibleSeq > 0
      ? message.visibleSeq
      : index + 1
    if (message.role === "user") {
      if (message.state === "failed" || message.state === "uncertain") {
        const ticketIds = resolveTicketIds(message)
        if (isArchivedOnly(ticketIds)) continue
        markers.push({
          index,
          marker: {
            key: `${message.id}:error:${message.revision ?? 0}`,
            messageId: message.id,
            order,
            createdAt: message.createdAt,
            kind: "error",
            ticketIds,
          },
        })
      }
      continue
    }
    if (message.role === "assistant") {
      if (message.kind === "dispatch" || message.kind === "delivery") continue
      const ticketIds = resolveTicketIds(message)
      if (isArchivedOnly(ticketIds)) continue
      markers.push({
        index,
        marker: {
          key: message.id,
          messageId: message.id,
          order,
          createdAt: message.createdAt,
          kind: message.provenance?.origin === "sa_follow_up" ? "follow_up" : "reply",
          ticketIds,
        },
      })
      continue
    }
    if (message.role === "worker") {
      if (message.kind === "delivery" || message.stopState === "stopped") continue
      if (message.workerEvent === "result") {
        const ticketIds = resolveTicketIds(message)
        if (isArchivedOnly(ticketIds)) continue
        markers.push({
          index,
          marker: {
            key: message.id,
            messageId: message.id,
            order,
            createdAt: message.createdAt,
            kind: message.provenance?.origin === "sa_follow_up" ? "follow_up" : "reply",
            ticketIds,
          },
        })
      } else if (message.workerEvent === "error") {
        const ticketIds = resolveTicketIds(message)
        if (isArchivedOnly(ticketIds)) continue
        markers.push({
          index,
          marker: {
            key: message.id,
            messageId: message.id,
            order,
            createdAt: message.createdAt,
            kind: "error",
            ticketIds,
          },
        })
      } else if (message.workerEvent === "question") {
        const ticketIds = resolveTicketIds(message)
        if (isArchivedOnly(ticketIds)) continue
        markers.push({
          index,
          marker: {
            key: message.id,
            messageId: message.id,
            order,
            createdAt: message.createdAt,
            kind: "attention",
            ticketIds,
          },
        })
      }
    }
  }
  markers.sort((left, right) => left.marker.order - right.marker.order || left.index - right.index)
  return markers.map(entry => entry.marker)
}

export function pickLatestSaMarker(markers: readonly SaVisibleMarker[]): SaVisibleMarkerRef | undefined {
  const last = markers.at(-1)
  if (!last) return undefined
  return toMarkerRef(last)
}

export function mergeSaMarkerRef(
  a: SaVisibleMarkerRef | undefined,
  b: SaVisibleMarkerRef | undefined,
): SaVisibleMarkerRef | undefined {
  if (!a) return b
  if (!b) return a
  if (b.order > a.order) return b
  if (a.order > b.order) return a
  return b
}

export function isSaMarkerRead(
  marker: Pick<SaVisibleMarker, "key" | "order" | "kind">,
  state: SaReadState | undefined,
): boolean {
  if (!state) return false
  const hasPerMessageState = state.readMarkerKeys !== undefined || state.readFloorOrder !== undefined
  if (hasPerMessageState) {
    const floor = typeof state.readFloorOrder === "number" && Number.isFinite(state.readFloorOrder) && state.readFloorOrder > 0
      ? state.readFloorOrder
      : 0
    if (floor > 0 && marker.order <= floor) return true
    if (state.readMarkerKeys?.includes(marker.key)) return true
    if (marker.kind === "error" && state.readErrorKeys?.includes(marker.key)) return true
    return false
  }
  if (state.lastRead) {
    if (state.lastRead.key === marker.key) return true
    if (marker.order <= state.lastRead.order) return true
  }
  if (marker.kind === "error" && state.readErrorKeys?.includes(marker.key)) return true
  return false
}

export function extractUnreadSaMarkers(
  markers: readonly SaVisibleMarker[],
  state: SaReadState | undefined,
): SaVisibleMarker[] {
  if (!markers.length) return []
  return markers.filter(marker => !isSaMarkerRead(marker, state))
}

export function extractTicketUnreadMarkers(
  markers: readonly SaVisibleMarker[],
  tickets: readonly Pick<SuperTicket, "id" | "archiveState">[],
  state: SaReadState | undefined,
): Map<string, SaVisibleMarker[]> {
  const activeTicketIds = new Set(tickets.filter(ticket => !ticket.archiveState).map(ticket => ticket.id))
  const byTicket = new Map<string, SaVisibleMarker[]>()
  for (const marker of extractUnreadSaMarkers(markers, state)) {
    for (const ticketId of marker.ticketIds) {
      if (!activeTicketIds.has(ticketId)) continue
      let list = byTicket.get(ticketId)
      if (!list) byTicket.set(ticketId, list = [])
      list.push(marker)
    }
  }
  return byTicket
}

export function mergeSaReadKeys(a?: readonly string[], b?: readonly string[]): string[] | undefined {
  if (a === undefined && b === undefined) return undefined
  const merged = new Set<string>()
  for (const key of a ?? []) {
    if (key) merged.add(key)
  }
  for (const key of b ?? []) {
    if (key) merged.add(key)
  }
  return [...merged]
}

export function mergeSaReadState(a: SaReadState | undefined, b: SaReadState | undefined): SaReadState {
  const hasPerMessageA = a?.readMarkerKeys !== undefined || a?.readFloorOrder !== undefined
  const hasPerMessageB = b?.readMarkerKeys !== undefined || b?.readFloorOrder !== undefined
  const lastRead = mergeSaMarkerRef(a?.lastRead, b?.lastRead)
  const readErrorKeys = mergeSaReadKeys(a?.readErrorKeys, b?.readErrorKeys)?.slice(-200)
  if (!hasPerMessageA && !hasPerMessageB) {
    return {
      ...(lastRead ? { lastRead } : {}),
      ...(readErrorKeys?.length ? { readErrorKeys } : {}),
    }
  }
  const floorA = hasPerMessageA ? (a?.readFloorOrder ?? 0) : (a?.lastRead?.order ?? 0)
  const floorB = hasPerMessageB ? (b?.readFloorOrder ?? 0) : (b?.lastRead?.order ?? 0)
  const readFloorOrder = Math.max(0, floorA, floorB)
  const readMarkerKeys = mergeSaReadKeys(a?.readMarkerKeys, b?.readMarkerKeys) ?? []
  return {
    ...(lastRead ? { lastRead } : {}),
    readFloorOrder,
    readMarkerKeys,
    ...(readErrorKeys?.length ? { readErrorKeys } : {}),
  }
}

/**
 * Apply newly seen per-message marker keys to a room's read state.
 * Preserves legacy `lastRead` migration once, advances the contiguous `readFloorOrder`/`lastRead`
 * strictly without swallowing unread earlier markers, and compacts explicit keys only beyond the cap.
 */
export function applySaReadMarkers(
  markers: readonly SaVisibleMarker[],
  current: SaReadState | undefined,
  newlyReadKeys: readonly string[],
  extraErrorKeys: readonly string[] = [],
): AppliedSaReadState {
  const hasExistingPerMessage = current?.readMarkerKeys !== undefined || current?.readFloorOrder !== undefined
  const prevFloor = hasExistingPerMessage
    ? Math.max(0, current?.readFloorOrder ?? 0)
    : Math.max(0, current?.lastRead?.order ?? 0)
  const prevReadKeys = current?.readMarkerKeys ?? []
  const prevErrorKeys = current?.readErrorKeys ?? []

  const readSet = new Set<string>(prevReadKeys)
  if (!hasExistingPerMessage && current?.lastRead) {
    for (const marker of markers) {
      if (marker.order <= prevFloor || marker.key === current.lastRead.key) {
        readSet.add(marker.key)
      }
    }
  }
  const errorSet = new Set<string>(prevErrorKeys)
  const markerByKey = new Map(markers.map(marker => [marker.key, marker]))
  for (const key of newlyReadKeys) {
    if (!key) continue
    readSet.add(key)
    if (markerByKey.get(key)?.kind === "error") errorSet.add(key)
  }
  for (const key of extraErrorKeys) {
    if (!key) continue
    readSet.add(key)
    errorSet.add(key)
  }

  let contiguousFloor = prevFloor
  let contiguousLast: SaVisibleMarker | undefined
  for (const marker of markers) {
    const isRead = (contiguousFloor > 0 && marker.order <= contiguousFloor)
      || readSet.has(marker.key)
      || (marker.kind === "error" && errorSet.has(marker.key))
    if (!isRead) break
    contiguousLast = marker
    if (marker.order > contiguousFloor) contiguousFloor = marker.order
  }

  const readFloorOrder = Math.max(prevFloor, contiguousFloor)
  let nextLastRead: SaVisibleMarkerRef | undefined
  if (contiguousLast) {
    nextLastRead = toMarkerRef(contiguousLast)
  } else if (current?.lastRead && current.lastRead.order <= readFloorOrder) {
    nextLastRead = toMarkerRef(current.lastRead)
  }

  let readMarkerKeys = [...readSet]
  if (readMarkerKeys.length > SA_MAX_EXPLICIT_READ_KEYS) {
    readMarkerKeys = readMarkerKeys.filter(key => {
      const marker = markerByKey.get(key)
      return !marker || marker.order > readFloorOrder
    })
    if (readMarkerKeys.length > SA_MAX_EXPLICIT_READ_KEYS) {
      readMarkerKeys = readMarkerKeys.slice(-SA_MAX_EXPLICIT_READ_KEYS)
    }
  }

  const readErrorKeys = errorSet.size ? [...errorSet].slice(-200) : undefined
  const prevSet = new Set(prevReadKeys)
  const keysChanged = !hasExistingPerMessage
    || readMarkerKeys.length !== prevReadKeys.length
    || readMarkerKeys.some(key => !prevSet.has(key))
  const errorsChanged = (readErrorKeys?.length ?? 0) !== prevErrorKeys.length
  const lastReadChanged = nextLastRead?.key !== current?.lastRead?.key || nextLastRead?.order !== current?.lastRead?.order
  const changed = readFloorOrder !== prevFloor || keysChanged || errorsChanged || lastReadChanged

  return {
    readFloorOrder,
    readMarkerKeys,
    ...(nextLastRead ? { lastRead: nextLastRead } : {}),
    ...(readErrorKeys?.length ? { readErrorKeys } : {}),
    changed,
  }
}

export function isSaSummaryUnread(
  latestVisible: SaVisibleMarkerRef | undefined,
  lastRead: SaVisibleMarkerRef | undefined,
  _activeErrorKeys?: readonly string[],
  _readErrorKeys?: readonly string[],
  unreadMarkerKeys?: readonly string[],
): boolean {
  if (unreadMarkerKeys !== undefined) return unreadMarkerKeys.length > 0
  if (!latestVisible) return false
  if (!lastRead) return true
  if (lastRead.key === latestVisible.key) return false
  if (latestVisible.order !== lastRead.order) return latestVisible.order > lastRead.order
  return true
}

export function isSaWorkspaceSummaryUnread(
  summary: Pick<SuperWorkspaceSummary, "latestVisible" | "lastRead" | "activeErrorKeys" | "readErrorKeys" | "unreadMarkerKeys"> | undefined,
): boolean {
  if (!summary) return false
  return isSaSummaryUnread(
    summary.latestVisible,
    summary.lastRead,
    summary.activeErrorKeys,
    summary.readErrorKeys,
    summary.unreadMarkerKeys,
  )
}

export function mergeSaActivity(
  left: SuperWorkspaceActivity,
  right: SuperWorkspaceActivity,
): SuperWorkspaceActivity {
  const rank = (state: SuperWorkspaceActivity): number =>
    state === "permission" ? 3 : state === "question" ? 2 : state === "working" ? 1 : 0
  return rank(right) > rank(left) ? right : left
}

export interface ComputeSaWorkspaceSummaryInput {
  workspaceId: SuperWorkspaceId
  messages: readonly SuperMessage[]
  tickets: readonly SuperTicket[]
  messageTicketLinks?: Readonly<SuperMessageTicketLinks>
  pendingRequests?: readonly (SuperWorkerRequest & { ticketId: string })[]
  lastRead?: SaVisibleMarkerRef
  readFloorOrder?: number
  readMarkerKeys?: readonly string[]
  readErrorKeys?: readonly string[]
  /** Active non-withdrawn non-stop dispatch intents (daemon side). */
  activeIntents?: readonly { ticketId: string; sessionId?: string; phase: string; operation?: string; stop?: unknown }[]
  /** Additional known Worker completion seqs delivered into SA (e.g. from ticket metadata or follow-up runs). */
  extraDelegatedCompletedSeqs?: Readonly<Record<string, string>>
}

type TicketRequest = NonNullable<SuperSnapshot["pendingRequests"]>[number]

function requestIsPending(request: TicketRequest) {
  return request.item.state === "pending"
    || (request.kind === "elicitation" && request.item.request.mode === "url" && request.item.response?.action === "accept" && !request.item.completedAt)
}

/** A conversational wait needs a reply. Only an outstanding permission request needs authorization. */
export function classifyTicketInputs(input: Pick<ComputeSaWorkspaceSummaryInput, "tickets" | "messages" | "pendingRequests">) {
  const replies = new Set<string>()
  const permissions = new Set<string>()
  for (const request of input.pendingRequests ?? []) {
    if (!requestIsPending(request)) continue
    const targets = request.kind === "permission" ? permissions : replies
    targets.add(request.ticketId)
  }
  for (const ticket of input.tickets) {
    const state = resolveTicketBoardState(ticket)
    if (state.column !== "in_progress" || state.executionState !== "waiting_input" || permissions.has(ticket.id) || replies.has(ticket.id)) continue
    // Hosts without the request list can identify authorization from the latest Worker event.
    const latest = input.pendingRequests === undefined
      ? input.messages.findLast(message => message.role === "worker" && message.ticketId === ticket.id && message.workerEvent)
      : undefined
    if (latest?.workerEvent === "permission") permissions.add(ticket.id)
    else replies.add(ticket.id)
  }
  return { replies, permissions }
}

/** Compute the lightweight SA summary for one workspace from durable room state. */
export function computeSaWorkspaceSummary(input: ComputeSaWorkspaceSummaryInput): SuperWorkspaceSummary {
  const markers = extractSaVisibleMarkers(input.messages, input.tickets, input.messageTicketLinks)
  const latestVisible = pickLatestSaMarker(markers)
  const activeErrorKeys = markers.filter(marker => marker.kind === "error").map(marker => marker.key)
  const readState: SaReadState = {
    ...(input.lastRead ? { lastRead: input.lastRead } : {}),
    ...(input.readFloorOrder !== undefined ? { readFloorOrder: input.readFloorOrder } : {}),
    ...(input.readMarkerKeys !== undefined ? { readMarkerKeys: input.readMarkerKeys } : {}),
    ...(input.readErrorKeys?.length ? { readErrorKeys: input.readErrorKeys } : {}),
  }
  const unreadMarkers = extractUnreadSaMarkers(markers, readState)
  const unreadMarkerKeys = unreadMarkers.map(marker => marker.key)
  const unreadTicketIds = [...extractTicketUnreadMarkers(markers, input.tickets, readState).keys()]

  let working: SuperWorkspaceActivity = false
  let saActive = false
  const activeDelegated = new Set<string>()

  const { replies, permissions } = classifyTicketInputs(input)
  for (const request of input.pendingRequests ?? []) {
    if (!requestIsPending(request)) continue
    working = mergeSaActivity(working, request.kind === "permission" ? "permission" : "question")
    if (request.item.sessionId) activeDelegated.add(request.item.sessionId)
    else saActive = true
  }

  for (const message of input.messages) {
    if (message.role === "user" && message.state === "routing") {
      saActive = true
      working = mergeSaActivity(working, "working")
    }
    if (message.role === "assistant" && message.kind === "dispatch" && message.dispatching && !message.stopState) {
      saActive = true
      working = mergeSaActivity(working, "working")
      if (message.sessionId) activeDelegated.add(message.sessionId)
    }
  }

  for (const intent of input.activeIntents ?? []) {
    if (intent.stop || intent.operation === "stop") continue
    if (intent.phase === "planned" || intent.phase === "working") {
      saActive = true
      working = mergeSaActivity(working, "working")
      if (intent.sessionId) activeDelegated.add(intent.sessionId)
    }
  }

  for (const ticket of input.tickets) {
    if (ticket.archiveState) continue
    if (permissions.has(ticket.id) || replies.has(ticket.id)) {
      working = mergeSaActivity(working, permissions.has(ticket.id) ? "permission" : "question")
      if (ticket.sessionId) activeDelegated.add(ticket.sessionId)
      else saActive = true
    } else if (ticket.status === "working" || ticket.status === "queued") {
      working = mergeSaActivity(working, "working")
      if (ticket.sessionId) activeDelegated.add(ticket.sessionId)
      else saActive = true
    }
  }

  const delegatedCompletedSeqs: Record<string, string> = {}
  for (const message of input.messages) {
    if (message.role !== "worker" || message.workerEvent !== "result" || !message.sessionId) continue
    const match = /^worker:[^:]+:(\d+)$/u.exec(message.id)
    if (match?.[1]) {
      const next = maxSeqString(delegatedCompletedSeqs[message.sessionId], match[1])
      if (next) delegatedCompletedSeqs[message.sessionId] = next
    }
  }
  for (const [sessionId, seq] of Object.entries(input.extraDelegatedCompletedSeqs ?? {})) {
    if (!sessionId || !/^\d+$/u.test(seq)) continue
    const next = maxSeqString(delegatedCompletedSeqs[sessionId], seq)
    if (next) delegatedCompletedSeqs[sessionId] = next
  }

  const workerSessions = new Set<string>()
  for (const ticket of input.tickets) {
    if (ticket.sessionId) workerSessions.add(ticket.sessionId)
  }
  for (const intent of input.activeIntents ?? []) {
    if (!intent.stop && intent.operation !== "stop" && intent.sessionId) workerSessions.add(intent.sessionId)
  }
  for (const sessionId of activeDelegated) workerSessions.add(sessionId)
  for (const sessionId of Object.keys(delegatedCompletedSeqs)) workerSessions.add(sessionId)

  return {
    workspaceId: input.workspaceId,
    ...(latestVisible ? { latestVisible } : {}),
    ...(input.lastRead ? { lastRead: input.lastRead } : {}),
    ...(input.readFloorOrder !== undefined ? { readFloorOrder: input.readFloorOrder } : {}),
    ...(input.readMarkerKeys !== undefined ? { readMarkerKeys: [...input.readMarkerKeys] } : {}),
    unreadMarkerKeys,
    ...(unreadTicketIds.length ? { unreadTicketIds } : {}),
    ...(activeErrorKeys.length ? { activeErrorKeys } : {}),
    ...(input.readErrorKeys?.length ? { readErrorKeys: [...input.readErrorKeys] } : {}),
    working,
    saActive,
    activeDelegatedSessionIds: [...activeDelegated],
    delegatedCompletedSeqs,
    ...(workerSessions.size ? { workerSessionIds: [...workerSessions] } : {}),
  }
}

export function computeSaSummaryFromSnapshot(snapshot: SuperSnapshot): SuperWorkspaceSummary {
  return computeSaWorkspaceSummary({
    workspaceId: snapshot.workspaceId,
    messages: snapshot.messages,
    tickets: snapshot.tickets,
    messageTicketLinks: snapshot.messageTicketLinks,
    pendingRequests: snapshot.pendingRequests,
    lastRead: snapshot.lastRead,
    readFloorOrder: snapshot.readFloorOrder,
    readMarkerKeys: snapshot.readMarkerKeys,
    readErrorKeys: snapshot.readErrorKeys,
    extraDelegatedCompletedSeqs: snapshot.delegatedCompletedSeqs,
  })
}

function parseSafeKey(value: unknown, label: string, maxLength = 512): string {
  if (typeof value !== "string" || !value.trim() || value.length > maxLength || /[\x00-\x1f]/u.test(value)) {
    throw new Error(`Invalid ${label}`)
  }
  return value
}

export function parseSuperMarkRead(value: unknown): SuperMarkReadParams {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected an object")
  const obj = value as Record<string, unknown>
  const workspaceId = obj.workspaceId === null ? null : parseSafeKey(obj.workspaceId, "workspace ID", 256)

  let markerKeys: string[] | undefined
  if (obj.markerKeys !== undefined) {
    if (!Array.isArray(obj.markerKeys) || obj.markerKeys.length > 500) throw new Error("Invalid read marker keys")
    const deduped = new Set<string>()
    for (const item of obj.markerKeys) {
      deduped.add(parseSafeKey(item, "read marker key"))
    }
    markerKeys = [...deduped]
  }

  const hasLegacyRef = obj.key !== undefined || obj.order !== undefined || obj.messageId !== undefined
  let key: string | undefined
  let order: number | undefined
  let messageId: string | undefined
  if (hasLegacyRef) {
    key = parseSafeKey(obj.key, "read marker key")
    messageId = parseSafeKey(obj.messageId, "message ID", 256)
    if (typeof obj.order !== "number" || !Number.isSafeInteger(obj.order) || obj.order < 0) {
      throw new Error("Invalid read marker order")
    }
    order = obj.order
  }

  if (!hasLegacyRef && !markerKeys?.length) {
    throw new Error("Invalid read marker key")
  }

  let errorKeys: string[] | undefined
  if (obj.errorKeys !== undefined) {
    if (!Array.isArray(obj.errorKeys) || obj.errorKeys.length > 200) throw new Error("Invalid error keys")
    errorKeys = obj.errorKeys.filter((item): item is string => typeof item === "string" && item.trim().length > 0 && item.length <= 512 && !/[\x00-\x1f]/u.test(item))
  }
  return {
    workspaceId,
    ...(markerKeys?.length ? { markerKeys } : {}),
    ...(key !== undefined ? { key, order, messageId } : {}),
    ...(errorKeys?.length ? { errorKeys } : {}),
  }
}
