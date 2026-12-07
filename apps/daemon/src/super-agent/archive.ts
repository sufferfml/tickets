import type { AgentSessionRecord } from "@deskfleet/protocol/agent"
import { inferLegacyArchiveSource } from "@deskfleet/protocol/super-agent"
import { stopObjective } from "./objective.ts"
import type { SuperSessionArchiveState } from "@deskfleet/protocol/super-agent"
import { withdrawDispatch } from "./stop.ts"
import type { StoredSuperTicket, SuperRoom, SuperUserState } from "./state.ts"

type SessionArchiveStateInput = Pick<AgentSessionRecord, "id" | "archiveState" | "lastEventSeq" | "lifecycle"> & {
  working?: SuperSessionArchiveState["working"]
}

export function mergeSessionArchiveState(
  target: Record<string, SuperSessionArchiveState>,
  session: SessionArchiveStateInput,
): void {
  if (session.lifecycle === "deleting") return
  const working = session.archiveState === "archived" ? false : session.working
  const next: SuperSessionArchiveState = {
    archiveState: session.archiveState,
    lastEventSeq: session.lastEventSeq,
    ...(working !== undefined ? { working } : {}),
  }
  const existing = target[session.id]
  if (!existing) {
    target[session.id] = next
    return
  }
  try {
    const diff = BigInt(session.lastEventSeq) - BigInt(existing.lastEventSeq)
    if (diff < 0n) return
    if (diff === 0n) {
      target[session.id] = {
        archiveState: next.archiveState,
        lastEventSeq: next.lastEventSeq,
        ...(next.working !== undefined ? { working: next.working } : existing.working !== undefined ? { working: existing.working } : {}),
      }
      return
    }
  } catch {
    // Non-numeric sequences fall through to latest write.
  }
  target[session.id] = next
}

type WorkerLifecycle = Pick<AgentSessionRecord, "archiveState" | "context" | "lifecycle"> & { updatedAt?: string }

/** The Worker journal owns bound tickets' archive state, including changes made in the original Session UI. */
export function ticketLifecycle(ticket: StoredSuperTicket, workers: ReadonlyMap<string, WorkerLifecycle>) {
  if (!ticket.sessionId) {
    return {
      archiveState: ticket.archiveState,
      ...(ticket.archiveState && ticket.archivedAt ? { archivedAt: ticket.archivedAt } : {}),
    }
  }
  const worker = workers.get(ticket.sessionId)
  if (!worker || worker.lifecycle === "deleting") {
    return {
      archiveState: "archived" as const,
      ...(ticket.archivedAt ? { archivedAt: ticket.archivedAt } : {}),
    }
  }
  if (worker.archiveState === "active") {
    return { archiveState: undefined, workerContext: worker.context }
  }
  const archivedAt = ticket.archivedAt ?? worker.updatedAt
  return {
    archiveState: worker.archiveState,
    ...(archivedAt ? { archivedAt } : {}),
    workerContext: worker.context,
  }
}

export function roomWithArchives(room: SuperRoom, workers: ReadonlyMap<string, WorkerLifecycle>): SuperRoom {
  const tickets = room.tickets.map(ticket => {
    const next = { ...ticket, ...ticketLifecycle(ticket, workers) }
    if (!next.archiveState) delete next.archivedAt
    else if (!next.archivedFrom) next.archivedFrom = inferLegacyArchiveSource(ticket)
    return next
  })
  const inactive = new Set(tickets.filter(ticket => ticket.archiveState).map(ticket => ticket.id))
  const nextResumeConfirm = room.pendingResumeConfirmation
    ? (() => {
        const remaining = room.pendingResumeConfirmation.ticketIds.filter(id => !inactive.has(id))
        return remaining.length ? { ...room.pendingResumeConfirmation, ticketIds: remaining } : undefined
      })()
    : undefined
  return { ...room, tickets,
    focusTicketId: room.focusTicketId && !inactive.has(room.focusTicketId) ? room.focusTicketId : undefined,
    pendingQuestion: room.pendingQuestion && !inactive.has(room.pendingQuestion.ticketId) ? room.pendingQuestion : undefined,
    pendingResumeConfirmation: nextResumeConfirm,
    recentTicketIds: room.recentTicketIds.filter(id => !inactive.has(id)),
  }
}

/** Archive closes delivery. Any submit already accepted by the Worker can still report its receipt. */
export function leaveArchivedTicket(state: SuperUserState, room: SuperRoom, id: string) {
  const child = room.tickets.find(t => t.id === id)
  const owner = child?.objectiveId && room.tickets.find(t => t.id === child.objectiveId)
  if (owner && owner.objective) stopObjective(room, owner.objective.sourceMessageId, id)
  if (room.focusTicketId === id) delete room.focusTicketId
  if (room.pendingQuestion?.ticketId === id) delete room.pendingQuestion
  if (room.pendingResumeConfirmation) {
    const remaining = room.pendingResumeConfirmation.ticketIds.filter(ticketId => ticketId !== id)
    if (remaining.length) room.pendingResumeConfirmation.ticketIds = remaining
    else delete room.pendingResumeConfirmation
  }
  room.recentTicketIds = room.recentTicketIds.filter(recent => recent !== id)
  for (const intent of state.intents) {
    if (intent.roomId !== room.workspaceId || intent.ticketId !== id || intent.stop) continue
    if (intent.phase === "planned" || intent.phase === "working" && intent.sessionId) withdrawDispatch(state, room, intent)
  }
}
