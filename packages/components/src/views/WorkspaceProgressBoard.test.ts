import { DOMWrapper, flushPromises, mount, type VueWrapper } from "@vue/test-utils"
import { createPinia, disposePinia } from "pinia"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { nextTick, ref } from "vue"
import { createMemoryHistory, createRouter } from "vue-router"
import type { AgentActor, AgentCommand, AgentEvent, AgentMethod, AgentReceipt, AgentSessionRecord, AgentSnapshot } from "@deskfleet/protocol/agent"
import type { SuperAgentApi } from "@deskfleet/client/desktop-api"
import type { SuperSnapshot, SuperTicket } from "@deskfleet/protocol/super-agent"
import { routeSuperMessage, type SuperRouteContext, type SuperDecisionModel } from "../../../../apps/daemon/src/super-agent/router.ts"
import { SuperAgentService, type SuperUserState } from "../../../../apps/daemon/src/super-agent/service.ts"
import type { SuperWorkers } from "../../../../apps/daemon/src/super-agent/worker.ts"
import { agentElicitation, agentPermission } from "../test/agent.ts"
import { mockSuperAgentApi } from "../test/super-agent.ts"
import { computeSaSummaryFromSnapshot } from "@deskfleet/protocol/super-agent"
import { i18n } from "../i18n/index.ts"
import { useProgressBoardEnabled, useWorkspaceAgentMode } from "../services/workspace-agent-navigation.ts"
import WorkspaceAgentSettings from "../components/settings/WorkspaceAgentSettings.vue"
import WorkspaceAgentView from "./WorkspaceAgentView.vue"

function makeTicket(partial: Partial<SuperTicket> & Pick<SuperTicket, "id" | "title">): SuperTicket {
  return {
    scope: `${partial.title} 说明`,
    summary: "",
    provider: "codex",
    updatedAt: "2026-04-17T00:00:00.000Z",
    stateVersion: 1,
    ...partial,
  }
}

function makeSnapshot(overrides: Partial<SuperSnapshot> = {}): SuperSnapshot {
  return {
    workspaceId: "ws-1",
    coordinator: "codex",
    provider: "codex",
    workerProviders: [{ id: "codex", name: "Codex" }],
    coordinatorProviders: [{ id: "codex", name: "Codex" }],
    supportsProgressBoard: true,
    supportsTicketBoardActions: true,
    messages: [
      { id: "m-1", role: "user", text: "第一条对话消息", state: "answered", createdAt: "2026-04-17T00:00:00.000Z" },
      { id: "m-2", role: "assistant", text: "好的，已记录。", sourceMessageId: "m-1", createdAt: "2026-04-17T00:00:01.000Z" },
    ],
    tickets: [
      makeTicket({ id: "t-backlog", title: "登录体验优化", stage: "backlog", executionState: "idle", round: 0 }),
      makeTicket({ id: "t-running", title: "修复回调超时", stage: "in_progress", executionState: "running", status: "working", round: 1, sessionId: "s-run", workerContext: "directory" }),
      makeTicket({ id: "t-failed", title: "导出报表报错", stage: "in_progress", executionState: "dispatch_failed", status: "blocked", dispatchError: "Worker 不可用", canRetryDispatch: true, round: 1 }),
      makeTicket({ id: "t-paused", title: "搜索索引优化", stage: "in_progress", executionState: "paused", status: "stopped", round: 1, sessionId: "s-pause", workerContext: "directory", pauseState: { state: "paused", requestedAt: "2026-04-17T00:00:00.000Z", confirmedAt: "2026-04-17T00:00:02.000Z", actor: "user" } }),
      makeTicket({
        id: "t-done", title: "夜间模式对比度", stage: "completed", executionState: "idle", round: 1, sessionId: "s-done", workerContext: "directory",
        deliveries: [{ round: 1, summary: "已调高按钮与边框对比度", evidence: ["通过对比度检查"], humanChecks: ["检查深色模式下次级按钮可读性"], deliveredAt: "2026-04-17T00:01:00.000Z" }],
      }),
      makeTicket({ id: "t-arch", title: "历史已归档项", stage: "in_progress", executionState: "paused", status: "stopped", archiveState: "archived", archivedFrom: "paused", sessionId: "s-arch", workerContext: "directory" }),
    ],
    ...overrides,
  }
}

const wrappers: VueWrapper[] = []
let pinia: ReturnType<typeof createPinia> | undefined
const originalLocale = i18n.global.locale.value

async function mountWorkspaceView(snapshotRef: { value: SuperSnapshot }, apiOverrides: Partial<SuperAgentApi> = {}) {
  i18n.global.locale.value = "zh-cmn-Hans-CN"
  const sendCalls: unknown[] = []
  const createBacklogCalls: unknown[] = []
  const pauseCalls: unknown[] = []
  const resumeCalls: unknown[] = []
  const retryDispatchCalls: unknown[] = []
  const archiveCalls: unknown[] = []

  const cloneSnap = () => JSON.parse(JSON.stringify(snapshotRef.value)) as SuperSnapshot
  const api: SuperAgentApi = mockSuperAgentApi({
    snapshot: vi.fn(async () => cloneSnap()),
    send: vi.fn(async params => { sendCalls.push(params); return cloneSnap() }),
    correct: vi.fn(async () => cloneSnap()),
    settings: vi.fn(async () => cloneSnap()),
    archiveTicket: vi.fn(async params => { archiveCalls.push(params); return cloneSnap() }),
    createBacklogTicket: vi.fn(async params => { createBacklogCalls.push(params); return cloneSnap() }),
    updateBacklogTicket: vi.fn(async () => cloneSnap()),
    pauseTicket: vi.fn(async params => { pauseCalls.push(params); return cloneSnap() }),
    resumeTicket: vi.fn(async params => { resumeCalls.push(params); return cloneSnap() }),
    retryTicketDispatch: vi.fn(async params => { retryDispatchCalls.push(params); return cloneSnap() }),
    ...apiOverrides,
  })

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", name: "new-session", component: {} },
      { path: "/workspaces/:workspaceId/agent", name: "workspace-agent", component: {} },
      { path: "/sessions/:sessionId", name: "session", component: {} },
      { path: "/settings/agents", name: "settings-agents", component: {} },
    ],
  })
  await router.push({ name: "workspace-agent", params: { workspaceId: "ws-1" } })
  pinia = createPinia()

  const wrapper = mount(WorkspaceAgentView, {
    props: { api, workspaceId: "ws-1" },
    attachTo: document.body,
    global: {
      plugins: [pinia, i18n, router],
      stubs: {
        PaneHeader: { template: '<header><slot/><slot name="actions"/></header>' },
        AgentMarkdown: { props: ["text"], template: "<span>{{ text }}</span>" },
      },
    },
  })
  wrappers.push(wrapper)
  await flushPromises()
  await nextTick()
  return { wrapper, api, sendCalls, createBacklogCalls, pauseCalls, resumeCalls, retryDispatchCalls, archiveCalls }
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  useProgressBoardEnabled().value = true
  useWorkspaceAgentMode().value = true
})

afterEach(() => {
  while (wrappers.length) wrappers.pop()!.unmount()
  if (pinia) { disposePinia(pinia); pinia = undefined }
  i18n.global.locale.value = originalLocale
  document.body.innerHTML = ""
})

describe("WorkspaceProgressBoard & Progress Lifecycle UI", () => {
  it("places Progress button left of Tickets, renders 4 fixed columns (no Planned/Cancelled), adjustable paused zone, direct Restore, no drag or start button", async () => {
    const snap = ref(makeSnapshot())
    const { wrapper, sendCalls, createBacklogCalls, pauseCalls, resumeCalls, retryDispatchCalls } = await mountWorkspaceView(snap)

    // 1. 「进展」 button sits directly to the LEFT of 「事项」.
    const headerButtons = wrapper.findAll("header button")
    const progressIdx = headerButtons.findIndex(b => b.attributes("data-progress-board-toggle") !== undefined)
    const ticketsIdx = headerButtons.findIndex(b => b.attributes("data-tickets-menu") !== undefined)
    expect(progressIdx).toBeGreaterThanOrEqual(0)
    expect(ticketsIdx).toBeGreaterThan(progressIdx)
    expect(headerButtons[progressIdx]!.text()).toContain("进展")

    // 2. Opening board triggers 0 dispatches and renders ONLY 4 fixed columns.
    await headerButtons[progressIdx]!.trigger("click")
    await nextTick()
    const board = wrapper.find("[data-progress-board]")
    expect(board.exists()).toBe(true)
    expect(board.get("[data-resize-board]").attributes("role")).toBe("separator")
    const columns = wrapper.findAll("[data-board-column]").map(el => el.attributes("data-board-column"))
    expect(columns).toEqual(["backlog", "in_progress", "completed", "archived"])
    expect(wrapper.text()).not.toContain("Planned")
    expect(wrapper.text()).not.toContain("Cancelled")
    expect(sendCalls.length).toBe(0)

    const idea = board.get("[data-board-card='t-backlog']")
    expect(idea.text()).not.toContain("登录体验优化 说明")
    expect(board.findAll("h3").map(heading => heading.text())).toEqual(["待办", "进行中", "已完成", "已归档"])
    await idea.trigger("click")
    const dialog = () => new DOMWrapper(document.querySelector<HTMLElement>("[data-board-card-details]")!)
    expect(dialog().get("[data-board-full-title]").text()).toBe("登录体验优化")
    expect(dialog().text()).toContain("登录体验优化 说明")
    expect(idea.find("[data-board-card-details]").exists()).toBe(false)
    await dialog().get("[data-board-detail-close]").trigger("click")
    await vi.waitFor(() => expect(document.querySelector("[data-board-card-details]")).toBeNull())

    // 3. No drag-and-drop and no daily start button on Backlog cards.
    expect(wrapper.findAll("[draggable='true']").length).toBe(0)
    const backlogCard = wrapper.find("[data-board-card='t-backlog']")
    expect(backlogCard.exists()).toBe(true)
    const edit = backlogCard.get("[data-board-action='edit']")
    expect(edit.attributes("title")).toBe("edit")
    expect(edit.attributes("aria-label")).toBe("edit")
    expect(edit.text()).toBe("")
    expect(edit.get("svg").attributes("aria-hidden")).toBe("true")
    expect(backlogCard.find("[data-board-action='quote']").exists()).toBe(true)
    expect(backlogCard.find("[data-board-action='archive']").exists()).toBe(true)
    expect(backlogCard.text()).not.toContain("开始做")

    // 4. Ordinary in Progress cards cannot be archived; dispatch_failed exposes retryDispatch; pause uses scoped copy "暂停事项".
    const runningCard = wrapper.find("[data-board-card='t-running']")
    expect(runningCard.find("[data-board-action='archive']").exists()).toBe(false)
    expect(runningCard.find("[data-board-action='pause']").attributes("aria-label")).toContain("暂停事项")
    expect(runningCard.get("[data-board-action='pause']").attributes("title")).toBe("暂停事项")
    expect(runningCard.get("[data-board-action='pause']").text()).toBe("")
    await runningCard.find("[data-board-action='pause']").trigger("click")
    await flushPromises()
    expect(pauseCalls.length).toBe(1)

    const failedCard = wrapper.find("[data-board-card='t-failed']")
    expect(failedCard.find("[data-board-card-error]").text()).toContain("Worker 不可用")
    expect(failedCard.find("[data-board-action='archive']").exists()).toBe(false)
    await failedCard.find("[data-board-action='retry-dispatch']").trigger("click")
    await flushPromises()
    expect(retryDispatchCalls.length).toBe(1)

    // 5. Paused zone exists inside in Progress with a draggable separator with 继续执行 & 归档.
    const pausedZone = wrapper.find("[data-board-column='in_progress'] [data-board-paused-zone]")
    expect(pausedZone.exists()).toBe(true)
    expect(pausedZone.get("[data-resize-paused]").attributes("aria-controls")).toBe("board-paused-zone")
    const pausedCard = pausedZone.find("[data-board-card='t-paused']")
    expect(pausedCard.find("[data-board-action='resume']").attributes("aria-label")).toContain("继续执行")
    expect(pausedCard.get("[data-board-action='resume']").attributes("title")).toBe("继续执行")
    expect(pausedCard.get("[data-board-action='resume']").text()).toBe("")
    expect(pausedCard.find("[data-board-action='archive']").exists()).toBe(true)
    await pausedCard.find("[data-board-action='resume']").trigger("click")
    await flushPromises()
    expect(resumeCalls.length).toBe(1)

    const doneCard = wrapper.get("[data-board-card='t-done']")
    expect(doneCard.findAll("[data-board-action]").map(button => button.attributes("data-board-action"))).toEqual(["focus", "locate", "quote", "archive"])
    expect(doneCard.get("[data-board-action='locate']").element).toHaveProperty("disabled", true)
    expect(board.findAll("[data-board-card]:not([data-board-card-column='completed'])").every(card => card.findAll("[data-board-action]").length <= 3)).toBe(true)
    await doneCard.get("[data-board-action='focus']").trigger("click")
    await flushPromises()
    expect(wrapper.get("[data-ticket-focus-banner]").attributes("data-focused-ticket-id")).toBe("t-done")
    expect(document.querySelector("[data-board-card-details]")).toBeNull()
    expect(wrapper.find("[data-composer-ticket-quote]").exists()).toBe(false)
    expect(sendCalls).toHaveLength(0)
    await wrapper.get("[data-progress-board-toggle]").trigger("click")

    // 7. Archived cards expose Restore directly. Opening their title still shows the full details.
    const archCard = wrapper.find("[data-board-card='t-arch']")
    expect(archCard.find("[data-board-card-archived-from]").exists()).toBe(false)
    expect(archCard.text().trim()).toBe("历史已归档项")
    await archCard.get("[data-board-card-title]").trigger("click")
    expect(dialog().get("[data-board-card-archived-from]").text()).toContain("暂停区")
    await dialog().get("[data-board-detail-close]").trigger("click")
    await vi.waitFor(() => expect(document.querySelector("[data-board-card-details]")).toBeNull())
    expect(archCard.find("[data-board-actions-trigger]").exists()).toBe(false)
    expect(archCard.find("[data-board-card-actions]").exists()).toBe(false)
    expect(archCard.get("[data-board-action='restore']").attributes("aria-label")).toBe("恢复 · 历史已归档项")

    // 8. Backlog inline create saves without dispatching.
    await wrapper.find("[data-board-backlog-new]").trigger("click")
    await nextTick()
    await wrapper.find("#board-new-title").setValue("新的性能想法")
    await wrapper.find("[data-board-backlog-form]").trigger("submit")
    await flushPromises()
    expect(createBacklogCalls.length).toBe(1)
    expect(sendCalls.length).toBe(0)
  })

  it("keeps card actions open across the trigger and popover, and dismisses them independently of details", async () => {
    const { wrapper, sendCalls } = await mountWorkspaceView(ref(makeSnapshot()))
    await wrapper.get("[data-progress-board-toggle]").trigger("click")
    const card = wrapper.get("[data-board-card='t-backlog']")
    const trigger = card.get("[data-board-actions-trigger]")
    const panel = () => new DOMWrapper(document.getElementById(trigger.attributes("aria-controls")!)!)
    expect(trigger.attributes("aria-expanded")).toBe("false")
    await trigger.trigger("pointerenter", { pointerType: "mouse" })
    await trigger.trigger("pointerleave", { pointerType: "mouse" })
    await panel().trigger("pointerenter", { pointerType: "mouse" })
    expect(trigger.attributes("aria-expanded")).toBe("true")
    expect(panel().findAll("[data-board-action]")).toHaveLength(3)
    await panel().trigger("pointerleave", { pointerType: "mouse" })
    await vi.waitFor(() => expect(trigger.attributes("aria-expanded")).toBe("false"))
    await trigger.trigger("keydown", { key: "ArrowDown" })
    await panel().get("[data-board-action='edit']").trigger("click")
    expect(card.find("[data-board-edit-form]").exists()).toBe(true)
    expect(document.querySelector("[data-board-card-details]")).toBeNull()
    expect(sendCalls).toHaveLength(0)
  })

  it("quotes the selected Completed card from its menu without sending or reopening either ticket", async () => {
    const tickets = [
      makeTicket({ id: "done-export", title: "导出月报", stage: "completed", executionState: "idle" }),
      makeTicket({ id: "done-filter", title: "筛选结果", stage: "completed", executionState: "idle" }),
    ]
    const { wrapper, api } = await mountWorkspaceView(ref(makeSnapshot({ tickets })))
    const composer = wrapper.get("[data-composer-input]")
    await composer.setValue("待补充的草稿")
    await wrapper.get("[data-progress-board-toggle]").trigger("click")
    const completed = wrapper.get("[data-board-column='completed']")

    for (const ticket of tickets) {
      const card = completed.get(`[data-board-card="${ticket.id}"]`)
      const trigger = card.get("[data-board-actions-trigger]")
      await trigger.trigger("click")
      expect(trigger.attributes("aria-expanded")).toBe("true")
      const menu = new DOMWrapper(document.getElementById(trigger.attributes("aria-controls")!)!)
      const quote = menu.get("[data-board-action='quote']")
      expect(quote.attributes("title")).toBe("引用")
      await quote.trigger("click")
      await flushPromises()

      const chip = wrapper.get("[data-composer-ticket-quote]")
      expect(chip.attributes("data-quoted-ticket-id")).toBe(ticket.id)
      expect(chip.text()).toContain(ticket.title)
      expect(completed.findAll("[data-board-card-quoted]").map(card => card.attributes("data-board-card"))).toEqual([ticket.id])
      expect(trigger.attributes("aria-expanded")).toBe("false")
      expect(document.activeElement).toBe(composer.element)
      expect(composer.element).toHaveProperty("value", "待补充的草稿")
    }

    expect(completed.findAll("[data-board-card]")).toHaveLength(2)
    expect(api.send).not.toHaveBeenCalled()
    expect(api.resumeTicket).not.toHaveBeenCalled()
    expect(api.retryTicketDispatch).not.toHaveBeenCalled()
    expect(api.archiveTicket).not.toHaveBeenCalled()
  })

  it("surfaces what needs the human: entry count, labelled states, and quoted card", async () => {
    const snap = ref(makeSnapshot())
    const { wrapper } = await mountWorkspaceView(snap)

    // A delivery checklist is evidence, not an outstanding execution request.
    expect(wrapper.get("[data-progress-board-attention]").text()).toBe("1")

    await wrapper.get("[data-progress-board-toggle]").trigger("click")
    await nextTick()

    expect(wrapper.get("[data-progress-board]").find("header").exists()).toBe(false)
    expect(wrapper.find("[data-board-jump]").exists()).toBe(false)

    // Every active in Progress card carries a labelled state badge; the paused zone is labelled by its header.
    expect(wrapper.get("[data-board-card='t-running'] [data-board-card-badge]").text().trim()).toBe("执行中")
    expect(wrapper.get("[data-board-card='t-failed'] [data-board-card-badge]").text().trim()).toBe("派发失败")
    expect(wrapper.get("[data-board-paused-zone]").text()).toContain("暂停区")

    // Quoting marks the card it came from; clearing the quote clears the card.
    const runningCard = wrapper.get("[data-board-card='t-running']")
    expect(runningCard.attributes("data-board-card-quoted")).toBeUndefined()
    await runningCard.get("[data-board-action='quote']").trigger("click")
    await nextTick()
    expect(runningCard.attributes("data-board-card-quoted")).toBe("")
    expect(runningCard.get("[data-board-action='quote']").attributes("aria-label")).toContain("已引用")
    await wrapper.get("[data-clear-quoted-ticket]").trigger("click")
    await nextTick()
    expect(runningCard.attributes("data-board-card-quoted")).toBeUndefined()
  })

  it("keeps pending replies distinct from permissions across the OA summary, entry and cards", async () => {
    const tickets = ["one", "two", "auth"].map(id => makeTicket({ id, title: id, stage: "in_progress", executionState: "waiting_input", status: "attention" }))
    const snap = ref(makeSnapshot({ tickets, pendingRequests: [
      { ticketId: "two", kind: "elicitation", item: agentElicitation() },
      { ticketId: "auth", kind: "permission", item: agentPermission() },
    ] }))
    const { wrapper } = await mountWorkspaceView(snap)
    const entry = wrapper.get("[data-progress-board-toggle]")
    await entry.trigger("click")
    const icon = "[data-pending-reply]"
    const card = (id: string) => wrapper.get(`[data-board-card="${id}"]`)
    async function refresh() {
      window.dispatchEvent(new Event("online"))
      await flushPromises()
    }
    expect(entry.find(icon).exists()).toBe(true)
    expect(card("one").get(icon).attributes("aria-label")).toBe("待答复")
    expect(card("two").get(icon).attributes("title")).toBe("待答复")
    expect(card("two").text()).not.toContain("待答复")
    expect(card("auth").find(icon).exists()).toBe(false)
    expect(card("auth").find("[data-session-working='permission']").exists()).toBe(true)
    expect(computeSaSummaryFromSnapshot(snap.value).working).toBe("permission")
    snap.value.pendingRequests = []
    Object.assign(snap.value.tickets[2]!, { executionState: "running", status: "working" })
    Object.assign(snap.value.tickets[1]!, { executionState: "running", status: "working" })
    await refresh()
    expect(computeSaSummaryFromSnapshot(snap.value).working).toBe("question")
    expect(card("two").find(icon).exists()).toBe(false)
    expect(entry.find(icon).exists()).toBe(true)
    Object.assign(snap.value.tickets[0]!, { executionState: "running", status: "working" })
    await refresh()
    expect(computeSaSummaryFromSnapshot(snap.value).working).toBe("working")
    expect(entry.find(icon).exists()).toBe(false)
  })

  it.each([true, false])("keeps a confirmed card in the same movement across repeated snapshots (first pause: %s)", async first => {
    const snap = ref(makeSnapshot())
    if (first) snap.value.tickets = snap.value.tickets.filter(ticket => ticket.executionState !== "paused")
    const { wrapper } = await mountWorkspaceView(snap)
    await wrapper.get("[data-progress-board-toggle]").trigger("click")
    const scope = wrapper.get("[data-progress-board]").element
    const captured = Promise.withResolvers<void>()
    const landed = Promise.withResolvers<void>()
    const skipTransition = vi.fn()
    let apply!: () => Promise<void>
    const start = vi.fn((update: () => Promise<void>) => {
      apply = update
      return { ready: captured.promise, finished: landed.promise, skipTransition }
    })
    Object.defineProperty(scope, "startViewTransition", { value: start })
    const card = () => wrapper.get("[data-board-card='t-running']")
    const refresh = async () => { window.dispatchEvent(new Event("online")); await flushPromises() }
    const ticket = snap.value.tickets.find(item => item.id === "t-running")!
    ticket.executionState = "pausing"
    await refresh()
    expect(card().find("[data-session-working='pausing']").exists()).toBe(true)
    ticket.executionState = "paused"
    await refresh()
    await refresh()
    expect(card().element.closest("[data-board-paused-zone]")).toBeNull()
    await apply()
    captured.resolve()
    await refresh()
    expect(card().element.closest("[data-board-paused-zone]")).not.toBeNull()
    expect((card().element as HTMLElement).style.viewTransitionName).toBe("pb-t-running")
    expect(card().find("[data-session-working='pausing']").exists()).toBe(false)
    expect(start).toHaveBeenCalledTimes(1)
    expect(skipTransition).not.toHaveBeenCalled()
    landed.resolve()
    await flushPromises()
    expect((card().element as HTMLElement).style.viewTransitionName).toBe("")
  })

  it("gives each empty column a short empty state", async () => {
    const snap = ref(makeSnapshot({
      tickets: [makeTicket({ id: "t-only", title: "只有待办", stage: "backlog", executionState: "idle" })],
    }))
    const { wrapper } = await mountWorkspaceView(snap)
    expect(wrapper.find("[data-progress-board-attention]").exists()).toBe(false)
    await wrapper.get("[data-progress-board-toggle]").trigger("click")
    await nextTick()
    expect(wrapper.findAll("[data-board-jump]")).toHaveLength(0)
    expect(wrapper.get("[data-board-column='in_progress']").text()).toContain("没有正在执行的事项")
    expect(wrapper.get("[data-board-column='completed']").text()).toContain("还没有交付")
    expect(wrapper.get("[data-board-column='archived']").text()).toContain("没有归档事项")
    expect(wrapper.get("[data-board-column='backlog']").text()).not.toContain("还没有待办事项")
  })

  it("shows an in-flight pause on its own card and reports a failed action once, next to the board", async () => {
    const snap = ref(makeSnapshot())
    let release: (value: SuperSnapshot) => void = () => {}
    const pauseTicket = vi.fn(() => new Promise<SuperSnapshot>(resolve => { release = resolve }))
    const resumeTicket = vi.fn(async () => { throw new Error("Worker 不可用") })
    const { wrapper } = await mountWorkspaceView(snap, { pauseTicket, resumeTicket })
    await wrapper.get("[data-progress-board-toggle]").trigger("click")
    await nextTick()

    const runningCard = wrapper.get("[data-board-card='t-running']")
    await runningCard.get("[data-board-action='pause']").trigger("click")
    await flushPromises()
    expect(pauseTicket).toHaveBeenCalledTimes(1)
    expect(runningCard.attributes("aria-busy")).toBe("true")
    expect(runningCard.get("[data-board-action='pause']").attributes("aria-busy")).toBe("true")
    const spinner = "[data-session-working='pausing']"
    expect(runningCard.get(spinner).attributes("role")).toBe("status")
    expect(runningCard.get(spinner).get("svg").classes()).toContain("animate-spin")
    const ticket = snap.value.tickets.find(item => item.id === "t-running")!
    ticket.executionState = "pausing"
    release(JSON.parse(JSON.stringify(snap.value)) as SuperSnapshot)
    await flushPromises()
    await nextTick()
    expect(runningCard.attributes("aria-busy")).toBeUndefined()
    expect(runningCard.get(spinner).text()).toBe("正在暂停")
    expect(runningCard.get("[data-board-action='pause']").attributes("disabled")).toBeDefined()
    ticket.executionState = "paused"
    window.dispatchEvent(new Event("online"))
    await flushPromises()
    const confirmed = wrapper.get("[data-board-paused-zone] [data-board-card='t-running']")
    expect(confirmed.find(spinner).exists()).toBe(false)
    expect(confirmed.get("[data-board-action='resume']").attributes("disabled")).toBeUndefined()

    // A failed resume is announced inside the open board, and not repeated above the composer.
    await wrapper.get("[data-board-card='t-paused'] [data-board-action='resume']").trigger("click")
    await flushPromises()
    await nextTick()
    expect(resumeTicket).toHaveBeenCalledTimes(1)
    const alerts = wrapper.findAll("p[role='alert']").filter(el => el.text().includes("Worker 不可用"))
    expect(alerts).toHaveLength(1)
    expect(alerts[0]!.element.closest("[data-progress-board]")).not.toBeNull()
  })

  it("hides paused zone when there are no confirmed paused cards", async () => {
    const snap = ref(makeSnapshot({
      tickets: [
        makeTicket({ id: "t-backlog", title: "只有待办", stage: "backlog", executionState: "idle" }),
        makeTicket({ id: "t-running", title: "进行中", stage: "in_progress", executionState: "running", status: "working" }),
      ],
    }))
    const { wrapper } = await mountWorkspaceView(snap)
    await wrapper.find("[data-progress-board-toggle]").trigger("click")
    await nextTick()
    expect(wrapper.find("[data-board-paused-zone]").exists()).toBe(false)
    expect(wrapper.find("[data-resize-paused]").exists()).toBe(false)
  })

  it("keeps a completed drag across reopening and clamps the view without saving a shorter window over it", async () => {
    let hostHeight = 680
    let resizeHost: () => void = () => {}
    const NativeResizeObserver = window.ResizeObserver
    const observer = vi.spyOn(window, "ResizeObserver").mockImplementation(class extends NativeResizeObserver {
      readonly notify: ResizeObserverCallback
      constructor(notify: ResizeObserverCallback) { super(notify); this.notify = notify }
      override observe(el: Element) {
        if (!el.hasAttribute("data-progress-board-backdrop")) return super.observe(el)
        resizeHost = () => this.notify([{ target: el, contentRect: { width: 1000, height: hostHeight } } as ResizeObserverEntry], this)
        queueMicrotask(resizeHost)
      }
    })
    try {
      const { wrapper } = await mountWorkspaceView(ref(makeSnapshot()))
      const toggle = wrapper.get("[data-progress-board-toggle]")
      await toggle.trigger("click")
      await flushPromises()
      const handle = () => wrapper.get<HTMLElement>("[data-resize-board]")
      const key = "deskfleet.workspace-agent.progress-board.height"
      handle().element.setPointerCapture = vi.fn()
      const start = Number(handle().attributes("aria-valuenow"))
      const target = start - 48
      const pointer = { pointerId: 7, isPrimary: true, button: 0, clientY: 100 }
      await handle().trigger("pointerdown", pointer)
      await handle().trigger("pointermove", { ...pointer, clientY: 52 })
      expect(Number(handle().attributes("aria-valuenow"))).toBe(target)
      expect(localStorage.getItem(key)).toBeNull()
      await handle().trigger("pointercancel", pointer)
      expect(Number(handle().attributes("aria-valuenow"))).toBe(start)
      await handle().trigger("pointerdown", pointer)
      await handle().trigger("pointerup", { ...pointer, clientY: 52 })
      expect(localStorage.getItem(key)).toBe(String(target))
      await toggle.trigger("click")
      await toggle.trigger("click")
      await flushPromises()
      expect(Number(handle().attributes("aria-valuenow"))).toBe(target)
      hostHeight = 270
      resizeHost()
      await nextTick()
      expect(Number(handle().attributes("aria-valuenow"))).toBe(238)
      await handle().trigger("keydown", { key: "ArrowDown" })
      expect(localStorage.getItem(key)).toBe(String(target))
    } finally {
      observer.mockRestore()
    }
  })

  it("supports all 3 dismiss paths (toggle button, Esc, click below board), restores scroll position, preserves draft, and keeps quote isolated from unrelated sends", async () => {
    const snap = ref(makeSnapshot())
    const { wrapper, sendCalls } = await mountWorkspaceView(snap)

    const textarea = wrapper.find("textarea")
    expect(textarea.exists()).toBe(true)
    await textarea.setValue("草稿尚未发送")
    const viewport = wrapper.find("[data-session-scroll-viewport]").element as HTMLElement
    Object.defineProperty(viewport, "scrollHeight", { value: 1200, configurable: true })
    Object.defineProperty(viewport, "clientHeight", { value: 400, configurable: true })
    viewport.scrollTop = 240
    viewport.dispatchEvent(new Event("scroll"))
    await nextTick()

    // Dismiss 1: toggle button click
    await wrapper.find("[data-progress-board-toggle]").trigger("click")
    await nextTick()
    expect(wrapper.find("[data-progress-board]").exists()).toBe(true)
    // Quote paused card into composer -> 0 dispatches, preserves draft text!
    await wrapper.find("[data-board-card='t-paused'] [data-board-action='quote']").trigger("click")
    await nextTick()
    expect(wrapper.find("[data-composer-ticket-quote]").text()).toContain("搜索索引优化")
    expect((wrapper.find("textarea").element as HTMLTextAreaElement).value).toBe("草稿尚未发送")
    expect(sendCalls.length).toBe(0)

    viewport.scrollTop = 0
    await wrapper.find("[data-progress-board-toggle]").trigger("click")
    await flushPromises()
    await nextTick()
    expect(wrapper.find("[data-progress-board]").exists()).toBe(false)
    expect(viewport.scrollTop).toBe(240)
    expect((wrapper.find("textarea").element as HTMLTextAreaElement).value).toBe("草稿尚未发送")

    // Dismiss 2: Escape key
    await wrapper.find("[data-progress-board-toggle]").trigger("click")
    await nextTick()
    expect(wrapper.find("[data-progress-board]").exists()).toBe(true)
    viewport.scrollTop = 0
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    await flushPromises()
    await nextTick()
    expect(wrapper.find("[data-progress-board]").exists()).toBe(false)
    expect(viewport.scrollTop).toBe(240)
    expect((wrapper.find("textarea").element as HTMLTextAreaElement).value).toBe("草稿尚未发送")

    // Dismiss 3: Click non-board area below
    await wrapper.find("[data-progress-board-toggle]").trigger("click")
    await nextTick()
    expect(wrapper.find("[data-progress-board]").exists()).toBe(true)
    viewport.scrollTop = 0
    await wrapper.find("[data-progress-board-outside]").trigger("click")
    await flushPromises()
    await nextTick()
    expect(wrapper.find("[data-progress-board]").exists()).toBe(false)
    expect(viewport.scrollTop).toBe(240)
    expect((wrapper.find("textarea").element as HTMLTextAreaElement).value).toBe("草稿尚未发送")

    // Clearing quote leaves subsequent message unbound!
    await wrapper.find("[data-clear-quoted-ticket]").trigger("click")
    await nextTick()
    expect(wrapper.find("[data-composer-ticket-quote]").exists()).toBe(false)
  })

  it("keeps original Tickets popover consistent with Progress board state/archive rules and omits switchHint on policy rejections", async () => {
    const snap = ref(makeSnapshot({
      messages: [
        { id: "m-pol", role: "user", text: "强制恢复", state: "failed", failureCode: "policy_rejected", reason: "Policy denied", retryable: true, createdAt: "2026-04-17T00:00:00.000Z" },
      ],
    }))
    const { wrapper } = await mountWorkspaceView(snap)

    // Policy rejection must NEVER show coordinator switchHint!
    expect(wrapper.text()).not.toContain("切换前台协调模型")

    // Open original 「事项」 popover and verify parity with Progress board archive eligibility.
    const trigger = wrapper.get("[data-tickets-menu]")
    await trigger.trigger("click")
    await flushPromises()
    const panel = new DOMWrapper(document.getElementById(trigger.attributes("aria-controls")!)!)
    const history = panel.findAll("details").find(item => item.get(":scope > summary").text().startsWith("历次交付"))
    expect(history?.text()).toContain("第 1 轮")
    expect(history?.text()).toContain("通过对比度检查")
    expect(history?.text()).toContain("检查深色模式下次级按钮可读性")
    const panelHtml = panel.html()
    expect(panelHtml).toContain("归档事项 · 登录体验优化")
    expect(panelHtml).toContain("归档事项 · 搜索索引优化")
    expect(panelHtml).toContain("归档事项 · 夜间模式对比度")
    expect(panelHtml).not.toContain("归档事项 · 修复回调超时")
    expect(panelHtml).not.toContain("归档事项 · 导出报表报错")
  })

  it("honors client grayscale switch in Settings and host supportsProgressBoard flag", async () => {
    const snap = ref(makeSnapshot())
    const { wrapper } = await mountWorkspaceView(snap)
    expect(wrapper.find("[data-progress-board-toggle]").exists()).toBe(true)
    useProgressBoardEnabled().value = false
    await nextTick()
    expect(wrapper.find("[data-progress-board-toggle]").exists()).toBe(false)

    // Verify WorkspaceAgentSettings exposes the grayscale switch cleanly.
    const settingsPinia = createPinia()
    const settingsWrapper = mount(WorkspaceAgentSettings, {
      global: { plugins: [settingsPinia, i18n], stubs: { SessionDefaultsSettings: true } },
    })
    await nextTick()
    expect(settingsWrapper.find("[data-progress-board-setting]").exists()).toBe(true)
    settingsWrapper.unmount()
    disposePinia(settingsPinia)
  })

  async function mountWithDaemon(model: SuperDecisionModel) {
    const humanActor: AgentActor = { kind: "user", userId: "e2e-user", deviceId: "e2e-dev" }
    const data = new Map<string, SuperUserState>()
    const sessions = new Map<string, AgentSnapshot>()
    const receipts = new Map<string, AgentCommand>()
    const events = new Map<string, AgentEvent[]>()
    const listeners = new Set<(event: AgentEvent) => void>()
    const workerCalls: { method: AgentMethod; args: Record<string, unknown> }[] = []
    const now = () => new Date().toISOString()

    function emit(sessionId: string, kind: AgentEvent["kind"], payload: AgentEvent["payload"], turnId?: string) {
      const snap = sessions.get(sessionId)!
      const list = events.get(sessionId)!
      const event: AgentEvent = { sessionId, seq: String(list.length + 1), kind, payload, createdAt: now(), turnId }
      list.push(event)
      snap.session.lastEventSeq = event.seq
      snap.session.updatedAt = event.createdAt
      for (const fn of listeners) fn(event)
    }

    const workers: SuperWorkers = {
      async handle(method, args, actor) {
        const params = args as Record<string, unknown>
        const opId = String(params.operationId ?? "")
        workerCalls.push({ method, args: params })
        if (method === "_deskfleet/session/create") {
          const sessionId = `e2e-sess-${opId}`
          const session: AgentSessionRecord = {
            id: sessionId, title: String(params.title ?? "Worker"), workspaceId: "ws-1", provider: "codex",
            providerSessionId: `p-${sessionId}`, context: "directory", lifecycle: "ready", archiveState: "active",
            createdAt: now(), updatedAt: now(), lastEventSeq: "0", capabilities: { resume: true, steering: true },
          }
          const snap: AgentSnapshot = { session, runs: [], turns: [], inputs: [], permissions: [], elicitations: [] }
          sessions.set(sessionId, snap)
          events.set(sessionId, [])
          receipts.set(opId, { id: opId, operationId: opId, method, actor, params, sessionId, status: "completed", result: snap, isCanonical: true, receivedAt: now() })
          return structuredClone(snap)
        }
        const sessionId = String(params.sessionId)
        const snap = sessions.get(sessionId)!
        if (method === "_deskfleet/input/submit") {
          const inputId = `in-${opId}`
          const turnId = `turn-${opId}`
          const input = { id: inputId, sessionId, submissionCommandId: opId, author: actor, content: params.content as AgentSnapshot["inputs"][number]["content"], acceptedSeq: "0", state: "delivered" as const, requestedDelivery: "backlog" as const, actualDelivery: "turn_start" as const, turnId, createdAt: now() }
          const turn = { id: turnId, sessionId, runGeneration: 1, dispatchCommandId: opId, initialInputId: inputId, state: "running" as const, startedAt: now() }
          snap.inputs.push(input)
          snap.turns.push(turn)
          const res: AgentReceipt = { operationId: opId, commandId: opId, sessionId, inputId }
          receipts.set(opId, { id: opId, operationId: opId, method, actor, params, sessionId, status: "completed", result: res, isCanonical: true, receivedAt: now() })
          emit(sessionId, "input", input, turnId)
          emit(sessionId, "turn", turn, turnId)
          return res
        }
        if (method === "_deskfleet/turn/cancel") {
          const turn = snap.turns.find(t => t.id === params.turnId)
          if (turn) { turn.state = "cancelled"; turn.endedAt = now(); emit(sessionId, "turn", { ...turn }, turn.id) }
          const res: AgentReceipt = { operationId: opId, commandId: opId, sessionId }
          receipts.set(opId, { id: opId, operationId: opId, method, actor, params, sessionId, status: "completed", result: res, isCanonical: true, receivedAt: now() })
          return res
        }
        if (method === "_deskfleet/session/archive" || method === "_deskfleet/session/restore") {
          snap.session.archiveState = method === "_deskfleet/session/archive" ? "archived" : "active"
          snap.session.updatedAt = now()
          emit(sessionId, "session", { ...snap.session })
          const res: AgentReceipt = { operationId: opId, commandId: opId, sessionId }
          receipts.set(opId, { id: opId, operationId: opId, method, actor, params, sessionId, status: "completed", result: res, isCanonical: true, receivedAt: now() })
          return res
        }
        throw new Error(`Unexpected worker method ${method}`)
      },
      onEvent(fn) { listeners.add(fn); return () => { listeners.delete(fn) } },
      journal: {
        async list() { return [...sessions.values()].map(s => structuredClone(s.session)) },
        async read(id) { return structuredClone(sessions.get(id)!) },
        async commands(id) { return [...receipts.values()].filter(r => r.sessionId === id) },
        async command(id) { return structuredClone(receipts.get(id)) || null },
        async history(id, afterSeq, limit = 100) {
          return structuredClone((events.get(id) || []).filter(e => BigInt(e.seq) > BigInt(afterSeq)).slice(0, limit))
        },
      },
    }

    const daemon = new SuperAgentService({
      agents: workers,
      store: {
        get: uid => structuredClone(data.get(uid)),
        users: () => [...data.keys()],
        update: async (uid, init, edit) => {
          const next = structuredClone(data.get(uid)) || init()
          const out = edit(next)
          data.set(uid, next)
          return out
        },
      },
      authorize: async actor => actor,
      ensureDefaultWorkspace: async () => "ws-1",
      workspaces: async () => [{ id: "ws-1", name: "Main App", roots: [] }],
      providers: () => [{ id: "codex", name: "Codex" }],
      coordinatorOptions: async () => ({ defaultModel: "gpt-5.4", defaultReasoningEfforts: ["medium"], models: [{ id: "gpt-5.4", name: "GPT-5.4", reasoningEfforts: ["medium"] }] }),
      coordinatorModel: () => model,
      route: (ctx: SuperRouteContext, opts) => routeSuperMessage(ctx, opts),
      enableProgressBoard: true,
    })
    await daemon.init()

    const liveApi: SuperAgentApi = mockSuperAgentApi({
      snapshot: params => daemon.handle("_deskfleet/super-agent/snapshot", params, humanActor),
      send: params => daemon.handle("_deskfleet/super-agent/send", params, humanActor),
      correct: params => daemon.handle("_deskfleet/super-agent/correct", params, humanActor),
      settings: params => daemon.handle("_deskfleet/super-agent/settings", params, humanActor),
      archiveTicket: params => daemon.handle("_deskfleet/super-agent/archiveTicket", params, humanActor),
      createBacklogTicket: params => daemon.handle("_deskfleet/super-agent/createBacklogTicket", params, humanActor),
      updateBacklogTicket: params => daemon.handle("_deskfleet/super-agent/updateBacklogTicket", params, humanActor),
      pauseTicket: params => daemon.handle("_deskfleet/super-agent/pauseTicket", params, humanActor),
      resumeTicket: params => daemon.handle("_deskfleet/super-agent/resumeTicket", params, humanActor),
      retryTicketDispatch: params => daemon.handle("_deskfleet/super-agent/retryTicketDispatch", params, humanActor),
    })

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: "/", name: "new-session", component: {} },
        { path: "/workspaces/:workspaceId/agent", name: "workspace-agent", component: {} },
        { path: "/sessions/:sessionId", name: "session", component: {} },
      ],
    })
    await router.push({ name: "workspace-agent", params: { workspaceId: "ws-1" } })
    pinia = createPinia()
    i18n.global.locale.value = "zh-cmn-Hans-CN"
    const wrapper = mount(WorkspaceAgentView, {
      props: { api: liveApi, workspaceId: "ws-1" },
      attachTo: document.body,
      global: {
        plugins: [pinia, i18n, router],
        stubs: {
          PaneHeader: { template: '<header><slot/><slot name="actions"/></header>' },
          AgentMarkdown: { props: ["text"], template: "<span>{{ text }}</span>" },
        },
      },
    })
    wrappers.push(wrapper)

    async function waitForUi(predicate: () => boolean | Promise<boolean>, label: string) {
      for (let i = 0; i < 80; i++) {
        await flushPromises()
        await nextTick()
        if (await predicate()) return
        await new Promise(resolve => setTimeout(resolve, 15))
        // Trigger a fresh snapshot sync via the live daemon when background worker updates settle.
        const latest = await liveApi.snapshot({ workspaceId: "ws-1" })
        if (latest) {
          // Clicking nothing; let Vue polling/refresh observe or re-read via button when settled.
          await (wrapper.vm as unknown as { refresh?: () => Promise<void> }).refresh?.()
        }
      }
      throw new Error(`Timed out waiting for E2E UI state: ${label}`)
    }

    function deliver(sessionId: string, text = "已完成登录提示。\n证据：\n- 登录回归测试已通过。\n待人检查：\n- 输入错误密码查看提示。") {
      const session = sessions.get(sessionId)!
      const turn = session.turns.at(-1)!
      emit(sessionId, "acp", {
        sessionId: session.session.providerSessionId!,
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
      }, turn.id)
      turn.state = "completed"
      turn.endedAt = now()
      emit(sessionId, "turn", { ...turn }, turn.id)
    }
    return { wrapper, liveApi, daemon, waitForUi, workerCalls, deliver }
  }

  it("records, clarifies, dispatches, pauses, resumes and delivers one ticket through OA with Progress hidden", async () => {
    useProgressBoardEnabled().value = false
    const { wrapper, liveApi, daemon, waitForUi, workerCalls, deliver } = await mountWithDaemon(async packet => {
      const message = String(packet.message)
      const ticketId = packet.focusTicketId ?? (packet.cards as SuperTicket[])[0]?.id
      if (message === "先记下登录提示") return { reason: "record only", actions: [{ kind: "record_backlog", title: "登录提示", scope: "登录提示" }] }
      if (message === "开始处理登录提示") return { reason: "missing scope", actions: [{ kind: "clarify", text: "需要改哪种错误提示？", ticketId }] }
      if (message === "错误密码时说明原因") return { reason: "clarified scope", actions: [{ kind: "claim", ticketId, prompt: message }] }
      if (message === "暂停登录提示") return { reason: "pause", actions: [{ kind: "stop", ticketId, prompt: message }] }
      if (message === "恢复前请我确认") return { reason: "confirm target", actions: [{ kind: "clarify", ticketId, resumeTicketIds: [ticketId], text: "是否继续登录提示？" }] }
      if (message === "确认。") return { reason: "explicit confirmation", actions: [{ kind: "continue", ticketId, prompt: "继续登录提示", resumeStopped: true }] }
      if (message === "怎样检查登录提示？") return { reason: "delivery question", actions: [{ kind: "answer", ticketId, text: "输入错误密码后检查提示。" }] }
      if (message === "窄窗口仍看不到，请继续改登录提示") return { reason: "explicit rework", actions: [{ kind: "continue", ticketId, prompt: message, rework: true, acceptanceUpdate: "窄窗口可以看到完整提示" }] }
      throw new Error(message)
    })
    const snapshot = () => liveApi.snapshot({ workspaceId: "ws-1" })
    async function say(text: string) {
      expect(wrapper.find("[data-progress-board-toggle]").exists()).toBe(false)
      const input = wrapper.get("textarea")
      await input.setValue(text)
      await input.trigger("keydown", { key: "Enter" })
      await flushPromises()
    }
    try {
      await flushPromises()
      await say("先记下登录提示")
      await waitForUi(async () => (await snapshot()).tickets.length === 1, "recorded through chat")
      await say("开始处理登录提示")
      await waitForUi(async () => (await snapshot()).messages.some(m => m.text === "需要改哪种错误提示？"), "clarification")
      expect(workerCalls).toHaveLength(0)
      await say("错误密码时说明原因")
      await waitForUi(async () => (await snapshot()).tickets[0]?.executionState === "running", "claimed")
      const original = (await snapshot()).tickets[0]!
      await say("暂停登录提示")
      await waitForUi(async () => (await snapshot()).tickets[0]?.executionState === "paused", "paused")
      await say("恢复前请我确认")
      await waitForUi(async () => (await snapshot()).messages.some(m => m.text === "是否继续登录提示？"), "confirmation")
      expect(workerCalls.filter(c => c.method === "_deskfleet/input/submit")).toHaveLength(1)
      await say("确认。")
      await waitForUi(async () => (await snapshot()).tickets[0]?.executionState === "running", "resumed")
      deliver(original.sessionId!)
      await waitForUi(async () => (await snapshot()).tickets[0]?.stage === "completed", "delivered")
      expect((await snapshot()).tickets).toMatchObject([{ id: original.id, sessionId: original.sessionId, title: "登录提示" }])
      expect(workerCalls.filter(c => c.method === "_deskfleet/input/submit")).toHaveLength(2)
      window.dispatchEvent(new Event("online"))
      await flushPromises()
      const first = (await snapshot()).messages.findLast(message => message.workerEvent === "result")!
      const row = (id: string) => wrapper.get(`[data-super-message="${id}"]`).text()
      expect(row(first.id)).toContain("已完成登录提示。")
      expect(row(first.id).match(/登录回归测试已通过。/g)).toHaveLength(1)
      expect(row(first.id).match(/输入错误密码查看提示。/g)).toHaveLength(1)
      await say("怎样检查登录提示？")
      await waitForUi(async () => (await snapshot()).messages.some(m => m.text === "输入错误密码后检查提示。"), "delivery question answered")
      expect(workerCalls.filter(c => c.method === "_deskfleet/input/submit")).toHaveLength(2)
      const firstDelivery = (await snapshot()).tickets[0]!.deliveries![0]!
      await say("窄窗口仍看不到，请继续改登录提示")
      await waitForUi(async () => (await snapshot()).tickets[0]?.executionState === "running", "rework dispatched")
      expect((await snapshot()).tickets[0]).toMatchObject({ id: original.id, round: firstDelivery.round + 1, deliveries: [firstDelivery] })
      deliver((await snapshot()).tickets[0]!.sessionId!, "已修复窄窗口。\n证据：\n- 窄窗口测试通过。")
      await waitForUi(async () => (await snapshot()).tickets[0]?.deliveries?.length === 2, "second delivery recorded")
      expect(workerCalls.filter(c => c.method === "_deskfleet/input/submit")).toHaveLength(3)
      window.dispatchEvent(new Event("online"))
      await flushPromises()
      const second = (await snapshot()).messages.findLast(message => message.workerEvent === "result")!
      expect(row(second.id)).toContain("窄窗口测试通过。")
      expect(row(second.id)).toContain("核对验收条件：窄窗口可以看到完整提示")
      expect(row(first.id)).not.toContain("窄窗口")
      expect(row(second.id)).not.toContain("输入错误密码查看提示。")
    } finally {
      await daemon.close()
    }
  })

  it("shows evidence and human checks on the actual OA delivery receipt without opening Progress", async () => {
    useProgressBoardEnabled().value = false
    const { wrapper, daemon, liveApi, waitForUi, deliver, workerCalls } = await mountWithDaemon(async packet => {
      if (packet.message === "先记下页面布局") return { reason: "record", actions: [{ kind: "record_backlog", title: "检查页面布局", scope: "检查页面布局" }] }
      const ticketId = packet.focusTicketId ?? (packet.cards as SuperTicket[])[0]?.id
      return { reason: "explicit request", actions: [String(packet.message) === "开始检查"
        ? { kind: "claim", ticketId, prompt: "检查页面布局" }
        : { kind: "deliver", ticketId, summary: "已调整页面布局", evidence: ["窄屏截图已生成"], humanChecks: ["核对小窗口的按钮"] }] }
    })
    const snapshot = () => liveApi.snapshot({ workspaceId: "ws-1" })
    try {
      await flushPromises()
      const composer = wrapper.get("textarea")
      async function say(text: string) {
        await composer.setValue(text)
        await composer.trigger("keydown", { key: "Enter" })
        await flushPromises()
      }
      await say("先记下页面布局")
      await waitForUi(async () => (await snapshot()).tickets.length === 1, "recorded")
      await say("开始检查")
      await waitForUi(async () => (await snapshot()).tickets[0]?.executionState === "running", "started")
      deliver((await snapshot()).tickets[0]!.sessionId!, "等待你确认页面布局。")
      await waitForUi(async () => (await snapshot()).tickets[0]?.executionState === "waiting_input", "worker stopped for confirmation")
      await say("确认布局并登记交付")
      await waitForUi(async () => (await snapshot()).tickets[0]?.stage === "completed", "OA delivery recorded")
      window.dispatchEvent(new Event("online"))
      await flushPromises()
      expect(wrapper.find("[data-progress-board-toggle]").exists()).toBe(false)
      const receipt = (await snapshot()).messages.findLast(message => message.role === "assistant" && message.text.includes("已记录交付"))!
      const row = wrapper.get(`[data-super-message="${receipt.id}"]`).text()
      for (const text of ["已调整页面布局", "窄屏截图已生成", "核对小窗口的按钮"]) expect(row).toContain(text)
      expect(workerCalls.filter(call => call.method === "_deskfleet/input/submit")).toHaveLength(1)
    } finally {
      await daemon.close()
    }
  })

  it("edits an unclaimed ticket from OA while Progress is disabled, preserving identity and rejecting stale edits", async () => {
    useProgressBoardEnabled().value = false
    const { wrapper, liveApi, daemon, workerCalls } = await mountWithDaemon(async () => { throw new Error("Manual edits must not route") })
    const workspaceId = "ws-1"
    try {
      const created = await liveApi.createBacklogTicket!({ workspaceId, requestId: "idea-edit", title: "原事项" })
      const ticketId = created.tickets[0]!.id
      window.dispatchEvent(new Event("online"))
      await flushPromises()
      expect(wrapper.find("[data-progress-board-toggle]").exists()).toBe(false)
      const trigger = wrapper.get("[data-tickets-menu]")
      await trigger.trigger("click")
      await flushPromises()
      const menu = new DOMWrapper(document.getElementById(trigger.attributes("aria-controls")!)!)
      const edit = menu.get(`[data-ticket-menu-edit="${ticketId}"]`)
      await edit.trigger("click")
      const form = () => menu.get("[data-board-edit-form]")
      await form().get("input").setValue("更新事项")
      await form().trigger("submit")
      await flushPromises()
      expect((await liveApi.snapshot({ workspaceId })).tickets).toMatchObject([{ id: ticketId, title: "更新事项", scope: "更新事项", stage: "backlog" }])
      await edit.trigger("click")
      await form().get("textarea").setValue("草稿")
      await liveApi.updateBacklogTicket!({ workspaceId, ticketId, scope: "另一位用户的新范围" })
      window.dispatchEvent(new Event("online"))
      await flushPromises()
      await form().trigger("submit")
      await flushPromises()
      expect((form().get("textarea").element as HTMLTextAreaElement).value).toBe("草稿")
      expect((await liveApi.snapshot({ workspaceId })).tickets[0]?.scope).toBe("另一位用户的新范围")
      expect(workerCalls).toHaveLength(0)
    } finally {
      await daemon.close()
    }
  })

  it("E2E (isolated UI <-> real SuperAgentService): single ticket ID flows through Backlog create -> edit -> quote -> OA claim -> pause -> archive -> restore (stays paused, 0 dispatches) -> resume (1 dispatch)", async () => {
    const { wrapper, liveApi, daemon, waitForUi, workerCalls } = await mountWithDaemon(async packet => ({
      reason: "claim quoted backlog card for explicit execution request",
      actions: [{ kind: "claim", ticketId: (packet.quote as { ticketId: string }).ticketId, prompt: String(packet.message) }],
    }))
    try {
      await flushPromises()
      await nextTick()

      // 1. Open Progress board and create a Backlog card via the UI form (0 dispatches!).
      await wrapper.get("[data-progress-board-toggle]").trigger("click")
      await nextTick()
      await wrapper.get("[data-board-backlog-new]").trigger("click")
      await nextTick()
      await wrapper.get("#board-new-title").setValue("端到端同卡事项")
      expect(wrapper.get("[data-board-backlog-form]").findAll("input, textarea")).toHaveLength(1)
      await wrapper.get("[data-board-backlog-form]").trigger("submit")
      await flushPromises()
      await nextTick()
      const backlogCards = wrapper.findAll("[data-board-column='backlog'] [data-board-card]")
      expect(backlogCards.length).toBe(1)
      const ticketId = backlogCards[0]!.attributes("data-board-card")!
      expect(workerCalls.length).toBe(0)

      await backlogCards[0]!.get("[data-board-action='edit']").trigger("click")
      const editor = backlogCards[0]!.get("[data-board-edit-form]")
      await editor.get("input").setValue("端到端同卡事项（已编辑）")
      await editor.trigger("submit")
      await flushPromises()
      expect(workerCalls).toHaveLength(0)
      const created = (await liveApi.snapshot({ workspaceId: "ws-1" })).tickets[0]!
      expect(created).toMatchObject({ id: ticketId, title: "端到端同卡事项（已编辑）", scope: "端到端同卡事项（已编辑）", stage: "backlog" })
      await wrapper.get("[data-tickets-menu]").trigger("click")
      await flushPromises()
      const menuTitle = document.querySelector(`[data-sa-ticket-menu-title][data-sa-ticket-id="${ticketId}"]`)
      expect(menuTitle?.textContent).toBe(created.title)
      await wrapper.get("[data-tickets-menu]").trigger("click")
      await flushPromises()
      await wrapper.get("[data-progress-board-toggle]").trigger("click")
      await flushPromises()

      // 2. Quote the Backlog card into composer, send clear instruction -> real OA claims the SAME ticket ID!
      await wrapper.get(`[data-board-card="${ticketId}"] [data-board-action="quote"]`).trigger("click")
      await nextTick()
      expect(wrapper.find("[data-composer-ticket-quote]").text()).toContain("端到端同卡事项")
      await liveApi.send({ workspaceId: "ws-1", messageId: "e2e-claim", text: "现在按具体错误提示实现它", quotedTicketId: ticketId })
      await waitForUi(async () => {
        const s = await liveApi.snapshot({ workspaceId: "ws-1" })
        return s.tickets.find(t => t.id === ticketId)?.executionState === "running"
      }, "claimed and running in daemon")
      // Sync component view via real refresh (simulate live poll / snapshot update)
      await wrapper.get("[data-progress-board-toggle]").trigger("click")
      await nextTick()
      // Force refresh through reconnect event
      window.dispatchEvent(new Event("online"))
      await flushPromises()
      await nextTick()
      await wrapper.get("[data-progress-board-toggle]").trigger("click")
      await flushPromises()
      await nextTick()

      const runningCard = wrapper.find(`[data-board-column='in_progress'] [data-board-card='${ticketId}']`)
      expect(runningCard.exists()).toBe(true)
      expect(runningCard.find("[data-board-action='archive']").exists()).toBe(false)

      // 3. Click 「暂停事项」 -> real daemon cancels turn -> card moves to Paused zone!
      await runningCard.get("[data-board-action='pause']").trigger("click")
      await waitForUi(async () => {
        const s = await liveApi.snapshot({ workspaceId: "ws-1" })
        return s.tickets.find(t => t.id === ticketId)?.executionState === "paused"
      }, "paused in daemon")
      window.dispatchEvent(new Event("online"))
      await flushPromises()
      await nextTick()
      const pausedCard = wrapper.find(`[data-board-paused-zone] [data-board-card='${ticketId}']`)
      expect(pausedCard.exists()).toBe(true)
      const submitsBeforeArchive = workerCalls.filter(c => c.method === "_deskfleet/input/submit").length

      // 4. Archive paused card via real daemon + confirm -> moves to Archived column.
      const beforeArch = (await liveApi.snapshot({ workspaceId: "ws-1" })).tickets.find(t => t.id === ticketId)!
      await liveApi.archiveTicket!({ workspaceId: "ws-1", ticketId, sessionId: beforeArch.sessionId!, archived: true, operationId: "e2e-arch", expectedVersion: beforeArch.stateVersion })
      window.dispatchEvent(new Event("online"))
      await flushPromises()
      await nextTick()
      expect(wrapper.find(`[data-board-column='archived'] [data-board-card='${ticketId}']`).exists()).toBe(true)
      expect(wrapper.find(`[data-board-column='archived'] [data-board-card='${ticketId}'] [data-board-action='restore']`).exists()).toBe(true)

      // 5. Restore archived card -> returns to Paused zone with ZERO dispatches!
      await wrapper.get(`[data-board-card='${ticketId}'] [data-board-action='restore']`).trigger("click")
      await flushPromises()
      expect(document.querySelector("[data-board-card-details]")).toBeNull()
      expect((await liveApi.snapshot({ workspaceId: "ws-1" })).tickets.find(t => t.id === ticketId)?.archiveState).toBe("archived")
      const confirm = new DOMWrapper(document.body).get("[data-confirm-cancel]").element.closest('[role="dialog"]')!
      await new DOMWrapper(confirm).findAll("button").find(button => button.text() === "恢复事项")!.trigger("click")
      await flushPromises()
      window.dispatchEvent(new Event("online"))
      await flushPromises()
      await nextTick()
      expect(wrapper.find(`[data-board-paused-zone] [data-board-card='${ticketId}']`).exists()).toBe(true)
      expect(workerCalls.filter(c => c.method === "_deskfleet/input/submit").length).toBe(submitsBeforeArchive)

      // 6. Click 「继续执行」 in Paused zone -> exact 1 dispatch on SAME ticket & session, leaves Paused zone!
      await wrapper.get(`[data-board-paused-zone] [data-board-card='${ticketId}'] [data-board-action='resume']`).trigger("click")
      await waitForUi(async () => {
        const s = await liveApi.snapshot({ workspaceId: "ws-1" })
        return s.tickets.find(t => t.id === ticketId)?.executionState === "running"
      }, "resumed running in daemon")
      window.dispatchEvent(new Event("online"))
      await flushPromises()
      await nextTick()
      expect(wrapper.find("[data-board-paused-zone]").exists()).toBe(false)
      expect(wrapper.find(`[data-board-column='in_progress'] [data-board-card='${ticketId}']`).exists()).toBe(true)
      expect(workerCalls.filter(c => c.method === "_deskfleet/input/submit").length).toBe(submitsBeforeArchive + 1)
      expect(workerCalls.filter(c => c.method === "_deskfleet/session/create").length).toBe(1)
    } finally {
      await daemon.close()
    }
  })

  it("Round 0 UI regressions: canRetryDispatch gating, nonResumableHint + pendingDecision alongside error, Backlog form preserves input on RPC failure, and archived quote auto-clear", async () => {
    const snap = ref(makeSnapshot({
      tickets: [
        makeTicket({ id: "t-backlog", title: "待办卡", stage: "backlog", executionState: "idle", round: 0 }),
        makeTicket({ id: "t-failed-noretry", title: "无失败意图的异常卡", stage: "in_progress", executionState: "dispatch_failed", status: "blocked", dispatchError: "外部取消", round: 1 }),
        makeTicket({
          id: "t-paused-nonresumable",
          title: "不可续跑的暂停卡",
          stage: "in_progress",
          executionState: "paused",
          status: "stopped",
          dispatchError: "上次续跑失败",
          round: 1,
          sessionId: "s-nr",
          workerContext: "directory",
          pauseState: {
            state: "paused",
            requestedAt: "2026-04-17T00:00:00.000Z",
            confirmedAt: "2026-04-17T00:00:02.000Z",
            actor: "user",
            pendingDecision: "确认目标分支",
            sessionResumable: false,
          },
        }),
      ],
    }))
    const { wrapper } = await mountWorkspaceView(snap, {
      createBacklogTicket: vi.fn(async () => { throw new Error("Simulated save error") }),
    })

    await wrapper.get("[data-progress-board-toggle]").trigger("click")
    await nextTick()

    // #13: Retry dispatch button hidden when canRetryDispatch is not true.
    const noRetryCard = wrapper.get("[data-board-card='t-failed-noretry']")
    expect(noRetryCard.find("[data-board-action='retry-dispatch']").exists()).toBe(false)

    // #15: Paused card shows dispatchError, pendingDecision, AND nonResumableHint simultaneously.
    const nrCard = wrapper.get("[data-board-card='t-paused-nonresumable']")
    expect(nrCard.find("[data-board-card-error]").text()).toContain("上次续跑失败")
    expect(nrCard.find("[data-board-card-pending-decision]").text()).toContain("确认目标分支")
    expect(nrCard.find("[data-board-card-non-resumable]").exists()).toBe(true)

    // #18: Failed Backlog creation preserves user input and keeps form open.
    await wrapper.get("[data-board-backlog-new]").trigger("click")
    await nextTick()
    await wrapper.get("#board-new-title").setValue("不能丢失的草稿标题")
    await wrapper.get("[data-board-backlog-form]").trigger("submit")
    await flushPromises()
    await nextTick()
    expect(wrapper.find("[data-board-backlog-form]").exists()).toBe(true)
    expect((wrapper.get("#board-new-title").element as HTMLInputElement).value).toBe("不能丢失的草稿标题")

    // #17: Archiving a currently quoted ticket auto-clears the composer quote chip.
    await wrapper.get("[data-board-card='t-backlog'] [data-board-action='quote']").trigger("click")
    await nextTick()
    expect(wrapper.find("[data-composer-ticket-quote]").exists()).toBe(true)
    snap.value = {
      ...snap.value,
      tickets: snap.value.tickets.map(t => t.id === "t-backlog" ? { ...t, archiveState: "archived", archivedFrom: "backlog" } : t),
    }
    window.dispatchEvent(new Event("online"))
    await flushPromises()
    await nextTick()
    expect(wrapper.find("[data-composer-ticket-quote]").exists()).toBe(false)
  })
})
