import { resolveTicketBoardState, type SuperTicket, type SuperTicketExecutionState } from "@deskfleet/protocol/super-agent"

const NEEDS_HUMAN: ReadonlySet<SuperTicketExecutionState> = new Set(["waiting_input", "dispatch_failed", "pause_unconfirmed"])

/** An in Progress card the human has to answer, retry, or confirm before it can move on. */
export function ticketNeedsHuman(ticket: SuperTicket): boolean {
  const resolved = resolveTicketBoardState(ticket)
  return resolved.column === "in_progress" && (resolved.isPausedZone
    ? Boolean(ticket.pauseState?.pendingDecision)
    : NEEDS_HUMAN.has(resolved.executionState))
}
