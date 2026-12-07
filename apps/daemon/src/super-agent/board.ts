import { randomUUID } from "node:crypto"
import type { AgentActor, AgentSnapshot } from "@deskfleet/protocol/agent"
import {
  inferLegacyArchiveSource,
  resolveTicketBoardState,
  type SuperCreateBacklogTicketParams,
  type SuperTicketArchiveSource,
  type SuperTicketDeliveryRecord,
  type SuperTicketLegacyOrigin,
  type SuperUpdateBacklogTicketParams,
} from "@deskfleet/protocol/super-agent"
import type { DispatchIntent, StoredSuperTicket, SuperRoom, SuperUserState } from "./state.ts"
import { activeTurn } from "./worker.ts"

export class BoardPolicyError extends Error {
  readonly code: "forbidden" | "invalid_state" | "version_conflict" | "cross_workspace" | "duplicate"
  constructor(code: BoardPolicyError["code"], message: string) {
    super(message)
    this.name = "BoardPolicyError"
    this.code = code
  }
}

export function effectiveTicketVersion(ticket: Pick<StoredSuperTicket, "stateVersion">): number {
  return typeof ticket.stateVersion === "number" && Number.isSafeInteger(ticket.stateVersion) && ticket.stateVersion >= 1
    ? ticket.stateVersion
    : 1
}

export function bumpTicketVersion(ticket: StoredSuperTicket, at = new Date().toISOString()): number {
  const next = effectiveTicketVersion(ticket) + 1
  ticket.stateVersion = next
  ticket.updatedAt = at
  return next
}

export function assertHumanBoardActor(actor: AgentActor | undefined): asserts actor is AgentActor & { kind: "user"; userId: string; deviceId: string } {
  if (!actor || actor.kind !== "user" || !actor.userId || !actor.deviceId) {
    throw new BoardPolicyError("forbidden", "Only a signed-in human user can archive or restore tickets.")
  }
}

export function assertHumanNativeSessionActor(actor: AgentActor | undefined): asserts actor is AgentActor {
  if (!actor) {
    throw new BoardPolicyError("forbidden", "Only a human user can archive or restore tickets.")
  }
  if (actor.kind === "user" && actor.userId) return
  if (actor.kind === "local_token") return
  throw new BoardPolicyError("forbidden", "Only a human user can archive or restore tickets.")
}

export function assertTicketVersion(ticket: StoredSuperTicket, expectedVersion?: number): void {
  if (expectedVersion === undefined) return
  const current = effectiveTicketVersion(ticket)
  if (current !== expectedVersion) {
    throw new BoardPolicyError("version_conflict", `Ticket state version conflict (expected ${expectedVersion}, actual ${current}). Refresh and retry.`)
  }
}

export function requireWorkspaceTicket(room: SuperRoom, ticketId: string): StoredSuperTicket {
  const ticket = room.tickets.find(item => item.id === ticketId)
  if (!ticket) {
    throw new BoardPolicyError("cross_workspace", "Unknown ticket in this workspace")
  }
  return ticket
}

export function requireWorkerControlTicket(room: SuperRoom, ticketId: string): StoredSuperTicket {
  const ticket = requireWorkspaceTicket(room, ticketId)
  if (ticket.objective || ticket.objectiveId) throw new BoardPolicyError("invalid_state", "Use the Owner Agent to control this objective and its assignments.")
  return ticket
}

/** Classify a legacy pre-board ticket using persisted dispatch/stop intents without mutating stored data. */
export function classifyTicketWithIntents(
  ticket: StoredSuperTicket,
  intents: readonly DispatchIntent[],
): StoredSuperTicket {
  if (ticket.stage && ticket.executionState) return ticket
  const ticketIntents = intents.filter(intent => intent.ticketId === ticket.id)
  const activeStop = ticketIntents.findLast(intent => intent.stop)
  if (ticket.status === "stopped" && !ticket.pauseState && !ticket.legacyOrigin && !ticket.archiveState) {
    let legacyOrigin: SuperTicketLegacyOrigin
    if (activeStop?.stop?.state === "stopping") {
      return {
        ...ticket,
        stage: "in_progress",
        executionState: "pausing",
        pauseState: {
          state: "pausing",
          requestedAt: new Date(activeStop.stop.requestedAt).toISOString(),
          actor: "user",
        },
      }
    }
    if (activeStop?.stop?.state === "unconfirmed") {
      return {
        ...ticket,
        stage: "in_progress",
        executionState: "pause_unconfirmed",
        pauseState: {
          state: "unconfirmed",
          requestedAt: new Date(activeStop.stop.requestedAt).toISOString(),
          actor: "user",
          unconfirmedReason: "Stop confirmation timed out or failed.",
        },
      }
    }
    if (activeStop?.stop?.state === "stopped" && (ticket.sessionId || ticket.deliveries?.length || ticket.summary.trim())) {
      legacyOrigin = "confirmed_user_stop"
    } else if (!ticket.sessionId && !ticket.deliveries?.length && !ticket.summary.trim()) {
      legacyOrigin = "pre_dispatch_stopped"
    } else {
      legacyOrigin = "legacy_stopped_unclassified"
    }
    const resolved = resolveTicketBoardState({ ...ticket, legacyOrigin })
    return {
      ...ticket,
      stage: resolved.stage,
      executionState: resolved.executionState,
      legacyOrigin,
    }
  }
  const resolved = resolveTicketBoardState(ticket)
  return {
    ...ticket,
    stage: ticket.stage ?? resolved.stage,
    executionState: ticket.executionState ?? resolved.executionState,
    ...(ticket.archiveState && !ticket.archivedFrom ? { archivedFrom: resolved.archivedFrom } : {}),
    ...(resolved.legacyOrigin && !ticket.legacyOrigin ? { legacyOrigin: resolved.legacyOrigin } : {}),
  }
}

/** Check whether a ticket is currently pausing or has an unconfirmed pause blocking new dispatches. */
export function hasBlockingPause(ticket: StoredSuperTicket): boolean {
  return ticket.executionState === "pausing"
    || ticket.executionState === "pause_unconfirmed"
    || ticket.pauseState?.state === "pausing"
    || ticket.pauseState?.state === "unconfirmed"
}

/** Idempotently create a Backlog ticket (`stage: "backlog"`, `executionState: "idle"`, zero dispatches). */
export function createBacklogTicketInRoom(
  room: SuperRoom,
  params: SuperCreateBacklogTicketParams,
  provider: string,
  allocateAccent: (room: SuperRoom, ticket: StoredSuperTicket) => void,
): { ticket: StoredSuperTicket; created: boolean } {
  const existingByRequest = room.tickets.find(item => item.backlogRequestId === params.requestId)
  if (existingByRequest) return { ticket: existingByRequest, created: false }
  if (params.sourceMessageId) {
    const existingBySource = room.tickets.find(item =>
      item.sourceMessageId === params.sourceMessageId && item.stage === "backlog" && item.title === params.title)
    if (existingBySource) return { ticket: existingBySource, created: false }
  }
  const now = new Date().toISOString()
  const ticket: StoredSuperTicket = {
    id: randomUUID(),
    title: params.title,
    scope: params.scope ?? params.title,
    ...(params.acceptance ? { latestAcceptance: params.acceptance } : {}),
    summary: "",
    provider,
    stage: "backlog",
    executionState: "idle",
    round: 0,
    stateVersion: 1,
    ...(params.sourceMessageId ? { sourceMessageId: params.sourceMessageId } : {}),
    backlogRequestId: params.requestId,
    updatedAt: now,
  }
  allocateAccent(room, ticket)
  room.tickets.push(ticket)
  return { ticket, created: true }
}

/** Supplement/edit a Backlog ticket's details with optimistic concurrency control. Zero dispatches. */
export function updateBacklogTicketInRoom(
  room: SuperRoom,
  params: SuperUpdateBacklogTicketParams,
  intents: readonly DispatchIntent[],
): StoredSuperTicket {
  const ticket = requireWorkspaceTicket(room, params.ticketId)
  if (ticket.archiveState) {
    throw new BoardPolicyError("invalid_state", "Restore this archived ticket before editing it.")
  }
  const projected = classifyTicketWithIntents(ticket, intents)
  if (projected.stage !== "backlog") {
    throw new BoardPolicyError("invalid_state", "Only Backlog tickets can be edited directly on the board.")
  }
  assertTicketVersion(ticket, params.expectedVersion)
  ticket.stage = "backlog"
  ticket.executionState = "idle"
  if (params.title !== undefined) ticket.title = params.title
  if (params.scope !== undefined) ticket.scope = params.scope || ticket.title
  if (params.acceptance !== undefined) {
    ticket.latestAcceptance = params.acceptance || undefined
  }
  bumpTicketVersion(ticket)
  return ticket
}

/**
 * Claim a Backlog / Completed / Paused / active ticket for an execution round.
 * Persists claim, round, roundId, dispatchRequestId, and stateVersion BEFORE dispatching to a Worker.
 */
export function prepareTicketClaimForRound(params: {
  ticket: StoredSuperTicket
  sourceMessageId: string
  dispatchRequestId: string
  acceptanceUpdate?: string
  rework?: boolean
  resumingFromPaused?: boolean
  intents: readonly DispatchIntent[]
}): { round: number; roundId: string; duplicate: boolean } {
  const { ticket, sourceMessageId, dispatchRequestId, acceptanceUpdate, rework, resumingFromPaused, intents } = params
  if (ticket.archiveState) {
    throw new BoardPolicyError("invalid_state", "This ticket is archived. Restore it before claiming or dispatching.")
  }
  if (hasBlockingPause(ticket)) {
    throw new BoardPolicyError("invalid_state", "This ticket is currently pausing and cannot accept new dispatches until pause settles.")
  }
  // Idempotent guard: never claim/dispatch twice for the same dispatchRequestId.
  const duplicateIntent = intents.find(intent =>
    intent.ticketId === ticket.id && intent.dispatchRequestId === dispatchRequestId && intent.phase !== "withdrawn")
  if (duplicateIntent) {
    return { round: duplicateIntent.round ?? ticket.round ?? 1, roundId: duplicateIntent.roundId ?? ticket.roundId ?? randomUUID(), duplicate: true }
  }
  const projected = classifyTicketWithIntents(ticket, intents)
  const currentStage = projected.stage ?? "backlog"
  const startingNewRound = currentStage === "backlog"
    || currentStage === "completed"
    || Boolean(rework)
    || Boolean(resumingFromPaused)
    || !ticket.round
    || !ticket.roundId
  const round = startingNewRound ? (ticket.round ?? 0) + 1 : ticket.round!
  const roundId = startingNewRound ? randomUUID() : ticket.roundId!
  ticket.stage = "in_progress"
  // When resuming from paused, hold the card in paused zone until scheduling/delivery actually succeeds!
  if (!resumingFromPaused) {
    ticket.executionState = ticket.executionState === "running" || ticket.executionState === "waiting_input"
      ? ticket.executionState
      : "pending_dispatch"
    ticket.status = ticket.status === "working" || ticket.status === "attention" ? ticket.status : "queued"
    delete ticket.pauseState
  }
  ticket.round = round
  ticket.roundId = roundId
  ticket.sourceMessageId = sourceMessageId
  ticket.dispatchRequestId = dispatchRequestId
  delete ticket.dispatchError
  delete ticket.legacyOrigin
  if (acceptanceUpdate) {
    ticket.latestAcceptance = acceptanceUpdate
    ticket.acceptanceMessageId = sourceMessageId
  }
  bumpTicketVersion(ticket)
  return { round, roundId, duplicate: false }
}

/** Verify server-side human permission and source location before archiving a ticket. */
export function assertCanArchiveTicket(params: {
  actor: AgentActor | undefined
  room: SuperRoom
  ticket: StoredSuperTicket
  intents: readonly DispatchIntent[]
  workerSnapshot?: AgentSnapshot
  expectedVersion?: number
  operationId?: string
  allowLocalToken?: boolean
}): { alreadyArchived: boolean; archivedFrom: SuperTicketArchiveSource } {
  const { actor, ticket, intents, workerSnapshot, expectedVersion, operationId, allowLocalToken } = params
  if (allowLocalToken) assertHumanNativeSessionActor(actor)
  else assertHumanBoardActor(actor)
  if (ticket.archiveState === "archived") {
    if (!operationId || ticket.lastArchiveOperationId !== operationId) {
      assertTicketVersion(ticket, expectedVersion)
    }
    return { alreadyArchived: true, archivedFrom: ticket.archivedFrom ?? inferLegacyArchiveSource(ticket) }
  }
  if (ticket.archiveState === "archiving") {
    if (!operationId || ticket.lastArchiveOperationId !== operationId) {
      assertTicketVersion(ticket, expectedVersion)
    }
    return { alreadyArchived: false, archivedFrom: ticket.archivedFrom ?? inferLegacyArchiveSource(ticket) }
  }
  assertTicketVersion(ticket, expectedVersion)
  const projected = classifyTicketWithIntents(ticket, intents)
  const resolved = resolveTicketBoardState(projected)
  if (!resolved.canHumanArchive) {
    throw new BoardPolicyError(
      "invalid_state",
      "Active in-progress tickets cannot be archived directly. Pause the ticket and wait for confirmation, or complete it first.",
    )
  }
  const hasLiveIntent = intents.some(intent =>
    intent.ticketId === ticket.id
    && intent.operation !== "stop"
    && !intent.stop
    && (intent.phase === "planned" || intent.phase === "working" || intent.phase === "uncertain"))
  if (hasLiveIntent) {
    throw new BoardPolicyError("invalid_state", "Worker assignment is still pending. Pause the ticket and wait for confirmation before archiving.")
  }
  if (hasBlockingPause(projected)) {
    throw new BoardPolicyError("invalid_state", "Ticket pause is not confirmed yet. Wait for confirmation before archiving.")
  }
  if (workerSnapshot) {
    const ownedIntents = intents.filter(intent => intent.ticketId === ticket.id && intent.sessionId === workerSnapshot.session.id && intent.phase !== "withdrawn" && intent.operation !== "stop")
    const ownedInputIds = new Set(ownedIntents.flatMap(intent => intent.inputId ? [intent.inputId] : []))
    const hasActiveTurn = workerSnapshot.turns.some(turn => activeTurn(turn) && (!ownedInputIds.size || (turn.initialInputId && ownedInputIds.has(turn.initialInputId))))
    const hasPendingInput = workerSnapshot.inputs.some(input => (input.state === "pending" || input.state === "dispatching") && (!ownedInputIds.size || ownedInputIds.has(input.id)))
    if (hasActiveTurn || hasPendingInput) {
      throw new BoardPolicyError("invalid_state", "Worker execution is still running or queued. Wait for pause confirmation before archiving.")
    }
  }
  const archivedFrom: SuperTicketArchiveSource = resolved.isPausedZone
    ? "paused"
    : resolved.stage === "completed"
      ? "completed"
      : "backlog"
  return { alreadyArchived: false, archivedFrom }
}

/** Verify server-side human permission before restoring an archived ticket. */
export function assertCanRestoreTicket(params: {
  actor: AgentActor
  ticket: StoredSuperTicket
  expectedVersion?: number
  operationId?: string
  currentlyArchived: boolean
}): { alreadyActive: boolean; restoreTo: SuperTicketArchiveSource } {
  const { actor, ticket, expectedVersion, operationId, currentlyArchived } = params
  assertHumanBoardActor(actor)
  if (!currentlyArchived && !ticket.archiveState) {
    if (!operationId || ticket.lastArchiveOperationId !== operationId) {
      assertTicketVersion(ticket, expectedVersion)
    }
    return { alreadyActive: true, restoreTo: ticket.archivedFrom ?? inferLegacyArchiveSource(ticket) }
  }
  assertTicketVersion(ticket, expectedVersion)
  const restoreTo = ticket.archivedFrom ?? inferLegacyArchiveSource(ticket)
  return { alreadyActive: false, restoreTo }
}

/** Apply persisted restore target without creating any dispatch request or starting execution. */
export function applyRestoredTicketState(
  ticket: StoredSuperTicket,
  restoreTo: SuperTicketArchiveSource,
  at = new Date().toISOString(),
): void {
  delete ticket.archiveState
  delete ticket.archivedAt
  delete ticket.archivedFrom
  delete ticket.legacyOrigin
  if (restoreTo === "backlog") {
    ticket.stage = "backlog"
    ticket.executionState = "idle"
    delete ticket.status
    delete ticket.pauseState
  } else if (restoreTo === "completed") {
    ticket.stage = "completed"
    ticket.executionState = "idle"
    delete ticket.status
    delete ticket.pauseState
  } else {
    ticket.stage = "in_progress"
    ticket.executionState = "paused"
    ticket.status = "stopped"
    ticket.pauseState = {
      ...(ticket.pauseState ?? { requestedAt: at, actor: "user" as const }),
      state: "paused",
      confirmedAt: ticket.pauseState?.confirmedAt ?? at,
      actor: "user",
    }
  }
  bumpTicketVersion(ticket, at)
}

/** Record round delivery (summary, evidence, humanChecks) and only then transition to Completed. */
export function recordTicketDeliveryAndComplete(
  ticket: StoredSuperTicket,
  delivery: Omit<SuperTicketDeliveryRecord, "round" | "deliveredAt"> & { round?: number; deliveredAt?: string },
): SuperTicketDeliveryRecord {
  const summary = delivery.summary.trim()
  if (!summary) {
    throw new BoardPolicyError("invalid_state", "A delivery summary is required before moving a ticket to Completed.")
  }
  const deliveredAt = delivery.deliveredAt ?? new Date().toISOString()
  const round = delivery.round ?? Math.max(1, ticket.round ?? 1)
  const record: SuperTicketDeliveryRecord = {
    round,
    summary,
    evidence: delivery.evidence.map(item => item.trim()).filter(Boolean),
    humanChecks: delivery.humanChecks.map(item => item.trim()).filter(Boolean),
    ...(delivery.acceptance ?? ticket.latestAcceptance ? { acceptance: delivery.acceptance ?? ticket.latestAcceptance } : {}),
    deliveredAt,
    ...(delivery.sessionId ?? ticket.sessionId ? { sessionId: delivery.sessionId ?? ticket.sessionId } : {}),
    ...(delivery.turnId ? { turnId: delivery.turnId } : {}),
    ...(delivery.sourceMessageId ?? ticket.sourceMessageId ? { sourceMessageId: delivery.sourceMessageId ?? ticket.sourceMessageId } : {}),
  }
  ticket.deliveries ??= []
  const existingIdx = ticket.deliveries.findIndex(item => item.round === round && (record.turnId ? item.turnId === record.turnId : true))
  if (existingIdx >= 0) ticket.deliveries[existingIdx] = record
  else ticket.deliveries.push(record)
  ticket.summary = summary.slice(0, 700)
  ticket.stage = "completed"
  ticket.executionState = "idle"
  delete ticket.status
  delete ticket.pauseState
  delete ticket.dispatchError
  delete ticket.legacyOrigin
  bumpTicketVersion(ticket, deliveredAt)
  return record
}

/** Check whether a ticket still has other live (planned/working/sent-unfinished) intents for the current round. */
export function hasOtherLiveRoundIntents(
  state: Pick<SuperUserState, "intents">,
  ticket: StoredSuperTicket,
  excludeIntentId?: string,
  snapshot?: AgentSnapshot,
): boolean {
  const activeRoundId = ticket.roundId
  for (const intent of state.intents) {
    if (intent.id === excludeIntentId || intent.ticketId !== ticket.id || intent.operation === "stop" || intent.phase === "withdrawn") continue
    if (activeRoundId && intent.roundId !== activeRoundId) continue
    if (intent.phase === "planned" || intent.phase === "working" || intent.phase === "uncertain") return true
    if (intent.phase === "sent" && snapshot && intent.inputId) {
      const input = snapshot.inputs.find(item => item.id === intent.inputId)
      if (input && (input.state === "pending" || input.state === "dispatching")) return true
      const turn = input?.turnId ? snapshot.turns.find(t => t.id === input.turnId) : undefined
      if (turn && activeTurn(turn)) return true
    }
  }
  return false
}
