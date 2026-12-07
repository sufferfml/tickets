import type { DeskfleetDesktopApi, SuperAgentApi } from "@deskfleet/client/desktop-api"
import { getClient } from "@deskfleet/client/platform"
import {
  extractSaVisibleMarkers,
  type SuperMessage,
  type SuperMessageTicketLinks,
  type SuperSnapshot,
  type SuperTicket,
} from "@deskfleet/protocol/super-agent"
import { DOMWrapper, flushPromises, mount, type VueWrapper } from "@vue/test-utils"
import { createPinia, disposePinia } from "pinia"
import { afterEach, expect, test, vi } from "vitest"
import { createMemoryHistory, createRouter } from "vue-router"
import { platformClientKey } from "../composables/usePlatformClient.ts"
import { i18n } from "../i18n/index.ts"
import WorkspaceAgentView from "./WorkspaceAgentView.vue"

const makeTicket = (id: string, title: string, extra: Partial<SuperTicket> = {}): SuperTicket => ({
  id,
  title,
  scope: title,
  summary: "",
  provider: "codex",
  updatedAt: "2026-11-27T12:00:00.000Z",
  ...extra,
})

const makeMessage = (id: string, extra: Partial<SuperMessage> = {}): SuperMessage => ({
  id,
  role: "user",
  text: id,
  createdAt: "2026-11-27T12:00:00.000Z",
  ...extra,
})

const makeRoom = (extra: Partial<SuperSnapshot> = {}): SuperSnapshot => ({
  workspaceId: "ws-1",
  provider: "codex",
  supportsTicketArchive: true,
  supportsTicketLinks: true,
  tickets: [],
  messages: [],
  ...extra,
})

let wrappers: VueWrapper[] = []
let pinia: ReturnType<typeof createPinia> | undefined
const originalLocale = i18n.global.locale.value

async function mountView(
  initial: SuperSnapshot,
  locale: "zh-cmn-Hans-CN" | "en-US" = "zh-cmn-Hans-CN",
  options: { ios?: boolean; deferReply?: boolean; platform?: DeskfleetDesktopApi["platform"] } = {},
) {
  i18n.global.locale.value = locale
  let state: SuperSnapshot = initial
  let createdSeq = 0
  let replySeq = 0
  const pendingReplies = new Map<string, { attribution: string | null | undefined; resolveReply: (text?: string) => string }>()
  const api: SuperAgentApi = {
    snapshot: vi.fn<SuperAgentApi["snapshot"]>(async () => state),
    stop: vi.fn<NonNullable<SuperAgentApi["stop"]>>(async () => state),
    archiveTicket: vi.fn<NonNullable<SuperAgentApi["archiveTicket"]>>(async ({ ticketId, archived }) => {
      state = {
        ...state,
        tickets: state.tickets.map(item => item.id === ticketId ? { ...item, archiveState: archived ? "archived" : undefined } : item),
      }
      return state
    }),
    send: vi.fn<SuperAgentApi["send"]>(async request => {
      const links = request.attributionTicketId === undefined
        ? undefined
        : request.attributionTicketId === null
          ? []
          : [request.attributionTicketId]
      const nextLinks: SuperMessageTicketLinks = { ...(state.messageTicketLinks ?? {}) }
      if (links !== undefined) nextLinks[request.messageId] = [...links]
      const userMsg = makeMessage(request.messageId, {
        text: request.text,
        replyTo: request.replyTo,
        state: options.deferReply ? "routing" : "answered",
        ...(links !== undefined ? { ticketIds: [...links] } : {}),
      })
      const appendReply = (replyText = `OA 答复：${request.text}`) => {
        const replyId = `oa-reply-${++replySeq}`
        const updatedLinks: SuperMessageTicketLinks = { ...(state.messageTicketLinks ?? {}) }
        if (links !== undefined) updatedLinks[replyId] = [...links]
        const replyMsg = makeMessage(replyId, {
          role: "assistant",
          text: replyText,
          sourceMessageId: request.messageId,
          visibleSeq: state.messages.length + 10,
          ...(links !== undefined ? { ticketIds: [...links] } : {}),
        })
        state = {
          ...state,
          ...(Object.keys(updatedLinks).length ? { messageTicketLinks: updatedLinks } : {}),
          messages: [
            ...state.messages.map(m => m.id === request.messageId ? { ...m, state: "answered" as const } : m),
            replyMsg,
          ],
        }
        return replyId
      }
      state = {
        ...state,
        ...(Object.keys(nextLinks).length ? { messageTicketLinks: nextLinks } : {}),
        messages: [...state.messages, userMsg],
      }
      if (options.deferReply) {
        pendingReplies.set(request.messageId, { attribution: request.attributionTicketId, resolveReply: appendReply })
      } else {
        appendReply()
      }
      return state
    }),
    correct: vi.fn<SuperAgentApi["correct"]>(async () => state),
    linkMessage: vi.fn<NonNullable<SuperAgentApi["linkMessage"]>>(async ({ messageId, ticketIds }) => {
      const target = state.messages.find(m => m.id === messageId)
      const parentId = target?.role === "assistant" && target.sourceMessageId ? target.sourceMessageId : target?.role === "user" ? target.id : undefined
      const affected = new Set<string>([messageId])
      if (parentId) {
        affected.add(parentId)
        for (const msg of state.messages) {
          if (msg.role === "assistant" && msg.sourceMessageId === parentId && msg.kind !== "dispatch") affected.add(msg.id)
        }
      }
      const nextLinks: SuperMessageTicketLinks = { ...(state.messageTicketLinks ?? {}) }
      for (const id of affected) nextLinks[id] = [...ticketIds]
      state = {
        ...state,
        messageTicketLinks: nextLinks,
        messages: state.messages.map(msg => affected.has(msg.id) ? { ...msg, ticketIds: [...ticketIds] } : msg),
      }
      return state
    }),
    createTicket: vi.fn<NonNullable<SuperAgentApi["createTicket"]>>(async ({ messageId, title, scope }) => {
      const newTicket = makeTicket(`manual-${++createdSeq}`, title, {
        scope: scope ?? title,
        accentSlot: (10 + createdSeq) % 48,
      })
      const target = state.messages.find(m => m.id === messageId)
      const parentId = target?.role === "assistant" && target.sourceMessageId ? target.sourceMessageId : target?.role === "user" ? target.id : undefined
      const affected = new Set<string>([messageId])
      if (parentId) {
        affected.add(parentId)
        for (const msg of state.messages) {
          if (msg.role === "assistant" && msg.sourceMessageId === parentId && msg.kind !== "dispatch") affected.add(msg.id)
        }
      }
      const nextLinks: SuperMessageTicketLinks = { ...(state.messageTicketLinks ?? {}) }
      for (const id of affected) {
        const prev = nextLinks[id] ?? state.messages.find(m => m.id === id)?.ticketIds ?? []
        nextLinks[id] = [...new Set([...prev, newTicket.id])]
      }
      state = {
        ...state,
        tickets: [...state.tickets, newTicket],
        messageTicketLinks: nextLinks,
        messages: state.messages.map(msg => affected.has(msg.id) ? { ...msg, ticketIds: nextLinks[msg.id] } : msg),
      }
      return state
    }),
    settings: vi.fn<SuperAgentApi["settings"]>(async () => state),
    archiveFollowUpRun: vi.fn<NonNullable<SuperAgentApi["archiveFollowUpRun"]>>(async () => state),
  }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", name: "new-session", component: {} },
      { path: "/workspaces/:workspaceId/agent", name: "workspace-agent", component: {} },
      { path: "/sessions/:sessionId", name: "session", component: {} },
      { path: "/schedules/:scheduleId?", name: "schedules", component: {} },
      { path: "/settings/agents", name: "settings-agents", component: {} },
    ],
  })
  await router.push({ name: "workspace-agent", params: { workspaceId: initial.workspaceId ?? "ws-1" } })
  pinia = createPinia()
  const wrapper = mount(WorkspaceAgentView, {
    props: { api, workspaceId: initial.workspaceId },
    attachTo: document.body,
    global: {
      plugins: [pinia, i18n, router],
      provide: {
        ...((options.ios || options.platform) && {
          [platformClientKey as symbol]: {
            ...getClient(),
            platform: options.ios ? "web" : (options.platform ?? getClient().platform),
            mobile: !!options.ios,
            remoteWorkspaceAgent: !!options.ios,
          },
        }),
      },
      stubs: {
        PaneHeader: { template: '<header><slot/><slot name="actions"/></header>' },
        AgentMarkdown: { props: ["text"], template: "<span>{{ text }}</span>" },
      },
    },
  })
  wrappers.push(wrapper)
  await flushPromises()
  return { wrapper, api, getState: () => state, update: (next: SuperSnapshot) => { state = next }, pendingReplies }
}

async function openAttributionMenu(wrapper: VueWrapper) {
  const trigger = wrapper.get("[data-composer-attribution-trigger]")
  await trigger.trigger("pointerdown", { button: 0, ctrlKey: false })
  await trigger.trigger("click")
  await flushPromises()
  const menu = document.body.querySelector<HTMLElement>("[data-composer-attribution-menu]")
  expect(menu, "expected composer attribution dropdown menu to open").toBeTruthy()
  return new DOMWrapper(menu!)
}

async function openTicketsPanel(wrapper: VueWrapper) {
  const trigger = wrapper.get("[data-tickets-menu]")
  await trigger.trigger("click")
  await flushPromises()
  return new DOMWrapper(document.getElementById(trigger.attributes("aria-controls")!)!)
}

function renderedMessageIds(wrapper: VueWrapper): string[] {
  return wrapper.findAll<HTMLElement>("[data-super-message]").map(el => el.attributes("data-super-message")!)
}

afterEach(() => {
  for (const w of wrappers.splice(0)) w.unmount()
  if (pinia) { disposePinia(pinia); pinia = undefined }
  i18n.global.locale.value = originalLocale
  vi.restoreAllMocks()
})

test("core acceptance UI: discussion A -> interjection B -> quote A to execute; focus A shows only A chain in order; show all restores B and scroll position", async () => {
  const ticketA = makeTicket("ticket-a", "SA 配色方案", { accentSlot: 5, status: undefined })
  const initial = makeRoom({
    tickets: [ticketA],
    messageTicketLinks: {
      "disc-a-q": [ticketA.id],
      "disc-a-a": [ticketA.id],
      "exec-a-u": [ticketA.id],
      "exec-a-w": [ticketA.id],
    },
    messages: [
      makeMessage("disc-a-q", { role: "user", text: "怎么给 SA 事项配色？", state: "answered", ticketIds: [ticketA.id] }),
      makeMessage("disc-a-a", { role: "assistant", text: "用 48 色 OKLab 方案。", sourceMessageId: "disc-a-q", ticketIds: [ticketA.id] }),
      makeMessage("interject-b-q", { role: "user", text: "顺便问一下 B 怎么配置？", state: "answered" }),
      makeMessage("interject-b-a", { role: "assistant", text: "B 在 settings.json 里配置。", sourceMessageId: "interject-b-q" }),
      makeMessage("exec-a-u", { role: "user", text: "认可，按这个方案开发", replyTo: "disc-a-a", state: "assigned", ticketId: ticketA.id, ticketIds: [ticketA.id] }),
      makeMessage("exec-a-w", { role: "worker", text: "配色方案已完成。", sourceMessageId: "exec-a-u", ticketId: ticketA.id, ticketIds: [ticketA.id], workerEvent: "result" }),
    ],
  })

  const { wrapper } = await mountView(initial, "zh-cmn-Hans-CN")

  // Full view: coloring reads the exact same canonical record as focus (A messages have slot 5 colored detail toggle + SA role dot + quote rail; B stays neutral; no generic outer frame rails)
  expect(renderedMessageIds(wrapper)).toEqual(["disc-a-q", "disc-a-a", "interject-b-q", "interject-b-a", "exec-a-u", "exec-a-w"])
  expect(wrapper.findAll("[data-sa-ticket-badge]")).toHaveLength(0)
  expect(wrapper.findAll("[data-sa-accent-rail]")).toHaveLength(0)
  for (const id of ["disc-a-q", "disc-a-a", "exec-a-u", "exec-a-w"]) {
    const row = wrapper.get(`[data-super-message="${id}"]`)
    expect(row.get("[data-execution-toggle]").attributes("data-sa-accent-slot")).toBe("5")
    expect(row.get("[data-execution-toggle] [data-sa-ticket-label]").attributes("data-sa-ticket-id")).toBe(ticketA.id)
    expect(row.get("[data-execution-toggle] [data-sa-ticket-label]").text()).toBe(ticketA.title)
  }
  expect(wrapper.get('[data-super-message="disc-a-a"] [data-sa-role-dot]').attributes("data-sa-accent-slot")).toBe("5")
  expect(wrapper.get('[data-super-message="exec-a-u"] [data-reply-quote="disc-a-a"]').attributes("data-sa-accent-slot")).toBe("5")
  for (const id of ["interject-b-q", "interject-b-a"]) {
    const row = wrapper.get(`[data-super-message="${id}"]`)
    expect(row.find("[data-sa-ticket-label]").exists()).toBe(false)
    expect(row.find("[data-sa-role-dot]").exists()).toBe(false)
  }

  // Record a non-bottom scroll position before entering focus
  const viewport = wrapper.get<HTMLElement>("[data-session-scroll-viewport]")
  Object.defineProperties(viewport.element, {
    scrollHeight: { configurable: true, value: 2400 },
    clientHeight: { configurable: true, value: 400 },
  })
  viewport.element.scrollTop = 360
  await viewport.trigger("scroll")

  // Ticket list popover keeps Locate and Archive, and adds Focus right beside Locate
  const panel = await openTicketsPanel(wrapper)
  expect(panel.find(`button[aria-label="${i18n.global.t("superAgent.locateTicketMessage", { name: ticketA.title })}"]`).exists()).toBe(true)
  expect(panel.find(`button[aria-label="${i18n.global.t("superAgent.archiveTicket")} · ${ticketA.title}"]`).exists()).toBe(true)
  const focusBtn = panel.get(`[data-ticket-focus-id="${ticketA.id}"]`)
  expect(focusBtn.attributes("aria-label")).toBe(i18n.global.t("superAgent.focusTicket", { name: ticketA.title }))

  // Click Focus on A
  await focusBtn.trigger("click")
  await flushPromises()

  // Persistent top banner shows "聚焦中：SA 配色方案｜显示全部"
  const banner = wrapper.get("[data-ticket-focus-banner]")
  expect(banner.text()).toContain(`聚焦中：${ticketA.title}`)
  expect(banner.get("[data-ticket-focus-exit]").text()).toBe("显示全部")

  // Focused view displays ONLY A's Q&A, execution, and worker report in chronological order; B is hidden
  expect(renderedMessageIds(wrapper)).toEqual(["disc-a-q", "disc-a-a", "exec-a-u", "exec-a-w"])
  expect(wrapper.find('[data-super-message="interject-b-q"]').exists()).toBe(false)
  expect(wrapper.find('[data-super-message="interject-b-a"]').exists()).toBe(false)

  // Click "显示全部": exits focus, B stays right in place, and scroll position restores to 360
  await banner.get("[data-ticket-focus-exit]").trigger("click")
  await flushPromises()
  expect(wrapper.find("[data-ticket-focus-banner]").exists()).toBe(false)
  expect(renderedMessageIds(wrapper)).toEqual(["disc-a-q", "disc-a-a", "interject-b-q", "interject-b-a", "exec-a-u", "exec-a-w"])
  expect(viewport.element.scrollTop).toBe(360)
})

test("background reference does not leak across tickets; multi-ticket discussion appears in every corresponding focus view with one original copy", async () => {
  const ticketA = makeTicket("ta", "前端方案", { accentSlot: 2 })
  const ticketB = makeTicket("tb", "后端方案", { accentSlot: 21 })
  const ticketC = makeTicket("tc", "背景参考说明", { accentSlot: 33 })
  const { wrapper } = await mountView(makeRoom({
    supportsReplyFeedback: true,
    tickets: [ticketA, ticketB, ticketC],
    messageTicketLinks: {
      "shared-q": [ticketA.id, ticketB.id],
      "shared-a": [ticketA.id, ticketB.id],
      "split-exec": [ticketA.id, ticketB.id],
      "a-report": [ticketA.id],
      "b-report": [ticketB.id],
      "c-bg-ref": [ticketC.id],
    },
    messages: [
      makeMessage("shared-q", { role: "user", text: "拆解前后端方案", state: "answered", ticketIds: [ticketA.id, ticketB.id] }),
      makeMessage("shared-a", { role: "assistant", text: "前后端共用设计文档", sourceMessageId: "shared-q", ticketIds: [ticketA.id, ticketB.id] }),
      makeMessage("split-exec", { role: "user", text: "拆成前后端分别开发", replyTo: "shared-a", state: "assigned", ticketIds: [ticketA.id, ticketB.id] }),
      makeMessage("d-a", { role: "assistant", kind: "dispatch", text: ticketA.title, ticketId: ticketA.id, sourceMessageId: "split-exec" }),
      makeMessage("d-b", { role: "assistant", kind: "dispatch", text: ticketB.title, ticketId: ticketB.id, sourceMessageId: "split-exec" }),
      makeMessage("a-report", { role: "worker", text: "前端完成", sourceMessageId: "split-exec", ticketId: ticketA.id, workerEvent: "result" }),
      makeMessage("b-report", { role: "worker", text: "后端完成", sourceMessageId: "split-exec", ticketId: ticketB.id, workerEvent: "result" }),
      makeMessage("c-bg-ref", { role: "user", text: "参考 A 的方案，给 C 写说明", replyTo: "shared-a", state: "assigned", ticketId: ticketC.id }),
    ],
    feedback: {
      cursor: 2,
      previewGeneration: "g1",
      processes: [],
      items: [
        { itemId: "ms-a", kind: "milestone", sourceMessageId: "split-exec", revision: 0, ticketId: ticketA.id, text: "前端里程碑", status: "completed", seq: 1, createdAt: "now", updatedAt: "now" },
        { itemId: "ms-b", kind: "milestone", sourceMessageId: "split-exec", revision: 0, ticketId: ticketB.id, text: "后端里程碑", status: "completed", seq: 2, createdAt: "now", updatedAt: "now" },
      ],
    },
  }))

  // Multi-ticket shared discussion: NO SA role dot, BOTH colored ticket names rendered in toggle, single copy in DOM
  expect(wrapper.findAll('[data-super-message="shared-a"]')).toHaveLength(1)
  const sharedRow = wrapper.get('[data-super-message="shared-a"]')
  expect(sharedRow.find("[data-sa-role-dot]").exists()).toBe(false)
  expect(sharedRow.findAll('[data-execution-toggle] [data-sa-ticket-label]').map(el => [
    el.attributes("data-sa-ticket-id"),
    el.attributes("data-sa-accent-slot"),
    el.text(),
  ])).toEqual([
    [ticketA.id, "2", ticketA.title],
    [ticketB.id, "21", ticketB.title],
  ])
  // Cross-ticket background reference (c-bg-ref belongs to C, quotes multi-ticket shared-a): quote bar must NOT borrow C's slot 33!
  expect(wrapper.get('[data-super-message="c-bg-ref"] [data-reply-quote="shared-a"]').attributes("data-sa-accent-slot")).toBeUndefined()

  // Focus A: sees shared discussion + split exec + A milestone + A report; NOT B milestone/report or C
  let panel = await openTicketsPanel(wrapper)
  await panel.get(`[data-ticket-focus-id="${ticketA.id}"]`).trigger("click")
  await flushPromises()
  expect(renderedMessageIds(wrapper)).toEqual(["shared-q", "shared-a", "split-exec", "a-report"])
  expect(wrapper.find('[data-feedback-milestone="ms-a"]').exists()).toBe(true)
  expect(wrapper.find('[data-feedback-milestone="ms-b"]').exists()).toBe(false)

  // Focus B: sees the SAME shared discussion + split exec + B milestone + B report; NOT A report or C
  panel = await openTicketsPanel(wrapper)
  await panel.get(`[data-ticket-focus-id="${ticketB.id}"]`).trigger("click")
  await flushPromises()
  expect(renderedMessageIds(wrapper)).toEqual(["shared-q", "shared-a", "split-exec", "b-report"])
  expect(wrapper.find('[data-feedback-milestone="ms-a"]').exists()).toBe(false)
  expect(wrapper.find('[data-feedback-milestone="ms-b"]').exists()).toBe(true)

  // Focus C (background reference): sees ONLY c-bg-ref, NOT shared-q / shared-a
  panel = await openTicketsPanel(wrapper)
  await panel.get(`[data-ticket-focus-id="${ticketC.id}"]`).trigger("click")
  await flushPromises()
  expect(renderedMessageIds(wrapper)).toEqual(["c-bg-ref"])
})

test("unattributed message offers '关联到事项…' and explicit '创建事项'; manual attribution edit syncs badges, colors, and focus filter", async () => {
  const ticketA = makeTicket("ta", "事项甲", { accentSlot: 4 })
  const ticketB = makeTicket("tb", "事项乙", { accentSlot: 18 })
  const { wrapper, api } = await mountView(makeRoom({
    tickets: [ticketA, ticketB],
    messageTicketLinks: {
      "m-a": [ticketA.id],
    },
    messages: [
      makeMessage("m-a", { role: "user", text: "事项甲任务", state: "assigned", ticketId: ticketA.id, ticketIds: [ticketA.id] }),
      makeMessage("u-free", { role: "user", text: "帮我看个独立结论", state: "answered" }),
      makeMessage("a-free", { role: "assistant", text: "这是未归属的直接回答", sourceMessageId: "u-free" }),
    ],
  }), "zh-cmn-Hans-CN")

  // Unattributed discussion stays in conversation without creating a ticket row (only 2 tickets)
  expect(wrapper.get("[data-tickets-menu]").text()).toBe("事项（2）")

  // Unattributed SA reply shows "关联到事项…" instead of a ticket name / "修改归属"
  const freeRow = wrapper.get('[data-super-message="a-free"]')
  expect(freeRow.get("[data-execution-toggle]").text()).toContain("关联到事项…")
  expect(freeRow.find("[data-sa-ticket-label]").exists()).toBe(false)

  // Attributed message shows colored ticket name on the detail toggle -> "修改归属"
  const rowA = wrapper.get('[data-super-message="m-a"]')
  expect(rowA.get("[data-execution-toggle]").text()).toBe(ticketA.title)
  expect(rowA.get("[data-execution-toggle]").attributes("data-sa-accent-slot")).toBe("4")
  await rowA.get("[data-execution-toggle]").trigger("click")
  expect(rowA.get("[data-message-edit-attribution]").text()).toBe("修改归属")

  // Link unattributed discussion to ticketA via "关联到事项…"
  await freeRow.get("[data-execution-toggle]").trigger("click")
  await flushPromises()
  await freeRow.get(`[data-link-ticket-option="${ticketA.id}"]`).trigger("change")
  await freeRow.get("[data-link-tickets-form]").trigger("submit")
  await flushPromises()
  expect(api.linkMessage).toHaveBeenCalledWith({ workspaceId: "ws-1", messageId: "a-free", ticketIds: [ticketA.id] })

  // Immediately synchronized: BOTH u-free & a-free show ticketA's colored label & a-free shows slot 4 SA role dot
  for (const id of ["u-free", "a-free"]) {
    const r = wrapper.get(`[data-super-message="${id}"]`)
    expect(r.get("[data-execution-toggle] [data-sa-ticket-label]").attributes("data-sa-accent-slot")).toBe("4")
    expect(r.get("[data-execution-toggle] [data-sa-ticket-label]").text()).toBe(ticketA.title)
  }
  expect(wrapper.get('[data-super-message="a-free"] [data-sa-role-dot]').attributes("data-sa-accent-slot")).toBe("4")

  // Focus A now includes u-free and a-free
  let panel = await openTicketsPanel(wrapper)
  await panel.get(`[data-ticket-focus-id="${ticketA.id}"]`).trigger("click")
  await flushPromises()
  expect(renderedMessageIds(wrapper)).toEqual(["m-a", "u-free", "a-free"])

  // Now edit attribution of a-free (using retained "修改归属") from A -> B while still inspecting
  const focusedFreeRow = wrapper.get('[data-super-message="a-free"]')
  await focusedFreeRow.get("[data-execution-toggle]").trigger("click")
  await focusedFreeRow.get("[data-message-edit-attribution]").trigger("click")
  await focusedFreeRow.get(`[data-link-ticket-option="${ticketA.id}"]`).trigger("change")
  await focusedFreeRow.get(`[data-link-ticket-option="${ticketB.id}"]`).trigger("change")
  await focusedFreeRow.get("[data-link-tickets-form]").trigger("submit")
  await flushPromises()

  // Immediately removed from Focus A!
  expect(renderedMessageIds(wrapper)).toEqual(["m-a"])

  // Switch to Focus B: u-free & a-free are now visible with B's colored label (slot 18)!
  panel = await openTicketsPanel(wrapper)
  await panel.get(`[data-ticket-focus-id="${ticketB.id}"]`).trigger("click")
  await flushPromises()
  expect(renderedMessageIds(wrapper)).toEqual(["u-free", "a-free"])
  expect(wrapper.get('[data-super-message="a-free"] [data-execution-toggle] [data-sa-ticket-label]').attributes("data-sa-accent-slot")).toBe("18")
  expect(wrapper.get('[data-super-message="a-free"] [data-execution-toggle] [data-sa-ticket-label]').text()).toBe(ticketB.title)
  expect(wrapper.get('[data-super-message="a-free"] [data-sa-role-dot]').attributes("data-sa-accent-slot")).toBe("18")

  // Exit focus and explicitly click "创建事项" to create a tracked ticket without a Worker
  await wrapper.get("[data-ticket-focus-exit]").trigger("click")
  await flushPromises()
  const rowAgain = wrapper.get('[data-super-message="a-free"]')
  await rowAgain.get("[data-execution-toggle]").trigger("click")
  await rowAgain.get("[data-message-create-ticket]").trigger("click")
  await rowAgain.get("[data-create-ticket-title]").setValue("独立跟踪结论")
  await rowAgain.get("[data-create-ticket-form]").trigger("submit")
  await flushPromises()

  expect(api.createTicket).toHaveBeenCalledWith({ workspaceId: "ws-1", messageId: "a-free", title: "独立跟踪结论" })
  expect(wrapper.get("[data-tickets-menu]").text()).toBe("事项（3）")
})

test.each([false, true])("focus A defaults composer attribution to A, allows single-message OA-only override without exiting focus, and resets to A after send (mobile=%s)", async ios => {
  const ticketA = makeTicket("ta", "事项A", { accentSlot: 9 })
  const { wrapper, api, getState } = await mountView(makeRoom({
    focusTicketId: ticketA.id,
    tickets: [ticketA],
    messageTicketLinks: { "m-a": [ticketA.id] },
    messages: [makeMessage("m-a", { role: "user", text: "A 任务", ticketId: ticketA.id, ticketIds: [ticketA.id], state: "assigned" })],
  }), "zh-cmn-Hans-CN", { ios })

  // Unfocused main chat does not show composer attribution selector
  expect(wrapper.find("[data-composer-attribution-trigger]").exists()).toBe(false)

  // Enter Focus A
  const panel = await openTicketsPanel(wrapper)
  await panel.get(`[data-ticket-focus-id="${ticketA.id}"]`).trigger("click")
  await flushPromises()
  expect(wrapper.get("[data-ticket-focus-banner]").text()).toContain("聚焦中：事项A")

  // Composer defaults to 「归入：事项A」 with A's accent slot and 44px touch target on iOS
  const trigger = wrapper.get("[data-composer-attribution-trigger]")
  expect(trigger.text()).toBe("归入：事项A")
  expect(trigger.attributes("data-attribution-mode")).toBe("ticket")
  expect(trigger.attributes("data-attribution-ticket-id")).toBe(ticketA.id)
  expect(trigger.get("[data-composer-attribution-target]").attributes("data-sa-accent-slot")).toBe("9")
  if (ios) expect(trigger.classes()).toContain("min-h-11")

  // 1. Send "先讨论，不要改" with default attribution A (no routing override fields)
  const input = wrapper.get("textarea")
  await input.setValue("先讨论，不要改")
  await input.trigger("keydown", { key: "Enter" })
  await flushPromises()

  expect(api.send).toHaveBeenCalledTimes(1)
  const firstPayload = (api.send as ReturnType<typeof vi.fn>).mock.calls[0]![0] as Record<string, unknown>
  expect(firstPayload.text).toBe("先讨论，不要改")
  expect(firstPayload.attributionTicketId).toBe(ticketA.id)
  expect(firstPayload.ticketId).toBeUndefined()
  expect(firstPayload.focusTicketId).toBeUndefined()
  expect(firstPayload.replyTo).toBeUndefined()

  const firstUserId = String(firstPayload.messageId)
  const firstReplyId = getState().messages.find(m => m.role === "assistant" && m.sourceMessageId === firstUserId)!.id

  // Both user message and OA reply appear in Focus A
  expect(renderedMessageIds(wrapper)).toEqual(["m-a", firstUserId, firstReplyId])
  expect(wrapper.get(`[data-super-message="${firstReplyId}"] [data-sa-role-dot]`).attributes("data-sa-accent-slot")).toBe("9")

  // User message produces NO unread; OA reply produces ONE visible marker
  const markers = extractSaVisibleMarkers(getState().messages, getState().tickets)
  expect(markers.some(m => m.messageId === firstUserId)).toBe(false)
  expect(markers.some(m => m.messageId === firstReplyId)).toBe(true)

  // 2. Switch THIS message to 「仅 OA 主对话」 without exiting Focus A
  const menu = await openAttributionMenu(wrapper)
  const oaOnlyOption = menu.get('[data-attribution-option="oa-only"]')
  expect(oaOnlyOption.text()).toContain("仅 OA 主对话")
  if (ios) expect(oaOnlyOption.classes()).toContain("min-h-11")
  await oaOnlyOption.trigger("click")
  await flushPromises()

  // Still focused on A, trigger now displays 「归入：仅 OA 主对话」
  expect(wrapper.get("[data-ticket-focus-banner]").text()).toContain("聚焦中：事项A")
  expect(wrapper.get("[data-composer-attribution-trigger]").text()).toBe("归入：仅 OA 主对话")
  expect(wrapper.get("[data-composer-attribution-trigger]").attributes("data-attribution-mode")).toBe("oa-only")

  await input.setValue("顺便问一个完全无关的新话题 C")
  await input.trigger("keydown", { key: "Enter" })
  await flushPromises()

  expect(api.send).toHaveBeenCalledTimes(2)
  const secondPayload = (api.send as ReturnType<typeof vi.fn>).mock.calls[1]![0] as Record<string, unknown>
  expect(secondPayload.text).toBe("顺便问一个完全无关的新话题 C")
  expect(secondPayload.attributionTicketId).toBeNull()
  expect(secondPayload.ticketId).toBeUndefined()
  expect(secondPayload.focusTicketId).toBeUndefined()

  // Still focused on A, OA-only message & reply do NOT appear in Focus A
  expect(wrapper.get("[data-ticket-focus-banner]").text()).toContain("聚焦中：事项A")
  expect(renderedMessageIds(wrapper)).toEqual(["m-a", firstUserId, firstReplyId])

  // Immediately after send, composer resets back to default 「归入：事项A」
  expect(wrapper.get("[data-composer-attribution-trigger]").text()).toBe("归入：事项A")
  expect(wrapper.get("[data-composer-attribution-trigger]").attributes("data-attribution-mode")).toBe("ticket")
  expect(wrapper.get("[data-composer-attribution-trigger]").attributes("data-attribution-ticket-id")).toBe(ticketA.id)

  // Clicking "显示全部" shows the EXACT same record IDs for A's turn AND shows OA-only turn without ticket label
  const secondUserId = String(secondPayload.messageId)
  const secondReplyId = getState().messages.find(m => m.role === "assistant" && m.sourceMessageId === secondUserId)!.id
  await wrapper.get("[data-ticket-focus-exit]").trigger("click")
  await flushPromises()
  expect(renderedMessageIds(wrapper)).toEqual(["m-a", firstUserId, firstReplyId, secondUserId, secondReplyId])
  expect(wrapper.get(`[data-super-message="${secondUserId}"]`).find("[data-sa-ticket-label]").exists()).toBe(false)
  expect(wrapper.get(`[data-super-message="${secondReplyId}"]`).find("[data-sa-ticket-label]").exists()).toBe(false)
  expect(wrapper.get(`[data-super-message="${secondReplyId}"]`).find("[data-sa-role-dot]").exists()).toBe(false)
})

test.each([false, true])("focus A quoting message from B shows both '归入：A' and '引用自：B', preserves selected attribution on quote, and allows keeping A or switching to B while preserving quote (mobile=%s)", async ios => {
  const ticketA = makeTicket("ta", "事项A", { accentSlot: 4 })
  const ticketB = makeTicket("tb", "事项B", { accentSlot: 22 })
  const { wrapper, api, getState } = await mountView(makeRoom({
    tickets: [ticketA, ticketB],
    messageTicketLinks: {
      "m-a": [ticketA.id],
      "m-b": [ticketB.id],
      "split-ab": [ticketA.id, ticketB.id],
    },
    messages: [
      makeMessage("m-a", { role: "user", text: "事项A 初始内容", ticketId: ticketA.id, ticketIds: [ticketA.id], state: "assigned" }),
      makeMessage("m-b", { role: "assistant", text: "事项B 的参考结论", ticketId: ticketB.id, ticketIds: [ticketB.id] }),
      makeMessage("split-ab", { role: "user", text: "拆成 A 和 B", state: "assigned", ticketIds: [ticketA.id, ticketB.id] }),
      makeMessage("disp-a", { role: "assistant", kind: "dispatch", text: ticketA.title, ticketId: ticketA.id, sourceMessageId: "split-ab" }),
      makeMessage("disp-b", { role: "assistant", kind: "dispatch", text: ticketB.title, ticketId: ticketB.id, sourceMessageId: "split-ab" }),
    ],
  }), "zh-cmn-Hans-CN", { ios })

  // 1. Quote B in main chat then enter Focus A -> simultaneously shows 「归入：事项A」 and 「引用自：事项B」
  await wrapper.get('[data-super-message="m-b"] button[aria-label="引用"]').trigger("click")
  await flushPromises()
  let panel = await openTicketsPanel(wrapper)
  await panel.get(`[data-ticket-focus-id="${ticketA.id}"]`).trigger("click")
  await flushPromises()

  expect(wrapper.get("[data-composer-attribution-trigger]").text()).toBe("归入：事项A")
  const composerQuote = wrapper.get("[data-composer-quote]")
  expect(composerQuote.attributes("data-sa-accent-slot")).toBe("22")
  expect(composerQuote.get("[data-composer-quote-source]").text()).toBe("引用自：事项B")
  expect(composerQuote.text()).toContain("事项B 的参考结论")

  // Send keeping attribution A -> carries BOTH attributionTicketId=A and replyTo=m-b
  const input = wrapper.get("textarea")
  await input.setValue("结合 B 的结论，A 先讨论方案")
  await input.trigger("keydown", { key: "Enter" })
  await flushPromises()

  const keepAPayload = (api.send as ReturnType<typeof vi.fn>).mock.calls[0]![0] as Record<string, unknown>
  expect(keepAPayload.attributionTicketId).toBe(ticketA.id)
  expect(keepAPayload.replyTo).toBe("m-b")
  const keepAUserId = String(keepAPayload.messageId)
  const keepAReplyId = getState().messages.find(m => m.role === "assistant" && m.sourceMessageId === keepAUserId)!.id
  expect(renderedMessageIds(wrapper)).toContain(keepAUserId)
  expect(renderedMessageIds(wrapper)).toContain(keepAReplyId)
  expect(wrapper.find(`[data-super-message="${keepAUserId}"] [data-reply-quote="m-b"]`).exists()).toBe(true)

  // 2. While focused on A, change attribution to 「仅 OA 主对话」, then quote ticket B's dispatch job inside Focus A -> selected attribution MUST be preserved!
  let menu = await openAttributionMenu(wrapper)
  await menu.get('[data-attribution-option="oa-only"]').trigger("click")
  await flushPromises()
  expect(wrapper.get("[data-composer-attribution-trigger]").text()).toBe("归入：仅 OA 主对话")

  await wrapper.get(`button[aria-label="引用「${ticketB.title}」"]`).trigger("click")
  await flushPromises()
  expect(wrapper.get("[data-composer-attribution-trigger]").text()).toBe("归入：仅 OA 主对话")
  expect(wrapper.get("[data-composer-quote-source]").text()).toBe("引用自：事项B")

  // 3. Actively switch attribution to B before sending -> quote from B stays preserved!
  menu = await openAttributionMenu(wrapper)
  const optionB = menu.get(`[data-attribution-option-id="${ticketB.id}"]`)
  expect(optionB.text()).toContain("事项B")
  expect(optionB.text()).toContain("引用来源")
  if (ios) expect(optionB.classes()).toContain("min-h-11")
  await optionB.trigger("click")
  await flushPromises()

  expect(wrapper.get("[data-composer-attribution-trigger]").text()).toBe("归入：事项B")
  expect(wrapper.get("[data-composer-quote-source]").text()).toBe("引用自：事项B")

  await input.setValue("改归 B 继续讨论")
  await input.trigger("keydown", { key: "Enter" })
  await flushPromises()

  const switchBPayload = (api.send as ReturnType<typeof vi.fn>).mock.calls[1]![0] as Record<string, unknown>
  expect(switchBPayload.attributionTicketId).toBe(ticketB.id)
  expect(switchBPayload.replyTo).toBe("disp-b")
  const switchBUserId = String(switchBPayload.messageId)
  const switchBReplyId = getState().messages.find(m => m.role === "assistant" && m.sourceMessageId === switchBUserId)!.id

  // After sending, still focused on A, composer resets to 「归入：事项A」, and B-attributed turn does NOT appear in Focus A
  expect(wrapper.get("[data-composer-attribution-trigger]").text()).toBe("归入：事项A")
  expect(renderedMessageIds(wrapper)).not.toContain(switchBUserId)
  expect(renderedMessageIds(wrapper)).not.toContain(switchBReplyId)

  // Switch focus to B -> B-attributed message (with quote preserved) and OA reply appear in B; A-attributed message does NOT
  panel = await openTicketsPanel(wrapper)
  await panel.get(`[data-ticket-focus-id="${ticketB.id}"]`).trigger("click")
  await flushPromises()
  expect(renderedMessageIds(wrapper)).toContain(switchBUserId)
  expect(renderedMessageIds(wrapper)).toContain(switchBReplyId)
  expect(renderedMessageIds(wrapper)).not.toContain(keepAUserId)
  expect(renderedMessageIds(wrapper)).not.toContain(keepAReplyId)
  expect(wrapper.find(`[data-super-message="${switchBUserId}"] [data-reply-quote="disp-b"]`).exists()).toBe(true)
})

test.each([false, true])("switching focus while waiting for OA reply preserves original send-time attribution for both user message and OA reply with shared IDs (mobile=%s)", async ios => {
  const ticketA = makeTicket("ta", "事项A", { accentSlot: 6 })
  const ticketB = makeTicket("tb", "事项B", { accentSlot: 19 })
  const { wrapper, api, pendingReplies } = await mountView(makeRoom({
    tickets: [ticketA, ticketB],
    messageTicketLinks: { "m-a": [ticketA.id], "m-b": [ticketB.id] },
    messages: [
      makeMessage("m-a", { role: "user", text: "A 初始", ticketId: ticketA.id, ticketIds: [ticketA.id], state: "assigned" }),
      makeMessage("m-b", { role: "user", text: "B 初始", ticketId: ticketB.id, ticketIds: [ticketB.id], state: "assigned" }),
    ],
  }), "zh-cmn-Hans-CN", { ios, deferReply: true })

  // Enter Focus A and send "先讨论，不要改"
  let panel = await openTicketsPanel(wrapper)
  await panel.get(`[data-ticket-focus-id="${ticketA.id}"]`).trigger("click")
  await flushPromises()

  const input = wrapper.get("textarea")
  await input.setValue("先讨论，不要改")
  await input.trigger("keydown", { key: "Enter" })
  await flushPromises()

  const sentId = String((api.send as ReturnType<typeof vi.fn>).mock.calls[0]![0].messageId)
  expect(renderedMessageIds(wrapper)).toEqual(["m-a", sentId])

  // Switch focus from A -> B WHILE waiting for OA reply
  panel = await openTicketsPanel(wrapper)
  await panel.get(`[data-ticket-focus-id="${ticketB.id}"]`).trigger("click")
  await flushPromises()
  expect(wrapper.get("[data-ticket-focus-banner]").text()).toContain("聚焦中：事项B")
  expect(wrapper.get("[data-composer-attribution-trigger]").text()).toBe("归入：事项B")
  expect(renderedMessageIds(wrapper)).toEqual(["m-b"])

  // Now OA finishes replying while user is still viewing Focus B
  const replyId = pendingReplies.get(sentId)!.resolveReply("好的，我们先讨论，不动代码。")
  // Trigger snapshot refresh (simulating poll/push update)
  document.dispatchEvent(new Event("visibilitychange"))
  await flushPromises()
  // Also trigger via focus switch back to A and Show All after ensuring snapshot refreshed
  await api.snapshot({ workspaceId: "ws-1" })
  // Open settings or exit focus triggers refresh; simulate periodic refresh cleanly via visibilitychange after hidden -> visible
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" })
  document.dispatchEvent(new Event("visibilitychange"))
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" })
  document.dispatchEvent(new Event("visibilitychange"))
  await flushPromises()

  // Focus B MUST NOT contain A's user message or OA reply
  expect(renderedMessageIds(wrapper)).toEqual(["m-b"])

  // Switch back to Focus A -> BOTH user message and OA reply are in A with shared IDs
  panel = await openTicketsPanel(wrapper)
  await panel.get(`[data-ticket-focus-id="${ticketA.id}"]`).trigger("click")
  await flushPromises()
  expect(renderedMessageIds(wrapper)).toEqual(["m-a", sentId, replyId])

  // Exit to Main Conversation -> exact same IDs appear once each
  await wrapper.get("[data-ticket-focus-exit]").trigger("click")
  await flushPromises()
  expect(renderedMessageIds(wrapper)).toEqual(["m-a", "m-b", sentId, replyId])
  expect(wrapper.findAll(`[data-super-message="${sentId}"]`)).toHaveLength(1)
  expect(wrapper.findAll(`[data-super-message="${replyId}"]`)).toHaveLength(1)
})

test("one objective in the ticket list shows both workers, their status and source sessions", async () => {
  const task = makeTicket("fix", "Fix and verify", { objective: {
    sourceMessageId: "request", criteriaVersion: 1, criteria: "Fixture passes", sharedConstraints: [], state: "working",
    assignments: [
      { key: "impl", role: "implement", title: "Implementation", scope: "Fix parser", required: true, dependsOn: [],
        ticketId: "impl", sessionId: "worker-a", state: "succeeded", evidence: { intentId: "attempt", criteriaVersion: 1,
          sessionId: "worker-a", messageId: "result", artifact: "abc123", conclusion: "Parser fixed", references: ["check/123"], verdict: "delivered" } },
      { key: "review", role: "verify", title: "Independent review", scope: "Check fixture", required: true, dependsOn: ["impl"],
        ticketId: "review", sessionId: "worker-b", state: "running" },
    ],
  } })
  const { wrapper } = await mountView(makeRoom({ tickets: [task] }), "en-US")
  const panel = await openTicketsPanel(wrapper)
  expect(panel.findAll("[data-sa-ticket-menu-title]")).toHaveLength(1)
  expect(panel.get('a[href^="/sessions/worker-a"]').text()).toBe("Implementation")
  expect(panel.get('a[href^="/sessions/worker-b"]').text()).toBe("Independent review")
  expect(panel.text()).toContain("abc123 · Parser fixed")
  expect(panel.text()).toContain("Working")
})

test("Mac and iOS share the full-width ticket disclosure layout while keeping platform button sizing and leaving other platforms unchanged", async () => {
  const activeTicket = makeTicket("t-ios-active", "评估 DeskFleet SA 的长期维护方式与本轮 PR 提交时机", {
    accentSlot: 12,
    scope: "目标：为个人 SA 版制定长期同步策略，并给出本轮 PR 的拆分、顺序和提交条件。",
    summary: "结果摘要：把 SA 工作区里未提交文件先存成本地提交并打上标签。",
    latestAcceptance: "明确维护方式、PR 拆分顺序及提交前检查项",
    sessionId: "sess-1",
    workerContext: "worktree",
  })
  const archivedTicket = makeTicket("t-ios-archived", "已归档事项标题", {
    accentSlot: 24,
    archiveState: "archived",
    scope: "已归档事项说明",
    sessionId: "sess-2",
    workerContext: "directory",
  })
  const snapshot = makeRoom({
    supportsProactiveFollowUp: true,
    supportsFollowUpRunArchive: true,
    tickets: [activeTicket, archivedTicket],
    followUpRuns: [
      {
        id: "run-active",
        userId: "user-1",
        workspaceId: "ws-1",
        sourceKind: "schedule",
        sourceId: "sched-1",
        runKey: "run:active",
        scheduleId: "sched-1",
        scheduleTitle: "每日巡检任务",
        status: "completed",
        delivered: true,
        summary: "巡检摘要应按卡片全宽换行。",
        deliveredMessageId: "m-run",
        evidenceAvailability: "available",
        startedAt: "2026-12-02T10:00:00.000Z",
        finishedAt: "2026-12-02T10:01:00.000Z",
        createdAt: "2026-12-02T10:00:00.000Z",
        updatedAt: "2026-12-02T10:01:00.000Z",
      },
      {
        id: "run-archived",
        userId: "user-1",
        workspaceId: "ws-1",
        sourceKind: "schedule",
        sourceId: "sched-1",
        runKey: "run:archived",
        scheduleId: "sched-1",
        scheduleTitle: "已归档巡检任务",
        status: "completed",
        delivered: true,
        summary: "已归档巡检摘要。",
        deliveredMessageId: "m-run",
        evidenceAvailability: "available",
        archiveState: "archived",
        archivedAt: "2026-12-02T11:00:00.000Z",
        startedAt: "2026-12-01T10:00:00.000Z",
        finishedAt: "2026-12-01T10:01:00.000Z",
        createdAt: "2026-12-01T10:00:00.000Z",
        updatedAt: "2026-12-01T10:01:00.000Z",
      },
    ],
    messageTicketLinks: { "m-active": [activeTicket.id], "m-archived": [archivedTicket.id] },
    messages: [
      makeMessage("m-active", { role: "user", text: "评估维护方式", ticketId: activeTicket.id, ticketIds: [activeTicket.id], state: "assigned" }),
      makeMessage("m-archived", { role: "user", text: "已归档事项", ticketId: archivedTicket.id, ticketIds: [archivedTicket.id], state: "answered" }),
      makeMessage("m-run", { role: "assistant", text: "巡检完成" }),
    ],
  })

  // 1. Both Mac (darwin) and iOS (touchWorkspace) share the isomorphic full-width disclosure structure
  for (const mode of [
    { label: "ios", mountOptions: { ios: true }, touch: true },
    { label: "mac", mountOptions: { platform: "darwin" as const }, touch: false },
  ]) {
    const view = await mountView(snapshot, "zh-cmn-Hans-CN", mode.mountOptions)
    const panel = await openTicketsPanel(view.wrapper)
    const activeTitle = panel.get(`[data-sa-ticket-menu-title][data-sa-ticket-id="${activeTicket.id}"]`)
    const activeSummary = activeTitle.element.closest("summary")!
    const activeDetails = activeSummary.closest("details")!
    const activeRow = activeDetails.parentElement!
    const activeActions = activeRow.querySelector(".workspace-ticket-actions")!
    const activeButtons = [...activeActions.querySelectorAll("button")]

    expect(activeRow.classList.contains("workspace-ticket-row"), mode.label).toBe(true)
    expect(activeRow.classList.contains("workspace-ticket-row-touch"), mode.label).toBe(mode.touch)
    expect(activeRow.classList.contains("relative"), mode.label).toBe(true)
    expect(activeRow.classList.contains("flex"), mode.label).toBe(false)
    expect(activeRow.style.getPropertyValue("--ticket-action-count"), mode.label).toBe("3")
    expect(activeDetails.classList.contains("w-full"), mode.label).toBe(true)
    expect(activeDetails.classList.contains("flex-1"), mode.label).toBe(false)
    expect(activeSummary.classList.contains("workspace-ticket-summary"), mode.label).toBe(true)
    expect(activeSummary.classList.contains("min-h-11"), mode.label).toBe(mode.touch)
    expect(activeActions.classList.contains("absolute"), mode.label).toBe(true)
    expect(activeButtons, mode.label).toHaveLength(3)
    expect(activeButtons.map(b => b.getAttribute("aria-label")), mode.label).toEqual([
      i18n.global.t("superAgent.focusTicket", { name: activeTicket.title }),
      i18n.global.t("superAgent.locateTicketMessage", { name: activeTicket.title }),
      `${i18n.global.t("superAgent.archiveTicket")} · ${activeTicket.title}`,
    ])
    for (const button of activeButtons) {
      expect(button.closest("details"), mode.label).toBeNull()
      expect(button.classList.contains("h-7"), mode.label).toBe(true)
      expect(button.classList.contains("w-7"), mode.label).toBe(true)
      expect(button.classList.contains("min-h-11"), mode.label).toBe(mode.touch)
      expect(button.classList.contains("min-w-11"), mode.label).toBe(false)
    }

    // Archived ticket reserves space for only 2 action buttons (Focus + Locate)
    const archivedGroup = panel.get("[data-archived-list]")
    await archivedGroup.get("summary").trigger("click")
    const archivedTicketRow = archivedGroup.get(`[data-archived-ticket="${archivedTicket.id}"]`)
    expect(archivedTicketRow.classes(), mode.label).toContain("workspace-ticket-row")
    expect(archivedTicketRow.classes().includes("workspace-ticket-row-touch"), mode.label).toBe(mode.touch)
    expect((archivedTicketRow.element as HTMLElement).style.getPropertyValue("--ticket-action-count"), mode.label).toBe("2")
    expect(archivedTicketRow.findAll(".workspace-ticket-actions button"), mode.label).toHaveLength(2)

    // Follow-up run rows share the exact same layout with dynamic button count (2 active, 1 archived)
    const activeRunRow = panel.get('[data-ticket-runs-section] [data-ticket-run="run-active"]')
    expect(activeRunRow.classes(), mode.label).toContain("workspace-ticket-row")
    expect(activeRunRow.classes().includes("workspace-ticket-row-touch"), mode.label).toBe(mode.touch)
    expect((activeRunRow.element as HTMLElement).style.getPropertyValue("--ticket-action-count"), mode.label).toBe("2")
    expect(activeRunRow.get("details").classes(), mode.label).toContain("w-full")
    expect(activeRunRow.get("summary").classes(), mode.label).toContain("workspace-ticket-summary")
    expect(activeRunRow.get("[data-ticket-run-archive]").element.closest("details"), mode.label).toBeNull()
    expect(activeRunRow.get("[data-ticket-run-archive]").classes().includes("min-h-11"), mode.label).toBe(mode.touch)
    expect(activeRunRow.get("[data-ticket-run-archive]").classes(), mode.label).not.toContain("min-w-11")

    const archivedRunRow = archivedGroup.get('[data-ticket-run="run-archived"]')
    expect(archivedRunRow.classes(), mode.label).toContain("workspace-ticket-row")
    expect((archivedRunRow.element as HTMLElement).style.getPropertyValue("--ticket-action-count"), mode.label).toBe("1")

    // Interactive checks: expand details, locate message, and toggle focus remain functional on both Mac and iOS
    activeSummary.click()
    await flushPromises()
    expect(activeDetails.open || activeDetails.hasAttribute("open"), mode.label).toBe(true)
    expect(activeDetails.textContent, mode.label).toContain(activeTicket.scope)
    expect(activeDetails.textContent, mode.label).toContain(activeTicket.summary)

    const scrollSpy = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {})
    activeButtons[1]!.click()
    await flushPromises()
    expect(scrollSpy.mock.contexts, mode.label).toContain(view.wrapper.get('[data-super-message="m-active"]').element)
    scrollSpy.mockRestore()

    const panelReopened = await openTicketsPanel(view.wrapper)
    await panelReopened.get(`[data-ticket-focus-id="${activeTicket.id}"]`).trigger("click")
    await flushPromises()
    expect(view.wrapper.get("[data-ticket-focus-banner]").text(), mode.label).toContain(`聚焦中：${activeTicket.title}`)

    view.wrapper.unmount()
  }

  // 2. Other platforms (Linux, Windows, desktop Web) stay on the existing side-by-side layout
  for (const platform of ["linux", "win32", "web"] as const) {
    const other = await mountView(snapshot, "zh-cmn-Hans-CN", { platform })
    const otherPanel = await openTicketsPanel(other.wrapper)
    const otherTitle = otherPanel.get(`[data-sa-ticket-menu-title][data-sa-ticket-id="${activeTicket.id}"]`)
    const otherDetails = otherTitle.element.closest("details")!
    const otherRow = otherDetails.parentElement!
    expect(otherRow.classList.contains("flex"), platform).toBe(true)
    expect(otherRow.classList.contains("workspace-ticket-row"), platform).toBe(false)
    expect(otherRow.classList.contains("workspace-ticket-row-touch"), platform).toBe(false)
    expect(otherRow.style.getPropertyValue("--ticket-action-count"), platform).toBe("")
    expect(otherDetails.classList.contains("flex-1"), platform).toBe(true)
    expect(otherDetails.classList.contains("w-full"), platform).toBe(false)
    expect(otherTitle.element.closest("summary")!.classList.contains("workspace-ticket-summary"), platform).toBe(false)
    expect(otherRow.querySelector(".workspace-ticket-actions"), platform).toBeNull()

    const otherRunRow = otherPanel.get('[data-ticket-runs-section] [data-ticket-run="run-active"]')
    expect(otherRunRow.classes(), platform).toContain("flex")
    expect(otherRunRow.classes(), platform).not.toContain("workspace-ticket-row")
    expect(otherRunRow.get("details").classes(), platform).toContain("flex-1")
    other.wrapper.unmount()
  }
})

test("multi-select attribution save and clear via empty selection or clear button only call linkMessage without triggering correct", async () => {
  const ticketA = makeTicket("ta", "iOS 布局", { accentSlot: 4 })
  const ticketB = makeTicket("tb", "真机验收", { accentSlot: 18 })
  const { wrapper, api } = await mountView(makeRoom({
    tickets: [ticketA, ticketB],
    messages: [
      makeMessage("u-1", { role: "user", text: "排查多端布局", state: "answered" }),
      makeMessage("a-1", { role: "assistant", text: "已整理排查结论", sourceMessageId: "u-1" }),
    ],
  }), "zh-cmn-Hans-CN")

  const row = wrapper.get('[data-super-message="u-1"]')
  await row.get("[data-execution-toggle]").trigger("click")
  expect(row.get("[data-link-tickets-apply]").text()).toBe("保存归属")
  await row.get(`[data-ticket-picker-option="${ticketA.id}"]`).trigger("change")
  await row.get(`[data-ticket-picker-option="${ticketB.id}"]`).trigger("change")
  await row.get("[data-link-tickets-form]").trigger("submit")
  await flushPromises()
  expect(api.linkMessage).toHaveBeenLastCalledWith({ workspaceId: "ws-1", messageId: "u-1", ticketIds: [ticketA.id, ticketB.id] })
  expect(api.correct).not.toHaveBeenCalled()

  // Clear by unchecking all options and clicking 「保存归属」
  await row.get("[data-execution-toggle]").trigger("click")
  await row.get("[data-message-edit-attribution]").trigger("click")
  await row.get(`[data-ticket-picker-option="${ticketA.id}"]`).trigger("change")
  await row.get(`[data-ticket-picker-option="${ticketB.id}"]`).trigger("change")
  await row.get("[data-link-tickets-form]").trigger("submit")
  await flushPromises()
  expect(api.linkMessage).toHaveBeenLastCalledWith({ workspaceId: "ws-1", messageId: "u-1", ticketIds: [] })
  expect(row.get("[data-execution-toggle]").text()).toContain("关联到事项…")

  // Re-link A then clear via 「取消归属」 button
  await row.get("[data-execution-toggle]").trigger("click")
  await row.get(`[data-ticket-picker-option="${ticketA.id}"]`).trigger("change")
  await row.get("[data-link-tickets-form]").trigger("submit")
  await flushPromises()
  expect(row.get("[data-execution-toggle]").text()).toBe(ticketA.title)

  await row.get("[data-execution-toggle]").trigger("click")
  await row.get("[data-message-edit-attribution]").trigger("click")
  await row.get("[data-link-tickets-clear]").trigger("click")
  await flushPromises()
  expect(api.linkMessage).toHaveBeenLastCalledWith({ workspaceId: "ws-1", messageId: "u-1", ticketIds: [] })
  expect(api.correct).not.toHaveBeenCalled()
  expect(row.get("[data-execution-toggle]").text()).toContain("关联到事项…")
})
