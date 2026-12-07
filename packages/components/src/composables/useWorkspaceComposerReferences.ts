import { computed, watch, type Ref } from "vue"
import { resolveFocusedSendAttribution, type SuperFeedbackItem, type SuperMessage, type SuperSnapshot, type SuperTicket } from "@deskfleet/protocol/super-agent"
import type { WorkspaceAgentDraft } from "../stores/workspace-agent-drafts.ts"
import type { WorkspaceRow } from "../services/workspace-message-timeline.ts"
import { attributedTicketsForFeedbackItem, singleAccentSlotFor } from "../services/workspace-agent-helpers.ts"

export const quoteText = (message: SuperMessage) => message.text || message.attachments?.map(item => item.name).join(", ")

export function useWorkspaceComposerReferences({
  draft, focusedTicket, activeTickets, tickets, snapshot, byId, rowById, feedbackById, locatable, unavailable,
}: {
  draft: WorkspaceAgentDraft
  focusedTicket: Readonly<Ref<SuperTicket | undefined>>
  activeTickets: Readonly<Ref<readonly SuperTicket[]>>
  tickets: Readonly<Ref<ReadonlyMap<string, SuperTicket>>>
  snapshot: Readonly<Ref<SuperSnapshot | undefined>>
  byId: Readonly<Ref<ReadonlyMap<string, SuperMessage>>>
  rowById: Readonly<Ref<ReadonlyMap<string, WorkspaceRow>>>
  feedbackById: Readonly<Ref<ReadonlyMap<string, SuperFeedbackItem>>>
  locatable: (id: string) => boolean
  unavailable: () => string
}) {
  const activeFocusedTicket = computed(() => focusedTicket.value && !focusedTicket.value.archiveState ? focusedTicket.value : undefined)
  const activeTicketIds = computed(() => new Set(activeTickets.value.map(ticket => ticket.id)))
  const normalizedAttributionOverride = computed<string | null | undefined>(() => {
    if (!activeFocusedTicket.value) return undefined
    if (draft.attributionOverride === null) return null
    if (typeof draft.attributionOverride === "string" && activeTicketIds.value.has(draft.attributionOverride)) {
      return draft.attributionOverride
    }
    return undefined
  })
  const effectiveSendAttribution = computed(() =>
    resolveFocusedSendAttribution(activeFocusedTicket.value?.id, normalizedAttributionOverride.value),
  )
  function updateAttributionOverride(next: string | null | undefined) {
    if (next === undefined) delete draft.attributionOverride
    else draft.attributionOverride = next
  }

  watch([() => !!snapshot.value, activeTicketIds], ([ready, validIds]) => {
    if (ready && typeof draft.attributionOverride === "string" && !validIds.has(draft.attributionOverride)) {
      delete draft.attributionOverride
    }
  })


  function ticketsForQuotedTarget(id: string): SuperTicket[] {
    const quotedRow = rowById.value.get(id)
    if (quotedRow) return quotedRow.linkedTickets
    const existing = byId.value.get(id)
    if (existing) {
      const rawIds = snapshot.value?.messageTicketLinks && Object.prototype.hasOwnProperty.call(snapshot.value.messageTicketLinks, id)
        ? snapshot.value.messageTicketLinks[id]
        : existing.ticketIds ?? (existing.ticketId ? [existing.ticketId] : undefined)
      if (rawIds?.length) {
        const seen = new Set<string>()
        const list: SuperTicket[] = []
        for (const tid of rawIds) {
          if (seen.has(tid)) continue
          const ticket = tickets.value.get(tid)
          if (!ticket) continue
          seen.add(tid)
          list.push(ticket)
        }
        return list
      }
      return []
    }
    const item = feedbackById.value.get(id)
    if (item) {
      if (item.ticketId) {
        const ticket = tickets.value.get(item.ticketId)
        return ticket ? [ticket] : []
      }
      if ((item.kind === "ack" || item.kind === "milestone") && item.sourceMessageId) {
        const sourceRow = rowById.value.get(item.sourceMessageId)
        return attributedTicketsForFeedbackItem(item, sourceRow?.linkedTickets ?? [], tickets.value)
      }
    }
    return []
  }
  function accentSlotForQuotedTarget(id: string): number | undefined {
    return singleAccentSlotFor(ticketsForQuotedTarget(id))
  }
  const quoted = computed(() => {
    if (!draft.replyTo) return undefined
    const existing = byId.value.get(draft.replyTo)
    if (existing) return existing
    const item = feedbackById.value.get(draft.replyTo)
    return item ? { id: item.itemId, role: "assistant" as const, text: item.text, createdAt: item.createdAt, ticketId: item.ticketId, sourceMessageId: item.sourceMessageId } : undefined
  })
  const quotedTickets = computed(() => draft.replyTo ? ticketsForQuotedTarget(draft.replyTo) : [])
  const quotedAccentSlot = computed(() => draft.replyTo ? accentSlotForQuotedTarget(draft.replyTo) : undefined)
  function replyQuote(id: string): { text: string; locatable: boolean; accentSlot?: number } | undefined {
    const existing = byId.value.get(id)
    if (existing) { const text = quoteText(existing); return text ? { text, locatable: locatable(id), accentSlot: accentSlotForQuotedTarget(id) } : undefined }
    const item = feedbackById.value.get(id)
    if (item) return item.text ? { text: item.text, locatable: locatable(id), accentSlot: accentSlotForQuotedTarget(id) } : undefined
    return { text: unavailable(), locatable: false }
  }
  return { activeFocusedTicket, effectiveSendAttribution, normalizedAttributionOverride, updateAttributionOverride, quoted, quotedTickets, quotedAccentSlot, replyQuote }
}
