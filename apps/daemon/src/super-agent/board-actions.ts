import type { AgentSnapshot } from "@deskfleet/protocol/agent"
import { resolveTicketBoardState } from "@deskfleet/protocol/super-agent"
import { classifyTicketWithIntents } from "./board.ts"
import type { DispatchIntent, StoredSuperTicket, SuperRoom } from "./state.ts"
import type { SuperWorkers } from "./worker.ts"

/** Build on-demand Backlog summary for ONLY the current workspace (no full-board dump). */
export function buildBoardEvidenceBacklog(
  room: SuperRoom,
  intents: readonly DispatchIntent[],
): string {
  const items = room.tickets
    .filter(ticket => !ticket.archiveState)
    .map(ticket => classifyTicketWithIntents(ticket, intents))
    .filter(ticket => resolveTicketBoardState(ticket).column === "backlog")
    .map(ticket => ({
      id: ticket.id,
      title: ticket.title,
      scope: ticket.scope.slice(0, 300),
      ...(ticket.latestAcceptance ? { latestAcceptance: ticket.latestAcceptance.slice(0, 300) } : {}),
      updatedAt: ticket.updatedAt,
      stateVersion: ticket.stateVersion ?? 1,
    }))
  return JSON.stringify({
    workspaceId: room.workspaceId,
    count: items.length,
    backlog: items.slice(0, 50),
  })
}

/** Build detailed single-card evidence for the current workspace. */
export function buildBoardEvidenceTicket(
  _room: SuperRoom,
  ticket: StoredSuperTicket,
  intents: readonly DispatchIntent[],
): string {
  const projected = classifyTicketWithIntents(ticket, intents)
  const resolved = resolveTicketBoardState(projected)
  return JSON.stringify({
    id: projected.id,
    title: projected.title,
    scope: projected.scope,
    ...(projected.readOnly ? { readOnly: true } : {}),
    stage: resolved.stage,
    executionState: resolved.executionState,
    column: resolved.column,
    isPausedZone: resolved.isPausedZone,
    round: projected.round ?? 0,
    latestAcceptance: projected.latestAcceptance,
    deliveries: projected.deliveries?.slice(-5),
    pauseState: projected.pauseState,
    dispatchError: projected.dispatchError,
    summary: projected.summary,
    status: projected.status,
    sessionId: projected.sessionId,
    previousSessionIds: projected.previousSessionIds,
    lastEventSeq: projected.lastEventSeq,
    historySources: projected.historySources,
    referenceTicketId: projected.referenceTicketId,
    stateVersion: projected.stateVersion ?? 1,
  })
}

export interface SessionResumabilityCheck {
  resumable: boolean
  reason?: string
  snapshot?: AgentSnapshot
}

/**
 * Inspect whether a ticket's bound Worker session can continue in place.
 * Never claims process-level breakpoint resume; if the provider/session cannot resume,
 * callers open a replacement session bound to the SAME ticket ID while preserving context.
 */
export async function inspectTicketSessionResumability(
  workers: SuperWorkers,
  ticket: StoredSuperTicket,
): Promise<SessionResumabilityCheck> {
  if (!ticket.sessionId) {
    return { resumable: false, reason: "No prior execution session is bound yet." }
  }
  try {
    const snapshot = await workers.journal.read(ticket.sessionId)
    if (ticket.executionWorkspaceId && snapshot.session.workspaceId !== ticket.executionWorkspaceId) {
      return { resumable: false, reason: "Bound worker session belongs to a different workspace." }
    }
    if (snapshot.session.archiveState !== "active") {
      return { resumable: false, reason: "Bound worker session is archived.", snapshot }
    }
    if (snapshot.session.lifecycle !== "ready") {
      return { resumable: false, reason: snapshot.session.error || `Worker session lifecycle is ${snapshot.session.lifecycle}.`, snapshot }
    }
    if (snapshot.session.capabilities?.resume === false) {
      return { resumable: false, reason: `Provider "${snapshot.session.provider}" does not support resuming this session in place.`, snapshot }
    }
    return { resumable: true, snapshot }
  } catch (error) {
    return {
      resumable: false,
      reason: error instanceof Error ? error.message : String(error),
    }
  }
}

/**
 * Build a continuation prompt when starting a replacement session on the same ticket ID
 * (e.g. non-resumable provider or torn-down session), preserving goal, acceptance, and history.
 */
export function buildReplacementSessionPrompt(ticket: StoredSuperTicket, userPrompt: string, reason?: string): string {
  const latestDelivery = ticket.deliveries?.at(-1)
  const priorSessions = [
    ...(ticket.previousSessionIds ?? []),
    ...(ticket.sessionId ? [ticket.sessionId] : []),
  ]
  const uniquePriorSessions = [...new Set(priorSessions)]
  return [
    `Continuing existing ticket "${ticket.title}" (ID: ${ticket.id}) in a new execution session because the previous session could not be resumed in place${reason ? ` (${reason})` : ""}.`,
    `Note: Execution resumes from recorded ticket context and repository state, not an in-place process checkpoint.`,
    `Ticket scope:\n${ticket.scope}`,
    ticket.latestAcceptance ? `Current acceptance criteria:\n${ticket.latestAcceptance}` : undefined,
    ticket.summary ? `Latest recorded progress summary:\n${ticket.summary}` : undefined,
    latestDelivery ? `Last recorded delivery (Round ${latestDelivery.round}):\n${latestDelivery.summary}` : undefined,
    uniquePriorSessions.length ? `Previous session IDs on this ticket: ${uniquePriorSessions.join(", ")}` : undefined,
    `User instruction:\n${userPrompt}`,
  ].filter(Boolean).join("\n\n")
}

/** Check whether a paused card has an unresolved decision that must be answered before dispatching. */
export function pendingDecisionQuestionForResume(
  ticket: StoredSuperTicket,
  providedDecisionOrPrompt?: string,
): string | undefined {
  const pending = ticket.pauseState?.pendingDecision?.trim()
  if (!pending) return undefined
  const provided = providedDecisionOrPrompt?.trim()
  if (provided) return undefined
  return `「${ticket.title}」在暂停前仍有待确认事项，请先答复后再继续执行：\n${pending}`
}

/** Format a clear human-readable clarification when the router blocks implicit resume of stopped/paused cards. */
export function buildStoppedResumeClarifyReply(room: SuperRoom, ticketIds: readonly string[]): {
  text: string
  options: string[]
  ticketId?: string
} {
  const titles = ticketIds
    .map(id => room.tickets.find(item => item.id === id)?.title)
    .filter((title): title is string => Boolean(title))
  if (titles.length > 1) {
    const label = titles.map(t => `「${t}」`).join("、")
    return {
      text: `${label}目前处于暂停/已停止状态。为避免误派工，请确认是否继续执行这些原事项，还是仅查看说明？`,
      options: ["确认继续执行原事项", "仅查看说明，暂不继续"],
    }
  }
  const singleTitle = titles[0] ?? "该事项"
  return {
    text: `「${singleTitle}」目前处于暂停/已停止状态。引用或提问不会自动继续执行；如需继续原事项，请回复确认或点击「继续执行」。`,
    options: [`继续执行「${singleTitle}」`, "暂不继续，仅查看当前状态"],
    ticketId: ticketIds[0],
  }
}
