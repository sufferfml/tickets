import assert from "node:assert/strict"
import { test } from "node:test"
import { setTimeout as sleep } from "node:timers/promises"
import type { AgentActor, AgentCommand, AgentEvent, AgentMethod, AgentReceipt, AgentSessionRecord, AgentSnapshot } from "@deskfleet/protocol/agent"
import { resolveTicketBoardState, type SuperSnapshot } from "@deskfleet/protocol/super-agent"
import { hasExplicitResumeIntent, routeSuperMessage, type SuperDecisionModel, type SuperRouteContext } from "./router.ts"
import { SuperAgentService } from "./service.ts"
import type { SuperStateStore, SuperUserState } from "./state.ts"
import type { SuperWorkers } from "./worker.ts"

const humanActor: AgentActor = { kind: "user", userId: "user-1", deviceId: "device-1" }
const agentActor: AgentActor = { kind: "agent", sessionId: "worker-session-1" } as unknown as AgentActor
const wsMain = "ws-main"
const wsOther = "ws-other"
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

interface HarnessOptions {
  enableProgressBoard?: boolean
  sessionCapabilities?: { resume?: boolean; steering?: boolean }
}

function createBoardHarness(modelImpl: SuperDecisionModel, options: HarnessOptions = {}) {
  const store = new MemoryState()
  const sessions = new Map<string, AgentSnapshot>()
  const receipts = new Map<string, AgentCommand>()
  const events = new Map<string, AgentEvent[]>()
  const listeners = new Set<(event: AgentEvent) => void>()
  const calls: { method: AgentMethod; args: Record<string, unknown> }[] = []
  let failNextSubmit: "reject" | "lost_receipt" | "lost_receipt_silent" | undefined
  let rejectNextCancel = false
  let leaveTurnRunningOnCancel = false
  let currentModel = modelImpl
  let sessionSeq = 0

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

  let transitionGuards: Parameters<NonNullable<SuperWorkers["setTransitionGuards"]>>[0]

  const workers: SuperWorkers = {
    setTransitionGuards(guards) {
      transitionGuards = guards
    },
    async handle(method, args, actor) {
      const params = args as Record<string, unknown>
      const opId = String(params.operationId ?? "")
      calls.push({ method, args: structuredClone(params) })
      if (method === "_deskfleet/session/create") {
        const existing = receipts.get(opId)
        if (existing?.status === "completed" && existing.sessionId) {
          return structuredClone(sessions.get(existing.sessionId)!)
        }
        const sessionId = `session-${++sessionSeq}`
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
          capabilities: {
            resume: options.sessionCapabilities?.resume ?? true,
            steering: options.sessionCapabilities?.steering ?? true,
          },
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
        if (failNextSubmit === "reject") {
          failNextSubmit = undefined
          receipts.set(opId, { id: opId, operationId: opId, method, actor, params, sessionId, status: "failed", error: "Simulated worker capacity error", isCanonical: true, receivedAt: now() })
          throw new Error("Simulated worker capacity error")
        }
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
        if (failNextSubmit === "lost_receipt_silent") {
          failNextSubmit = undefined
          receipts.set(opId, { id: opId, operationId: opId, method, actor, params, sessionId, status: "uncertain", result, isCanonical: true, receivedAt: now() })
          throw new Error("Simulated RPC reply lost before journal confirmation")
        }
        receipts.set(opId, { id: opId, operationId: opId, method, actor, params, sessionId, status: "completed", result, isCanonical: true, receivedAt: now() })
        emit(sessionId, "input", input, turnId)
        emit(sessionId, "turn", turn, turnId)
        if (failNextSubmit === "lost_receipt") {
          failNextSubmit = undefined
          throw new Error("Simulated RPC reply lost after journal commit")
        }
        return result
      }
      if (method === "_deskfleet/input/withdraw") {
        assert.match(opId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u, "withdraw operationId must be a valid lowercase UUID for AgentSessions")
        const input = snapshot.inputs.find(i => i.id === params.inputId)
        if (input && input.state === "pending") input.state = "withdrawn"
        return { operationId: opId, commandId: opId, sessionId }
      }
      if (method === "_deskfleet/turn/cancel") {
        assert.match(opId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u, "cancel operationId must be a valid lowercase UUID for AgentSessions")
        if (rejectNextCancel) {
          rejectNextCancel = false
          throw new Error("Cancel RPC timed out on worker")
        }
        const turnId = String(params.turnId)
        const turn = snapshot.turns.find(item => item.id === turnId)
        if (turn && !leaveTurnRunningOnCancel && (turn.state === "running" || turn.state === "starting" || turn.state === "cancelling")) {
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
        if (archived) {
          const allowed = transitionGuards?.canArchive?.(sessionId, { actor, automatic: false, snapshot: structuredClone(snapshot) })
          if (allowed === false) throw new Error("This session cannot be archived in its current state.")
        } else if (snapshot.session.archiveState !== "active") {
          transitionGuards?.canRestore?.(sessionId, { actor, snapshot: structuredClone(snapshot) })
        }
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

  function createService(overrideEnable?: boolean) {
    return new SuperAgentService({
      agents: workers,
      store,
      authorize: async actor => actor,
      ensureDefaultWorkspace: async () => wsMain,
      workspaces: async () => [
        { id: wsMain, name: "Main App", roots: [] },
        { id: wsOther, name: "Other App", roots: [] },
      ],
      providers: () => [{ id: "codex", name: "Codex" }],
      coordinatorOptions: async () => ({ defaultModel: "gpt-5.4", defaultReasoningEfforts: ["medium"], models: [{ id: "gpt-5.4", name: "GPT-5.4", reasoningEfforts: ["medium"] }] }),
      coordinatorModel: () => (packet, signal, images, opts) => currentModel(packet, signal, images, opts),
      route: (ctx: SuperRouteContext, opts) => routeSuperMessage(ctx, opts),
      enableProgressBoard: overrideEnable ?? options.enableProgressBoard ?? true,
    })
  }

  function completeLatestTurn(sessionId: string, finalText: string, turnIdOverride?: string) {
    const snap = sessions.get(sessionId)!
    const turn = turnIdOverride ? snap.turns.find(t => t.id === turnIdOverride)! : snap.turns.at(-1)!
    emit(sessionId, "acp", {
      sessionId: snap.session.providerSessionId!,
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: finalText } },
    }, turn.id)
    turn.state = "completed"
    turn.endedAt = now()
    emit(sessionId, "turn", { ...turn }, turn.id)
  }

  return {
    store,
    sessions,
    receipts,
    calls,
    emit,
    workers,
    createService,
    completeLatestTurn,
    setModel: (fn: SuperDecisionModel) => { currentModel = fn },
    setFailNextSubmit: (mode: "reject" | "lost_receipt" | "lost_receipt_silent" | undefined) => { failNextSubmit = mode },
    setRejectNextCancel: (v: boolean) => { rejectNextCancel = v },
    setLeaveTurnRunningOnCancel: (v: boolean) => { leaveTurnRunningOnCancel = v },
    checkAutoCleanupAllowed(sessionId: string) {
      const snapshot = sessions.get(sessionId)
      if (!snapshot) return true
      return transitionGuards?.canArchive?.(sessionId, { automatic: true, snapshot: structuredClone(snapshot) }) !== false
    },
  }
}

test("Full lifecycle on ONE ticket ID: Backlog -> clarify -> on-demand Backlog claim -> Worker exit non-completion -> Deliver -> Completed Q&A -> Rework -> Stale round fence -> Pause -> Archive -> Restore -> Missing-decision resume -> Resume -> Restart persistence", async t => {
  const seenPackets: Record<string, unknown>[] = []
  let backlogEvidenceReads = 0
  const h = createBoardHarness(async packet => {
    seenPackets.push(structuredClone(packet))
    const message = String(packet.message ?? "")
    const quote = packet.quote as { ticketId?: string } | undefined
    const evidence = (packet.evidence as { request: { kind: string }; result: string }[]) ?? []

    if (message.includes("记下登录体验优化")) {
      return {
        reason: "user only asked to record an idea in Backlog",
        actions: [{ kind: "record_backlog", title: "登录体验优化", scope: "优化登录流程与错误提示" }],
      }
    }
    if (message === "开始做吧") {
      return {
        reason: "missing concrete scope/acceptance",
        actions: [{ kind: "clarify", ticketId: quote?.ticketId, text: "希望先解决登录时的哪个具体问题？" }],
      }
    }
    if (message.includes("空白提示改成具体错误原因")) {
      const backlogEv = evidence.find(e => e.request.kind === "backlog")
      if (!backlogEv) {
        backlogEvidenceReads++
        return { reason: "check current workspace Backlog candidates on demand", actions: [{ kind: "evidence", request: { kind: "backlog" } }] }
      }
      const parsed = JSON.parse(backlogEv.result) as { backlog: { id: string; title: string }[] }
      assert.equal(parsed.backlog.length, 1, "on-demand Backlog read must return ONLY current workspace Backlog")
      return {
        reason: "unique Backlog match claimed keeping original title",
        actions: [{
          kind: "claim",
          ticketId: parsed.backlog[0]!.id,
          prompt: "将登录失败时的空白提示改为具体错误原因",
          acceptanceUpdate: "登录失败时展示具体错误文案，不出现空白提示",
        }],
      }
    }
    if (message.includes("如何验证")) {
      return {
        reason: "Q&A on Completed card does not move card",
        actions: [{ kind: "answer", ticketId: quote?.ticketId, text: "输入错误密码后界面应展示后端返回的具体原因。" }],
      }
    }
    if (message.includes("窄窗口仍看不到提示")) {
      return {
        reason: "explicit rework on Completed card opens new round preserving old delivery",
        actions: [{
          kind: "continue",
          ticketId: quote!.ticketId!,
          prompt: "修复窄窗口下错误提示被截断的问题",
          acceptanceUpdate: "宽窗口和 360px 窄窗口均完整展示错误原因",
          rework: true,
        }],
      }
    }
    throw new Error(`Unexpected prompt: ${message}`)
  })

  let service = h.createService()
  await service.init()
  t.after(() => service.close())

  const snap = () => service.handle("_deskfleet/super-agent/snapshot", { workspaceId: wsMain }, humanActor) as Promise<SuperSnapshot>
  const send = (messageId: string, text: string, opts: { quotedTicketId?: string; replyTo?: string } = {}) =>
    service.handle("_deskfleet/super-agent/send", { workspaceId: wsMain, messageId, text, ...opts }, humanActor) as Promise<SuperSnapshot>

  // 0. Verify grayscale capability flag is advertised.
  assert.equal((await snap()).supportsProgressBoard, true)

  // 1. Record idea -> Backlog card only, 0 dispatches.
  await send("m1", "建张卡，记下登录体验优化")
  await until(async () => (await snap()).messages.find(m => m.id === "m1")?.state === "answered", "m1 answered")
  const afterIdea = await snap()
  assert.equal(afterIdea.tickets.length, 1)
  const sameId = afterIdea.tickets[0]!.id
  assert.equal(afterIdea.tickets[0]!.stage, "backlog")
  assert.equal(afterIdea.tickets[0]!.executionState, "idle")
  assert.equal(h.calls.length, 0, "recording idea must NOT dispatch any Worker")
  // Verify NO default full-board `directory` injection when Progress Board mode is enabled!
  assert.equal("directory" in seenPackets[0]!, false, "must NOT inject full-board directory by default")

  // 2. Quote Backlog card with insufficient info -> clarify only, stays in Backlog, 0 dispatches.
  await send("m2", "开始做吧", { quotedTicketId: sameId })
  await until(async () => (await snap()).messages.find(m => m.id === "m2")?.state === "answered", "m2 clarified")
  assert.equal((await snap()).tickets[0]!.stage, "backlog")
  assert.equal(h.calls.length, 0, "clarification must NOT dispatch")

  // 3. Clear goal without specifying card -> on-demand Backlog read -> claims original card & title!
  await send("m3", "把登录失败时的空白提示改成具体错误原因")
  await until(async () => (await snap()).tickets[0]?.executionState === "running", "round 1 running")
  assert.equal(backlogEvidenceReads, 1, "must read Backlog on demand")
  const round1Snap = await snap()
  assert.equal(round1Snap.tickets.length, 1, "must claim original card, not create a duplicate")
  const tRound1 = round1Snap.tickets[0]!
  assert.equal(tRound1.id, sameId)
  assert.equal(tRound1.title, "登录体验优化", "must preserve original Backlog title")
  assert.equal(tRound1.round, 1)
  const sessionId = tRound1.sessionId!
  const round1TurnId = h.sessions.get(sessionId)!.turns[0]!.id
  const round1InputId = h.sessions.get(sessionId)!.inputs[0]!.id

  // 4. Single Worker process stop event (`run: stopped`) does NOT move card to Completed!
  h.emit(sessionId, "run", { generation: 1, sessionId, state: "stopped", startedAt: now(), endedAt: now() })
  await sleep(30)
  assert.equal((await snap()).tickets[0]!.stage, "in_progress", "single Worker run exit must NOT complete ticket")

  // 5. Complete Round 1 with structured summary, evidence & humanChecks -> transitions to Completed.
  h.completeLatestTurn(sessionId, [
    "已将登录失败空白提示替换为服务端返回的具体错误文案。",
    "证据：",
    "- 更新 LoginForm.vue 错误展示逻辑并通过单元测试",
    "待人检查：",
    "- 输入错误密码验证提示文案是否清晰可见",
  ].join("\n"))
  await until(async () => (await snap()).tickets[0]?.stage === "completed", "round 1 completed")
  const completedSnap = await snap()
  const tCompleted = completedSnap.tickets[0]!
  assert.equal(tCompleted.deliveries?.length, 1)
  assert.equal(tCompleted.deliveries![0]!.round, 1)
  assert.ok(tCompleted.deliveries![0]!.evidence.length >= 1)
  assert.ok(tCompleted.deliveries![0]!.humanChecks.length >= 1)
  const dispatchesAtCompleted = h.calls.filter(c => c.method === "_deskfleet/input/submit").length

  // 6. Q&A on Completed card -> card stays Completed, 0 dispatches.
  await send("m4", "如何验证？", { quotedTicketId: sameId })
  await until(async () => (await snap()).messages.find(m => m.id === "m4")?.state === "answered", "m4 answered")
  assert.equal((await snap()).tickets[0]!.stage, "completed")
  assert.equal(h.calls.filter(c => c.method === "_deskfleet/input/submit").length, dispatchesAtCompleted)

  // 7. Explicit rework on Completed card -> Round 2 on SAME ID, preserves Round 1 delivery, updates acceptance.
  await send("m5", "窄窗口仍看不到提示，请继续改", { quotedTicketId: sameId })
  await until(async () => {
    const t = (await snap()).tickets[0]
    return t?.stage === "in_progress" && t.executionState === "running" && t.round === 2
  }, "round 2 running")
  const tRound2 = (await snap()).tickets[0]!
  assert.equal(tRound2.id, sameId)
  assert.equal(tRound2.deliveries?.length, 1, "Round 1 delivery must be preserved during Round 2 rework")
  assert.match(tRound2.latestAcceptance!, /360px/)

  // 8. Stale late completion event from Round 1 MUST NOT close Round 2!
  const staleTurn = { id: "stale-turn-r1", sessionId, runGeneration: 1, dispatchCommandId: "cmd-r1", initialInputId: round1InputId, state: "completed" as const, startedAt: now(), endedAt: now() }
  h.sessions.get(sessionId)!.turns.push(staleTurn)
  h.emit(sessionId, "acp", {
    sessionId: h.sessions.get(sessionId)!.session.providerSessionId!,
    update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "旧轮迟到结果" } },
  }, staleTurn.id)
  h.emit(sessionId, "turn", staleTurn, staleTurn.id)
  await sleep(40)
  const afterStale = (await snap()).tickets[0]!
  assert.equal(afterStale.stage, "in_progress", "stale Round 1 event must NOT close Round 2")
  assert.equal(afterStale.round, 2)
  assert.equal(afterStale.deliveries?.length, 1)
  void round1TurnId

  // 9. Pause ticket -> confirms paused -> enters Paused zone.
  await service.handle("_deskfleet/super-agent/pauseTicket", {
    workspaceId: wsMain,
    ticketId: sameId,
    operationId: "pause-r2",
    expectedVersion: afterStale.stateVersion,
  }, humanActor)
  await until(async () => (await snap()).tickets[0]?.executionState === "paused", "round 2 paused")

  // 10. Archive confirmed paused card -> Restore -> returns to Paused zone with 0 dispatches!
  const pausedBeforeArchive = (await snap()).tickets[0]!
  const submitsBeforeArchive = h.calls.filter(c => c.method === "_deskfleet/input/submit").length
  await service.handle("_deskfleet/super-agent/archiveTicket", {
    workspaceId: wsMain, ticketId: sameId, sessionId, archived: true, operationId: "arch-1", expectedVersion: pausedBeforeArchive.stateVersion,
  }, humanActor)
  const archivedCard = (await snap()).tickets[0]!
  assert.equal(archivedCard.archiveState, "archived")
  assert.equal(archivedCard.archivedFrom, "paused")

  await service.handle("_deskfleet/super-agent/archiveTicket", {
    workspaceId: wsMain, ticketId: sameId, sessionId, archived: false, operationId: "rest-1", expectedVersion: archivedCard.stateVersion,
  }, humanActor)
  const restoredCard = (await snap()).tickets[0]!
  assert.equal(restoredCard.archiveState, undefined)
  assert.equal(resolveTicketBoardState(restoredCard).isPausedZone, true)
  assert.equal(h.calls.filter(c => c.method === "_deskfleet/input/submit").length, submitsBeforeArchive, "restore must trigger ZERO dispatches")

  // 11. Resume with missing decision (`pendingDecision`) -> asks decision first, stays in Paused zone, 0 dispatches!
  await h.store.update("user-1", () => assert.fail(), state => {
    const t = state.rooms.find(r => r.workspaceId === wsMain)!.tickets.find(item => item.id === sameId)!
    t.pauseState = { ...(t.pauseState ?? { state: "paused", requestedAt: now(), actor: "user" }), state: "paused", pendingDecision: "窄窗口提示改为底部 toast 还是内联折行？" }
  })
  await service.handle("_deskfleet/super-agent/resumeTicket", {
    workspaceId: wsMain, ticketId: sameId, operationId: "resume-missing-decision",
  }, humanActor)
  const afterMissingDecision = await snap()
  assert.equal(resolveTicketBoardState(afterMissingDecision.tickets[0]!).isPausedZone, true, "must remain in Paused zone when decision is missing")
  assert.ok(afterMissingDecision.messages.some(m => m.role === "assistant" && m.text.includes("底部 toast")))
  assert.equal(h.calls.filter(c => c.method === "_deskfleet/input/submit").length, submitsBeforeArchive, "missing decision must trigger ZERO dispatches")

  // 12. Resume with explicit decision -> schedules cleanly on SAME ticket & session, leaves Paused zone!
  await service.handle("_deskfleet/super-agent/resumeTicket", {
    workspaceId: wsMain, ticketId: sameId, operationId: "resume-ok", prompt: "改为内联折行展示",
  }, humanActor)
  // Duplicate resume with same operationId must be idempotent (0 extra dispatches)!
  await service.handle("_deskfleet/super-agent/resumeTicket", {
    workspaceId: wsMain, ticketId: sameId, operationId: "resume-ok", prompt: "改为内联折行展示",
  }, humanActor)
  await until(async () => (await snap()).tickets[0]?.executionState === "running", "resumed running")
  assert.equal(h.calls.filter(c => c.method === "_deskfleet/input/submit").length, submitsBeforeArchive + 1, "idempotent resume must dispatch exactly once")
  assert.equal(h.calls.filter(c => c.method === "_deskfleet/session/create").length, 1, "must reuse single Worker session")

  // 13. Daemon restart / client reconnect -> preserves exact ticket state, 0 duplicate sessions, no rollback!
  await service.close()
  service = h.createService()
  await service.init()
  const afterRestart = await snap()
  assert.equal(afterRestart.tickets.length, 1)
  assert.equal(afterRestart.tickets[0]!.id, sameId)
  assert.equal(afterRestart.tickets[0]!.round, 3)
  assert.equal(afterRestart.tickets[0]!.deliveries?.length, 1)
  assert.equal(afterRestart.tickets[0]!.executionState, "running")
  assert.equal(h.calls.filter(c => c.method === "_deskfleet/session/create").length, 1)
})

test("Permissions, concurrency version conflicts, cross-workspace guards, unconfirmed pause, dispatch failure + lost receipt reconciliation, non-resumable session replacement, and grayscale switch", async t => {
  const h = createBoardHarness(async packet => {
    const message = String(packet.message ?? "")
    return {
      reason: "dispatch task",
      actions: [{ kind: "create", title: "支付回调修复", scope: "修复支付回调超时", prompt: message }],
    }
  })
  const service = h.createService()
  await service.init()
  t.after(() => service.close())

  const snap = (wid = wsMain) => service.handle("_deskfleet/super-agent/snapshot", { workspaceId: wid }, humanActor) as Promise<SuperSnapshot>

  // 1. Backlog idempotency + cross-workspace + non-human actor denial + optimistic lock conflict.
  await assert.rejects(
    service.handle("_deskfleet/super-agent/createBacklogTicket", { workspaceId: wsMain, requestId: "req-1", title: "想法A" }, agentActor),
    /verified user|human/i,
  )
  await service.handle("_deskfleet/super-agent/createBacklogTicket", { workspaceId: wsMain, requestId: "req-1", title: "想法A", scope: "初步想法" }, humanActor)
  await service.handle("_deskfleet/super-agent/createBacklogTicket", { workspaceId: wsMain, requestId: "req-1", title: "想法A", scope: "初步想法" }, humanActor)
  assert.equal((await snap()).tickets.length, 1, "duplicate Backlog requestId must not create duplicate card")
  const ideaA = (await snap()).tickets[0]!

  // Cross-workspace update/archive denied.
  await assert.rejects(
    service.handle("_deskfleet/super-agent/updateBacklogTicket", { workspaceId: wsOther, ticketId: ideaA.id, title: "篡改" }, humanActor),
    /Unknown ticket/,
  )
  // Stale expectedVersion conflict denied.
  await assert.rejects(
    service.handle("_deskfleet/super-agent/updateBacklogTicket", { workspaceId: wsMain, ticketId: ideaA.id, title: "更新", expectedVersion: 999 }, humanActor),
    /version conflict/i,
  )

  // 2. Dispatch failure stays on original card with dispatchError -> retry succeeds safely!
  h.setFailNextSubmit("reject")
  await service.handle("_deskfleet/super-agent/send", { workspaceId: wsMain, messageId: "m-fail", text: "修复支付回调超时" }, humanActor)
  await until(async () => (await snap()).tickets.some(item => item.executionState === "dispatch_failed"), "dispatch_failed")
  const failedCard = (await snap()).tickets.find(item => item.title === "支付回调修复")!
  assert.match(failedCard.dispatchError!, /Simulated worker capacity error/)
  // Cannot archive dispatch_failed card directly without pausing first!
  await assert.rejects(
    service.handle("_deskfleet/super-agent/archiveTicket", { workspaceId: wsMain, ticketId: failedCard.id, sessionId: failedCard.sessionId ?? null, archived: true, operationId: "arch-fail-card" }, humanActor),
    /Pause the ticket/i,
  )
  // Retry dispatch with LOST RECEIPT: journal commits delivery, RPC throws -> retry reconciles WITHOUT spawning a 2nd session!
  h.setFailNextSubmit("lost_receipt")
  await service.handle("_deskfleet/super-agent/retryTicketDispatch", { workspaceId: wsMain, ticketId: failedCard.id, operationId: "retry-1", expectedVersion: failedCard.stateVersion }, humanActor)
  await until(async () => {
    const t = (await snap()).tickets.find(item => item.id === failedCard.id)
    return t?.executionState === "running"
  }, "lost receipt reconciled into running")
  assert.equal(h.calls.filter(c => c.method === "_deskfleet/session/create").length, 1, "lost receipt must NOT spawn duplicate Worker session")

  // 3. Unconfirmed pause: Worker cancel fails -> card moves to pause_unconfirmed (NOT Paused zone), archive REJECTED!
  const runningCard = (await snap()).tickets.find(item => item.id === failedCard.id)!
  h.setRejectNextCancel(true)
  await service.handle("_deskfleet/super-agent/pauseTicket", { workspaceId: wsMain, ticketId: runningCard.id, operationId: "pause-unconf-1" }, humanActor)
  await until(async () => (await snap()).tickets.find(item => item.id === runningCard.id)?.executionState === "pause_unconfirmed", "pause_unconfirmed")
  const unconfCard = (await snap()).tickets.find(item => item.id === runningCard.id)!
  assert.equal(resolveTicketBoardState(unconfCard).isPausedZone, false, "unconfirmed pause must NOT enter Paused zone")
  assert.match(unconfCard.pauseState!.unconfirmedReason!, /timed out/i)
  await assert.rejects(
    service.handle("_deskfleet/super-agent/archiveTicket", { workspaceId: wsMain, ticketId: unconfCard.id, sessionId: unconfCard.sessionId!, archived: true, operationId: "arch-unconf" }, humanActor),
    /Pause|confirmation/i,
  )

  // Retry pause -> succeeds -> enters Paused zone.
  await service.handle("_deskfleet/super-agent/pauseTicket", { workspaceId: wsMain, ticketId: unconfCard.id, operationId: "pause-conf-2" }, humanActor)
  await until(async () => (await snap()).tickets.find(item => item.id === runningCard.id)?.executionState === "paused", "pause confirmed")

  // 4. Failed resume keeps card in Paused zone on ORIGINAL card with failure reason (no new ticket!).
  const pausedCard = (await snap()).tickets.find(item => item.id === runningCard.id)!
  h.setFailNextSubmit("reject")
  await service.handle("_deskfleet/super-agent/resumeTicket", { workspaceId: wsMain, ticketId: pausedCard.id, operationId: "resume-fail-1", prompt: "继续修复" }, humanActor)
  await until(async () => Boolean((await snap()).tickets.find(item => item.id === pausedCard.id)?.dispatchError), "failed resume recorded")
  const stillPaused = (await snap()).tickets.find(item => item.id === pausedCard.id)!
  assert.equal(resolveTicketBoardState(stillPaused).isPausedZone, true, "failed resume MUST keep card in Paused zone")
  assert.match(stillPaused.dispatchError!, /Simulated worker capacity error/)
  assert.equal((await snap()).tickets.length, 2, "failed resume must NOT create a duplicate ticket")

  // 5. Grayscale switch OFF: hides supportsProgressBoard while keeping ticket records intact!
  const disabledService = h.createService(false)
  await disabledService.init()
  t.after(() => disabledService.close())
  const disabledSnap = await disabledService.handle("_deskfleet/super-agent/snapshot", { workspaceId: wsMain }, humanActor) as SuperSnapshot
  assert.equal(disabledSnap.supportsProgressBoard, false)
  assert.equal(disabledSnap.tickets.length, 2)
})

test("Non-resumable provider opens replacement session on the SAME ticket ID preserving goal, acceptance, and previousSessionIds", async t => {
  const h = createBoardHarness(async packet => ({
    reason: "start task",
    actions: [{ kind: "create", title: "重构日志管线", scope: "重构日志输出格式", prompt: String(packet.message) }],
  }), { sessionCapabilities: { resume: false, steering: false } })
  const service = h.createService()
  await service.init()
  t.after(() => service.close())

  const snap = () => service.handle("_deskfleet/super-agent/snapshot", { workspaceId: wsMain }, humanActor) as Promise<SuperSnapshot>
  await service.handle("_deskfleet/super-agent/send", { workspaceId: wsMain, messageId: "m-nr-1", text: "重构日志输出格式" }, humanActor)
  await until(async () => (await snap()).tickets[0]?.executionState === "running", "running")
  const ticket = (await snap()).tickets[0]!
  const oldSessionId = ticket.sessionId!

  await service.handle("_deskfleet/super-agent/pauseTicket", { workspaceId: wsMain, ticketId: ticket.id, operationId: "pause-nr" }, humanActor)
  await until(async () => (await snap()).tickets[0]?.executionState === "paused", "paused")

  await service.handle("_deskfleet/super-agent/resumeTicket", { workspaceId: wsMain, ticketId: ticket.id, operationId: "resume-nr", prompt: "继续完成日志重构" }, humanActor)
  await until(async () => {
    const cur = (await snap()).tickets[0]
    return cur?.executionState === "running" && cur.sessionId !== oldSessionId
  }, "replacement session running on same ticket")
  const replaced = (await snap()).tickets[0]!
  assert.equal(replaced.id, ticket.id, "must keep the exact same ticket ID")
  assert.notEqual(replaced.sessionId, oldSessionId)
  assert.deepEqual(replaced.previousSessionIds, [oldSessionId])
  const lastSubmit = h.calls.findLast(c => c.method === "_deskfleet/input/submit")!
  const submittedText = JSON.stringify(lastSubmit.args.content)
  assert.match(submittedText, /重构日志输出格式/, "replacement prompt must carry preserved scope")
  assert.match(submittedText, /not an in-place process checkpoint/i, "must not promise process breakpoint resume")
})

test("Session 145 regressions: multi-clause resume phrasing, multi-ticket confirmation ('确认。'), stopped-resume clarify (no switchHint), and stop/steer on paused card", async t => {
  // 1. Multi-clause Session 145 phrases pass hasExplicitResumeIntent while bare/negated phrases remain false.
  assert.equal(hasExplicitResumeIntent("被不小心停止了。两个执行会话都发送「继续」。"), true)
  assert.equal(hasExplicitResumeIntent("这两个任务刚才被我取消了。可以让它继续进行了。"), true)
  assert.equal(hasExplicitResumeIntent("请继续原事项"), true)
  assert.equal(hasExplicitResumeIntent("继续"), false)
  assert.equal(hasExplicitResumeIntent("不要继续原事项"), false)
  assert.equal(hasExplicitResumeIntent("刚才暂停了，先不要继续"), false)

  let step = 0
  const h = createBoardHarness(async packet => {
    step++
    const message = String(packet.message ?? "")
    const tickets = (packet.cards as { id: string; title: string }[]) ?? []
    if (message.startsWith("启动两项")) {
      return {
        reason: "start two tasks",
        actions: [
          { kind: "create", title: "会话103任务", scope: "任务103", prompt: "执行103" },
          { kind: "create", title: "会话102任务", scope: "任务102", prompt: "执行102" },
        ],
      }
    }
    if (message === "刚才怎么停了？") {
      // Simulate model wrongly trying to continue a paused card -> router blocks -> service emits clean clarify + pendingResumeConfirmation (NO failed state / NO switchHint!).
      const targetId = (packet.quote as { ticketId?: string })?.ticketId!
      return { reason: "wrongly continue", actions: [{ kind: "continue", ticketId: targetId, prompt: message, resumeStopped: true }] }
    }
    if (message === "请确认恢复两项") {
      const ids = h.store.get("user-1")!.rooms.find(r => r.workspaceId === wsMain)!.tickets.map(item => item.id)
      return {
        reason: "ask confirmation for two paused tickets",
        actions: [{ kind: "clarify", text: "确认继续执行这两个已暂停的事项吗？", options: ["确认继续", "取消"], resumeTicketIds: ids }],
      }
    }
    if (message === "确认。") {
      const ids = (packet.pendingResumeConfirmation as { ticketIds: string[] } | undefined)?.ticketIds ?? []
      assert.equal(ids.length, 2, "pendingResumeConfirmation must carry BOTH paused ticket IDs")
      return {
        reason: "user confirmed both paused tickets",
        actions: ids.map(id => ({ kind: "continue" as const, ticketId: id, prompt: "继续执行", resumeStopped: true })),
      }
    }
    if (message === "停掉已经暂停的卡") {
      return {
        reason: "stop already paused card",
        actions: [{ kind: "stop", ticketId: (packet.quote as { ticketId?: string })?.ticketId ?? tickets[0]!.id, prompt: "停止" }],
      }
    }
    throw new Error(`Unexpected step ${step}: ${message}`)
  })

  const service = h.createService()
  await service.init()
  t.after(() => service.close())

  const snap = () => service.handle("_deskfleet/super-agent/snapshot", { workspaceId: wsMain }, humanActor) as Promise<SuperSnapshot>
  const send = (messageId: string, text: string, opts: { quotedTicketId?: string } = {}) =>
    service.handle("_deskfleet/super-agent/send", { workspaceId: wsMain, messageId, text, ...opts }, humanActor) as Promise<SuperSnapshot>

  // Seed two running cards and pause both.
  await send("m-two", "启动两项并行任务")
  await until(async () => (await snap()).tickets.filter(item => item.executionState === "running").length === 2, "two running")
  const [t1, t2] = (await snap()).tickets
  await service.handle("_deskfleet/super-agent/pauseTicket", { workspaceId: wsMain, ticketId: t1!.id, operationId: "p1" }, humanActor)
  await service.handle("_deskfleet/super-agent/pauseTicket", { workspaceId: wsMain, ticketId: t2!.id, operationId: "p2" }, humanActor)
  await until(async () => (await snap()).tickets.filter(item => item.executionState === "paused").length === 2, "two paused")

  // Calling stop on an already paused card answers cleanly instead of throwing "no active turn".
  await send("m-stop-paused", "停掉已经暂停的卡", { quotedTicketId: t1!.id })
  await until(async () => (await snap()).messages.find(m => m.id === "m-stop-paused")?.state === "answered", "stop paused answered cleanly")
  assert.ok((await snap()).messages.some(m => m.sourceMessageId === "m-stop-paused" && m.text.includes("已处于暂停状态")))

  // Blocked implicit resume turns into clean clarify (`state: "answered"`, NO `retryable`, NO `switchHint`, 0 dispatches)!
  const submitsBefore = h.calls.filter(c => c.method === "_deskfleet/input/submit").length
  await send("m-why-stopped", "刚才怎么停了？", { quotedTicketId: t1!.id })
  await until(async () => (await snap()).messages.find(m => m.id === "m-why-stopped")?.state === "answered", "blocked resume converted to clarify")
  const whyMsg = (await snap()).messages.find(m => m.id === "m-why-stopped")!
  assert.equal(whyMsg.retryable, undefined)
  assert.equal(h.calls.filter(c => c.method === "_deskfleet/input/submit").length, submitsBefore)

  // Multi-ticket confirmation ("确认。") resumes BOTH paused tickets (Session 145 c58533fc fix)!
  await send("m-ask-two", "请确认恢复两项")
  await until(async () => (await snap()).messages.find(m => m.id === "m-ask-two")?.state === "answered", "clarified two")
  await send("m-confirm-two", "确认。")
  await until(async () => (await snap()).tickets.filter(item => item.executionState === "running").length === 2, "both resumed by 确认。")
  assert.equal(h.calls.filter(c => c.method === "_deskfleet/input/submit").length, submitsBefore + 2)
})

test("Round 0 review regressions: silent-turn gate, legacy version bump, OA stop/claim/deliver guards, idempotent replays, pendingDecision resume, native archive guard, pause restart recovery, and grayscale-OFF RPC gating", async t => {
  // 1) Grayscale OFF blocks all 5 board RPCs and OA board actions/evidence.
  {
    const hOff = createBoardHarness(async packet => {
      const msg = String(packet.message ?? "")
      if (msg === "记个想法") return { reason: "try backlog", actions: [{ kind: "record_backlog", title: "X", scope: "Y" }] }
      return { reason: "direct", actions: [{ kind: "answer", text: "ok" }] }
    }, { enableProgressBoard: false })
    const sOff = hOff.createService()
    await sOff.init()
    t.after(() => sOff.close())
    const snapOff = await sOff.handle("_deskfleet/super-agent/snapshot", { workspaceId: wsMain }, humanActor) as SuperSnapshot
    assert.equal(snapOff.supportsProgressBoard, false)
    await assert.rejects(() => sOff.handle("_deskfleet/super-agent/createBacklogTicket", { workspaceId: wsMain, requestId: "off-1", title: "X" }, humanActor), /disabled/i)
    await assert.rejects(() => sOff.handle("_deskfleet/super-agent/updateBacklogTicket", { workspaceId: wsMain, ticketId: "t1", title: "X" }, humanActor), /disabled/i)
    await assert.rejects(() => sOff.handle("_deskfleet/super-agent/pauseTicket", { workspaceId: wsMain, ticketId: "t1", operationId: "p1" }, humanActor), /disabled/i)
    await assert.rejects(() => sOff.handle("_deskfleet/super-agent/resumeTicket", { workspaceId: wsMain, ticketId: "t1", operationId: "r1" }, humanActor), /disabled/i)
    await assert.rejects(() => sOff.handle("_deskfleet/super-agent/retryTicketDispatch", { workspaceId: wsMain, ticketId: "t1", operationId: "rt1" }, humanActor), /disabled/i)
    await sOff.handle("_deskfleet/super-agent/send", { workspaceId: wsMain, messageId: "m-off-backlog", text: "记个想法" }, humanActor)
    await until(async () => (await sOff.handle("_deskfleet/super-agent/snapshot", { workspaceId: wsMain }, humanActor) as SuperSnapshot).messages.find(m => m.id === "m-off-backlog")?.state === "failed", "record_backlog rejected when disabled")
  }

  // 2) Core board harness for C1, C2, #1, #2, #3, #4, #6, #7, #9, #10, #11.
  const h = createBoardHarness(async packet => {
    const msg = String(packet.message ?? "")
    const quote = packet.quote as { ticketId?: string } | undefined
    if (msg === "开始任务A") {
      return { reason: "create A", actions: [{ kind: "create", title: "任务A", scope: "完成任务A", prompt: "执行任务A" }] }
    }
    if (msg === "暂停任务A") {
      return { reason: "stop A", actions: [{ kind: "stop", ticketId: quote!.ticketId!, prompt: "暂停" }] }
    }
    if (msg === "误用claim认领暂停卡") {
      return { reason: "wrong claim", actions: [{ kind: "claim", ticketId: quote!.ticketId!, prompt: "继续" }] }
    }
    if (msg === "误用deliver结束暂停卡") {
      return { reason: "wrong deliver", actions: [{ kind: "deliver", ticketId: quote!.ticketId!, summary: "完成", evidence: ["ok"], humanChecks: [] }] }
    }
    if (msg === "选择方案 B（SQLite 队列）") {
      const targetId = (packet.pendingResumeConfirmation as { ticketIds: string[] } | undefined)?.ticketIds[0] ?? quote?.ticketId!
      return {
        reason: "user answered pending decision, resume original paused ticket",
        actions: [{ kind: "continue", ticketId: targetId, prompt: msg, resumeStopped: true }],
      }
    }
    return { reason: "answer", actions: [{ kind: "answer", text: "ok" }] }
  })
  const service = h.createService()
  await service.init()
  t.after(() => service.close())

  const snap = () => service.handle("_deskfleet/super-agent/snapshot", { workspaceId: wsMain }, humanActor) as Promise<SuperSnapshot>
  const send = (messageId: string, text: string, opts: { quotedTicketId?: string } = {}) =>
    service.handle("_deskfleet/super-agent/send", { workspaceId: wsMain, messageId, text, ...opts }, humanActor) as Promise<SuperSnapshot>

  // Codex C2: legacy ticket missing stateVersion must bump 1 -> 2 on first edit and reject stale expectedVersion: 1.
  await h.store.update("user-1", () => ({ rooms: [], intents: [] }), state => {
    state.rooms.push({
      workspaceId: wsMain,
      provider: "codex",
      messages: [],
      tickets: [{
        id: "legacy-v0",
        title: "旧版待办卡",
        scope: "缺少版本号",
        summary: "",
        provider: "codex",
        stage: "backlog",
        executionState: "idle",
        round: 0,
        updatedAt: now(),
      }],
      recentTicketIds: [],
    })
  })
  const afterLegacyEdit = await service.handle("_deskfleet/super-agent/updateBacklogTicket", {
    workspaceId: wsMain, ticketId: "legacy-v0", title: "旧版待办卡（已更新）", expectedVersion: 1,
  }, humanActor) as SuperSnapshot
  assert.equal(afterLegacyEdit.tickets.find(item => item.id === "legacy-v0")?.stateVersion, 2)
  await assert.rejects(() => service.handle("_deskfleet/super-agent/updateBacklogTicket", {
    workspaceId: wsMain, ticketId: "legacy-v0", title: "过期的并发覆盖", expectedVersion: 1,
  }, humanActor), /changed|conflict|version/i)

  // Start Task A -> running.
  await send("m-start-a", "开始任务A")
  await until(async () => (await snap()).tickets.find(item => item.title === "任务A")?.executionState === "running", "task A running")
  const ticketA = (await snap()).tickets.find(item => item.title === "任务A")!
  const sessionA = ticketA.sessionId!

  // #3: Automatic WorktreeCleanup MUST NOT auto-archive active SA ticket, and direct native archive is blocked.
  assert.equal(h.checkAutoCleanupAllowed(sessionA), false, "WorktreeCleanup must skip active SA sessions")
  await assert.rejects(() => h.workers.handle("_deskfleet/session/archive", { sessionId: sessionA, operationId: "direct-arch-active" }, humanActor), /pause|backlog|completed|archive/i)

  // #2: Replayed restore on an already active running ticket MUST be a no-op (must NOT clobber to paused!).
  const verBeforeNoopRestore = ticketA.stateVersion
  await service.handle("_deskfleet/super-agent/archiveTicket", {
    workspaceId: wsMain, ticketId: ticketA.id, sessionId: sessionA, archived: false, operationId: "noop-restore-active",
  }, humanActor)
  const afterNoopRestore = (await snap()).tickets.find(item => item.id === ticketA.id)!
  assert.equal(afterNoopRestore.executionState, "running")
  assert.equal(afterNoopRestore.stateVersion, verBeforeNoopRestore)

  // Codex C1: Silent completed turn (zero ACP output text) MUST NOT mark ticket Completed, and MUST NOT leave status="working"!
  const snapA = h.sessions.get(sessionA)!
  const silentTurn = snapA.turns.at(-1)!
  silentTurn.state = "completed"
  silentTurn.endedAt = now()
  h.emit(sessionA, "turn", { ...silentTurn }, silentTurn.id)
  await until(async () => (await snap()).tickets.find(item => item.id === ticketA.id)?.executionState === "waiting_input", "silent turn stays in_progress/waiting_input")
  const afterSilent = (await snap()).tickets.find(item => item.id === ticketA.id)!
  assert.equal(afterSilent.stage, "in_progress")
  assert.equal(afterSilent.status, "attention")
  assert.equal(afterSilent.deliveries?.length ?? 0, 0)
  assert.equal((await service.drain.status()).activeItems.some(i => i.ticketId === ticketA.id), false, "waiting_input must not wedge drain")

  // Re-activate a running turn so we can test #4 (OA stop on actively running ticket -> confirmed Paused zone).
  const runningTurn2 = { id: "turn-run-2", sessionId: sessionA, runGeneration: 1, dispatchCommandId: "cmd-2", initialInputId: h.store.get("user-1")!.intents.find(i => i.ticketId === ticketA.id)!.inputId!, state: "running" as const, startedAt: now() }
  snapA.turns.push(runningTurn2)
  h.emit(sessionA, "turn", { ...runningTurn2 }, runningTurn2.id)
  await until(async () => (await snap()).tickets.find(item => item.id === ticketA.id)?.executionState === "running", "running again")

  // #4: OA stop on an actively running ticket MUST pause cleanly into confirmed Paused zone (NOT dispatch_failed!).
  await send("m-oa-stop", "暂停任务A", { quotedTicketId: ticketA.id })
  await until(async () => (await snap()).tickets.find(item => item.id === ticketA.id)?.executionState === "paused", "OA stop moved active ticket to confirmed paused zone")
  const pausedA = (await snap()).tickets.find(item => item.id === ticketA.id)!
  assert.equal(pausedA.legacyOrigin, undefined)
  assert.equal(pausedA.canRetryDispatch, undefined)

  // #1 & #10: OA claim on Paused card blocked into clarify (0 dispatches); OA deliver on Paused card rejected.
  const submitsPaused = h.calls.filter(c => c.method === "_deskfleet/input/submit").length
  await send("m-bad-claim", "误用claim认领暂停卡", { quotedTicketId: ticketA.id })
  await until(async () => (await snap()).messages.find(m => m.id === "m-bad-claim")?.state === "answered", "claim on paused card blocked cleanly")
  assert.equal(h.calls.filter(c => c.method === "_deskfleet/input/submit").length, submitsPaused)

  await send("m-bad-deliver", "误用deliver结束暂停卡", { quotedTicketId: ticketA.id })
  await until(async () => (await snap()).messages.find(m => m.id === "m-bad-deliver")?.state === "failed", "deliver on paused card rejected")

  // #9: Paused card with pendingDecision -> resumeTicket asks question -> user replies with decision in OA -> resumes without deadlock!
  await h.store.update("user-1", () => ({ rooms: [], intents: [] }), state => {
    const tLive = state.rooms.find(r => r.workspaceId === wsMain)!.tickets.find(item => item.id === ticketA.id)!
    tLive.pauseState = { ...tLive.pauseState!, pendingDecision: "请选择缓存队列方案（方案 A / 方案 B）" }
  })
  await service.handle("_deskfleet/super-agent/resumeTicket", {
    workspaceId: wsMain, ticketId: ticketA.id, operationId: "res-dec-1",
  }, humanActor)
  // Replay with same operationId must NOT duplicate the question message!
  const msgCountAfterAsk = (await snap()).messages.length
  await service.handle("_deskfleet/super-agent/resumeTicket", {
    workspaceId: wsMain, ticketId: ticketA.id, operationId: "res-dec-1",
  }, humanActor)
  assert.equal((await snap()).messages.length, msgCountAfterAsk, "replayed missing-decision resume must not duplicate question")
  assert.equal(h.calls.filter(c => c.method === "_deskfleet/input/submit").length, submitsPaused)

  // Now user answers the pending decision directly in OA (no explicit "继续" keyword needed because awaitingDecision=true!).
  await send("m-answer-decision", "选择方案 B（SQLite 队列）", { quotedTicketId: ticketA.id })
  await until(async () => (await snap()).tickets.find(item => item.id === ticketA.id)?.executionState === "running", "answering pendingDecision resumed paused ticket cleanly")
  assert.equal(h.calls.filter(c => c.method === "_deskfleet/input/submit").length, submitsPaused + 1)

  // #7: Lost receipt on resumeTicket reconciles via journal without spawning a duplicate dispatch!
  await service.handle("_deskfleet/super-agent/pauseTicket", { workspaceId: wsMain, ticketId: ticketA.id, operationId: "p-before-lost" }, humanActor)
  await until(async () => (await snap()).tickets.find(item => item.id === ticketA.id)?.executionState === "paused", "paused before lost receipt test")
  const submitsBeforeLostResume = h.calls.filter(c => c.method === "_deskfleet/input/submit").length
  h.setFailNextSubmit("lost_receipt_silent")
  await service.handle("_deskfleet/super-agent/resumeTicket", { workspaceId: wsMain, ticketId: ticketA.id, operationId: "res-lost-1" }, humanActor)
  await until(() => h.store.get("user-1")?.intents.some(i => i.dispatchRequestId === "res-lost-1" && i.phase === "uncertain") === true, "resume hit lost_receipt")
  // While still unconfirmed, a second resumeTicket MUST reject instead of double-dispatching!
  await assert.rejects(() => service.handle("_deskfleet/super-agent/resumeTicket", { workspaceId: wsMain, ticketId: ticketA.id, operationId: "res-lost-blocked" }, humanActor), /unconfirmed/i)
  assert.equal(h.calls.filter(c => c.method === "_deskfleet/input/submit").length, submitsBeforeLostResume + 1, "unconfirmed resume must NOT double-dispatch")
  // Once the journal receipt settles to completed, calling resumeTicket with a NEW operationId reconciles it (0 duplicate submits!).
  const lostIntent = h.store.get("user-1")!.intents.find(i => i.dispatchRequestId === "res-lost-1")!
  const lostReceipt = h.receipts.get(lostIntent.submitId)!
  lostReceipt.status = "completed"
  await service.handle("_deskfleet/super-agent/resumeTicket", { workspaceId: wsMain, ticketId: ticketA.id, operationId: "res-lost-2" }, humanActor)
  await until(async () => (await snap()).tickets.find(item => item.id === ticketA.id)?.executionState === "running", "reconciled lost resume receipt")
  assert.equal(h.calls.filter(c => c.method === "_deskfleet/input/submit").length, submitsBeforeLostResume + 1, "reconciled resume must NOT double-dispatch")

  // #2 & #3: Native archive/restore on confirmed paused card + idempotent archiveTicket replay.
  await service.handle("_deskfleet/super-agent/pauseTicket", { workspaceId: wsMain, ticketId: ticketA.id, operationId: "p-before-native" }, humanActor)
  await until(async () => (await snap()).tickets.find(item => item.id === ticketA.id)?.executionState === "paused", "paused for native archive")
  await h.workers.handle("_deskfleet/session/archive", { sessionId: sessionA, operationId: "native-arch-paused" }, humanActor)
  await until(async () => (await snap()).tickets.find(item => item.id === ticketA.id)?.archiveState === "archived", "archived via native path")
  const archVer = (await snap()).tickets.find(item => item.id === ticketA.id)!.stateVersion
  await service.handle("_deskfleet/super-agent/archiveTicket", {
    workspaceId: wsMain, ticketId: ticketA.id, sessionId: sessionA, archived: true, operationId: "noop-rearchive",
  }, humanActor)
  assert.equal((await snap()).tickets.find(item => item.id === ticketA.id)!.stateVersion, archVer, "replayed archive must not bump stateVersion")
  const submitsBeforeNativeRestore = h.calls.filter(c => c.method === "_deskfleet/input/submit").length
  await h.workers.handle("_deskfleet/session/restore", { sessionId: sessionA, operationId: "native-restore-paused" }, humanActor)
  await until(async () => {
    const cur = (await snap()).tickets.find(item => item.id === ticketA.id)!
    return !cur.archiveState && cur.executionState === "paused"
  }, "native restore returned to paused zone")
  assert.equal(h.calls.filter(c => c.method === "_deskfleet/input/submit").length, submitsBeforeNativeRestore, "native restore dispatches 0 work")

  // #11: Daemon restart while stuck in executionState="pausing" automatically resumes and confirms pause.
  await h.store.update("user-1", () => ({ rooms: [], intents: [] }), state => {
    const tLive = state.rooms.find(r => r.workspaceId === wsMain)!.tickets.find(item => item.id === ticketA.id)!
    tLive.executionState = "pausing"
    tLive.pauseState = { state: "pausing", requestedAt: now(), actor: "user", operationId: "restart-pause-op" }
  })
  await service.close()
  const restarted = h.createService()
  await restarted.init()
  t.after(() => restarted.close())
  await until(async () => {
    const s = await restarted.handle("_deskfleet/super-agent/snapshot", { workspaceId: wsMain }, humanActor) as SuperSnapshot
    return s.tickets.find(item => item.id === ticketA.id)?.executionState === "paused"
  }, "daemon restart resumed pending pause confirmation")
})

test("Round 1 review regressions: multi-paragraph incomplete delivery stays in_progress, archiving retry enforces human actor, already-bound lost-receipt recovery rewinds seq to project completed turn, and stale failed intents never leak canRetryDispatch", async t => {
  const h = createBoardHarness(async packet => {
    const msg = String(packet.message ?? "")
    if (msg === "开始事项R1") {
      return { reason: "create R1", actions: [{ kind: "create", title: "事项R1", scope: "完成R1并验证", prompt: "执行R1" }] }
    }
    return { reason: "answer", actions: [{ kind: "answer", text: "ok" }] }
  })
  const service = h.createService()
  await service.init()
  t.after(() => service.close())

  const snap = () => service.handle("_deskfleet/super-agent/snapshot", { workspaceId: wsMain }, humanActor) as Promise<SuperSnapshot>

  // 1. Start ticket R1.
  await service.handle("_deskfleet/super-agent/send", { workspaceId: wsMain, messageId: "m-r1-start", text: "开始事项R1" }, humanActor)
  await until(async () => (await snap()).tickets[0]?.executionState === "running", "R1 running")
  const ticketR1 = (await snap()).tickets[0]!
  const sessionR1 = ticketR1.sessionId!

  // Codex R1-B1: Multi-paragraph recap (>3 lines) ending with an unresolved decision question MUST NOT complete!
  h.completeLatestTurn(sessionR1, [
    "已完成前期代码排查：",
    "- 检查了队列持久化和重试逻辑",
    "- 梳理了两套可选并发方案",
    "- 尚未完成最终实现，请确认我们采用方案 A 还是方案 B？",
  ].join("\n"))
  await until(async () => (await snap()).tickets[0]?.executionState === "waiting_input", "multi-paragraph unresolved reply stays in_progress/waiting_input")
  const afterIncomplete = (await snap()).tickets[0]!
  assert.equal(afterIncomplete.stage, "in_progress")
  assert.equal(afterIncomplete.deliveries?.length ?? 0, 0)

  // Pause R1 cleanly (strict UUID operationId validated inside harness!).
  await service.handle("_deskfleet/super-agent/pauseTicket", { workspaceId: wsMain, ticketId: ticketR1.id, operationId: "p-r1-1" }, humanActor)
  await until(async () => (await snap()).tickets[0]?.executionState === "paused", "R1 paused")

  // Codex R1-B2: Non-human system actor calling native _deskfleet/session/archive while session is "archiving" MUST be rejected!
  const sessionRec = h.sessions.get(sessionR1)!
  sessionRec.session.archiveState = "archiving"
  await assert.rejects(
    () => h.workers.handle("_deskfleet/session/archive", { sessionId: sessionR1, operationId: "sys-retry-arch" }, { kind: "system" }),
    /human/i,
  )
  sessionRec.session.archiveState = "active"

  // Subagent R1-B3: Already-bound session hits lost_receipt on resumeTicket, Worker finishes & completes delivery while intent is uncertain (and ticket.lastEventSeq advances past turn!), then recovery MUST rewind lastEventSeq and complete the ticket!
  h.setFailNextSubmit("lost_receipt_silent")
  await service.handle("_deskfleet/super-agent/resumeTicket", { workspaceId: wsMain, ticketId: ticketR1.id, operationId: "res-r1-lost" }, humanActor)
  await until(() => h.store.get("user-1")?.intents.some(i => i.dispatchRequestId === "res-r1-lost" && i.phase === "uncertain") === true, "res-r1-lost uncertain")
  const lostIntent = h.store.get("user-1")!.intents.find(i => i.dispatchRequestId === "res-r1-lost")!
  // Worker completes the turn with valid delivery summary + evidence + checks BEFORE receipt is confirmed, advancing session.lastEventSeq and ticket.lastEventSeq!
  h.completeLatestTurn(sessionR1, "已完成 R1 全部改动并通过验证。\n证据：\n- 通过单元测试与边界检查\n待人检查：\n- 检查线上开关行为")
  await sleep(30)
  // Confirm the ticket is NOT completed yet because intent was uncorrelated (uncertain), yet lastEventSeq already caught up to session.lastEventSeq!
  assert.notEqual((await snap()).tickets[0]?.stage, "completed")
  // Now journal settles the command receipt to completed and user triggers resumeTicket reconciliation -> MUST rewind lastEventSeq and project Completed!
  h.receipts.get(lostIntent.submitId)!.status = "completed"
  await service.handle("_deskfleet/super-agent/resumeTicket", { workspaceId: wsMain, ticketId: ticketR1.id, operationId: "res-r1-reconcile" }, humanActor)
  await until(async () => (await snap()).tickets[0]?.stage === "completed", "already-bound lost-receipt recovery rewound lastEventSeq and projected Completed delivery")
  const completedR1 = (await snap()).tickets[0]!
  assert.equal(completedR1.deliveries?.length, 1)

  // Subagent R1-B4: Stale historical failed intent from an older round MUST NOT set canRetryDispatch=true or be retried by retryTicketDispatch!
  await h.store.update("user-1", () => ({ rooms: [], intents: [] }), state => {
    state.intents.unshift({
      id: "stale-failed-old-round",
      roomId: wsMain,
      messageId: "m-r1-start",
      ticketId: ticketR1.id,
      actor: humanActor,
      provider: "codex",
      prompt: "old obsolete prompt",
      createId: "old-create",
      submitId: "old-submit",
      operation: "submit",
      round: 1,
      roundId: "old-round-id",
      phase: "failed",
      error: "old transient failure",
    })
  })
  const afterStale = (await snap()).tickets[0]!
  assert.equal(afterStale.canRetryDispatch, undefined, "stale failed intent must not leak canRetryDispatch=true onto Completed ticket")
  await assert.rejects(
    () => service.handle("_deskfleet/super-agent/retryTicketDispatch", { workspaceId: wsMain, ticketId: ticketR1.id, operationId: "retry-stale-should-fail" }, humanActor),
    /No failed or unconfirmed dispatch/i,
  )

  // Codex R2-B1: Generic non-verification reply ("I looked at the files") and declarative waiting text without '?' MUST stay in_progress!
  const b1Backlog = await service.handle("_deskfleet/super-agent/createBacklogTicket", {
    workspaceId: wsMain, requestId: "r2-b1-card", title: "验证交付门禁严格性", scope: "修复并验证门禁",
  }, humanActor) as SuperSnapshot
  const b1Id = b1Backlog.tickets.find(item => item.title === "验证交付门禁严格性")!.id
  h.setModel(async () => ({ reason: "claim", actions: [{ kind: "claim", ticketId: b1Id, prompt: "处理它" }] }))
  await service.handle("_deskfleet/super-agent/send", { workspaceId: wsMain, messageId: "m-r2-b1-claim", text: "开始做验证交付门禁严格性", quotedTicketId: b1Id }, humanActor)
  await until(async () => (await snap()).tickets.find(item => item.id === b1Id)?.executionState === "running", "b1 running")
  const b1Session = (await snap()).tickets.find(item => item.id === b1Id)!.sessionId!
  h.completeLatestTurn(b1Session, "I looked at the files.")
  await until(async () => (await snap()).tickets.find(item => item.id === b1Id)?.executionState === "waiting_input", "generic reply without verification stays in_progress")
  assert.equal((await snap()).tickets.find(item => item.id === b1Id)?.stage, "in_progress")
  assert.equal((await snap()).tickets.find(item => item.id === b1Id)?.deliveries?.length ?? 0, 0)

  // Declarative waiting-for-human reply without '?' also stays in_progress!
  const b1Intent = h.store.get("user-1")!.intents.findLast(i => i.ticketId === b1Id)!
  const b1Turn2 = { id: "turn-b1-2", sessionId: b1Session, runGeneration: 1, dispatchCommandId: "cmd-b1-2", initialInputId: b1Intent.inputId!, state: "running" as const, startedAt: now() }
  h.sessions.get(b1Session)!.turns.push(b1Turn2)
  h.emit(b1Session, "turn", { ...b1Turn2 }, b1Turn2.id)
  await until(async () => (await snap()).tickets.find(item => item.id === b1Id)?.executionState === "running", "b1 running turn 2")
  h.completeLatestTurn(b1Session, "Reviewed both options.\nNeed your decision before I proceed.", b1Turn2.id)
  await until(async () => (await snap()).tickets.find(item => item.id === b1Id)?.executionState === "waiting_input", "declarative decision reply stays in_progress")
  assert.equal((await snap()).tickets.find(item => item.id === b1Id)?.stage, "in_progress")

  // Codex R2-B2: Archive/restore exact operationId replay succeeds idempotently, while delayed different operationId with stale expectedVersion rejects with version_conflict!
  const completedVer = (await snap()).tickets.find(item => item.id === ticketR1.id)!.stateVersion!
  await service.handle("_deskfleet/super-agent/archiveTicket", {
    workspaceId: wsMain, ticketId: ticketR1.id, sessionId: sessionR1, archived: true, operationId: "arch-r2-op1", expectedVersion: completedVer,
  }, humanActor)
  const afterArchR2 = (await snap()).tickets.find(item => item.id === ticketR1.id)!
  assert.equal(afterArchR2.archiveState, "archived")
  // Exact replay with SAME operationId and original expectedVersion succeeds idempotently without bumping version!
  await service.handle("_deskfleet/super-agent/archiveTicket", {
    workspaceId: wsMain, ticketId: ticketR1.id, sessionId: sessionR1, archived: true, operationId: "arch-r2-op1", expectedVersion: completedVer,
  }, humanActor)
  assert.equal((await snap()).tickets.find(item => item.id === ticketR1.id)!.stateVersion, afterArchR2.stateVersion)
  // Different operationId with STALE expectedVersion MUST throw version_conflict!
  await assert.rejects(() => service.handle("_deskfleet/super-agent/archiveTicket", {
    workspaceId: wsMain, ticketId: ticketR1.id, sessionId: sessionR1, archived: true, operationId: "arch-r2-stale-op", expectedVersion: completedVer,
  }, humanActor), /version|conflict/i)
  // Restore, then verify exact replay passes while stale different operationId rejects!
  await service.handle("_deskfleet/super-agent/archiveTicket", {
    workspaceId: wsMain, ticketId: ticketR1.id, sessionId: sessionR1, archived: false, operationId: "rest-r2-op1", expectedVersion: afterArchR2.stateVersion,
  }, humanActor)
  const afterRestR2 = (await snap()).tickets.find(item => item.id === ticketR1.id)!
  assert.equal(afterRestR2.archiveState, undefined)
  await service.handle("_deskfleet/super-agent/archiveTicket", {
    workspaceId: wsMain, ticketId: ticketR1.id, sessionId: sessionR1, archived: false, operationId: "rest-r2-op1", expectedVersion: afterArchR2.stateVersion,
  }, humanActor)
  assert.equal((await snap()).tickets.find(item => item.id === ticketR1.id)!.stateVersion, afterRestR2.stateVersion)
  await assert.rejects(() => service.handle("_deskfleet/super-agent/archiveTicket", {
    workspaceId: wsMain, ticketId: ticketR1.id, sessionId: sessionR1, archived: false, operationId: "rest-r2-stale-op", expectedVersion: afterArchR2.stateVersion,
  }, humanActor), /version|conflict/i)
})
