import type { SuperAgentApi, SuperFeedbackHandle } from "@deskfleet/client/desktop-api"
import { dispatchAppForeground } from "@deskfleet/client/app-foreground"
import { getClient } from "@deskfleet/client/platform"
import {
  applySaReadMarkers,
  computeSaWorkspaceSummary,
  extractSaVisibleMarkers,
  type SuperFeedbackPush,
  type SuperMarkReadParams,
  type SuperMessage,
  type SuperSnapshot,
  type SuperTicket,
  type SuperWorkspaceSummary,
} from "@deskfleet/protocol/super-agent"
import { DOMWrapper, flushPromises, mount, type VueWrapper } from "@vue/test-utils"
import { createPinia, disposePinia } from "pinia"
import { defineComponent, effectScope, h, ref, watch } from "vue"
import { createMemoryHistory, createRouter } from "vue-router"
import { afterEach, expect, test, vi } from "vitest"
import MachineSection from "../components/sidebar/MachineSection.vue"
import { accountSessionKey } from "../composables/useAccountSession.ts"
import { platformClientKey } from "../composables/usePlatformClient.ts"
import { mockSuperAgentApi } from "../test/super-agent.ts"
import {
  createWorkspaceAgentSummary,
  workspaceAgentSummaryKey,
  type WorkspaceAgentSummaryStore,
} from "../composables/useWorkspaceAgentSummary.ts"
import { i18n } from "../i18n/index.ts"
import { useWorkspaceAgentMode } from "../services/workspace-agent-navigation.ts"
import { useLayoutStore } from "../stores/layout.ts"
import type { MachineSummary } from "../stores/fleet-types.ts"
import { agentElicitation } from "../test/agent.ts"
import WorkspaceAgentView from "./WorkspaceAgentView.vue"

type DeviceProfile = "mac" | "iphone" | "ipad"

const WORKSPACE_ID = "ws-proj"
const MACHINE_ID = "mac-host-1"
const TEAM_ID = "team-1"

const cleanups: Array<() => void> = []

type ScrollIntoViewSpy = ReturnType<typeof vi.fn<(target: string, arg?: boolean | ScrollIntoViewOptions) => void>>

interface DeviceGeometryEntry {
  visibleSet: Set<string>
  customBodyRects: Record<string, { rowTop: number; bodyTop: number }>
  scrollIntoViewSpy: ScrollIntoViewSpy
}

const deviceGeometries = new Map<HTMLElement, DeviceGeometryEntry>()
const origGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect
const origScrollIntoView = HTMLElement.prototype.scrollIntoView
let geometryHooksInstalled = false

function ensureGeometryHooks() {
  if (geometryHooksInstalled) return
  geometryHooksInstalled = true
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    for (const [host, geom] of deviceGeometries) {
      if (!host.contains(this)) continue
      if (this.hasAttribute("data-session-scroll-viewport")) {
        return makeRect(0, 400)
      }
      const bodyRow = this.hasAttribute("data-super-message-body")
        ? this.closest<HTMLElement>("[data-super-message]")
        : null
      if (bodyRow) {
        const id = bodyRow.getAttribute("data-super-message") ?? ""
        if (geom.customBodyRects[id]) return makeRect(geom.customBodyRects[id]!.bodyTop, 80)
        return geom.visibleSet.has(id) ? makeRect(100, 80) : makeRect(900, 80)
      }
      if (this.hasAttribute("data-super-message")) {
        const id = this.getAttribute("data-super-message") ?? ""
        if (geom.customBodyRects[id]) return makeRect(geom.customBodyRects[id]!.rowTop, 160)
        return geom.visibleSet.has(id) ? makeRect(90, 100) : makeRect(890, 100)
      }
      break
    }
    return origGetBoundingClientRect.call(this)
  })
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement, arg?: boolean | ScrollIntoViewOptions) {
    for (const [host, geom] of deviceGeometries) {
      if (!host.contains(this)) continue
      geom.scrollIntoViewSpy(this.getAttribute("data-super-message") ?? this.tagName, arg)
      return
    }
    return origScrollIntoView?.call(this, arg)
  })
}

function makeTicket(id: string, title: string, extra: Partial<SuperTicket> = {}): SuperTicket {
  return {
    id,
    title,
    scope: `${title} scope`,
    summary: `${title} summary`,
    provider: "codex",
    status: undefined,
    updatedAt: "2026-12-03T00:00:00.000Z",
    ...extra,
  }
}

function makeMessage(id: string, extra: Partial<SuperMessage> = {}): SuperMessage {
  return {
    id,
    role: "user",
    text: id,
    createdAt: "2026-12-03T00:00:00.000Z",
    ...extra,
  }
}

function makeRect(top: number, height: number): DOMRect {
  return {
    x: 0,
    y: top,
    top,
    left: 0,
    width: 360,
    height,
    right: 360,
    bottom: top + height,
    toJSON: () => ({}),
  } as DOMRect
}

function createSharedRoomServer(initial: SuperSnapshot) {
  let base: SuperSnapshot = structuredClone({ supportsReplyFeedback: true, ...initial })
  let readFloorOrder = initial.readFloorOrder ?? 0
  let readMarkerKeys: string[] = [...(initial.readMarkerKeys ?? [])]
  let readErrorKeys: string[] = [...(initial.readErrorKeys ?? [])]
  let lastRead = initial.lastRead
  const subscribers = new Map<string, (push: SuperFeedbackPush) => void>()
  let subSeq = 0
  let feedbackCursor = initial.feedback?.cursor ?? 0
  const previewGeneration = initial.feedback?.previewGeneration ?? "gen-1"
  let markReadOffline = false
  const markReadCalls: SuperMarkReadParams[] = []

  function currentSnapshot(): SuperSnapshot {
    const markers = extractSaVisibleMarkers(base.messages, base.tickets, base.messageTicketLinks)
    const summary = computeSaWorkspaceSummary({
      workspaceId: base.workspaceId,
      tickets: base.tickets,
      messages: base.messages,
      messageTicketLinks: base.messageTicketLinks,
      pendingRequests: base.pendingRequests,
      lastRead,
      readFloorOrder,
      readMarkerKeys,
      readErrorKeys,
    })
    return {
      ...structuredClone(base),
      ...(summary.lastRead ? { lastRead: summary.lastRead } : {}),
      ...(readFloorOrder > 0 || readMarkerKeys.length > 0 || markers.length > 0
        ? { readFloorOrder, readMarkerKeys: [...readMarkerKeys] }
        : {}),
      ...(readErrorKeys.length ? { readErrorKeys: [...readErrorKeys] } : {}),
    }
  }

  function currentSummary(): SuperWorkspaceSummary {
    return computeSaWorkspaceSummary({
      workspaceId: base.workspaceId,
      tickets: base.tickets,
      messages: base.messages,
      messageTicketLinks: base.messageTicketLinks,
      pendingRequests: base.pendingRequests,
      lastRead,
      readFloorOrder,
      readMarkerKeys,
      readErrorKeys,
    })
  }

  function notifyDirty() {
    const cursor = ++feedbackCursor
    for (const [subscriptionId, cb] of subscribers) {
      cb({ subscriptionId, workspaceId: base.workspaceId, cursor, previewGeneration, event: { type: "snapshot_dirty" } })
    }
  }

  function pushLiveSnapshot(next: SuperSnapshot, feedback?: SuperFeedbackPush[]) {
    base = structuredClone({ supportsReplyFeedback: true, ...next })
    if (feedback?.length) {
      for (const item of feedback) {
        const cursor = ++feedbackCursor
        for (const [subscriptionId, cb] of subscribers) {
          cb({ ...item, subscriptionId, cursor, previewGeneration })
        }
      }
    }
    notifyDirty()
  }

  function createApi(opts: { offline?: () => boolean } = {}): SuperAgentApi {
    return mockSuperAgentApi({
      snapshot: vi.fn<SuperAgentApi["snapshot"]>(async () => currentSnapshot()),
      send: vi.fn<SuperAgentApi["send"]>(async () => currentSnapshot()),
      correct: vi.fn<SuperAgentApi["correct"]>(async () => currentSnapshot()),
      settings: vi.fn<SuperAgentApi["settings"]>(async () => currentSnapshot()),
      summary: vi.fn<NonNullable<SuperAgentApi["summary"]>>(async () => ({
        workspaces: [currentSummary()],
        generatedAt: "2026-12-03T00:00:00.000Z",
      })),
      markRead: vi.fn<NonNullable<SuperAgentApi["markRead"]>>(async params => {
        if (markReadOffline || opts.offline?.()) throw new Error("network offline")
        markReadCalls.push(structuredClone(params))
        const markers = extractSaVisibleMarkers(base.messages, base.tickets, base.messageTicketLinks)
        const keys = [
          ...(params.markerKeys ?? []),
          ...(params.errorKeys ?? []),
          ...(params.key && !params.markerKeys?.length ? [params.key] : []),
        ]
        const applied = applySaReadMarkers(
          markers,
          { lastRead, readFloorOrder, readMarkerKeys, readErrorKeys },
          keys,
        )
        readFloorOrder = applied.readFloorOrder
        readMarkerKeys = applied.readMarkerKeys
        lastRead = applied.lastRead
        readErrorKeys = applied.readErrorKeys ?? []
        if (applied.changed) notifyDirty()
        return currentSummary()
      }),
      subscribeFeedback: vi.fn<NonNullable<SuperAgentApi["subscribeFeedback"]>>(
        async (_params, onEvent): Promise<SuperFeedbackHandle> => {
          const subscriptionId = `sub-${++subSeq}`
          subscribers.set(subscriptionId, onEvent)
          return {
            initial: { subscriptionId, workspaceId: base.workspaceId, cursor: feedbackCursor, previewGeneration, events: [], resyncRequired: false },
            unsubscribe: async () => { subscribers.delete(subscriptionId) },
          }
        },
      ),
    })
  }

  return {
    createApi,
    currentSnapshot,
    currentSummary,
    pushLiveSnapshot,
    notifyDirty,
    markReadCalls,
    setMarkReadOffline: (offline: boolean) => { markReadOffline = offline },
  }
}

interface MountedDevice {
  profile: DeviceProfile
  wrapper: VueWrapper
  pinia: ReturnType<typeof createPinia>
  layout: ReturnType<typeof useLayoutStore>
  summaryStore: WorkspaceAgentSummaryStore
  api: SuperAgentApi
  setVisibility: (visibleIds: readonly string[], bodyOverrides?: Record<string, { rowTop: number; bodyTop: number }>) => void
  scrollIntoViewSpy: ScrollIntoViewSpy
  openTicketsPanel: () => Promise<DOMWrapper<HTMLElement>>
  oaSidebarHasUnreadDot: () => boolean
  unmount: () => void
}

async function mountDevice(
  profile: DeviceProfile,
  server: ReturnType<typeof createSharedRoomServer>,
  opts: {
    userId?: string
    withSidebar?: boolean
    offlineMarkRead?: () => boolean
    initialVisibleIds?: readonly string[]
  } = {},
): Promise<MountedDevice> {
  const userId = opts.userId ?? "alice"
  const isIos = profile !== "mac"
  const isCompact = profile === "iphone"
  const workspaceMode = useWorkspaceAgentMode()
  workspaceMode.value = true

  const pinia = createPinia()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", name: "new-session", component: { template: "<div />" } },
      { path: "/new-project", name: "new-project", component: { template: "<div />" } },
      { path: "/machines/:machineId/control", name: "machine-control", component: { template: "<div />" } },
      { path: "/workspaces/:workspaceId/agent", name: "workspace-agent", component: { template: "<div />" } },
      { path: "/sessions/:sessionId", name: "session", component: { template: "<div />" } },
      { path: "/terminals/:terminalId", name: "terminal", component: { template: "<div />" } },
      { path: "/schedules/:scheduleId?", name: "schedules", component: { template: "<div />" } },
    ],
  })
  await router.push({ name: "workspace-agent", params: { workspaceId: WORKSPACE_ID } })

  const machines = ref([{ id: MACHINE_ID, teamId: TEAM_ID, name: "Studio Mac", online: true }])
  const api = server.createApi({ offline: opts.offlineMarkRead })
  const platformClient = {
    ...getClient(),
    platform: isIos ? "web" : "darwin",
    mobile: isIos,
    remoteWorkspaceAgent: isIos,
    target: { id: MACHINE_ID, name: "Studio Mac", online: true, desktop: !isIos },
    superAgent: api,
  }
  const accountSession = {
    account: ref({ serverUrl: "https://deskfleet.test", user: { id: userId, name: "Alice", email: "alice@test.local" } }),
    members: ref([]),
    teamId: ref(TEAM_ID),
    localMachineId: ref(MACHINE_ID),
    machineId: ref(MACHINE_ID),
    machines,
    central: {
      pinnedSessions: async () => [],
      pinSession: async () => ({}),
      unpinSession: async () => ({}),
      onEvent: () => () => {},
    },
  }
  const summaryScope = effectScope()
  const summaryStore = summaryScope.run(() => createWorkspaceAgentSummary({ session: accountSession as never }))!

  const origMatchMedia = window.matchMedia
  window.matchMedia = vi.fn((query: string) => ({
    matches: query.includes("min-width: 1024px") ? !isCompact : isCompact,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia

  const machineSummary: MachineSummary = {
    id: MACHINE_ID,
    name: "Studio Mac",
    local: !isIos,
    online: true,
    desktop: !isIos,
    workspaces: [{
      id: WORKSPACE_ID,
      name: "Demo Project",
      directories: [{ path: "/tmp/demo" }],
      sessions: [],
      terminals: [],
    }],
    sessions: [],
    terminals: [],
  }

  const geomEntry: DeviceGeometryEntry = {
    visibleSet: new Set<string>(opts.initialVisibleIds ?? []),
    customBodyRects: {},
    scrollIntoViewSpy: vi.fn<(target: string, arg?: boolean | ScrollIntoViewOptions) => void>(),
  }
  const scrollIntoViewSpy = geomEntry.scrollIntoViewSpy

  const Root = defineComponent({
    setup() {
      const layout = useLayoutStore()
      layout.sidebarOpen = !isCompact
      return () => h("div", { class: "flex h-[500px] w-full" }, [
        opts.withSidebar ? h("aside", { "data-test-sidebar": "" }, [h(MachineSection, { machine: machineSummary })]) : null,
        h(WorkspaceAgentView, { api, workspaceId: WORKSPACE_ID }),
      ])
    },
  })

  ensureGeometryHooks()
  const hostDiv = document.createElement("div")
  document.body.appendChild(hostDiv)
  deviceGeometries.set(hostDiv, geomEntry)

  const wrapper = mount(Root, {
    attachTo: hostDiv,
    global: {
      plugins: [pinia, i18n, router],
      provide: {
        [platformClientKey as symbol]: platformClient,
        [accountSessionKey as symbol]: accountSession,
        [workspaceAgentSummaryKey as symbol]: summaryStore,
      },
      stubs: {
        PaneHeader: { template: '<header><slot/><slot name="actions"/></header>' },
        AgentMarkdown: { props: ["text"], template: "<span>{{ text }}</span>" },
      },
    },
  })

  const layout = useLayoutStore(pinia)
  const vpEl = wrapper.find<HTMLElement>("[data-session-scroll-viewport]")
  if (vpEl.exists()) {
    Object.defineProperties(vpEl.element, {
      clientHeight: { configurable: true, value: 400 },
      scrollHeight: { configurable: true, value: 1600 },
    })
  }
  await flushPromises()
  await summaryStore.refreshMachine(MACHINE_ID, { online: true, unopened: false, api })
  await flushPromises()

  function setVisibility(visibleIds: readonly string[], bodyOverrides: Record<string, { rowTop: number; bodyTop: number }> = {}) {
    geomEntry.visibleSet = new Set(visibleIds)
    geomEntry.customBodyRects = bodyOverrides
  }

  async function openTicketsPanel(): Promise<DOMWrapper<HTMLElement>> {
    const trigger = wrapper.get("[data-tickets-menu]")
    if (trigger.attributes("aria-expanded") !== "true") {
      await trigger.trigger("click")
      await flushPromises()
    }
    return new DOMWrapper(document.getElementById(trigger.attributes("aria-controls")!)!)
  }

  function oaSidebarHasUnreadDot(): boolean {
    const projectRow = wrapper.find(`[data-project-workspace="${WORKSPACE_ID}"] [data-open-project]`)
    if (!projectRow.exists()) {
      return summaryStore.machineState(MACHINE_ID)?.workspaces[WORKSPACE_ID]?.unread === true
    }
    return projectRow.find(".ui-status-dot").exists()
  }

  function unmount() {
    wrapper.unmount()
    deviceGeometries.delete(hostDiv)
    hostDiv.remove()
    summaryScope.stop()
    disposePinia(pinia)
    window.matchMedia = origMatchMedia
  }

  cleanups.push(unmount)
  return {
    profile,
    wrapper,
    pinia,
    layout,
    summaryStore,
    api,
    setVisibility,
    scrollIntoViewSpy,
    openTicketsPanel,
    oaSidebarHasUnreadDot,
    unmount,
  }
}

afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
  deviceGeometries.clear()
  geometryHooksInstalled = false
  localStorage.clear()
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" })
  vi.restoreAllMocks()
  useWorkspaceAgentMode().value = false
})

test.each<DeviceProfile>(["mac", "iphone", "ipad"])(
  "ticket indicator replaces working text with accent spinner, ignores progress, shows unread dot on settle, and preserves old unread across re-runs (%s)",
  async profile => {
    i18n.global.locale.value = "zh-cmn-Hans-CN"
    const ticketA = makeTicket("ticket-a", "事项 A", { status: "working", accentSlot: 12 })
    const server = createSharedRoomServer({
      workspaceId: WORKSPACE_ID,
      provider: "codex",
      supportsReplyFeedback: true,
      tickets: [ticketA],
      messages: [
        makeMessage("u-1", { role: "user", text: "开始执行", ticketId: ticketA.id, state: "assigned" }),
        makeMessage("d-1", { role: "assistant", kind: "dispatch", text: ticketA.title, ticketId: ticketA.id, sourceMessageId: "u-1" }),
      ],
      feedback: {
        cursor: 2,
        previewGeneration: "gen-1",
        items: [
          {
            itemId: "fb-ack",
            sourceMessageId: "u-1",
            revision: 0,
            ticketId: ticketA.id,
            kind: "ack",
            text: "已开始处理",
            status: "completed",
            createdAt: "2026-12-03T00:00:01.000Z",
            updatedAt: "2026-12-03T00:00:01.000Z",
            seq: 1,
          },
          {
            itemId: "fb-ms",
            sourceMessageId: "u-1",
            revision: 0,
            ticketId: ticketA.id,
            kind: "milestone",
            text: "正在分析文件",
            status: "completed",
            createdAt: "2026-12-03T00:00:02.000Z",
            updatedAt: "2026-12-03T00:00:02.000Z",
            seq: 2,
          },
        ],
        processes: [],
      },
    })

    // Start with all messages off-screen so ordinary progress vs unread result can be tested cleanly.
    const device = await mountDevice(profile, server, { initialVisibleIds: [] })
    const panel = await device.openTicketsPanel()
    const titleSpan = panel.get(`[data-sa-ticket-menu-title][data-sa-ticket-id="${ticketA.id}"]`)
    const summary = titleSpan.element.closest("summary")!

    // 1. Working: ticket-colored spinner replaces "<small>执行中</small>", SR text is "执行中".
    expect(summary.querySelector("small")).toBeNull()
    const workingIndicator = summary.querySelector<HTMLElement>('[data-ticket-indicator="working"]')!
    expect(workingIndicator).toBeTruthy()
    expect(workingIndicator.getAttribute("data-sa-accent-slot")).toBe("12")
    expect(workingIndicator.classList.contains("sa-ticket-accent")).toBe(true)
    expect(workingIndicator.textContent).toBe("执行中")

    // 2. Ordinary progress alone finishes (stopped with no result): stops spinning, NO dot.
    server.pushLiveSnapshot({
      ...server.currentSnapshot(),
      tickets: [{ ...ticketA, status: "stopped" }],
    })
    await flushPromises()
    expect(summary.querySelector("[data-ticket-indicator]")).toBeNull()
    expect(device.oaSidebarHasUnreadDot()).toBe(false)

    // 3. Turn finishes with a result (off-screen) -> stops spinning, shows same-slot solid dot, SR text "有未读更新".
    server.pushLiveSnapshot({
      ...server.currentSnapshot(),
      tickets: [{ ...ticketA, status: undefined }],
      messages: [
        ...server.currentSnapshot().messages,
        makeMessage("r-a1", { role: "worker", workerEvent: "result", ticketId: ticketA.id, sourceMessageId: "u-1", text: "第一轮完成结果", visibleSeq: 1 }),
      ],
    })
    await flushPromises()
    const unreadIndicator = summary.querySelector<HTMLElement>('[data-ticket-indicator="unread"]')!
    expect(unreadIndicator).toBeTruthy()
    expect(unreadIndicator.getAttribute("data-sa-accent-slot")).toBe("12")
    expect(unreadIndicator.classList.contains("sa-ticket-accent")).toBe(true)
    expect(unreadIndicator.querySelector("[data-ticket-unread-dot]")).toBeTruthy()
    expect(unreadIndicator.textContent).toBe("有未读更新")

    // 4. Re-execute while unread exists -> spinner takes priority AND old unread is preserved.
    server.pushLiveSnapshot({
      ...server.currentSnapshot(),
      tickets: [{ ...ticketA, status: "working" }],
    })
    await flushPromises()
    expect(summary.querySelector('[data-ticket-indicator="working"]')).toBeTruthy()
    expect(summary.querySelector('[data-ticket-indicator="unread"]')).toBeNull()

    // 5. Re-run ends with stopped (no new unread) -> restores solid dot from preserved old unread!
    server.pushLiveSnapshot({
      ...server.currentSnapshot(),
      tickets: [{ ...ticketA, status: "stopped" }],
    })
    await flushPromises()
    expect(summary.querySelector('[data-ticket-indicator="unread"]')).toBeTruthy()
    expect(summary.querySelector('[data-ticket-indicator="working"]')).toBeNull()
  },
)

test.each<DeviceProfile>(["mac", "iphone", "ipad"])(
  "clicking dotted ticket locates first unread; body-only foreground visibility marks read one-by-one; opening OA, focus switch, and summary expansion preserve unread (%s)",
  async profile => {
    const ticketA = makeTicket("ticket-a", "事项 A", { accentSlot: 4 })
    const ticketB = makeTicket("ticket-b", "事项 B", { status: "attention", accentSlot: 18 })
    const ticketC = makeTicket("ticket-c", "事项 C", { accentSlot: 27 })
    const server = createSharedRoomServer({
      workspaceId: WORKSPACE_ID,
      provider: "codex",
      tickets: [ticketA, ticketB, ticketC],
      messages: [
        makeMessage("u-a", { role: "user", text: "执行 A", ticketId: ticketA.id, state: "assigned" }),
        makeMessage("r-a1", { role: "worker", workerEvent: "result", ticketId: ticketA.id, sourceMessageId: "u-a", text: "A 第一条未读结果", visibleSeq: 1 }),
        makeMessage("r-a2", { role: "worker", workerEvent: "result", ticketId: ticketA.id, sourceMessageId: "u-a", text: "A 第二条未读结果", visibleSeq: 2 }),
        makeMessage("u-b", { role: "user", text: "执行 B", ticketId: ticketB.id, state: "assigned" }),
        makeMessage("q-b1", { role: "worker", workerEvent: "question", ticketId: ticketB.id, sourceMessageId: "u-b", text: "请选择部署环境", visibleSeq: 3 }),
        makeMessage("u-c", { role: "user", text: "查看 C", ticketId: ticketC.id, state: "answered" }),
      ],
      pendingRequests: [{ kind: "elicitation", ticketId: ticketB.id, item: agentElicitation() }],
    })

    // Merely opening OA with unread bodies off-screen preserves all unread dots.
    const device = await mountDevice(profile, server, { withSidebar: true, initialVisibleIds: [] })
    const panel = await device.openTicketsPanel()
    expect(panel.find(`[data-sa-ticket-id="${ticketA.id}"]`)?.element.closest("summary")?.querySelector('[data-ticket-indicator="unread"]')).toBeTruthy()
    expect(panel.find(`[data-sa-ticket-id="${ticketB.id}"]`)?.element.closest("summary")?.querySelector('[data-ticket-indicator="unread"]')).toBeTruthy()
    expect(device.oaSidebarHasUnreadDot()).toBe(true)

    // Expanding the ticket summary card (<details>) preserves unread!
    const summaryA = panel.get(`[data-sa-ticket-menu-title][data-sa-ticket-id="${ticketA.id}"]`).element.closest("summary")!
    summaryA.click()
    await flushPromises()
    expect(summaryA.closest("details")!.open).toBe(true)
    expect(summaryA.querySelector('[data-ticket-indicator="unread"]')).toBeTruthy()

    // Expanding <WorkspaceTicketBrief> on a message row preserves unread!
    await device.wrapper.get('[data-super-message="r-a1"] [data-execution-toggle]').trigger("click")
    await flushPromises()
    expect(server.markReadCalls).toHaveLength(0)

    // Switching focus to Ticket C (no unread) preserves unread on A and B!
    await panel.get(`[data-ticket-focus-id="${ticketC.id}"]`).trigger("click")
    await flushPromises()
    expect(server.markReadCalls).toHaveLength(0)

    // Exit focus back to OA.
    await device.wrapper.get("[data-ticket-focus-exit]").trigger("click")
    await flushPromises()

    // When only row header peeks into viewport [360..520] while body [420..500] is still BELOW viewport [0..400], unread is preserved!
    device.setVisibility([], { "r-a1": { rowTop: 360, bodyTop: 420 } })
    await device.wrapper.get("[data-session-scroll-viewport]").trigger("scroll")
    await flushPromises()
    expect(server.markReadCalls).toHaveLength(0)

    // Clicking Locate on dotted Ticket A jumps specifically to the FIRST unread message ("r-a1"), NOT "r-a2"!
    const panel2 = await device.openTicketsPanel()
    await panel2.get(`[data-ticket-locate-id="${ticketA.id}"]`).trigger("click")
    await flushPromises()
    expect(device.scrollIntoViewSpy).toHaveBeenCalledWith("r-a1", { block: "start", behavior: "instant" })

    // Bring ONLY "r-a1" body into the foreground viewport -> Ticket A STILL keeps dot because "r-a2" is unread!
    device.setVisibility(["r-a1"])
    await device.wrapper.get("[data-session-scroll-viewport]").trigger("scroll")
    await flushPromises()
    expect(server.currentSummary().unreadMarkerKeys).toEqual(["r-a2", "q-b1"])
    const panel3 = await device.openTicketsPanel()
    expect(panel3.get(`[data-sa-ticket-menu-title][data-sa-ticket-id="${ticketA.id}"]`).element.closest("summary")!.querySelector('[data-ticket-indicator="unread"]')).toBeTruthy()

    // Now bring "r-a2" body into viewport -> Ticket A dot clears!
    device.setVisibility(["r-a1", "r-a2"])
    await device.wrapper.get("[data-session-scroll-viewport]").trigger("scroll")
    await flushPromises()
    expect(server.currentSummary().unreadMarkerKeys).toEqual(["q-b1"])
    const panel4 = await device.openTicketsPanel()
    expect(panel4.get(`[data-sa-ticket-menu-title][data-sa-ticket-id="${ticketA.id}"]`).element.closest("summary")!.querySelector("[data-ticket-indicator]")).toBeNull()

    // Clicking Focus on dotted Ticket B switches to Ticket B focus AND locates first unread "q-b1".
    device.scrollIntoViewSpy.mockClear()
    await panel4.get(`[data-ticket-focus-id="${ticketB.id}"]`).trigger("click")
    await flushPromises()
    expect(device.wrapper.get("[data-ticket-focus-banner]").attributes("data-focused-ticket-id")).toBe(ticketB.id)
    expect(device.scrollIntoViewSpy).toHaveBeenCalledWith("q-b1", { block: "start", behavior: "instant" })
  },
)

test("live result at foreground bottom never flashes unread dot; scrolled-up, backgrounded, and iPhone sidebar overlay preserve unread", async () => {
  const ticketA = makeTicket("ticket-a", "事项 A", { status: "working", accentSlot: 7 })
  const server = createSharedRoomServer({
    workspaceId: WORKSPACE_ID,
    provider: "codex",
    tickets: [ticketA],
    messages: [
      makeMessage("u-1", { role: "user", text: "开始", ticketId: ticketA.id, state: "assigned" }),
    ],
  })

  // 1. Live result at bottom of foreground chat -> ZERO frames of dot flash on OA or Ticket A!
  const mac = await mountDevice("mac", server, { withSidebar: true, initialVisibleIds: ["r-live"] })
  const oaUnreadHistory: boolean[] = []
  const stopWatch = watch(
    () => mac.summaryStore.machineState(MACHINE_ID)?.workspaces[WORKSPACE_ID]?.unread ?? false,
    value => { oaUnreadHistory.push(value) },
    { flush: "sync" },
  )
  server.pushLiveSnapshot({
    ...server.currentSnapshot(),
    tickets: [{ ...ticketA, status: undefined }],
    messages: [
      ...server.currentSnapshot().messages,
      makeMessage("r-live", { role: "worker", workerEvent: "result", ticketId: ticketA.id, sourceMessageId: "u-1", text: "实时完成", visibleSeq: 1 }),
    ],
  })
  await flushPromises()
  stopWatch()
  expect(oaUnreadHistory).not.toContain(true)
  expect(mac.oaSidebarHasUnreadDot()).toBe(false)
  expect(server.currentSummary().unreadMarkerKeys).toEqual([])

  // 2. Scrolled up reading old messages -> live result DOES light up dot and stays unread!
  const vp = mac.wrapper.get<HTMLElement>("[data-session-scroll-viewport]")
  vp.element.scrollTop = 100
  mac.setVisibility(["u-1"]) // r-scrolled will be off-screen at top=900
  await vp.trigger("scroll")
  await flushPromises()
  server.pushLiveSnapshot({
    ...server.currentSnapshot(),
    messages: [
      ...server.currentSnapshot().messages,
      makeMessage("r-scrolled", { role: "worker", workerEvent: "result", ticketId: ticketA.id, sourceMessageId: "u-1", text: "底部新结果", visibleSeq: 2 }),
    ],
  })
  await flushPromises()
  expect(mac.oaSidebarHasUnreadDot()).toBe(true)
  expect(server.currentSummary().unreadMarkerKeys).toEqual(["r-scrolled"])

  // 3. Background tab (document.visibilityState = "hidden") preserves unread even when body is in viewport, then clears on foreground return!
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" })
  document.dispatchEvent(new Event("visibilitychange"))
  await flushPromises()
  mac.setVisibility(["r-scrolled", "r-bg"])
  server.pushLiveSnapshot({
    ...server.currentSnapshot(),
    messages: [
      ...server.currentSnapshot().messages,
      makeMessage("r-bg", { role: "worker", workerEvent: "result", ticketId: ticketA.id, sourceMessageId: "u-1", text: "后台收到结果", visibleSeq: 3 }),
    ],
  })
  await flushPromises()
  expect(server.currentSummary().unreadMarkerKeys).toContain("r-bg")

  // Return Mac to foreground -> visible bodies mark read immediately.
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" })
  document.dispatchEvent(new Event("visibilitychange"))
  dispatchAppForeground()
  await flushPromises()
  expect(server.currentSummary().unreadMarkerKeys).toEqual([])

  // 4. iPhone compact sidebar drawer open covers WorkspaceAgentView -> unread preserved until drawer closes!
  const iphone = await mountDevice("iphone", server, { withSidebar: true, initialVisibleIds: [] })
  expect(iphone.layout.compact).toBe(true)
  iphone.layout.sidebarOpen = true
  await flushPromises()
  server.pushLiveSnapshot({
    ...server.currentSnapshot(),
    messages: [
      ...server.currentSnapshot().messages,
      makeMessage("r-ios", { role: "worker", workerEvent: "result", ticketId: ticketA.id, sourceMessageId: "u-1", text: "iOS 遮挡测试", visibleSeq: 4 }),
    ],
  })
  iphone.setVisibility(["r-ios"])
  await flushPromises()
  // Sidebar drawer is open, so r-ios is NOT marked read yet!
  expect(server.currentSummary().unreadMarkerKeys).toContain("r-ios")

  // Closing the iPhone sidebar drawer brings WorkspaceAgentView to foreground -> marks visible messages read!
  iphone.layout.sidebarOpen = false
  await flushPromises()
  expect(server.currentSummary().unreadMarkerKeys).toEqual([])
})

test.each<DeviceProfile>(["mac", "iphone", "ipad"])(
  "acceptance scenario: A result, B pending question, failed error, and OA-only reply extinguish strictly in order while keeping B answer entry and failure reason (%s)",
  async profile => {
    const ticketA = makeTicket("ticket-a", "事项 A", { accentSlot: 3 })
    const ticketB = makeTicket("ticket-b", "事项 B", { status: "attention", accentSlot: 18 })
    const ticketC = makeTicket("ticket-c", "事项 C", { status: "blocked", accentSlot: 30 })
    const server = createSharedRoomServer({
      workspaceId: WORKSPACE_ID,
      provider: "codex",
      tickets: [ticketA, ticketB, ticketC],
      messages: [
        makeMessage("u-1", { role: "user", text: "跑一下 A、B、C", state: "assigned" }),
        makeMessage("u-own-note", { role: "user", text: "用户自己发送的补充消息", state: "answered" }),
        makeMessage("r-a", { role: "worker", workerEvent: "result", ticketId: ticketA.id, sourceMessageId: "u-1", text: "A 的完成结果", visibleSeq: 1 }),
        makeMessage("q-b", { role: "worker", workerEvent: "question", ticketId: ticketB.id, sourceMessageId: "u-1", text: "B 需要确认目标环境", visibleSeq: 2 }),
        makeMessage("e-c", { role: "worker", workerEvent: "error", ticketId: ticketC.id, sourceMessageId: "u-1", text: "C 编译失败：exit 1", visibleSeq: 3 }),
        makeMessage("u-failed", { role: "user", text: "重试部署", state: "failed", reason: "连接构建机超时", retryable: true, ticketId: ticketC.id, visibleSeq: 4 }),
        makeMessage("oa-reply", { role: "assistant", text: "仅属 OA 的普通回复", sourceMessageId: "u-1", visibleSeq: 5 }),
      ],
      pendingRequests: [{ kind: "elicitation", ticketId: ticketB.id, item: agentElicitation() }],
    })

    const device = await mountDevice(profile, server, { withSidebar: true, initialVisibleIds: [] })
    const ticketDot = async (ticketId: string) => {
      const panel = await device.openTicketsPanel()
      return Boolean(panel.get(`[data-sa-ticket-menu-title][data-sa-ticket-id="${ticketId}"]`).element.closest("summary")!.querySelector('[data-ticket-indicator="unread"]'))
    }

    // Initial: A, B, C, OA all have unread dots; B's answer entry is present.
    expect(await ticketDot(ticketA.id)).toBe(true)
    expect(await ticketDot(ticketB.id)).toBe(true)
    expect(await ticketDot(ticketC.id)).toBe(true)
    expect(device.oaSidebarHasUnreadDot()).toBe(true)
    expect(device.wrapper.find('[data-elicitation-id="80"]').exists()).toBe(true)

    // Step 1: Read A from OA -> A extinguishes; B, C, OA stay lit.
    device.setVisibility(["r-a"])
    await device.wrapper.get("[data-session-scroll-viewport]").trigger("scroll")
    await flushPromises()
    expect(await ticketDot(ticketA.id)).toBe(false)
    expect(await ticketDot(ticketB.id)).toBe(true)
    expect(await ticketDot(ticketC.id)).toBe(true)
    expect(device.oaSidebarHasUnreadDot()).toBe(true)

    // Step 2: Read B from Ticket B focus view -> B extinguishes; B answer entry remains; OA stays lit.
    const panelBeforeB = await device.openTicketsPanel()
    await panelBeforeB.get(`[data-ticket-focus-id="${ticketB.id}"]`).trigger("click")
    await flushPromises()
    device.setVisibility(["q-b"])
    await device.wrapper.get("[data-session-scroll-viewport]").trigger("scroll")
    await flushPromises()
    expect(await ticketDot(ticketB.id)).toBe(false)
    expect(device.wrapper.find('[data-elicitation-id="80"]').exists()).toBe(true)
    expect(device.wrapper.get('[data-super-message="q-b"]').text()).toContain("B 需要确认目标环境")
    expect(device.oaSidebarHasUnreadDot()).toBe(true)

    // Exit focus to OA, read failed worker & failed user messages on C -> C extinguishes while failure reasons & retry remain visible!
    await device.wrapper.get("[data-ticket-focus-exit]").trigger("click")
    await flushPromises()
    device.setVisibility(["e-c", "u-failed"])
    await device.wrapper.get("[data-session-scroll-viewport]").trigger("scroll")
    await flushPromises()
    expect(await ticketDot(ticketC.id)).toBe(false)
    expect(device.wrapper.get('[data-super-message="e-c"]').text()).toContain("C 编译失败：exit 1")
    expect(device.wrapper.get('[data-super-message="u-failed"]').text()).toContain("连接构建机超时")
    expect(device.oaSidebarHasUnreadDot()).toBe(true)

    // Step 3: Read OA-only reply -> OA dot extinguishes; user's own normal messages never produced unread; B answer entry STILL remains visible!
    expect(server.currentSummary().unreadMarkerKeys).toEqual(["oa-reply"])
    device.setVisibility(["oa-reply"])
    await device.wrapper.get("[data-session-scroll-viewport]").trigger("scroll")
    await flushPromises()
    expect(device.oaSidebarHasUnreadDot()).toBe(false)
    expect(device.wrapper.find('[data-elicitation-id="80"]').exists()).toBe(true)
  },
)

test("cross-device UI sync: Mac, iPhone, and iPad sync per-message read state strictly through server snapshot_dirty (no shared localStorage)", async () => {
  // Disable shared browser localStorage so sync across Mac, iPhone, and iPad must travel purely through server markRead + snapshot_dirty.
  vi.spyOn(Storage.prototype, "getItem").mockReturnValue(null)
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {})

  const ticketA = makeTicket("ticket-a", "事项 A", { accentSlot: 5 })
  const ticketB = makeTicket("ticket-b", "事项 B", { status: "attention", accentSlot: 19 })
  const server = createSharedRoomServer({
    workspaceId: WORKSPACE_ID,
    provider: "codex",
    tickets: [ticketA, ticketB],
    messages: [
      makeMessage("u-1", { role: "user", text: "开工", state: "assigned" }),
      makeMessage("r-a1", { role: "worker", workerEvent: "result", ticketId: ticketA.id, sourceMessageId: "u-1", text: "A-1", visibleSeq: 1 }),
      makeMessage("r-a2", { role: "worker", workerEvent: "result", ticketId: ticketA.id, sourceMessageId: "u-1", text: "A-2", visibleSeq: 2 }),
      makeMessage("q-b", { role: "worker", workerEvent: "question", ticketId: ticketB.id, sourceMessageId: "u-1", text: "B 问题", visibleSeq: 3 }),
      makeMessage("oa-1", { role: "assistant", text: "OA 普通回复", sourceMessageId: "u-1", visibleSeq: 4 }),
    ],
    pendingRequests: [{ kind: "elicitation", ticketId: ticketB.id, item: agentElicitation() }],
  })

  const mac = await mountDevice("mac", server, { withSidebar: true, initialVisibleIds: [] })
  const iphone = await mountDevice("iphone", server, { withSidebar: true, initialVisibleIds: [] })
  const ipad = await mountDevice("ipad", server, { withSidebar: true, initialVisibleIds: [] })

  const hasDot = async (device: MountedDevice, ticketId: string) => {
    const panel = await device.openTicketsPanel()
    return Boolean(panel.get(`[data-sa-ticket-menu-title][data-sa-ticket-id="${ticketId}"]`).element.closest("summary")!.querySelector('[data-ticket-indicator="unread"]'))
  }

  // 1. Mac reads r-a1 -> A still has dot on all 3 devices because r-a2 remains.
  mac.setVisibility(["r-a1"])
  await mac.wrapper.get("[data-session-scroll-viewport]").trigger("scroll")
  await flushPromises()
  expect(server.currentSummary().unreadMarkerKeys).toEqual(["r-a2", "q-b", "oa-1"])
  expect(await hasDot(mac, ticketA.id)).toBe(true)
  expect(await hasDot(iphone, ticketA.id)).toBe(true)
  expect(await hasDot(ipad, ticketA.id)).toBe(true)

  // 2. iPhone reads q-b in Ticket B focus -> B extinguishes across Mac, iPhone, AND iPad while answer entry stays!
  const iphonePanel = await iphone.openTicketsPanel()
  await iphonePanel.get(`[data-ticket-focus-id="${ticketB.id}"]`).trigger("click")
  await flushPromises()
  iphone.setVisibility(["q-b"])
  await iphone.wrapper.get("[data-session-scroll-viewport]").trigger("scroll")
  await flushPromises()
  expect(await hasDot(mac, ticketB.id)).toBe(false)
  expect(await hasDot(iphone, ticketB.id)).toBe(false)
  expect(await hasDot(ipad, ticketB.id)).toBe(false)
  expect(mac.wrapper.find('[data-elicitation-id="80"]').exists()).toBe(true)
  expect(iphone.wrapper.find('[data-elicitation-id="80"]').exists()).toBe(true)
  expect(ipad.wrapper.find('[data-elicitation-id="80"]').exists()).toBe(true)

  // 3. iPad reads r-a2 -> Ticket A dot extinguishes on Mac, iPhone, AND iPad!
  ipad.setVisibility(["r-a2"])
  await ipad.wrapper.get("[data-session-scroll-viewport]").trigger("scroll")
  await flushPromises()
  expect(server.currentSummary().unreadMarkerKeys).toEqual(["oa-1"])
  expect(await hasDot(mac, ticketA.id)).toBe(false)
  expect(await hasDot(iphone, ticketA.id)).toBe(false)
  expect(await hasDot(ipad, ticketA.id)).toBe(false)
  expect(mac.oaSidebarHasUnreadDot()).toBe(true)
  expect(iphone.oaSidebarHasUnreadDot()).toBe(true)
  expect(ipad.oaSidebarHasUnreadDot()).toBe(true)

  // 4. Mac reads oa-1 -> OA dot extinguishes on Mac, iPhone, AND iPad!
  mac.setVisibility(["oa-1"])
  await mac.wrapper.get("[data-session-scroll-viewport]").trigger("scroll")
  await flushPromises()
  expect(server.currentSummary().unreadMarkerKeys).toEqual([])
  expect(mac.oaSidebarHasUnreadDot()).toBe(false)
  expect(iphone.oaSidebarHasUnreadDot()).toBe(false)
  expect(ipad.oaSidebarHasUnreadDot()).toBe(false)
})

test("offline iPad read queues locally and flushes to daemon on reconnect + foreground resume", async () => {
  const ticketA = makeTicket("ticket-a", "事项 A", { accentSlot: 5 })
  const server = createSharedRoomServer({
    workspaceId: WORKSPACE_ID,
    provider: "codex",
    tickets: [ticketA],
    messages: [
      makeMessage("u-1", { role: "user", text: "开工", state: "assigned" }),
      makeMessage("r-a1", { role: "worker", workerEvent: "result", ticketId: ticketA.id, sourceMessageId: "u-1", text: "A-1", visibleSeq: 1 }),
    ],
  })

  let ipadOffline = true
  const ipad = await mountDevice("ipad", server, { withSidebar: true, offlineMarkRead: () => ipadOffline, initialVisibleIds: [] })
  const hasDot = async () => {
    const panel = await ipad.openTicketsPanel()
    return Boolean(panel.get(`[data-sa-ticket-menu-title][data-sa-ticket-id="${ticketA.id}"]`).element.closest("summary")!.querySelector('[data-ticket-indicator="unread"]'))
  }

  expect(await hasDot()).toBe(true)
  ipad.setVisibility(["r-a1"])
  await ipad.wrapper.get("[data-session-scroll-viewport]").trigger("scroll")
  await flushPromises()
  expect(await hasDot()).toBe(false)
  expect(server.currentSummary().unreadMarkerKeys).toEqual(["r-a1"])

  ipadOffline = false
  dispatchAppForeground()
  await ipad.summaryStore.refreshMachine(MACHINE_ID, { online: true, unopened: false, api: ipad.api })
  await flushPromises()
  expect(server.currentSummary().unreadMarkerKeys).toEqual([])
  expect(ipad.oaSidebarHasUnreadDot()).toBe(false)
})
