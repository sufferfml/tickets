import type { SuperTicketStatus, SuperWorkspaceId } from "./super-agent.ts"

/** Fixed workflow stages for the four-column Progress board (Archived is orthogonal via archiveState). */
export type SuperTicketStage = "backlog" | "in_progress" | "completed"

/** Fine-grained execution state inside `in_progress` (separate from stage and Worker liveness). */
export type SuperTicketExecutionState =
  | "idle"
  | "pending_dispatch"
  | "running"
  | "waiting_input"
  | "dispatch_failed"
  | "pausing"
  | "paused"
  | "pause_unconfirmed"

/** Allowed archive source positions so restore returns to the exact prior location without dispatching. */
export type SuperTicketArchiveSource = "backlog" | "completed" | "paused"

/** Fixed four columns on the Progress board (no Planned or Cancelled columns). */
export type SuperBoardColumn = "backlog" | "in_progress" | "completed" | "archived"

/** Non-destructive classification marker for legacy pre-board ticket records. */
export type SuperTicketLegacyOrigin =
  | "pre_dispatch_stopped"
  | "confirmed_user_stop"
  | "legacy_stopped_unclassified"
  | "legacy_archived_inferred"

/** Delivery snapshot attached to a ticket round before transitioning to Completed. */
export interface SuperTicketDeliveryRecord {
  round: number
  summary: string
  evidence: string[]
  humanChecks: string[]
  acceptance?: string
  deliveredAt: string
  sessionId?: string
  turnId?: string
  sourceMessageId?: string
}

/** Pause lifecycle state owned by the ticket (never promises process breakpoint freeze/unfreeze). */
export interface SuperTicketPauseState {
  state: "pausing" | "paused" | "unconfirmed"
  requestedAt: string
  confirmedAt?: string
  actor: "user"
  /** Idempotency operationId of the latest pause request. */
  operationId?: string
  reason?: string
  /** True when the bound Worker session supports opening a new turn via resume/load. */
  sessionResumable?: boolean
  /** Pending user decision recorded prior to pause; continuing must ask this first instead of dispatching. */
  pendingDecision?: string
  /** Concrete status detail when stop confirmation is still pending or failed/timed out. */
  unconfirmedReason?: string
}

/** Minimal ticket shape needed to compute canonical board placement and human action eligibility. */
export interface BoardTicketLike {
  objectiveId?: string
  objective?: Pick<import("./super-agent-objective.ts").WorkspaceObjective, "state">
  id: string
  status?: SuperTicketStatus
  stage?: SuperTicketStage
  executionState?: SuperTicketExecutionState
  archiveState?: "archiving" | "archived"
  archivedFrom?: SuperTicketArchiveSource
  sessionId?: string
  summary?: string
  deliveries?: readonly SuperTicketDeliveryRecord[]
  pauseState?: SuperTicketPauseState
  legacyOrigin?: SuperTicketLegacyOrigin
}

export interface ResolvedTicketBoardState {
  column: SuperBoardColumn
  stage: SuperTicketStage
  executionState: SuperTicketExecutionState
  isPausedZone: boolean
  archivedFrom?: SuperTicketArchiveSource
  canHumanArchive: boolean
  canHumanRestore: boolean
  canHumanPause: boolean
  canHumanResume: boolean
  canHumanRetryDispatch: boolean
  legacyOrigin?: SuperTicketLegacyOrigin
}

export interface SuperCreateBacklogTicketParams {
  workspaceId: SuperWorkspaceId
  title: string
  scope?: string
  acceptance?: string
  requestId: string
  sourceMessageId?: string
}

export interface SuperUpdateBacklogTicketParams {
  workspaceId: SuperWorkspaceId
  ticketId: string
  title?: string
  scope?: string
  acceptance?: string
  expectedVersion?: number
}

export interface SuperPauseTicketParams {
  workspaceId: SuperWorkspaceId
  ticketId: string
  operationId: string
  expectedVersion?: number
  reason?: string
}

export interface SuperResumeTicketParams {
  workspaceId: SuperWorkspaceId
  ticketId: string
  operationId: string
  expectedVersion?: number
  prompt?: string
  acceptanceUpdate?: string
}

export interface SuperRetryTicketDispatchParams {
  workspaceId: SuperWorkspaceId
  ticketId: string
  operationId: string
  expectedVersion?: number
}

function defaultExecutionStateForStage(stage: SuperTicketStage, status?: SuperTicketStatus): SuperTicketExecutionState {
  if (stage === "backlog" || stage === "completed") return "idle"
  switch (status) {
    case "queued": return "pending_dispatch"
    case "working": return "running"
    case "attention": return "waiting_input"
    case "blocked": return "dispatch_failed"
    case "stopped": return "paused"
    default: return "running"
  }
}

/**
 * Deterministic compatibility rule for legacy archived records missing `archivedFrom`.
 * Never triggers execution or auto-resumes on restore.
 */
export function inferLegacyArchiveSource(ticket: BoardTicketLike): SuperTicketArchiveSource {
  if (ticket.archivedFrom) return ticket.archivedFrom
  if (ticket.stage === "backlog") return "backlog"
  if (ticket.stage === "completed") return "completed"
  if (ticket.stage === "in_progress") return "paused"
  const hasExecutedWork = Boolean(ticket.sessionId || ticket.deliveries?.length)
  if (ticket.status === "stopped") {
    return hasExecutedWork ? "paused" : "backlog"
  }
  if (!hasExecutedWork && (!ticket.status || ticket.status === "review" as SuperTicketStatus)) {
    return "backlog"
  }
  if (!ticket.status || ticket.status === "review" as SuperTicketStatus) {
    return "completed"
  }
  // Legacy ticket archived mid-run from older Session UI: restore safely into Paused zone with 0 dispatches.
  return "paused"
}

/**
 * Single canonical board-state resolver shared by the daemon, Progress board, and Tickets popover.
 * Preserves legacy ticket IDs without blindly mapping all historical `stopped` records to user-paused.
 */
export function resolveTicketBoardState(ticket: BoardTicketLike): ResolvedTicketBoardState {
  let stage: SuperTicketStage
  let executionState: SuperTicketExecutionState
  let legacyOrigin = ticket.legacyOrigin

  if (ticket.objective) {
    const state = ticket.objective.state
    stage = state === "accepted" ? "completed" : "in_progress"
    executionState = state === "accepted" ? "idle" : state === "stopped" ? "paused"
      : state === "blocked" ? "dispatch_failed" : "running"
  } else if (ticket.stage) {
    stage = ticket.stage
    if (ticket.executionState) {
      executionState = ticket.executionState
    } else if (stage === "in_progress" && ticket.pauseState) {
      executionState = ticket.pauseState.state === "paused"
        ? "paused"
        : ticket.pauseState.state === "pausing"
          ? "pausing"
          : "pause_unconfirmed"
    } else {
      executionState = defaultExecutionStateForStage(stage, ticket.status)
    }
  } else if (ticket.status === "queued") {
    stage = "in_progress"
    executionState = "pending_dispatch"
  } else if (ticket.status === "working") {
    stage = "in_progress"
    executionState = "running"
  } else if (ticket.status === "attention") {
    stage = "in_progress"
    executionState = "waiting_input"
  } else if (ticket.status === "blocked") {
    stage = "in_progress"
    executionState = "dispatch_failed"
  } else if (ticket.status === "stopped") {
    if (ticket.pauseState?.state === "paused") {
      stage = "in_progress"
      executionState = "paused"
    } else if (ticket.pauseState?.state === "pausing") {
      stage = "in_progress"
      executionState = "pausing"
    } else if (ticket.pauseState?.state === "unconfirmed") {
      stage = "in_progress"
      executionState = "pause_unconfirmed"
    } else if (legacyOrigin === "confirmed_user_stop") {
      stage = "in_progress"
      executionState = "paused"
    } else if (legacyOrigin === "pre_dispatch_stopped" || (!ticket.sessionId && !ticket.deliveries?.length && !ticket.summary?.trim())) {
      stage = "backlog"
      executionState = "idle"
      legacyOrigin ??= "pre_dispatch_stopped"
    } else {
      // Historical stopped record without verifiable user-pause evidence: keep in main in Progress, not Paused zone.
      stage = "in_progress"
      executionState = "dispatch_failed"
      legacyOrigin ??= "legacy_stopped_unclassified"
    }
  } else {
    const hasCompletedWork = Boolean(ticket.sessionId || ticket.deliveries?.length)
    stage = hasCompletedWork ? "completed" : "backlog"
    executionState = "idle"
  }

  if (ticket.archiveState === "archived" || ticket.archiveState === "archiving") {
    const archivedFrom = inferLegacyArchiveSource(ticket)
    const archivedLegacyOrigin = ticket.legacyOrigin ?? (!ticket.archivedFrom ? "legacy_archived_inferred" : undefined)
    return {
      column: "archived",
      stage,
      executionState,
      isPausedZone: false,
      archivedFrom,
      canHumanArchive: false,
      canHumanRestore: ticket.archiveState === "archived",
      canHumanPause: false,
      canHumanResume: false,
      canHumanRetryDispatch: false,
      ...(archivedLegacyOrigin ? { legacyOrigin: archivedLegacyOrigin } : {}),
    }
  }

  const isPausedZone = stage === "in_progress" && executionState === "paused"
  const canHumanArchive = stage === "backlog" || stage === "completed" || isPausedZone
  const ownsWorker = !ticket.objective && !ticket.objectiveId
  const canHumanPause = ownsWorker && stage === "in_progress" && !isPausedZone && executionState !== "pausing"
  const canHumanResume = ownsWorker && isPausedZone
  const canHumanRetryDispatch = ownsWorker && stage === "in_progress" && executionState === "dispatch_failed"

  return {
    column: stage,
    stage,
    executionState,
    isPausedZone,
    canHumanArchive,
    canHumanRestore: false,
    canHumanPause,
    canHumanResume,
    canHumanRetryDispatch,
    ...(legacyOrigin ? { legacyOrigin } : {}),
  }
}

export function canArchiveTicketFromState(ticket: BoardTicketLike): boolean {
  return resolveTicketBoardState(ticket).canHumanArchive
}

export function canRestoreTicketFromState(ticket: BoardTicketLike): boolean {
  return resolveTicketBoardState(ticket).canHumanRestore
}

function boardObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected an object")
  return value as Record<string, unknown>
}

function boardIdentifier(value: unknown, label = "resource ID"): string {
  if (typeof value !== "string" || !value.trim() || value.length > 256 || /[\x00-\x1f]/u.test(value)) {
    throw new Error(`Invalid ${label}`)
  }
  return value
}

function boardOptionalVersion(value: unknown): number | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error("Invalid expected state version")
  }
  return value
}

function boardOptionalText(value: unknown, label: string, max: number): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "string" || value.length > max) {
    throw new Error(`Invalid ${label}`)
  }
  return value.trim()
}

export function parseSuperCreateBacklogTicket(value: unknown): SuperCreateBacklogTicketParams {
  const obj = boardObject(value)
  const workspaceId = obj.workspaceId === null ? null : boardIdentifier(obj.workspaceId, "workspace ID")
  const title = boardOptionalText(obj.title, "ticket title", 200)
  if (!title) throw new Error("A ticket title of at most 200 characters is required")
  const scope = boardOptionalText(obj.scope, "ticket scope", 6000)
  const acceptance = boardOptionalText(obj.acceptance, "acceptance criteria", 6000)
  const requestId = boardIdentifier(obj.requestId, "request ID")
  const sourceMessageId = obj.sourceMessageId === undefined ? undefined : boardIdentifier(obj.sourceMessageId, "source message ID")
  return {
    workspaceId,
    title,
    ...(scope ? { scope } : {}),
    ...(acceptance ? { acceptance } : {}),
    requestId,
    ...(sourceMessageId ? { sourceMessageId } : {}),
  }
}

export function parseSuperUpdateBacklogTicket(value: unknown): SuperUpdateBacklogTicketParams {
  const obj = boardObject(value)
  const workspaceId = obj.workspaceId === null ? null : boardIdentifier(obj.workspaceId, "workspace ID")
  const ticketId = boardIdentifier(obj.ticketId, "ticket ID")
  const title = obj.title === undefined ? undefined : boardOptionalText(obj.title, "ticket title", 200)
  if (obj.title !== undefined && !title) throw new Error("A ticket title of at most 200 characters is required")
  const scope = obj.scope === undefined ? undefined : boardOptionalText(obj.scope, "ticket scope", 6000)
  const acceptance = obj.acceptance === undefined ? undefined : boardOptionalText(obj.acceptance, "acceptance criteria", 6000)
  const expectedVersion = boardOptionalVersion(obj.expectedVersion)
  if (title === undefined && scope === undefined && acceptance === undefined) {
    throw new Error("Provide at least one field to update")
  }
  return {
    workspaceId,
    ticketId,
    ...(title !== undefined ? { title } : {}),
    ...(scope !== undefined ? { scope } : {}),
    ...(acceptance !== undefined ? { acceptance } : {}),
    ...(expectedVersion !== undefined ? { expectedVersion } : {}),
  }
}

export function parseSuperPauseTicket(value: unknown): SuperPauseTicketParams {
  const obj = boardObject(value)
  const workspaceId = obj.workspaceId === null ? null : boardIdentifier(obj.workspaceId, "workspace ID")
  const ticketId = boardIdentifier(obj.ticketId, "ticket ID")
  const operationId = boardIdentifier(obj.operationId, "operation ID")
  const expectedVersion = boardOptionalVersion(obj.expectedVersion)
  const reason = boardOptionalText(obj.reason, "pause reason", 1000)
  return {
    workspaceId,
    ticketId,
    operationId,
    ...(expectedVersion !== undefined ? { expectedVersion } : {}),
    ...(reason ? { reason } : {}),
  }
}

export function parseSuperResumeTicket(value: unknown): SuperResumeTicketParams {
  const obj = boardObject(value)
  const workspaceId = obj.workspaceId === null ? null : boardIdentifier(obj.workspaceId, "workspace ID")
  const ticketId = boardIdentifier(obj.ticketId, "ticket ID")
  const operationId = boardIdentifier(obj.operationId, "operation ID")
  const expectedVersion = boardOptionalVersion(obj.expectedVersion)
  const prompt = boardOptionalText(obj.prompt, "resume prompt", 100_000)
  const acceptanceUpdate = boardOptionalText(obj.acceptanceUpdate, "acceptance update", 6000)
  return {
    workspaceId,
    ticketId,
    operationId,
    ...(expectedVersion !== undefined ? { expectedVersion } : {}),
    ...(prompt ? { prompt } : {}),
    ...(acceptanceUpdate ? { acceptanceUpdate } : {}),
  }
}

export function parseSuperRetryTicketDispatch(value: unknown): SuperRetryTicketDispatchParams {
  const obj = boardObject(value)
  const workspaceId = obj.workspaceId === null ? null : boardIdentifier(obj.workspaceId, "workspace ID")
  const ticketId = boardIdentifier(obj.ticketId, "ticket ID")
  const operationId = boardIdentifier(obj.operationId, "operation ID")
  const expectedVersion = boardOptionalVersion(obj.expectedVersion)
  return {
    workspaceId,
    ticketId,
    operationId,
    ...(expectedVersion !== undefined ? { expectedVersion } : {}),
  }
}
