import type { SuperMessage, SuperTicket, SuperTicketDeliveryRecord } from "@deskfleet/protocol/super-agent"

/** Match the original delivery even after the ticket is renamed, archived, or reopened. */
export function deliveryForMessage(message: SuperMessage, ticket?: SuperTicket) {
  if (!ticket || ticket.id !== message.ticketId || !ticket.deliveries?.length) return
  if (message.role === "worker" && message.workerEvent === "result" && message.turnId) {
    return ticket.deliveries.find(record => record.turnId === message.turnId
      && (!record.sessionId || record.sessionId === message.sessionId))
  }
  if (message.role === "assistant" && message.sourceMessageId) {
    // Explicit OA delivery receipts share a source with other possible replies.
    // Their persisted round and summary identify the receipt independently of the current title.
    return ticket.deliveries.find(record => !record.turnId && record.sourceMessageId === message.sourceMessageId
      && message.text.endsWith(`」第 ${record.round} 轮已记录交付并转入 Completed：${record.summary}`))
  }
}

export function deliveryText(text: string, record: SuperTicketDeliveryRecord, evidenceLabel: string, checksLabel: string) {
  const sections = [text]
  if (record.summary && !text.includes(record.summary)) sections.push(record.summary)
  const addMissing = (label: string, items: string[]) => {
    const missing = items.filter(item => item.trim() && !text.includes(item))
    if (missing.length) sections.push(`**${label}**\n\n${missing.map(item => `- ${item}`).join("\n")}`)
  }
  addMissing(evidenceLabel, record.evidence)
  addMissing(checksLabel, record.humanChecks)
  return sections.filter(Boolean).join("\n\n")
}
