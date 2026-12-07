import { APP_FOREGROUND_EVENT } from "@deskfleet/client/app-foreground"
import { useDocumentVisibility, useEventListener } from "@vueuse/core"
import { defineStore } from "pinia"
import { inject, markRaw, onScopeDispose, shallowReactive, watch, type ComputedRef, type InjectionKey } from "vue"
import type { Machine } from "@deskfleet/client/central"
import type { DeskfleetDesktopApi, SuperAgentApi } from "@deskfleet/client/desktop-api"
import { remoteMachineClient } from "@deskfleet/client/remote"
import {
  applySaReadMarkers,
  computeSaSummaryFromSnapshot,
  extractUnreadSaMarkers,
  isSaSummaryUnread,
  mergeSaMarkerRef,
  mergeSaReadKeys,
  mergeSaReadState,
  type SaVisibleMarker,
  type SaVisibleMarkerRef,
  type SuperMachineSummary,
  type SuperMarkReadParams,
  type SuperSessionArchiveState,
  type SuperSnapshot,
  type SuperWorkspaceId,
  type SuperWorkspaceSummary,
} from "@deskfleet/protocol/super-agent"
import { createWorkspaceAgentClient } from "../services/workspace-agent-client.ts"
import { useWorkspaceAgentMode } from "../services/workspace-agent-navigation.ts"
import {
  isDelegatedWorkerResultRepresented,
  summarizeUnopenedCentralSession,
  workspaceSummaryKey,
  type MachineSaSummaryRecord,
  type WorkspaceSaViewState,
} from "../services/workspace-agent-sidebar.ts"
import type { AccountSession } from "./useAccountSession.ts"

const STORAGE_KEY = "deskfleet.workspace-agent.unread"
const ARCHIVE_STATES_STORAGE_KEY = "deskfleet.workspace-agent.archive-states"
const SUMMARY_POLL_MS = 15_000

interface PersistedWorkspaceUnread {
  latestVisible?: SaVisibleMarkerRef
  lastRead?: SaVisibleMarkerRef
  readFloorOrder?: number
  readMarkerKeys?: string[]
  unreadMarkerKeys?: string[]
  unreadTicketIds?: string[]
  pendingReadMarkerKeys?: string[]
  activeErrorKeys?: string[]
  readErrorKeys?: string[]
  delegatedCompletedSeqs?: Record<string, string>
}

interface UnreadScopeIdentity {
  serverUrl?: string
  userId?: string
  teamId?: string
}

function readPersistedStore(): Record<string, PersistedWorkspaceUnread> {
  if (typeof window === "undefined") return {}
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, PersistedWorkspaceUnread>
      : {}
  } catch {
    return {}
  }
}

function writePersistedStore(records: Record<string, PersistedWorkspaceUnread>): void {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(records))
  } catch {
    // Storage quota or unavailable storage must not break UI rendering.
  }
}

export function workspaceUnreadStorageKey(
  identity: UnreadScopeIdentity,
  machineId: string,
  workspaceId: SuperWorkspaceId,
): string {
  return JSON.stringify([identity.serverUrl ?? "", identity.userId ?? "", identity.teamId ?? "", machineId, workspaceId])
}

function machineArchiveStorageKey(identity: UnreadScopeIdentity, machineId: string): string {
  return JSON.stringify([identity.serverUrl ?? "", identity.userId ?? "", identity.teamId ?? "", machineId])
}

function isValidArchiveActivity(value: unknown): value is NonNullable<SuperSessionArchiveState["working"]> {
  return value === false || value === "working" || value === "permission" || value === "question"
}

function isValidArchiveState(value: unknown): value is SuperSessionArchiveState {
  if (!value || typeof value !== "object") return false
  const record = value as Record<string, unknown>
  return (record.archiveState === "active" || record.archiveState === "archiving" || record.archiveState === "archived")
    && typeof record.lastEventSeq === "string"
    && /^\d+$/u.test(record.lastEventSeq)
    && (record.working === undefined || isValidArchiveActivity(record.working))
}

function readPersistedArchiveStore(): Record<string, Record<string, SuperSessionArchiveState>> {
  if (typeof window === "undefined") return {}
  try {
    const raw = window.localStorage.getItem(ARCHIVE_STATES_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, Record<string, SuperSessionArchiveState>>
      : {}
  } catch {
    return {}
  }
}

function writePersistedArchiveStore(records: Record<string, Record<string, SuperSessionArchiveState>>): void {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(ARCHIVE_STATES_STORAGE_KEY, JSON.stringify(records))
  } catch {
    // Storage quota or unavailable storage must not break UI rendering.
  }
}

function mergePersistedArchiveStates(
  incoming: Readonly<Record<string, SuperSessionArchiveState>>,
  previous?: Readonly<Record<string, SuperSessionArchiveState>>,
  options?: { preferPriorOnTie?: boolean },
): Record<string, SuperSessionArchiveState> {
  const preferPriorOnTie = options?.preferPriorOnTie === true
  const merged: Record<string, SuperSessionArchiveState> = {}
  if (preferPriorOnTie && previous) {
    for (const [sessionId, prior] of Object.entries(previous)) {
      if (isValidArchiveState(prior)) merged[sessionId] = prior
    }
  }
  for (const [sessionId, next] of Object.entries(incoming)) {
    if (!isValidArchiveState(next)) continue
    const nextWorking = next.archiveState === "archived" ? false : next.working
    const prior = previous?.[sessionId]
    if (prior && isValidArchiveState(prior)) {
      const diff = BigInt(next.lastEventSeq) - BigInt(prior.lastEventSeq)
      if (diff < 0n) {
        merged[sessionId] = prior
        continue
      }
      if (diff === 0n) {
        const working = preferPriorOnTie
          ? (prior.working !== undefined ? prior.working : nextWorking)
          : (nextWorking !== undefined ? nextWorking : prior.working)
        merged[sessionId] = {
          archiveState: preferPriorOnTie ? prior.archiveState : next.archiveState,
          lastEventSeq: next.lastEventSeq,
          ...(working !== undefined ? { working } : {}),
        }
        continue
      }
    }
    merged[sessionId] = {
      archiveState: next.archiveState,
      lastEventSeq: next.lastEventSeq,
      ...(nextWorking !== undefined ? { working: nextWorking } : {}),
    }
  }
  return merged
}

/** Never persist transient busy states across restart; only idle working:false guards stale Central cold starts. */
function sanitizeArchiveStatesForStorage(
  states: Readonly<Record<string, SuperSessionArchiveState>>,
): Record<string, SuperSessionArchiveState> {
  const persisted: Record<string, SuperSessionArchiveState> = {}
  for (const [sessionId, state] of Object.entries(states)) {
    if (!isValidArchiveState(state)) continue
    persisted[sessionId] = {
      archiveState: state.archiveState,
      lastEventSeq: state.lastEventSeq,
      ...(state.working === false ? { working: false } : {}),
    }
  }
  return persisted
}

function mergeErrorKeys(a?: readonly string[], b?: readonly string[]): string[] | undefined {
  const merged = new Set([...(a ?? []), ...(b ?? [])])
  return merged.size ? [...merged].slice(-200) : undefined
}

function mergeDelegatedSeqs(
  a?: Readonly<Record<string, string>>,
  b?: Readonly<Record<string, string>>,
): Record<string, string> {
  const merged: Record<string, string> = { ...(a ?? {}) }
  for (const [sessionId, seq] of Object.entries(b ?? {})) {
    const existing = merged[sessionId]
    try {
      if (!existing || BigInt(seq) > BigInt(existing)) merged[sessionId] = seq
    } catch {
      merged[sessionId] = seq
    }
  }
  return merged
}

function toViewState(
  ws: SuperWorkspaceSummary,
  persisted: PersistedWorkspaceUnread | undefined,
): { view: WorkspaceSaViewState; nextPersisted: PersistedWorkspaceUnread } {
  const latestVisible = ws.latestVisible
  const mergedRead = mergeSaReadState(persisted, ws)
  const lastRead = mergedRead.lastRead
  const readErrorKeys = mergedRead.readErrorKeys
  const delegatedCompletedSeqs = mergeDelegatedSeqs(persisted?.delegatedCompletedSeqs, ws.delegatedCompletedSeqs)
  const hasPerMessage = ws.unreadMarkerKeys !== undefined || ws.readMarkerKeys !== undefined || ws.readFloorOrder !== undefined
  const readSet = new Set(mergedRead.readMarkerKeys ?? [])
  const unreadMarkerKeys = hasPerMessage
    ? (ws.unreadMarkerKeys ?? []).filter(key => !readSet.has(key))
    : undefined
  const unread = isSaSummaryUnread(latestVisible, lastRead, ws.activeErrorKeys, readErrorKeys, unreadMarkerKeys)
  const wsUnreadSet = new Set(ws.unreadMarkerKeys ?? [])
  const pendingReadMarkerKeys = (persisted?.pendingReadMarkerKeys ?? []).filter(key =>
    hasPerMessage ? wsUnreadSet.has(key) : !ws.readMarkerKeys?.includes(key),
  )
  return {
    view: {
      workspaceId: ws.workspaceId,
      ...(latestVisible ? { latestVisible } : {}),
      ...(lastRead ? { lastRead } : {}),
      ...(mergedRead.readFloorOrder !== undefined ? { readFloorOrder: mergedRead.readFloorOrder } : {}),
      ...(mergedRead.readMarkerKeys !== undefined ? { readMarkerKeys: [...mergedRead.readMarkerKeys] } : {}),
      ...(unreadMarkerKeys !== undefined ? { unreadMarkerKeys } : {}),
      ...(ws.unreadTicketIds?.length ? { unreadTicketIds: [...ws.unreadTicketIds] } : {}),
      unread,
      working: ws.working,
      saActive: ws.saActive,
      activeDelegatedSessionIds: [...ws.activeDelegatedSessionIds],
      delegatedCompletedSeqs,
      ...(ws.workerSessionIds?.length ? { workerSessionIds: [...ws.workerSessionIds] } : {}),
    },
    nextPersisted: {
      ...(latestVisible ? { latestVisible } : {}),
      ...(lastRead ? { lastRead } : {}),
      ...(mergedRead.readFloorOrder !== undefined ? { readFloorOrder: mergedRead.readFloorOrder } : {}),
      ...(mergedRead.readMarkerKeys !== undefined ? { readMarkerKeys: [...mergedRead.readMarkerKeys] } : {}),
      ...(unreadMarkerKeys !== undefined ? { unreadMarkerKeys } : {}),
      ...(ws.unreadTicketIds?.length ? { unreadTicketIds: [...ws.unreadTicketIds] } : {}),
      ...(pendingReadMarkerKeys.length ? { pendingReadMarkerKeys } : {}),
      ...(ws.activeErrorKeys?.length ? { activeErrorKeys: [...ws.activeErrorKeys] } : {}),
      ...(readErrorKeys?.length ? { readErrorKeys: [...readErrorKeys] } : {}),
      ...(Object.keys(delegatedCompletedSeqs).length ? { delegatedCompletedSeqs } : {}),
    },
  }
}

export interface ObserveMachineOptions {
  online: boolean
  unopened: boolean
  api?: SuperAgentApi
  machine?: Machine
  catalogOnChanged?: (listener: (sessionId?: string) => void) => () => void
}

export interface WorkspaceAgentSummaryStore {
  machineState(machineId: string): MachineSaSummaryRecord | undefined
  isDelegatedWorkerSuperseded(machineId: string, sessionId: string, lastCompletedSeq?: string): boolean
  isWorkerSession(machineId: string, sessionId: string): boolean
  observeSnapshot(machineId: string, snapshot: SuperSnapshot): void
  markMarkersSeen(
    machineId: string,
    workspaceId: SuperWorkspaceId,
    markers: readonly SaVisibleMarker[],
    seenKeys: readonly string[],
    api?: SuperAgentApi,
  ): Promise<void>
  markVisibleSeen(
    machineId: string,
    workspaceId: SuperWorkspaceId,
    marker: SaVisibleMarkerRef,
    errorKeys?: readonly string[],
    api?: SuperAgentApi,
  ): Promise<void>
  refreshMachine(machineId: string, opts: ObserveMachineOptions): Promise<void>
  observeMachine(machineId: () => string, getOpts: () => ObserveMachineOptions): () => void
  resetScope(): void
  dispose(): void
}

export const workspaceAgentSummaryKey: InjectionKey<WorkspaceAgentSummaryStore> = Symbol("deskfleet workspace agent summary")

export function createWorkspaceAgentSummary(options: {
  host?: DeskfleetDesktopApi
  session?: AccountSession
  identity?: ComputedRef<UnreadScopeIdentity>
} = {}): WorkspaceAgentSummaryStore {
  interface UnopenedEpoch {
    token: number
    scopeKey: string
    sessionsSettled: boolean
    sessionsOk: boolean
    pendingSessions?: MachineSaSummaryRecord["unopenedSessions"]
    catalogSettled: boolean
    saSettled: boolean
    saOk: boolean
    saSummaryApplied: boolean
    saAppliedArchive: boolean
    sessionsInFlight?: Promise<void>
    catalogInFlight?: Promise<void>
    saInFlight?: Promise<void>
  }
  const workspaceMode = useWorkspaceAgentMode()
  const machines = shallowReactive(new Map<string, MachineSaSummaryRecord>())
  const requestTokens = new Map<string, number>()
  const unopenedEpochs = new Map<string, UnopenedEpoch>()
  const observerCleanups = new Set<() => void>()
  let disposed = false

  function currentIdentity(): UnreadScopeIdentity {
    if (options.identity) return options.identity.value
    return {
      serverUrl: options.session?.account.value.serverUrl,
      userId: options.session?.account.value.user?.id,
      teamId: options.session?.teamId.value,
    }
  }

  function identityKey(identity = currentIdentity()): string {
    return JSON.stringify([identity.serverUrl ?? "", identity.userId ?? "", identity.teamId ?? ""])
  }

  function hydratePersistedWorkspaces(machineId: string, identity = currentIdentity()): Record<string, WorkspaceSaViewState> {
    const store = readPersistedStore()
    const prefix = JSON.stringify([identity.serverUrl ?? "", identity.userId ?? "", identity.teamId ?? "", machineId]).slice(0, -1) + ","
    const hydrated: Record<string, WorkspaceSaViewState> = {}
    for (const [key, entry] of Object.entries(store)) {
      if (!key.startsWith(prefix)) continue
      try {
        const parsed = JSON.parse(key) as [string, string, string, string, SuperWorkspaceId]
        const workspaceId = parsed[4]
        const unread = isSaSummaryUnread(entry.latestVisible, entry.lastRead, entry.activeErrorKeys, entry.readErrorKeys, entry.unreadMarkerKeys)
        hydrated[workspaceSummaryKey(workspaceId)] = {
          workspaceId,
          ...(entry.latestVisible ? { latestVisible: entry.latestVisible } : {}),
          ...(entry.lastRead ? { lastRead: entry.lastRead } : {}),
          ...(entry.readFloorOrder !== undefined ? { readFloorOrder: entry.readFloorOrder } : {}),
          ...(entry.readMarkerKeys !== undefined ? { readMarkerKeys: [...entry.readMarkerKeys] } : {}),
          ...(entry.unreadMarkerKeys !== undefined ? { unreadMarkerKeys: [...entry.unreadMarkerKeys] } : {}),
          ...(entry.unreadTicketIds?.length ? { unreadTicketIds: [...entry.unreadTicketIds] } : {}),
          unread,
          working: false,
          saActive: false,
          activeDelegatedSessionIds: [],
          delegatedCompletedSeqs: entry.delegatedCompletedSeqs ? { ...entry.delegatedCompletedSeqs } : {},
        }
      } catch { /* ignore malformed entry */ }
    }
    return hydrated
  }

  function hydratePersistedArchiveStates(
    machineId: string,
    identity = currentIdentity(),
  ): Record<string, SuperSessionArchiveState> | undefined {
    const entry = readPersistedArchiveStore()[machineArchiveStorageKey(identity, machineId)]
    if (!entry || typeof entry !== "object") return undefined
    const hydrated: Record<string, SuperSessionArchiveState> = {}
    for (const [sessionId, state] of Object.entries(entry)) {
      if (isValidArchiveState(state)) {
        hydrated[sessionId] = {
          archiveState: state.archiveState,
          lastEventSeq: state.lastEventSeq,
          ...(state.working === false ? { working: false } : {}),
        }
      }
    }
    return Object.keys(hydrated).length ? hydrated : undefined
  }

  function ensureRecord(machineId: string): MachineSaSummaryRecord {
    const existing = machines.get(machineId)
    if (existing) return existing
    const persistedArchiveStates = hydratePersistedArchiveStates(machineId)
    const record: MachineSaSummaryRecord = {
      status: "unknown",
      workspaces: hydratePersistedWorkspaces(machineId),
      ...(persistedArchiveStates ? { sessionArchiveStates: persistedArchiveStates } : {}),
    }
    machines.set(machineId, record)
    return record
  }

  function applyWorkspaceSummary(
    machineId: string,
    summary: SuperWorkspaceSummary,
    identity = currentIdentity(),
  ): WorkspaceSaViewState {
    const store = readPersistedStore()
    const storageKey = workspaceUnreadStorageKey(identity, machineId, summary.workspaceId)
    const { view, nextPersisted } = toViewState(summary, store[storageKey])
    store[storageKey] = nextPersisted
    writePersistedStore(store)

    const existing = ensureRecord(machineId)
    machines.set(machineId, {
      ...existing,
      workspaces: {
        ...existing.workspaces,
        [workspaceSummaryKey(summary.workspaceId)]: view,
      },
    })
    return view
  }

  function mergeAndPersistArchiveStates(
    machineId: string,
    incoming: Readonly<Record<string, SuperSessionArchiveState>>,
    identity: UnreadScopeIdentity,
    previous?: Readonly<Record<string, SuperSessionArchiveState>>,
    options?: { preferPriorOnTie?: boolean },
  ): Record<string, SuperSessionArchiveState> {
    const archiveStore = readPersistedArchiveStore()
    const archiveKey = machineArchiveStorageKey(identity, machineId)
    const merged = mergePersistedArchiveStates(incoming, previous ?? archiveStore[archiveKey], options)
    const sanitized = sanitizeArchiveStatesForStorage(merged)
    if (Object.keys(sanitized).length) archiveStore[archiveKey] = sanitized
    else delete archiveStore[archiveKey]
    writePersistedArchiveStore(archiveStore)
    return merged
  }

  function applyMachineSummary(
    machineId: string,
    summary: SuperMachineSummary,
    unopenedSessions?: MachineSaSummaryRecord["unopenedSessions"],
    identity = currentIdentity(),
  ): void {
    const previous = machines.get(machineId)
    let nextArchiveStates = previous?.sessionArchiveStates ?? hydratePersistedArchiveStates(machineId, identity)
    const store = readPersistedStore()
    const nextWorkspaces: Record<string, WorkspaceSaViewState> = {}
    for (const ws of summary.workspaces) {
      const storageKey = workspaceUnreadStorageKey(identity, machineId, ws.workspaceId)
      const { view, nextPersisted } = toViewState(ws, store[storageKey])
      store[storageKey] = nextPersisted
      nextWorkspaces[workspaceSummaryKey(ws.workspaceId)] = view
    }
    writePersistedStore(store)
    if (summary.sessionArchiveStates !== undefined) {
      nextArchiveStates = mergeAndPersistArchiveStates(machineId, summary.sessionArchiveStates, identity, nextArchiveStates)
    }
    machines.set(machineId, {
      status: "ready",
      workspaces: nextWorkspaces,
      privateWorkspaceId: summary.privateWorkspaceId ?? previous?.privateWorkspaceId,
      ...(nextArchiveStates !== undefined ? { sessionArchiveStates: nextArchiveStates } : {}),
      ...(unopenedSessions !== undefined ? { unopenedSessions } : previous?.unopenedSessions ? { unopenedSessions: previous.unopenedSessions } : {}),
      loadedAt: Date.now(),
    })
  }

  function observeSnapshot(machineId: string, snapshot: SuperSnapshot): void {
    if (disposed || !machineId) return
    const summary = computeSaSummaryFromSnapshot(snapshot)
    applyWorkspaceSummary(machineId, summary)
  }

  async function markMarkersSeen(
    machineId: string,
    workspaceId: SuperWorkspaceId,
    markers: readonly SaVisibleMarker[],
    seenKeys: readonly string[],
    api?: SuperAgentApi,
  ): Promise<void> {
    if (disposed || !machineId || !seenKeys.length) return
    const identity = currentIdentity()
    const store = readPersistedStore()
    const storageKey = workspaceUnreadStorageKey(identity, machineId, workspaceId)
    const prev = store[storageKey] ?? {}
    const existing = ensureRecord(machineId)
    const wsKey = workspaceSummaryKey(workspaceId)
    const wsPrev = existing.workspaces[wsKey]

    const currentRead = mergeSaReadState(prev, wsPrev)
    const applied = applySaReadMarkers(markers, currentRead, seenKeys)
    const remainingUnread = extractUnreadSaMarkers(markers, applied)
    const remainingUnreadKeys = remainingUnread.map(marker => marker.key)
    const remainingTicketIds = [...new Set(remainingUnread.flatMap(marker => marker.ticketIds))]
    const pendingKeys = mergeSaReadKeys(prev.pendingReadMarkerKeys, seenKeys) ?? [...seenKeys]
    const prevKnownRead = new Set(prev.readMarkerKeys ?? [])
    const hasUnackedKeys = seenKeys.some(key => !prevKnownRead.has(key) || (prev.pendingReadMarkerKeys?.includes(key) ?? false))
    const latestVisible = wsPrev?.latestVisible ?? prev.latestVisible

    store[storageKey] = {
      ...prev,
      ...(latestVisible ? { latestVisible } : {}),
      ...(applied.lastRead ? { lastRead: applied.lastRead } : {}),
      readFloorOrder: applied.readFloorOrder,
      readMarkerKeys: applied.readMarkerKeys,
      unreadMarkerKeys: remainingUnreadKeys,
      ...(remainingTicketIds.length ? { unreadTicketIds: remainingTicketIds } : { unreadTicketIds: undefined }),
      pendingReadMarkerKeys: pendingKeys,
      ...(applied.readErrorKeys?.length ? { readErrorKeys: applied.readErrorKeys } : {}),
    }
    writePersistedStore(store)

    const nextView: WorkspaceSaViewState = wsPrev
      ? {
          ...wsPrev,
          ...(applied.lastRead ? { lastRead: applied.lastRead } : {}),
          readFloorOrder: applied.readFloorOrder,
          readMarkerKeys: applied.readMarkerKeys,
          unreadMarkerKeys: remainingUnreadKeys,
          ...(remainingTicketIds.length ? { unreadTicketIds: remainingTicketIds } : { unreadTicketIds: undefined }),
          unread: remainingUnreadKeys.length > 0,
        }
      : {
          workspaceId,
          ...(latestVisible ? { latestVisible } : {}),
          ...(applied.lastRead ? { lastRead: applied.lastRead } : {}),
          readFloorOrder: applied.readFloorOrder,
          readMarkerKeys: applied.readMarkerKeys,
          unreadMarkerKeys: remainingUnreadKeys,
          ...(remainingTicketIds.length ? { unreadTicketIds: remainingTicketIds } : {}),
          unread: remainingUnreadKeys.length > 0,
          working: false,
          saActive: false,
          activeDelegatedSessionIds: [],
          delegatedCompletedSeqs: prev.delegatedCompletedSeqs ? { ...prev.delegatedCompletedSeqs } : {},
        }

    machines.set(machineId, {
      ...existing,
      workspaces: {
        ...existing.workspaces,
        [wsKey]: nextView,
      },
    })

    if ((applied.changed || hasUnackedKeys) && api?.markRead) {
      const scopeSnapshot = identityKey(identity)
      const markerByKey = new Map(markers.map(marker => [marker.key, marker]))
      const newlyReadErrors = pendingKeys.filter(key => markerByKey.get(key)?.kind === "error")
      const contiguousAdvanced = applied.lastRead !== undefined && (
        !prev.lastRead
        || applied.lastRead.order > prev.lastRead.order
        || applied.lastRead.key !== prev.lastRead.key
      )
      const params: SuperMarkReadParams = {
        workspaceId,
        markerKeys: pendingKeys,
        ...(contiguousAdvanced && applied.lastRead ? {
          key: applied.lastRead.key,
          order: applied.lastRead.order,
          messageId: applied.lastRead.messageId,
        } : {}),
        ...(newlyReadErrors.length ? { errorKeys: newlyReadErrors } : {}),
      }
      try {
        const updated = await api.markRead(params)
        if (!disposed && identityKey() === scopeSnapshot) {
          const latestStore = readPersistedStore()
          const currentEntry = latestStore[storageKey]
          if (currentEntry?.pendingReadMarkerKeys?.length) {
            const sentSet = new Set(pendingKeys)
            const stillPending = currentEntry.pendingReadMarkerKeys.filter(key => !sentSet.has(key))
            latestStore[storageKey] = {
              ...currentEntry,
              ...(stillPending.length ? { pendingReadMarkerKeys: stillPending } : { pendingReadMarkerKeys: undefined }),
            }
            writePersistedStore(latestStore)
          }
          applyWorkspaceSummary(machineId, updated, identity)
        }
      } catch {
        // Local persistence retains pendingReadMarkerKeys for retry on reconnect.
      }
    }
  }

  async function markVisibleSeen(
    machineId: string,
    workspaceId: SuperWorkspaceId,
    marker: SaVisibleMarkerRef,
    errorKeys: readonly string[] = [],
    api?: SuperAgentApi,
  ): Promise<void> {
    if (disposed || !machineId) return
    const identity = currentIdentity()
    const store = readPersistedStore()
    const storageKey = workspaceUnreadStorageKey(identity, machineId, workspaceId)
    const prev = store[storageKey] ?? {}
    const nextLastRead = mergeSaMarkerRef(prev.lastRead, marker)
    const nextReadErrors = mergeErrorKeys(prev.readErrorKeys, errorKeys)
    const nextReadKeys = mergeSaReadKeys(prev.readMarkerKeys, [marker.key, ...errorKeys])
    const markerAdvanced = !prev.lastRead
      || (nextLastRead !== undefined && (nextLastRead.order > prev.lastRead.order || nextLastRead.key !== prev.lastRead.key))
    const errorsAdvanced = (nextReadErrors?.length ?? 0) > (prev.readErrorKeys?.length ?? 0)

    store[storageKey] = {
      ...prev,
      ...(nextLastRead ? { lastRead: nextLastRead } : {}),
      ...(nextReadKeys?.length ? { readMarkerKeys: nextReadKeys } : {}),
      ...(nextReadErrors?.length ? { readErrorKeys: nextReadErrors } : {}),
    }
    writePersistedStore(store)

    const existing = ensureRecord(machineId)
    const wsKey = workspaceSummaryKey(workspaceId)
    const wsPrev = existing.workspaces[wsKey]
    const latestVisible = wsPrev?.latestVisible ?? prev.latestVisible
    const remainingUnread = wsPrev?.unreadMarkerKeys?.filter(key => !nextReadKeys?.includes(key))
    const nextView: WorkspaceSaViewState = wsPrev
      ? {
          ...wsPrev,
          ...(nextLastRead ? { lastRead: nextLastRead } : {}),
          ...(nextReadKeys?.length ? { readMarkerKeys: nextReadKeys } : {}),
          ...(remainingUnread !== undefined ? { unreadMarkerKeys: remainingUnread } : {}),
          unread: isSaSummaryUnread(latestVisible, nextLastRead, prev.activeErrorKeys, nextReadErrors, remainingUnread),
        }
      : {
          workspaceId,
          ...(latestVisible ? { latestVisible } : {}),
          ...(nextLastRead ? { lastRead: nextLastRead } : {}),
          ...(nextReadKeys?.length ? { readMarkerKeys: nextReadKeys } : {}),
          unread: isSaSummaryUnread(latestVisible, nextLastRead, prev.activeErrorKeys, nextReadErrors),
          working: false,
          saActive: false,
          activeDelegatedSessionIds: [],
          delegatedCompletedSeqs: prev.delegatedCompletedSeqs ? { ...prev.delegatedCompletedSeqs } : {},
        }

    machines.set(machineId, {
      ...existing,
      workspaces: {
        ...existing.workspaces,
        [wsKey]: nextView,
      },
    })

    if ((markerAdvanced || errorsAdvanced) && api?.markRead && nextLastRead) {
      const scopeSnapshot = identityKey(identity)
      try {
        const updated = await api.markRead({
          workspaceId,
          key: nextLastRead.key,
          order: nextLastRead.order,
          messageId: nextLastRead.messageId,
          ...(errorKeys.length ? { errorKeys: [...errorKeys] } : {}),
        })
        if (!disposed && identityKey() === scopeSnapshot) {
          applyWorkspaceSummary(machineId, updated, identity)
        }
      } catch {
        // Local persistence retains the seen watermark even if offline or older host lacks markRead.
      }
    }
  }

  async function refreshMachine(machineId: string, opts: ObserveMachineOptions): Promise<void> {
    if (disposed || !workspaceMode.value) return
    const identity = currentIdentity()
    const scopeKey = identityKey(identity)
    const existing = ensureRecord(machineId)

    if (!opts.online) {
      // Explicit offline: invalidate in-flight online refreshes and clear active working states while preserving persisted unread.
      unopenedEpochs.delete(machineId)
      requestTokens.set(machineId, (requestTokens.get(machineId) ?? 0) + 1)
      const offlineWorkspaces: Record<string, WorkspaceSaViewState> = {}
      for (const [k, ws] of Object.entries(existing.workspaces)) {
        offlineWorkspaces[k] = { ...ws, working: false, saActive: false }
      }
      machines.set(machineId, {
        ...existing,
        workspaces: offlineWorkspaces,
        ...(existing.sessionArchiveStates
          ? { sessionArchiveStates: sanitizeArchiveStatesForStorage(existing.sessionArchiveStates) }
          : {}),
      })
      return
    }

    if (!opts.unopened) {
      unopenedEpochs.delete(machineId)
      const token = (requestTokens.get(machineId) ?? 0) + 1
      requestTokens.set(machineId, token)
      const isCurrent = () => !disposed && workspaceMode.value && identityKey() === scopeKey && requestTokens.get(machineId) === token
      if (!opts.api?.summary) {
        if (isCurrent() && existing.status === "unknown") {
          machines.set(machineId, { ...existing, status: "ready", loadedAt: Date.now() })
        }
        return
      }
      try {
        const summary = await opts.api.summary({})
        if (!isCurrent()) return
        applyMachineSummary(machineId, summary, undefined, identity)
        if (opts.api.markRead) {
          const store = readPersistedStore()
          for (const ws of summary.workspaces) {
            const storageKey = workspaceUnreadStorageKey(identity, machineId, ws.workspaceId)
            const pending = store[storageKey]?.pendingReadMarkerKeys
            if (!pending?.length) continue
            try {
              const updated = await opts.api.markRead({ workspaceId: ws.workspaceId, markerKeys: pending })
              if (!isCurrent()) return
              const fresh = readPersistedStore()
              if (fresh[storageKey]) {
                const sent = new Set(pending)
                const remaining = (fresh[storageKey]!.pendingReadMarkerKeys ?? []).filter(key => !sent.has(key))
                fresh[storageKey] = {
                  ...fresh[storageKey]!,
                  ...(remaining.length ? { pendingReadMarkerKeys: remaining } : { pendingReadMarkerKeys: undefined }),
                }
                writePersistedStore(fresh)
              }
              applyWorkspaceSummary(machineId, updated, identity)
            } catch {
              // Retry on next refresh if transient error persists.
            }
          }
        }
      } catch {
        if (!isCurrent()) return
        const current = ensureRecord(machineId)
        if (current.status === "unknown") {
          machines.set(machineId, { ...current, status: "error" })
        }
      }
      return
    }

    // Unopened machine: fetch ONLY lightweight session metadata + catalog/SA summaries (never full conversations).
    // Reuse one online epoch per machine so 15s polling deduplicates slow in-flight catalog/SA calls instead of self-cancelling them.
    const session = options.session
    const host = options.host
    const machine = opts.machine ?? session?.machines.value.find(item => item.id === machineId)
    if (!session || !machine) return

    let epoch = unopenedEpochs.get(machineId)
    if (!epoch || epoch.scopeKey !== scopeKey) {
      const token = (requestTokens.get(machineId) ?? 0) + 1
      requestTokens.set(machineId, token)
      epoch = {
        token,
        scopeKey,
        sessionsSettled: false,
        sessionsOk: false,
        catalogSettled: typeof session.central.catalog !== "function",
        saSettled: false,
        saOk: false,
        saSummaryApplied: false,
        saAppliedArchive: false,
      }
      unopenedEpochs.set(machineId, epoch)
    }
    const activeEpoch = epoch
    const isCurrent = () =>
      !disposed
      && workspaceMode.value
      && identityKey() === scopeKey
      && requestTokens.get(machineId) === activeEpoch.token
      && unopenedEpochs.get(machineId) === activeEpoch

    const canFlushUnopenedSessions = (current: MachineSaSummaryRecord) =>
      activeEpoch.catalogSettled || activeEpoch.saSummaryApplied || current.status === "ready"

    const settleStatus = () => {
      if (!isCurrent() || !activeEpoch.sessionsSettled || !activeEpoch.saSettled || activeEpoch.saSummaryApplied) return
      const current = ensureRecord(machineId)
      if (activeEpoch.sessionsOk) {
        const flushSessions = activeEpoch.pendingSessions !== undefined && canFlushUnopenedSessions(current)
        const readyNow = activeEpoch.saOk && (activeEpoch.pendingSessions === undefined || flushSessions)
        machines.set(machineId, {
          ...current,
          status: readyNow ? "ready" : (!activeEpoch.saOk && current.status === "unknown" ? "error" : current.status),
          ...(flushSessions ? { unopenedSessions: activeEpoch.pendingSessions } : {}),
          ...(readyNow ? { loadedAt: Date.now() } : {}),
        })
      } else if (current.status === "unknown") {
        machines.set(machineId, { ...current, status: "error" })
      }
    }

    if (!activeEpoch.sessionsInFlight) {
      activeEpoch.sessionsInFlight = session.central.sessions(machine.teamId, machine.id)
        .then(list => {
          if (!isCurrent()) return
          activeEpoch.sessionsOk = true
          activeEpoch.pendingSessions = list.map(summarizeUnopenedCentralSession)
          const current = ensureRecord(machineId)
          if (canFlushUnopenedSessions(current)) {
            machines.set(machineId, { ...current, unopenedSessions: activeEpoch.pendingSessions })
          }
        })
        .catch(() => { /* preserve unknown if failed */ })
        .finally(() => {
          activeEpoch.sessionsInFlight = undefined
          activeEpoch.sessionsSettled = true
          settleStatus()
        })
    }

    if (typeof session.central.catalog === "function" && !activeEpoch.catalogInFlight) {
      activeEpoch.catalogInFlight = session.central.catalog(machine.teamId, machine.id)
        .then(response => {
          const catalogArchiveStates = response?.snapshot?.sessionArchiveStates
          if (!catalogArchiveStates || !isCurrent()) return
          activeEpoch.catalogSettled = true
          const current = ensureRecord(machineId)
          const previousArchiveStates = current.sessionArchiveStates ?? hydratePersistedArchiveStates(machineId, identity)
          const nextArchiveStates = mergeAndPersistArchiveStates(
            machineId,
            catalogArchiveStates,
            identity,
            previousArchiveStates,
            { preferPriorOnTie: activeEpoch.saAppliedArchive },
          )
          machines.set(machineId, {
            ...current,
            sessionArchiveStates: nextArchiveStates,
            ...(activeEpoch.pendingSessions !== undefined ? { unopenedSessions: activeEpoch.pendingSessions } : {}),
          })
        })
        .catch(() => { /* Non-fatal: keep existing/persisted archive states if Central catalog read fails. */ })
        .finally(() => {
          activeEpoch.catalogInFlight = undefined
          const alreadySettled = activeEpoch.catalogSettled
          activeEpoch.catalogSettled = true
          if (!alreadySettled && isCurrent() && !activeEpoch.saSummaryApplied && activeEpoch.sessionsOk && activeEpoch.pendingSessions !== undefined) {
            const current = ensureRecord(machineId)
            machines.set(machineId, { ...current, unopenedSessions: activeEpoch.pendingSessions })
          }
          settleStatus()
        })
    } else if (typeof session.central.catalog !== "function") {
      activeEpoch.catalogSettled = true
    }

    if (!activeEpoch.saInFlight) {
      const enrollment = session.enrollment.value
      const isLocal = !!host && host.platform !== "web"
        && session.localMachineId.value === machine.id
        && enrollment?.teamId === machine.teamId
      const canQuerySa = !!host && (
        isLocal ? !!host.localChannels : (machine.capabilities?.superAgent === true && (host.platform !== "web" || host.remoteWorkspaceAgent === true))
      )
      if (canQuerySa) {
        let saSummary: SuperMachineSummary | undefined
        let ok = false
        activeEpoch.saInFlight = (async () => {
          const remote = remoteMachineClient(host!, session.central, machine, { local: isLocal, rosterReady: true })
          const frontDesk = createWorkspaceAgentClient(remote.api.agent, () => true)
          try {
            if (frontDesk.api.summary) {
              saSummary = await frontDesk.api.summary({})
              ok = true
            }
          } catch {
            // Host may not yet support summary RPC or transient failure.
          } finally {
            frontDesk.close()
            remote.dispose()
          }
        })()
          .then(() => {
            if (!isCurrent() || !saSummary) return
            activeEpoch.saOk = ok
            activeEpoch.saSummaryApplied = true
            if (saSummary.sessionArchiveStates !== undefined) activeEpoch.saAppliedArchive = true
            applyMachineSummary(machineId, saSummary, activeEpoch.pendingSessions, identity)
          })
          .finally(() => {
            activeEpoch.saInFlight = undefined
            activeEpoch.saSettled = true
            if (!ok) activeEpoch.saOk = false
            settleStatus()
          })
      } else {
        activeEpoch.saInFlight = Promise.resolve().then(() => {
          if (!isCurrent()) return
          activeEpoch.saOk = true
          activeEpoch.saSettled = true
          settleStatus()
        }).finally(() => {
          activeEpoch.saInFlight = undefined
        })
      }
    }

    await Promise.all([activeEpoch.sessionsInFlight, activeEpoch.catalogInFlight, activeEpoch.saInFlight])
  }

  function observeMachine(machineId: () => string, getOpts: () => ObserveMachineOptions): () => void {
    const visible = useDocumentVisibility()
    let timer: ReturnType<typeof setInterval> | undefined
    let stopCentral: (() => void) | undefined
    let stopCatalog: (() => void) | undefined
    let stopped = false

    const clearTimersAndEvents = () => {
      if (timer) {
        clearInterval(timer)
        timer = undefined
      }
      stopCentral?.()
      stopCentral = undefined
      stopCatalog?.()
      stopCatalog = undefined
    }

    const triggerRefresh = () => {
      if (stopped || disposed || !workspaceMode.value) return
      const id = machineId()
      const opts = getOpts()
      if (!id) return
      void refreshMachine(id, opts)
    }

    const stopForeground = typeof window !== "undefined"
      ? useEventListener(window, APP_FOREGROUND_EVENT, () => {
          if (workspaceMode.value && getOpts().online) triggerRefresh()
        })
      : undefined
    const stopWindowFocus = typeof window !== "undefined"
      ? useEventListener(window, "focus", () => {
          if (workspaceMode.value && getOpts().online && visible.value !== "hidden") triggerRefresh()
        })
      : undefined

    const stopWatch = watch(
      () => {
        // Strict classic-mode boundary: do not subscribe to SA summary transport when SA mode is off.
        if (!workspaceMode.value) return [false, "", false, false, false, ""] as const
        const id = machineId()
        const opts = getOpts()
        return [true, id, opts.online, opts.unopened, visible.value !== "hidden", identityKey()] as const
      },
      ([enabled, id, online, _unopened, isVisible]) => {
        clearTimersAndEvents()
        if (!enabled || !id) return
        // Apply offline pause immediately or refresh immediately on online/mount/reconnect.
        triggerRefresh()
        if (!online || !isVisible) return

        if (options.session?.central) {
          stopCentral = options.session.central.onEvent(event => {
            if (!workspaceMode.value) return
            if (event.type === "catalogChanged" && event.machineId === id) triggerRefresh()
            else if (event.type === "presence" && event.machineId === id) triggerRefresh()
          })
        }
        const opts = getOpts()
        if (opts.catalogOnChanged) {
          stopCatalog = opts.catalogOnChanged(() => triggerRefresh())
        }
        timer = setInterval(() => {
          if (workspaceMode.value && getOpts().online && visible.value !== "hidden") {
            triggerRefresh()
          }
        }, SUMMARY_POLL_MS)
      },
      { immediate: true },
    )

    const cleanup = () => {
      if (stopped) return
      stopped = true
      stopWatch()
      stopForeground?.()
      stopWindowFocus?.()
      clearTimersAndEvents()
      observerCleanups.delete(cleanup)
    }
    observerCleanups.add(cleanup)
    return cleanup
  }

  function machineState(machineId: string): MachineSaSummaryRecord | undefined {
    if (!workspaceMode.value) return undefined
    const existing = machines.get(machineId)
    if (existing) return existing
    const hydrated = hydratePersistedWorkspaces(machineId)
    const persistedArchiveStates = hydratePersistedArchiveStates(machineId)
    if (Object.keys(hydrated).length || persistedArchiveStates) {
      const record: MachineSaSummaryRecord = {
        status: "unknown",
        workspaces: hydrated,
        ...(persistedArchiveStates ? { sessionArchiveStates: persistedArchiveStates } : {}),
      }
      machines.set(machineId, record)
      return record
    }
    return undefined
  }

  function isDelegatedWorkerSuperseded(machineId: string, sessionId: string, lastCompletedSeq?: string): boolean {
    if (!workspaceMode.value || !lastCompletedSeq) return false
    const record = machineState(machineId)
    if (!record) return false
    for (const ws of Object.values(record.workspaces)) {
      if (isDelegatedWorkerResultRepresented({ id: sessionId, lastCompletedSeq }, ws.delegatedCompletedSeqs)) {
        return true
      }
    }
    return false
  }

  function isWorkerSession(machineId: string, sessionId: string): boolean {
    if (!workspaceMode.value || !machineId || !sessionId) return false
    const record = machineState(machineId)
    if (!record) return false
    for (const ws of Object.values(record.workspaces)) {
      if (
        ws.workerSessionIds?.includes(sessionId)
        || ws.activeDelegatedSessionIds.includes(sessionId)
        || Object.prototype.hasOwnProperty.call(ws.delegatedCompletedSeqs, sessionId)
      ) {
        return true
      }
    }
    return false
  }

  function resetScope(): void {
    unopenedEpochs.clear()
    requestTokens.clear()
    machines.clear()
  }

  function dispose(): void {
    disposed = true
    for (const cleanup of [...observerCleanups]) cleanup()
    observerCleanups.clear()
    unopenedEpochs.clear()
    requestTokens.clear()
    machines.clear()
  }

  onScopeDispose(dispose)

  return {
    machineState,
    isDelegatedWorkerSuperseded,
    isWorkerSession,
    observeSnapshot,
    markMarkersSeen,
    markVisibleSeen,
    refreshMachine,
    observeMachine,
    resetScope,
    dispose,
  }
}

const useFallbackWorkspaceAgentSummaryStore = defineStore("workspace-agent-summary", () => ({
  summary: markRaw(createWorkspaceAgentSummary()),
}))

/** Shared SA summary store across host sidebar, mounted machine surfaces, and workspace views. */
export function useWorkspaceAgentSummary(): WorkspaceAgentSummaryStore {
  return inject(workspaceAgentSummaryKey, undefined) ?? useFallbackWorkspaceAgentSummaryStore().summary
}
