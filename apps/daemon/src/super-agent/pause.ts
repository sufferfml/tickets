import { createHash, randomUUID } from "node:crypto"
import type { AgentActor, AgentSnapshot } from "@deskfleet/protocol/agent"
import type { SuperPauseTicketParams, SuperTicketExecutionState } from "@deskfleet/protocol/super-agent"
import { assertHumanBoardActor, assertTicketVersion, BoardPolicyError, bumpTicketVersion, classifyTicketWithIntents, requireWorkerControlTicket } from "./board.ts"
import { observeWorkerInputs, withdrawDispatch } from "./stop.ts"
import type { DispatchIntent, StoredSuperTicket, SuperRoom, SuperUserState } from "./state.ts"
import { activeTurn, type SuperWorkers } from "./worker.ts"

function deterministicPauseUuid(...parts: string[]): string {
  const hash = createHash("sha256").update(parts.join("\0")).digest("hex")
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}

export interface TicketPauseRequestResult {
  ticketId: string
  alreadyPaused: boolean
  alreadyRequested?: boolean
  confirmedImmediately: boolean
  intentsToStop: DispatchIntent[]
  sessionId?: string
  executionWorkspaceId?: string
}

/**
 * Mark a ticket as `pausing`, block new dispatches, withdraw all planned intents across ALL messages
 * on this ticket, and return all live intents/session work that must be confirmed stopped.
 */
export function requestTicketPause(
  state: SuperUserState,
  params: SuperPauseTicketParams,
  actor: AgentActor,
): TicketPauseRequestResult {
  assertHumanBoardActor(actor)
  const room = state.rooms.find(item => item.workspaceId === params.workspaceId)
  if (!room) throw new BoardPolicyError("cross_workspace", "Unknown workspace")
  const ticket = requireWorkerControlTicket(room, params.ticketId)
  if (ticket.archiveState) {
    throw new BoardPolicyError("invalid_state", "Archived tickets cannot be paused.")
  }
  const projected = classifyTicketWithIntents(ticket, state.intents)
  if (ticket.pauseState?.operationId === params.operationId && (projected.executionState === "pausing" || projected.executionState === "pause_unconfirmed" || projected.executionState === "paused")) {
    return {
      ticketId: ticket.id,
      alreadyPaused: projected.executionState === "paused",
      alreadyRequested: true,
      confirmedImmediately: projected.executionState === "paused",
      intentsToStop: [],
      sessionId: ticket.sessionId,
      executionWorkspaceId: ticket.executionWorkspaceId,
    }
  }
  if (projected.executionState === "paused") {
    return { ticketId: ticket.id, alreadyPaused: true, confirmedImmediately: true, intentsToStop: [] }
  }
  if (projected.stage !== "in_progress") {
    throw new BoardPolicyError("invalid_state", "Only in-progress tickets can be paused.")
  }
  assertTicketVersion(ticket, params.expectedVersion)

  const nowIso = new Date().toISOString()
  const nowMs = Date.now()
  const pendingDecision = room.pendingQuestion?.ticketId === ticket.id
    ? room.messages.findLast(m => m.role === "assistant" && m.ticketId === ticket.id)?.text
    : ticket.pauseState?.pendingDecision

  ticket.stage = "in_progress"
  ticket.executionState = "pausing"
  ticket.pauseState = {
    state: "pausing",
    requestedAt: nowIso,
    actor: "user",
    operationId: params.operationId,
    ...(params.reason ? { reason: params.reason } : {}),
    ...(pendingDecision ? { pendingDecision } : {}),
  }
  delete ticket.dispatchError
  delete ticket.legacyOrigin

  const ticketIntents = state.intents.filter(intent =>
    intent.roomId === room.workspaceId
    && intent.ticketId === ticket.id
    && intent.operation !== "stop"
    && intent.phase !== "withdrawn"
    && intent.phase !== "failed")

  const intentsToStop: DispatchIntent[] = []
  for (const intent of ticketIntents) {
    if (intent.phase === "planned") {
      intent.stop = {
        state: "stopped",
        requestedAt: nowMs,
        actor,
        withdrawId: randomUUID(),
        cancelId: randomUUID(),
      }
      withdrawDispatch(state, room, intent)
      continue
    }
    if (!intent.stop || intent.stop.state === "unconfirmed") {
      intent.stop = {
        state: "stopping",
        requestedAt: nowMs,
        actor,
        withdrawId: randomUUID(),
        cancelId: randomUUID(),
      }
    }
    intentsToStop.push(intent)
  }

  // If no bound session and no live in-flight intents (e.g. dispatch_failed before session create), confirm immediately.
  if (!ticket.sessionId && !intentsToStop.length) {
    ticket.executionState = "paused"
    ticket.status = "stopped"
    ticket.pauseState = {
      ...ticket.pauseState,
      state: "paused",
      confirmedAt: nowIso,
      sessionResumable: true,
    }
    if (room.pendingQuestion?.ticketId === ticket.id) room.pendingQuestion = undefined
    bumpTicketVersion(ticket, nowIso)
    return { ticketId: ticket.id, alreadyPaused: false, confirmedImmediately: true, intentsToStop: [] }
  }

  bumpTicketVersion(ticket, nowIso)
  return {
    ticketId: ticket.id,
    alreadyPaused: false,
    confirmedImmediately: false,
    intentsToStop,
    sessionId: ticket.sessionId,
    executionWorkspaceId: ticket.executionWorkspaceId,
  }
}

export interface TicketPauseOutcome {
  confirmed: boolean
  stillCancelling?: boolean
  completedInstead?: boolean
  unconfirmedReason?: string
  sessionResumable?: boolean
  snapshot?: AgentSnapshot
}

/**
 * Stop ALL active turns and withdraw ALL pending/queued inputs belonging to this ticket's Worker session.
 * Returns `confirmed: true` ONLY when zero active turns and zero pending inputs remain on the session.
 */
export async function executeTicketPause(params: {
  workers: SuperWorkers
  ticket: StoredSuperTicket
  intents: readonly DispatchIntent[]
  actor: AgentActor
  authorize: (actor: AgentActor) => Promise<AgentActor>
  operationId: string
}): Promise<TicketPauseOutcome> {
  const { workers, ticket, intents, actor, authorize, operationId } = params
  const authorized = await authorize(actor)

  // First check whether any intent created a session whose binding wasn't saved yet.
  let sessionId = ticket.sessionId
  if (!sessionId) {
    for (const intent of intents) {
      if (intent.sessionId) { sessionId = intent.sessionId; break }
      const creation = await workers.journal.command(intent.createId)
      if (creation?.status === "completed" && creation.sessionId) {
        sessionId = creation.sessionId
        break
      }
      if (creation?.status === "accepted" || creation?.status === "uncertain") {
        return { confirmed: false, unconfirmedReason: "Worker session creation is still in progress; stop not yet confirmed." }
      }
    }
  }
  if (!sessionId) {
    return { confirmed: true, sessionResumable: true }
  }

  let snapshot: AgentSnapshot
  try {
    snapshot = await workers.journal.read(sessionId)
  } catch (error) {
    return { confirmed: false, unconfirmedReason: error instanceof Error ? error.message : String(error) }
  }
  if (ticket.executionWorkspaceId && snapshot.session.workspaceId !== ticket.executionWorkspaceId) {
    return { confirmed: false, unconfirmedReason: "Worker session workspace does not match the ticket." }
  }

  // 1. Withdraw EVERY pending input on this ticket's bound Worker session so no queued item can restart execution.
  for (const input of snapshot.inputs) {
    if (input.state !== "pending") continue
    try {
      await workers.handle("_deskfleet/input/withdraw", {
        sessionId,
        inputId: input.id,
        operationId: deterministicPauseUuid("pause-withdraw", operationId, input.id),
      }, authorized)
    } catch {
      // May have started running concurrently; re-read below.
    }
  }

  // Re-read after withdrawals.
  snapshot = await workers.journal.read(sessionId)

  // 2. Cancel every active turn on this ticket's Worker session.
  const liveTurns = snapshot.turns.filter(activeTurn)
  for (const turn of liveTurns) {
    try {
      await workers.handle("_deskfleet/turn/cancel", {
        sessionId,
        turnId: turn.id,
        operationId: deterministicPauseUuid("pause-cancel", operationId, turn.id),
      }, authorized)
    } catch (error) {
      return {
        confirmed: false,
        snapshot,
        unconfirmedReason: error instanceof Error ? error.message : String(error),
      }
    }
  }

  // 3. Re-read and strictly verify zero active turns & zero pending/dispatching inputs remain.
  snapshot = await workers.journal.read(sessionId)
  const stillRunning = snapshot.turns.filter(activeTurn)
  const stillQueued = snapshot.inputs.filter(input => input.state === "pending" || input.state === "dispatching")
  const sessionResumable = snapshot.session.lifecycle === "ready"
    && snapshot.session.archiveState === "active"
    && snapshot.session.capabilities?.resume !== false

  if (stillRunning.length > 0) {
    const allCancelling = stillRunning.every(turn => turn.state === "cancelling")
    if (allCancelling && stillQueued.length === 0) {
      return {
        confirmed: false,
        stillCancelling: true,
        snapshot,
        sessionResumable,
        unconfirmedReason: `Execution turn ${stillRunning[0]!.id} is cancelling; awaiting stop confirmation.`,
      }
    }
    return {
      confirmed: false,
      snapshot,
      sessionResumable,
      unconfirmedReason: `Execution turn ${stillRunning[0]!.id} is still ${stillRunning[0]!.state}; pause not confirmed.`,
    }
  }
  if (stillQueued.length > 0) {
    return {
      confirmed: false,
      snapshot,
      sessionResumable,
      unconfirmedReason: `${stillQueued.length} queued input(s) remain unwithdrawn; pause not confirmed.`,
    }
  }

  // Check if the only active turn completed normally before cancel took effect.
  const latestTurn = snapshot.turns.at(-1)
  const completedBeforeCancel = liveTurns.length > 0 && latestTurn?.state === "completed" && !snapshot.turns.some(t => liveTurns.some(lt => lt.id === t.id) && t.state === "cancelled")
  if (completedBeforeCancel) {
    return { confirmed: false, completedInstead: true, snapshot, sessionResumable }
  }

  return { confirmed: true, snapshot, sessionResumable }
}

/** Apply pause confirmation or unconfirmed status onto the ticket in state. */
export function settleTicketPauseOutcome(
  state: SuperUserState,
  room: SuperRoom,
  ticket: StoredSuperTicket,
  outcome: TicketPauseOutcome,
  at = new Date().toISOString(),
): SuperTicketExecutionState {
  if (outcome.snapshot) {
    observeWorkerInputs(state.intents, outcome.snapshot)
  }
  if (outcome.completedInstead) {
    // Late completion beat the cancel — do NOT force into paused zone; let completion/delivery govern stage.
    delete ticket.pauseState
    if (ticket.executionState === "pausing") {
      ticket.executionState = ticket.stage === "completed" ? "idle" : "running"
    }
    for (const intent of state.intents) {
      if (intent.ticketId === ticket.id && intent.stop?.state === "stopping") {
        intent.stop.state = "finished"
      }
    }
    bumpTicketVersion(ticket, at)
    return ticket.executionState ?? "idle"
  }

  if (outcome.confirmed) {
    ticket.stage = "in_progress"
    ticket.executionState = "paused"
    ticket.status = "stopped"
    ticket.pauseState = {
      ...(ticket.pauseState ?? { requestedAt: at, actor: "user" as const }),
      state: "paused",
      confirmedAt: at,
      actor: "user",
      ...(outcome.sessionResumable !== undefined ? { sessionResumable: outcome.sessionResumable } : {}),
    }
    delete ticket.pauseState.unconfirmedReason
    if (room.pendingQuestion?.ticketId === ticket.id) room.pendingQuestion = undefined
    for (const intent of state.intents) {
      if (intent.ticketId === ticket.id && intent.stop && (intent.stop.state === "stopping" || intent.stop.state === "unconfirmed")) {
        intent.stop.state = "stopped"
      }
    }
    bumpTicketVersion(ticket, at)
    return "paused"
  }

  if (outcome.stillCancelling) {
    ticket.stage = "in_progress"
    ticket.executionState = "pausing"
    ticket.pauseState = {
      ...(ticket.pauseState ?? { requestedAt: at, actor: "user" as const }),
      state: "pausing",
      actor: "user",
      ...(outcome.sessionResumable !== undefined ? { sessionResumable: outcome.sessionResumable } : {}),
    }
    delete ticket.pauseState.unconfirmedReason
    bumpTicketVersion(ticket, at)
    return "pausing"
  }

  // Unconfirmed pause: keep in main in Progress area (NOT paused zone, NOT archivable) with explicit reason!
  ticket.stage = "in_progress"
  ticket.executionState = "pause_unconfirmed"
  ticket.pauseState = {
    ...(ticket.pauseState ?? { requestedAt: at, actor: "user" as const }),
    state: "unconfirmed",
    actor: "user",
    ...(outcome.sessionResumable !== undefined ? { sessionResumable: outcome.sessionResumable } : {}),
    unconfirmedReason: outcome.unconfirmedReason || "Stop confirmation has not arrived yet.",
  }
  for (const intent of state.intents) {
    if (intent.ticketId === ticket.id && intent.stop?.state === "stopping") {
      intent.stop.state = "unconfirmed"
    }
  }
  bumpTicketVersion(ticket, at)
  return "pause_unconfirmed"
}
