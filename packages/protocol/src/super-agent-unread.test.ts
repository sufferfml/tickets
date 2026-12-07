import assert from "node:assert/strict"
import test from "node:test"
import {
  applySaReadMarkers,
  computeSaWorkspaceSummary,
  extractSaVisibleMarkers,
  extractTicketUnreadMarkers,
  extractUnreadSaMarkers,
  isSaMarkerRead,
  isSaWorkspaceSummaryUnread,
  mergeSaReadState,
  parseSuperMarkRead,
  type SuperMessage,
  type SuperTicket,
} from "./super-agent.ts"

const makeTicket = (id: string, extra: Partial<SuperTicket> = {}): SuperTicket => ({
  id,
  title: id,
  scope: id,
  summary: "",
  provider: "codex",
  updatedAt: "2026-12-03T00:00:00.000Z",
  ...extra,
})

const makeMessage = (id: string, extra: Partial<SuperMessage> = {}): SuperMessage => ({
  id,
  role: "user",
  text: id,
  createdAt: "2026-12-03T00:00:00.000Z",
  ...extra,
})

test("per-message unread linkage: A result, B question, and OA-only reply extinguish strictly one by one and out of order", () => {
  const ticketA = makeTicket("ticket-a", { title: "事项 A" })
  const ticketB = makeTicket("ticket-b", { title: "事项 B", status: "attention" })
  const messages: SuperMessage[] = [
    makeMessage("u-a", { role: "user", text: "执行 A", state: "assigned", ticketId: ticketA.id }),
    makeMessage("w-a", { role: "worker", workerEvent: "result", text: "A 完成结果", sourceMessageId: "u-a", ticketId: ticketA.id, visibleSeq: 1 }),
    makeMessage("u-b", { role: "user", text: "执行 B", state: "assigned", ticketId: ticketB.id }),
    makeMessage("w-b", { role: "worker", workerEvent: "question", text: "B 需要确认环境", sourceMessageId: "u-b", ticketId: ticketB.id, visibleSeq: 2 }),
    makeMessage("u-oa", { role: "user", text: "顺便问一下", state: "answered" }),
    makeMessage("a-oa", { role: "assistant", text: "仅属 OA 的普通回复", sourceMessageId: "u-oa", visibleSeq: 3 }),
  ]

  // User messages produce zero markers; only A result, B question, and OA reply produce markers.
  const markers = extractSaVisibleMarkers(messages, [ticketA, ticketB])
  assert.deepEqual(markers.map(m => [m.key, m.ticketIds]), [
    ["w-a", ["ticket-a"]],
    ["w-b", ["ticket-b"]],
    ["a-oa", []],
  ])

  // Reading B BEFORE A must NOT mark A or OA-only as read!
  const readBOnly = applySaReadMarkers(markers, undefined, ["w-b"])
  assert.equal(readBOnly.readFloorOrder, 0)
  assert.equal(readBOnly.lastRead, undefined)
  assert.deepEqual(readBOnly.readMarkerKeys, ["w-b"])
  assert.deepEqual(extractUnreadSaMarkers(markers, readBOnly).map(m => m.key), ["w-a", "a-oa"])
  const summaryAfterB = computeSaWorkspaceSummary({
    workspaceId: "ws-1",
    messages,
    tickets: [ticketA, ticketB],
    readFloorOrder: readBOnly.readFloorOrder,
    readMarkerKeys: readBOnly.readMarkerKeys,
    lastRead: readBOnly.lastRead,
  })
  assert.equal(isSaWorkspaceSummaryUnread(summaryAfterB), true)
  assert.deepEqual(summaryAfterB.unreadTicketIds, ["ticket-a"])
  assert.deepEqual(summaryAfterB.unreadMarkerKeys, ["w-a", "a-oa"])

  // Sequential acceptance order: read A -> read B -> read OA-only reply
  const step1 = applySaReadMarkers(markers, undefined, ["w-a"])
  assert.deepEqual([...extractTicketUnreadMarkers(markers, [ticketA, ticketB], step1).keys()], ["ticket-b"])
  assert.deepEqual(extractUnreadSaMarkers(markers, step1).map(m => m.key), ["w-b", "a-oa"])

  const step2 = applySaReadMarkers(markers, step1, ["w-b"])
  assert.deepEqual([...extractTicketUnreadMarkers(markers, [ticketA, ticketB], step2).keys()], [])
  assert.deepEqual(extractUnreadSaMarkers(markers, step2).map(m => m.key), ["a-oa"])

  const step3 = applySaReadMarkers(markers, step2, ["a-oa"])
  assert.deepEqual(extractUnreadSaMarkers(markers, step3), [])
  assert.equal(step3.readFloorOrder, 3)
  assert.equal(step3.lastRead?.messageId, "a-oa")
})

test("two unread markers on the same ticket keep the ticket unread after reading only one", () => {
  const ticketA = makeTicket("ticket-a")
  const messages: SuperMessage[] = [
    makeMessage("w-a1", { role: "worker", workerEvent: "result", text: "结果 1", ticketId: ticketA.id, visibleSeq: 1 }),
    makeMessage("w-a2", { role: "worker", workerEvent: "result", text: "结果 2", ticketId: ticketA.id, visibleSeq: 2 }),
  ]
  const markers = extractSaVisibleMarkers(messages, [ticketA])
  const afterFirst = applySaReadMarkers(markers, undefined, ["w-a1"])
  const byTicket = extractTicketUnreadMarkers(markers, [ticketA], afterFirst)
  assert.deepEqual(byTicket.get("ticket-a")?.map(m => m.key), ["w-a2"])
})

test("legacy lastRead watermark migrates cleanly and CRDT merge combines concurrent device reads", () => {
  const ticketA = makeTicket("ticket-a")
  const ticketB = makeTicket("ticket-b")
  const messages: SuperMessage[] = [
    makeMessage("old-1", { role: "assistant", text: "Old reply", visibleSeq: 1 }),
    makeMessage("new-a", { role: "worker", workerEvent: "result", text: "A done", ticketId: ticketA.id, visibleSeq: 2 }),
    makeMessage("new-b", { role: "worker", workerEvent: "question", text: "B asks", ticketId: ticketB.id, visibleSeq: 3 }),
  ]
  const markers = extractSaVisibleMarkers(messages, [ticketA, ticketB])
  const legacy = { lastRead: { key: "old-1", order: 1, messageId: "old-1" } }
  assert.equal(isSaMarkerRead(markers[0]!, legacy), true)
  assert.equal(isSaMarkerRead(markers[1]!, legacy), false)

  // Device 1 (Mac) reads new-a; Device 2 (iPhone) reads new-b concurrently; merge preserves both and old-1.
  const mac = applySaReadMarkers(markers, legacy, ["new-a"])
  const iphone = applySaReadMarkers(markers, legacy, ["new-b"])
  const merged = mergeSaReadState(mac, iphone)
  assert.deepEqual(extractUnreadSaMarkers(markers, merged), [])
})

test("parseSuperMarkRead accepts per-message markerKeys without requiring legacy watermark fields", () => {
  const parsed = parseSuperMarkRead({ workspaceId: "ws-1", markerKeys: ["w-b", "w-b"] })
  assert.deepEqual(parsed, { workspaceId: "ws-1", markerKeys: ["w-b"] })
  const legacy = parseSuperMarkRead({ workspaceId: null, key: "a-1", order: 1, messageId: "a-1" })
  assert.deepEqual(legacy, { workspaceId: null, key: "a-1", order: 1, messageId: "a-1" })
  assert.throws(() => parseSuperMarkRead({ workspaceId: "ws-1" }))
})
