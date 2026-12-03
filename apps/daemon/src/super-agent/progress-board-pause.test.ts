import assert from "node:assert/strict"
import { test } from "node:test"
import { setTimeout as sleep } from "node:timers/promises"
import type { AgentActor, AgentCommand, AgentEvent, AgentMethod, AgentReceipt, AgentSessionRecord, AgentSnapshot } from "@deskfleet/protocol/agent"
import { resolveTicketBoardState, type SuperSnapshot } from "@deskfleet/protocol/super-agent"
import { routeSuperMessage, type SuperDecisionModel, type SuperRouteContext } from "./router.ts"
import { SuperAgentService } from "./service.ts"
import type { SuperStateStore, SuperUserState } from "./state.ts"
import type { SuperWorkers } from "./worker.ts"

const humanActor: AgentActor = { kind: "user", userId: "user-1", deviceId: "device-1" }
const workspaceId = "ws-login"
const now = () => new Date().toISOString()

class MemoryState implements SuperStateStore {
  data = new Map<string, SuperUserState>()
  get(uid: string) { return structuredClone(this.data.get(uid)) }
  users() { return [...this.data.keys()] }
  async update<T>(uid: string, init: () => SuperUserState, edit: (state: SuperUserState) => T) {
    const next = this.get(uid) || init()
    const result = edit(next)
    this.data.set(uid, next)
    return result
  }
}

async function until(check: () => boolean | Promise<boolean>, label = "condition") {
  for (let i = 0; i < 400; i++) {
    if (await check()) return
    await sleep(5)
  }
  assert.fail(`Timed out waiting for ${label}`)
}

function createPausedCardHarness(modelImpl: SuperDecisionModel) {
  const store = new MemoryState()
  const sessions = new Map<string, AgentSnapshot>()
  const receipts = new Map<string, AgentCommand>()
  const events = new Map<string, AgentEvent[]>()
  const listeners = new Set<(event: AgentEvent) => void>()
  const dispatchCalls: { method: AgentMethod; args: Record<string, unknown> }[] = []

  function emit(sessionId: string, kind: AgentEvent["kind"], payload: AgentEvent["payload"], turnId?: string) {
    const snap = sessions.get(sessionId)!
    const list = events.get(sessionId)!
    const event: AgentEvent = { sessionId, seq: String(list.length + 1), kind, payload, createdAt: now(), turnId }
    list.push(event)
    snap.session.lastEventSeq = event.seq
    snap.session.updatedAt = event.createdAt
    for (const fn of listeners) fn(event)
    return event
  }

  const workers: SuperWorkers = {
    async handle(method, args, actor) {
      const params = args as Record<string, unknown>
      const opId = String(params.operationId ?? "")
      if (method === "_deskfleet/input/submit" || method === "_deskfleet/session/create") {
        dispatchCalls.push({ method, args: params })
      }
      if (method === "_deskfleet/session/create") {
        const sessionId = `session-${opId}`
        const session: AgentSessionRecord = {
          id: sessionId,
          title: String(params.title ?? "Worker"),
          workspaceId: String(params.workspaceId),
          provider: String(params.provider),
          providerSessionId: `provider-${sessionId}`,
          context: "directory",
          lifecycle: "ready",
          archiveState: "active",
          createdAt: now(),
          updatedAt: now(),
          lastEventSeq: "0",
          capabilities: { resume: true, steering: true },
        }
        const snapshot: AgentSnapshot = { session, runs: [], turns: [], inputs: [], permissions: [], elicitations: [] }
        sessions.set(sessionId, snapshot)
        events.set(sessionId, [])
        receipts.set(opId, { id: opId, operationId: opId, method, actor, params, sessionId, status: "completed", result: snapshot, isCanonical: true, receivedAt: now() })
        return structuredClone(snapshot)
      }
      const sessionId = String(params.sessionId)
      const snapshot = sessions.get(sessionId)
      if (!snapshot) throw new Error("Unknown session")
      if (method === "_deskfleet/input/submit") {
        const inputId = `input-${opId}`
        const turnId = `turn-${opId}`
        const input = {
          id: inputId,
          sessionId,
          submissionCommandId: opId,
          author: actor,
          content: params.content as AgentSnapshot["inputs"][number]["content"],
          acceptedSeq: "0",
          state: "delivered" as const,
          requestedDelivery: "backlog" as const,
          actualDelivery: "turn_start" as const,
          turnId,
          createdAt: now(),
        }
        const turn = { id: turnId, sessionId, runGeneration: 1, dispatchCommandId: opId, initialInputId: inputId, state: "running" as const, startedAt: now() }
        snapshot.inputs.push(input)
        snapshot.turns.push(turn)
        const result: AgentReceipt = { operationId: opId, commandId: opId, sessionId, inputId }
        receipts.set(opId, { id: opId, operationId: opId, method, actor, params, sessionId, status: "completed", result, isCanonical: true, receivedAt: now() })
        emit(sessionId, "input", input, turnId)
        emit(sessionId, "turn", turn, turnId)
        return result
      }
      if (method === "_deskfleet/turn/cancel") {
        const turnId = String(params.turnId)
        const turn = snapshot.turns.find(item => item.id === turnId)
        if (turn && (turn.state === "running" || turn.state === "starting" || turn.state === "cancelling")) {
          turn.state = "cancelled"
          turn.endedAt = now()
          emit(sessionId, "turn", { ...turn }, turnId)
        }
        const result: AgentReceipt = { operationId: opId, commandId: opId, sessionId }
        receipts.set(opId, { id: opId, operationId: opId, method, actor, params, sessionId, status: "completed", result, isCanonical: true, receivedAt: now() })
        return result
      }
      if (method === "_deskfleet/session/archive" || method === "_deskfleet/session/restore") {
        const archived = method === "_deskfleet/session/archive"
        snapshot.session.archiveState = archived ? "archived" : "active"
        snapshot.session.updatedAt = now()
        emit(sessionId, "session", { ...snapshot.session })
        const result: AgentReceipt = { operationId: opId, commandId: opId, sessionId }
        receipts.set(opId, { id: opId, operationId: opId, method, actor, params, sessionId, status: "completed", result, isCanonical: true, receivedAt: now() })
        return result
      }
      throw new Error(`Unexpected worker method ${method}`)
    },
    onEvent(fn) {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    journal: {
      async list() { return [...sessions.values()].map(s => structuredClone(s.session)) },
      async read(id) {
        const s = sessions.get(id)
        if (!s) throw new Error("Unknown session")
        return structuredClone(s)
      },
      async commands(id) { return [...receipts.values()].filter(r => r.sessionId === id) },
      async command(id) { return structuredClone(receipts.get(id)) || null },
      async history(id, afterSeq, limit = 100) {
        return structuredClone((events.get(id) || []).filter(e => BigInt(e.seq) > BigInt(afterSeq)).slice(0, limit))
      },
    },
  }

  const service = new SuperAgentService({
    agents: workers,
    store,
    authorize: async actor => actor,
    ensureDefaultWorkspace: async () => workspaceId,
    workspaces: async () => [{ id: workspaceId, name: "Login App", roots: [] }],
    providers: () => [{ id: "codex", name: "Codex" }],
    coordinatorOptions: async () => ({ defaultModel: "gpt-5.4", defaultReasoningEfforts: ["medium"], models: [{ id: "gpt-5.4", name: "GPT-5.4", reasoningEfforts: ["medium"] }] }),
    coordinatorModel: () => modelImpl,
    route: (ctx: SuperRouteContext, opts) => routeSuperMessage(ctx, opts),
  })

  const snap = () => service.handle("_deskfleet/super-agent/snapshot", { workspaceId }, humanActor) as Promise<SuperSnapshot>
  const send = (messageId: string, text: string, opts: { replyTo?: string; quotedTicketId?: string } = {}) =>
    service.handle("_deskfleet/super-agent/send", { workspaceId, messageId, text, ...opts }, humanActor) as Promise<SuperSnapshot>

  async function seedConfirmedPausedCard(ticketTitle = "登录失败空白提示优化") {
    await send("m-start", "把登录失败时的空白提示改成具体错误原因")
    await until(async () => {
      const s = await snap()
      const t = s.tickets[0]
      return Boolean(t?.sessionId && t.stage === "in_progress" && t.executionState === "running")
    }, "initial running ticket")
    const beforePause = (await snap()).tickets[0]!
    await service.handle("_deskfleet/super-agent/pauseTicket", {
      workspaceId,
      ticketId: beforePause.id,
      operationId: "pause-op-1",
      expectedVersion: beforePause.stateVersion,
      reason: "先暂停确认文案",
    }, humanActor)
    await until(async () => {
      const t = (await snap()).tickets.find(item => item.id === beforePause.id)
      return t?.stage === "in_progress" && t.executionState === "paused"
    }, "confirmed paused ticket")
    const paused = (await snap()).tickets.find(item => item.id === beforePause.id)!
    const countAfterSeed = dispatchCalls.length
    return { ticket: paused, countAfterSeed, ticketTitle }
  }

  return { service, snap, send, dispatchCalls, seedConfirmedPausedCard, sessions }
}

/**
 * Step 1 Mandatory Acceptance Suite: Three executable tests on the SAME paused ticket ID.
 * 1) Quote & ask question -> answers directly, 0 dispatches.
 * 2) Explicit continue when conditions are met -> exact 1 dispatch on original ticket & session.
 * 3) Archive confirmed paused card & restore -> returns to Paused zone, 0 dispatches.
 */
test("Paused Card Acceptance 1/2/3 on the same ticket ID: quote-ask (0 dispatches), archive-restore (0 dispatches, stays paused), explicit continue (exact 1 dispatch)", async t => {
  const model: SuperDecisionModel = async packet => {
    const message = String(packet.message ?? "")
    const quote = packet.quote as { ticketId?: string } | undefined
    if (message.includes("空白提示改成具体错误原因")) {
      return {
        reason: "clear execution goal and authorization",
        actions: [{ kind: "create", title: "登录失败空白提示优化", scope: "将登录失败空白提示改为具体错误原因", prompt: message }],
      }
    }
    if (message.includes("上次做到哪了")) {
      return {
        reason: "read-only question on quoted paused card",
        actions: [{ kind: "answer", ticketId: quote?.ticketId, text: "已定位登录错误提示组件，正在等待你确认最终文案，目前处于暂停状态。" }],
      }
    }
    if (message.includes("请继续原事项")) {
      return {
        reason: "user explicitly requested continuing the paused ticket",
        actions: [{ kind: "continue", ticketId: quote!.ticketId!, prompt: "按原计划继续把登录失败空白提示改成具体错误原因", resumeStopped: true }],
      }
    }
    throw new Error(`Unexpected prompt in paused card acceptance test: ${message}`)
  }

  const h = createPausedCardHarness(model)
  await h.service.init()
  t.after(() => h.service.close())

  const { ticket: pausedCard, countAfterSeed } = await h.seedConfirmedPausedCard()
  const sameTicketId = pausedCard.id
  const originalSessionId = pausedCard.sessionId!
  assert.equal(resolveTicketBoardState(pausedCard).isPausedZone, true)

  // --- Case 1: Quote paused card & ask question -> answers directly, 0 dispatches, card stays in Paused zone ---
  await h.send("m-ask-paused", "上次做到哪了？", { quotedTicketId: sameTicketId })
  await until(async () => (await h.snap()).messages.find(m => m.id === "m-ask-paused")?.state === "answered", "quoted question answered")
  const afterAsk = await h.snap()
  const askReply = afterAsk.messages.find(m => m.sourceMessageId === "m-ask-paused" && m.role === "assistant")
  assert.ok(askReply?.text.includes("暂停"), "should answer based on recorded ticket context")
  assert.equal(h.dispatchCalls.length, countAfterSeed, "Case 1 must trigger ZERO dispatches")
  const cardAfterAsk = afterAsk.tickets.find(item => item.id === sameTicketId)!
  assert.equal(resolveTicketBoardState(cardAfterAsk).isPausedZone, true, "Card must remain in Paused zone after quote question")

  // --- Case 3 (run on same paused card before continuing): Archive -> Restore -> returns to Paused zone, 0 dispatches ---
  await h.service.handle("_deskfleet/super-agent/archiveTicket", {
    workspaceId,
    ticketId: sameTicketId,
    sessionId: originalSessionId,
    archived: true,
    operationId: "arch-paused-1",
    expectedVersion: cardAfterAsk.stateVersion,
  }, humanActor)
  const afterArchive = await h.snap()
  const archivedCard = afterArchive.tickets.find(item => item.id === sameTicketId)!
  assert.equal(archivedCard.archiveState, "archived")
  assert.equal(archivedCard.archivedFrom, "paused")
  assert.equal(resolveTicketBoardState(archivedCard).column, "archived")

  await h.service.handle("_deskfleet/super-agent/archiveTicket", {
    workspaceId,
    ticketId: sameTicketId,
    sessionId: originalSessionId,
    archived: false,
    operationId: "restore-paused-1",
    expectedVersion: archivedCard.stateVersion,
  }, humanActor)
  const afterRestore = await h.snap()
  const restoredCard = afterRestore.tickets.find(item => item.id === sameTicketId)!
  assert.equal(restoredCard.archiveState, undefined)
  assert.equal(restoredCard.stage, "in_progress")
  assert.equal(restoredCard.executionState, "paused")
  assert.equal(resolveTicketBoardState(restoredCard).isPausedZone, true, "Restored card must land back in Paused zone")
  assert.equal(h.dispatchCalls.length, countAfterSeed, "Case 3 archive+restore must trigger ZERO dispatches")

  // --- Case 2: Explicit continue on the SAME paused card when conditions are met -> exact 1 dispatch ---
  await h.send("m-continue-paused", "请继续原事项，按原方案改完登录错误提示。", { quotedTicketId: sameTicketId })
  await until(async () => {
    const t = (await h.snap()).tickets.find(item => item.id === sameTicketId)
    return t?.stage === "in_progress" && t.executionState === "running"
  }, "explicitly continued ticket running")
  const afterContinue = await h.snap()
  assert.equal(afterContinue.tickets.length, 1, "Must reuse the original ticket ID without creating a duplicate")
  const continuedCard = afterContinue.tickets.find(item => item.id === sameTicketId)!
  assert.equal(continuedCard.sessionId, originalSessionId, "Resumable Codex session should continue in the original session")
  assert.equal(resolveTicketBoardState(continuedCard).isPausedZone, false, "Card leaves Paused zone only after scheduling succeeds")
  const submitDispatches = h.dispatchCalls.slice(countAfterSeed).filter(c => c.method === "_deskfleet/input/submit")
  const createDispatches = h.dispatchCalls.slice(countAfterSeed).filter(c => c.method === "_deskfleet/session/create")
  assert.equal(submitDispatches.length, 1, "Case 2 must dispatch EXACTLY ONCE")
  assert.equal(createDispatches.length, 0, "Case 2 must not spawn a duplicate Worker session")
})
