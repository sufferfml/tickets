import { configureClient } from "@deskfleet/client/platform"
import { remoteMachineClient } from "@deskfleet/client/remote"
import type { CentralApi, CentralEvent, Machine } from "@deskfleet/client/central"
import type { CatalogSnapshot } from "@deskfleet/client/catalog"
import type { DeskfleetDesktopApi, SuperAgentApi } from "@deskfleet/client/desktop-api"
import type { AgentSessionRecord, AgentSnapshot } from "@deskfleet/protocol/agent"
import { computeSaWorkspaceSummary, type SuperMachineSummary, type SuperSessionArchiveState } from "@deskfleet/protocol/super-agent"
import { flushPromises, mount } from "@vue/test-utils"
import { createPinia, setActivePinia } from "pinia"
import { computed, defineComponent, h, nextTick, ref } from "vue"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { createMemoryHistory, createRouter } from "vue-router"
import { accountSessionKey, type AccountSession } from "../../composables/useAccountSession.ts"
import { createWorkspaceAgentSummary, workspaceAgentSummaryKey } from "../../composables/useWorkspaceAgentSummary.ts"
import { i18n } from "../../i18n/index.ts"
import { computeMachineSidebarSummary, summarizeUnopenedCentralSession } from "../../services/workspace-agent-sidebar.ts"
import { useWorkspaceAgentMode } from "../../services/workspace-agent-navigation.ts"
import { useAgentSessionsStore } from "../../stores/agent-sessions.ts"
import { useFleetStore } from "../../stores/fleet.ts"
import { useLayoutStore } from "../../stores/layout.ts"
import MachineSection from "./MachineSection.vue"

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", name: "home", component: { template: "<div />" } },
      { path: "/new", name: "new-session", component: { template: "<div />" } },
      { path: "/m/:machineId", name: "machine-control", component: { template: "<div />" } },
      { path: "/m/:machineId/w/:workspaceId", name: "workspace-agent", component: { template: "<div />" } },
      { path: "/s/:sessionId", name: "session", component: { template: "<div />" } },
      { path: "/new-project", name: "new-project", component: { template: "<div />" } },
      { path: "/t/:terminalId", name: "terminal", component: { template: "<div />" } },
    ],
  })
}

function makeRecord(overrides: Partial<AgentSessionRecord> & { id: string }): AgentSessionRecord {
  return {
    workspaceId: "1",
    provider: "00000000-0000-4000-8000-000000000101",
    title: "Deploy sample settings",
    context: "worktree",
    lifecycle: "ready",
    archiveState: "active",
    lastEventSeq: "200",
    createdAt: "2025-11-25T18:07:40.266Z",
    updatedAt: "2025-12-01T12:33:06.270Z",
    ...overrides,
  }
}

function makeCentralRow(
  record: AgentSessionRecord,
  options: {
    turns?: { id: string; state: "starting" | "running" | "cancelling" | "completed" }[]
    permissions?: { id: string; state: "pending" | "resolved" }[]
    elicitations?: { id: string; state: "pending" | "resolved" }[]
  } = {},
) {
  return {
    session: record,
    turns: options.turns ?? [],
    permissions: options.permissions ?? [],
    elicitations: options.elicitations ?? [],
  }
}

function makeCatalog(sessionIds: string[], sessionArchiveStates?: CatalogSnapshot["sessionArchiveStates"]): CatalogSnapshot {
  return {
    teamId: "20",
    machineId: "1",
    machineName: "fixture-host.example.test",
    workspaces: [
      {
        id: "1",
        name: "sample-app",
        worktrees: [
          { id: "1", workspaceId: "1", directories: [{ path: "/workspaces/sample-app" }] },
          ...sessionIds.map(id => ({
            id: `wt-${id}`,
            workspaceId: "1",
            sessionId: id,
            directories: [{ path: `/tmp/worktrees/${id}` }],
          })),
        ],
      },
    ],
    sessions: [],
    sessionIds,
    ...(sessionArchiveStates ? { sessionArchiveStates } : {}),
  }
}

type TestArchiveEntry = SuperSessionArchiveState & { working?: "permission" | "question" | "working" | false }

const cleanups: (() => void)[] = []

beforeEach(() => {
  window.localStorage.clear()
  useWorkspaceAgentMode().value = true
})

afterEach(() => {
  while (cleanups.length) cleanups.pop()?.()
  window.localStorage.clear()
})

async function mountOpenedSidebar(options: {
  platform: "darwin" | "web"
  mobile: boolean
  local: boolean
  remoteWorkspaceAgent?: boolean
  controlSessionListMode: "reject400" | "succeed-without-working"
  centralRows: () => ReturnType<typeof makeCentralRow>[]
  cachedCatalog: () => CatalogSnapshot
  liveCatalog: () => CatalogSnapshot
  saSummary?: () => Promise<SuperMachineSummary>
}) {
  const machine: Machine = {
    id: "72",
    teamId: "20",
    name: "fixture-host.example.test",
    online: true,
    capabilities: { superAgent: true, mux: "fixed4-v1" },
  } as unknown as Machine

  let controlListCalls = 0
  let liveCatalogCalls = 0
  let centralEvent: ((event: CentralEvent) => void) | undefined

  const central = {
    onEvent(listener: (event: CentralEvent) => void) {
      centralEvent = listener
      return () => {}
    },
    async rpc(_teamId: string, _machineId: string, method: string) {
      if (method === "_deskfleet/session/list") {
        controlListCalls++
        if (options.controlSessionListMode === "reject400") {
          throw new Error("unsupported management method")
        }
        return options.centralRows().map(row => ({
          ...row.session,
          lastEventSeq: options.liveCatalog().sessionArchiveStates?.[row.session.id]?.lastEventSeq ?? row.session.lastEventSeq,
          archiveState: options.liveCatalog().sessionArchiveStates?.[row.session.id]?.archiveState ?? row.session.archiveState,
        }))
      }
      if (method === "catalogList") {
        liveCatalogCalls++
        return options.liveCatalog()
      }
      if (method === "terminalList") return []
      if (method === "providerList") return { providers: [] }
      throw new Error(`unexpected rpc: ${method}`)
    },
    async catalog() {
      return { snapshot: options.cachedCatalog(), providers: { providers: [] } }
    },
    async sessions() {
      return options.centralRows()
    },
    async machines() {
      return [machine]
    },
  } as unknown as CentralApi

  const host = {
    platform: options.platform,
    mobile: options.mobile,
    ...(options.remoteWorkspaceAgent !== undefined ? { remoteWorkspaceAgent: options.remoteWorkspaceAgent } : {}),
    localChannels: options.local
      ? {
          open: async () => { throw new Error("should not open localChannels when live catalogList answers") },
          close: async () => {},
          send: async () => {},
          onEvent: () => () => {},
        }
      : undefined,
  } as unknown as DeskfleetDesktopApi

  const runtime = remoteMachineClient(host, central, machine, { local: options.local, rosterReady: true })
  cleanups.push(() => runtime.dispose())

  if (options.saSummary) {
    runtime.api.superAgent = { summary: options.saSummary } as unknown as SuperAgentApi
  }

  const pinia = createPinia()
  setActivePinia(pinia)
  configureClient(runtime.api)

  const router = makeRouter()
  await router.push("/")
  await router.isReady()

  const sidebarFilter = useLayoutStore(pinia).sidebarFilter
  const saSummaryStore = createWorkspaceAgentSummary({
    identity: computed(() => ({ serverUrl: "https://deskfleet.yetanother.ai", userId: "user-1", teamId: "20" })),
  })
  cleanups.push(() => saSummaryStore.dispose())

  const account = {
    central,
    account: ref({ serverUrl: "https://deskfleet.yetanother.ai", user: { id: "user-1" } }),
    teamId: ref("20"),
    machineId: ref("72"),
    localMachineId: ref(options.local ? "72" : undefined),
    machines: ref([machine]),
    openMachineRoute: () => {},
  } as unknown as AccountSession

  const fleet = useFleetStore(pinia)
  const agents = useAgentSessionsStore(pinia)

  await fleet.refreshLocal()
  await agents.refresh()

  const Host = defineComponent({
    setup() {
      return () => h(MachineSection, { machine: fleet.machines[0]! })
    },
  })
  const wrapper = mount(Host, {
    global: {
      plugins: [pinia, router, i18n],
      provide: {
        [accountSessionKey as symbol]: account,
        [workspaceAgentSummaryKey as symbol]: saSummaryStore,
      },
      stubs: {
        WorkspaceCreateDialog: true,
        WorkspaceContextMenu: { template: "<div><slot :open-actions=\"() => {}\" /></div>" },
        SessionContextMenu: { template: "<div><slot :request-archive=\"() => {}\" :pending=\"false\" /></div>" },
        MachineContextMenu: { template: "<div><slot /></div>" },
        SessionPullRequestIndicators: true,
        MachineBatteryIndicator: true,
      },
    },
  })
  cleanups.push(() => wrapper.unmount())
  await flushPromises()
  await nextTick()

  return {
    wrapper,
    fleet,
    agents,
    sidebarFilter,
    saSummaryStore,
    runtime,
    emitCentral: (event: CentralEvent) => centralEvent?.(event),
    counts: () => ({ controlListCalls, liveCatalogCalls }),
  }
}

describe("stale Central activity reconciliation for active completed Workers (Mac & iOS)", () => {
  test.each([
    { label: "Mac (local desktop)", platform: "darwin" as const, mobile: false, local: true, remoteWorkspaceAgent: undefined },
    { label: "iOS (remote mobile web)", platform: "web" as const, mobile: true, local: false, remoteWorkspaceAgent: true },
  ])("$label: active completed Worker 60 with stale Central running turn stops spinning without opening detail, while running sibling 116 keeps project spinning", async ({ platform, mobile, local, remoteWorkspaceAgent }) => {
    const stale60 = makeRecord({ id: "60", title: "Deploy sample settings", archiveState: "active", lastEventSeq: "200" })
    const sibling116 = makeRecord({ id: "116", title: "Verify sample settings", archiveState: "active", lastEventSeq: "600" })

    let centralRows = [
      makeCentralRow(stale60, { turns: [{ id: "3307", state: "running" }] }),
      makeCentralRow(sibling116, { turns: [{ id: "6888", state: "completed" }] }),
    ]
    let liveStates: Record<string, TestArchiveEntry> = {
      "60": { archiveState: "active", lastEventSeq: "630", working: false },
      "116": { archiveState: "active", lastEventSeq: "600", working: false },
    }

    const env = await mountOpenedSidebar({
      platform,
      mobile,
      local,
      remoteWorkspaceAgent,
      controlSessionListMode: "reject400",
      centralRows: () => centralRows,
      cachedCatalog: () => makeCatalog(["60", "116"]),
      liveCatalog: () => makeCatalog(["60", "116"], liveStates as CatalogSnapshot["sessionArchiveStates"]),
      saSummary: async () => ({
        workspaces: [{
          workspaceId: "1",
          working: false,
          saActive: false,
          activeDelegatedSessionIds: [],
          delegatedCompletedSeqs: {},
        }],
        sessionArchiveStates: liveStates,
        generatedAt: "2025-12-03T00:00:00.000Z",
      }),
    })

    // Worker 60 was never opened: views["60"] stays absent.
    expect(env.agents.views["60"]).toBeUndefined()
    expect(env.agents.sessions["60"]?.archiveState).toBe("active")
    expect(env.agents.isWorking("60")).toBe(false)

    // Expanded sample-app (default open in unified folder state) must show Deploy sample settings with NO spinner.
    const projectRow = env.wrapper.get('[data-project-workspace="1"]')
    expect(projectRow.text()).toContain("Deploy sample settings")
    expect(projectRow.find('[data-session-working]').exists()).toBe(false)
    expect(env.sidebarFilter.counts.get("72")?.working).toBe(0)

    // Collapse sample-app and assert collapsed project row also has NO spinner.
    await projectRow.get('button[aria-label*="sample-app"]').trigger("click")
    await nextTick()
    expect(projectRow.text()).not.toContain("Deploy sample settings")
    expect(projectRow.find('[data-session-working]').exists()).toBe(false)

    // Expand sample-app again before sibling 116 starts running.
    await projectRow.get('button[aria-label*="sample-app"]').trigger("click")
    await nextTick()
    expect(projectRow.text()).toContain("Deploy sample settings")
    expect(projectRow.find('[data-session-working]').exists()).toBe(false)

    // Now sibling 116 starts running on daemon (seq 605) even while Central still lags at seq 600 (idle)
    // and Central still reports stale running on 60 (seq 200).
    liveStates = {
      "60": { archiveState: "active", lastEventSeq: "630", working: false },
      "116": { archiveState: "active", lastEventSeq: "605", working: "working" },
    }
    await env.agents.refresh(undefined, { background: true })
    await flushPromises()
    await nextTick()

    expect(env.agents.isWorking("60")).toBe(false)
    expect(env.agents.isWorking("116")).toBe("working")
    expect(env.sidebarFilter.counts.get("72")?.working).toBe(1)

    // Collapse sample-app: project row MUST spin for sibling 116.
    await projectRow.get('button[aria-label*="sample-app"]').trigger("click")
    await nextTick()
    expect(projectRow.find('[data-session-working="working"]').exists()).toBe(true)

    // Expand sample-app: 116 spins, 60 stays idle.
    await projectRow.get('button[aria-label*="sample-app"]').trigger("click")
    await nextTick()
    const rows = projectRow.findAll("li")
    const row60 = rows.find(item => item.text().includes("Deploy sample settings"))
    const row116 = rows.find(item => item.text().includes("Verify sample settings"))
    expect(row60?.find('[data-session-working]').exists()).toBe(false)
    expect(row116?.find('[data-session-working="working"]').exists()).toBe(true)

    // Suppress unused centralRows reassignment lint
    centralRows = [...centralRows]
  })

  test("when Central allowlists _deskfleet/session/list (records omit working), reconciliation still fetches live catalogList activity for active session 60", async () => {
    const stale60 = makeRecord({ id: "60", title: "Deploy sample settings", archiveState: "active", lastEventSeq: "200" })
    const liveStates: Record<string, TestArchiveEntry> = {
      "60": { archiveState: "active", lastEventSeq: "630", working: false },
    }

    const env = await mountOpenedSidebar({
      platform: "web",
      mobile: true,
      local: false,
      remoteWorkspaceAgent: true,
      controlSessionListMode: "succeed-without-working",
      centralRows: () => [makeCentralRow(stale60, { turns: [{ id: "3307", state: "running" }] })],
      cachedCatalog: () => makeCatalog(["60"]),
      liveCatalog: () => makeCatalog(["60"], liveStates as CatalogSnapshot["sessionArchiveStates"]),
    })

    expect(env.counts().controlListCalls).toBe(1)
    expect(env.counts().liveCatalogCalls).toBeGreaterThanOrEqual(1)
    expect(env.agents.views["60"]).toBeUndefined()
    expect(env.agents.isWorking("60")).toBe(false)
    expect(env.wrapper.get('[data-project-workspace="1"]').find('[data-session-working]').exists()).toBe(false)
  })

  test("unopened machine summary reconciles stale Central working on active session 60 while preserving live sibling activity, archiving progress, and legacy daemon fallback", () => {
    const unopenedSessions = [
      summarizeUnopenedCentralSession(
        makeCentralRow(makeRecord({ id: "60", archiveState: "active", lastEventSeq: "200" }), {
          turns: [{ id: "3307", state: "running" }],
        }) as never,
      ),
      summarizeUnopenedCentralSession(
        makeCentralRow(makeRecord({ id: "116", archiveState: "active", lastEventSeq: "600" }), {
          turns: [{ id: "6888", state: "completed" }],
        }) as never,
      ),
      summarizeUnopenedCentralSession(
        makeCentralRow(makeRecord({ id: "87", archiveState: "archiving", lastEventSeq: "492" })) as never,
      ),
      summarizeUnopenedCentralSession(
        makeCentralRow(makeRecord({ id: "90", archiveState: "active", lastEventSeq: "300" }), {
          turns: [{ id: "t-legacy", state: "running" }],
        }) as never,
      ),
    ]

    const result = computeMachineSidebarSummary({
      online: true,
      unopened: true,
      filter: "all",
      hiddenWorkspaceIds: new Set(),
      defaultSessions: [],
      workspaces: [],
      unassignedSessions: [],
      sessionIndicator: () => false,
      saSummary: {
        status: "ready",
        workspaces: {},
        unopenedSessions,
        sessionArchiveStates: {
          "60": { archiveState: "active", lastEventSeq: "630", working: false } as TestArchiveEntry,
          "116": { archiveState: "active", lastEventSeq: "605", working: "permission" } as TestArchiveEntry,
          "87": { archiveState: "archiving", lastEventSeq: "492", working: false } as TestArchiveEntry,
          // Legacy daemon entry omitting `working` must keep Central's real running state.
          "90": { archiveState: "active", lastEventSeq: "300" },
        },
      },
    })

    expect(result.workerWorkingById.get("60")).toBe(false)
    expect(result.workerWorkingById.get("116")).toBe("permission")
    expect(result.workerWorkingById.get("87")).toBe("archiving")
    expect(result.workerWorkingById.get("90")).toBe("working")
    expect(result.counts.working).toBe(3)
    expect(result.machineWorking).toBe("archiving")

    // When only idle 60 exists on the unopened machine, machine header and Working count are idle.
    const idleOnly = computeMachineSidebarSummary({
      online: true,
      unopened: true,
      filter: "all",
      hiddenWorkspaceIds: new Set(),
      defaultSessions: [],
      workspaces: [],
      unassignedSessions: [],
      sessionIndicator: () => false,
      saSummary: {
        status: "ready",
        workspaces: {},
        unopenedSessions: [unopenedSessions[0]!],
        sessionArchiveStates: {
          "60": { archiveState: "active", lastEventSeq: "630", working: false } as TestArchiveEntry,
        },
      },
    })
    expect(idleOnly.workerWorkingById.get("60")).toBe(false)
    expect(idleOnly.counts.working).toBe(0)
    expect(idleOnly.machineWorking).toBe(false)
  })

  test("localStorage persists idle working:false for cold-start protection, strips busy working on persist, and enforces sequence/authoritative precedence", async () => {
    const identity = computed(() => ({ serverUrl: "https://deskfleet.yetanother.ai", userId: "user-1", teamId: "20" }))
    const store1 = createWorkspaceAgentSummary({ identity })
    cleanups.push(() => store1.dispose())

    await store1.refreshMachine("72", {
      online: true,
      unopened: false,
      api: {
        summary: async () => ({
          workspaces: [],
          sessionArchiveStates: {
            "60": { archiveState: "active", lastEventSeq: "630", working: false } as TestArchiveEntry,
            "116": { archiveState: "active", lastEventSeq: "605", working: "working" } as TestArchiveEntry,
          },
          generatedAt: "2025-12-03T00:00:00.000Z",
        }),
      } as unknown as SuperAgentApi,
    })

    // In-memory state preserves live working:"working" for 116 and working:false for 60.
    expect((store1.machineState("72")?.sessionArchiveStates?.["60"] as TestArchiveEntry | undefined)?.working).toBe(false)
    expect((store1.machineState("72")?.sessionArchiveStates?.["116"] as TestArchiveEntry | undefined)?.working).toBe("working")

    // Going offline strips transient busy working from memory while keeping idle working:false.
    await store1.refreshMachine("72", { online: false, unopened: false })
    expect((store1.machineState("72")?.sessionArchiveStates?.["60"] as TestArchiveEntry | undefined)?.working).toBe(false)
    expect((store1.machineState("72")?.sessionArchiveStates?.["116"] as TestArchiveEntry | undefined)?.working).toBeUndefined()

    // Cold-start new summary store from localStorage: 60 hydrates working:false, while 116 must NOT resurrect stale working:"working".
    const store2 = createWorkspaceAgentSummary({ identity })
    cleanups.push(() => store2.dispose())
    const hydrated = store2.machineState("72")?.sessionArchiveStates as Record<string, TestArchiveEntry> | undefined
    expect(hydrated?.["60"]).toEqual({ archiveState: "active", lastEventSeq: "630", working: false })
    expect(hydrated?.["116"]).toEqual({ archiveState: "active", lastEventSeq: "605" })
    expect(hydrated?.["116"]?.working).toBeUndefined()

    // Sequence & authoritative precedence in useAgentSessionsStore:
    const pinia = createPinia()
    setActivePinia(pinia)
    let centralRows = [makeCentralRow(makeRecord({ id: "60", lastEventSeq: "630" }), { turns: [{ id: "3307", state: "running" }] })]
    const fakeApi = {
      platform: "web" as const,
      catalog: {
        list: async () => makeCatalog(["60"]),
        onChanged: () => () => {},
      },
      agent: {
        prepare: async () => [],
        offer: async () => ({ sdp: "" }),
        candidate: async () => {},
        close: async () => {},
        onEvent: () => () => {},
        history: {
          available: () => false,
          list: async () => centralRows.map(row => ({
            ...row.session,
            working: row.turns.some(t => ["starting", "running", "cancelling"].includes(t.state)),
          })),
          snapshot: async () => ({} as AgentSnapshot),
          events: async () => [],
        },
      },
      providers: {
        list: async () => ({ providers: [] }),
        onChanged: () => () => {},
      },
    } as unknown as DeskfleetDesktopApi
    configureClient(fakeApi)
    const agents = useAgentSessionsStore(pinia)

    // 1. Daemon authoritative idle@630 beats Central stale running@630 (same seq) and running@200 (older seq).
    agents.reconcileArchiveStates({
      "60": { archiveState: "active", lastEventSeq: "630", working: false } as TestArchiveEntry,
    })
    await agents.refresh()
    expect(agents.isWorking("60")).toBe(false)

    // 2. Newer Central running@631 overrides older idle@630 (never hides real new work).
    centralRows = [makeCentralRow(makeRecord({ id: "60", lastEventSeq: "631" }), { turns: [{ id: "3308", state: "running" }] })]
    await agents.refresh()
    expect(agents.isWorking("60")).toBe("working")

    // 3. Stale daemon idle@630 cannot regress newer running@631.
    agents.reconcileArchiveStates({
      "60": { archiveState: "active", lastEventSeq: "630", working: false } as TestArchiveEntry,
    })
    expect(agents.isWorking("60")).toBe("working")

    // 4. Newer daemon idle@632 clears running@631 cleanly.
    agents.reconcileArchiveStates({
      "60": { archiveState: "active", lastEventSeq: "632", working: false } as TestArchiveEntry,
    })
    expect(agents.isWorking("60")).toBe(false)
  })

  test.each([
    { label: "Mac (desktop)", platform: "darwin" as const, mobile: false, remoteWorkspaceAgent: true },
    { label: "iOS (mobile web)", platform: "web" as const, mobile: true, remoteWorkspaceAgent: true },
  ])("$label: unopened machine falls back to Central catalog sessionArchiveStates when SA summary fails", async ({ platform, mobile, remoteWorkspaceAgent }) => {
    const machine: Machine = {
      id: "72",
      teamId: "20",
      name: "fixture-host.example.test",
      online: true,
      capabilities: { superAgent: true, mux: "fixed4-v1" },
    } as unknown as Machine
    const stale60 = makeRecord({ id: "60", title: "Deploy sample settings", archiveState: "active", lastEventSeq: "200" })
    let catalogCalls = 0
    const central = {
      onEvent: () => () => {},
      sessions: async () => [makeCentralRow(stale60, { turns: [{ id: "3307", state: "running" }] })],
      createPeer: async () => { throw new Error("SA summary transport failed") },
      catalog: async () => {
        catalogCalls++
        return {
          snapshot: makeCatalog(["60"], {
            "60": { archiveState: "active", lastEventSeq: "630", working: false },
          }),
          providers: { providers: [] },
        }
      },
    } as unknown as CentralApi
    const host = { platform, mobile, remoteWorkspaceAgent } as unknown as DeskfleetDesktopApi
    const account = {
      central,
      account: ref({ serverUrl: "https://deskfleet.yetanother.ai", user: { id: "user-1" } }),
      teamId: ref("20"),
      localMachineId: ref(undefined),
      enrollment: ref(null),
      machines: ref([machine]),
    } as unknown as AccountSession
    const store = createWorkspaceAgentSummary({ host, session: account })
    cleanups.push(() => store.dispose())

    await store.refreshMachine(machine.id, { online: true, unopened: true, machine })

    expect(catalogCalls).toBe(1)
    const summary = computeMachineSidebarSummary({
      online: true,
      unopened: true,
      filter: "all",
      hiddenWorkspaceIds: new Set(),
      defaultSessions: [],
      workspaces: [],
      unassignedSessions: [],
      sessionIndicator: () => false,
      saSummary: store.machineState(machine.id),
    })
    expect(summary.workerWorkingById.get("60")).toBe(false)
    expect(summary.machineWorking).toBe(false)
    expect(summary.counts.working).toBe(0)
  })

  test.each([
    { label: "Mac (desktop)", platform: "darwin" as const, mobile: false, remoteWorkspaceAgent: true },
    { label: "iOS (mobile web)", platform: "web" as const, mobile: true, remoteWorkspaceAgent: true },
  ])("$label: unopened machine reconciles fresh Central catalog even when slow SA peer failures exceed the 15s poll interval", async ({ platform, mobile, remoteWorkspaceAgent }) => {
    vi.useFakeTimers()
    try {
      const machine: Machine = {
        id: "72",
        teamId: "20",
        name: "fixture-host.example.test",
        online: true,
        capabilities: { superAgent: true, mux: "fixed4-v1" },
      } as unknown as Machine
      const stale60 = makeRecord({ id: "60", title: "Deploy sample settings", archiveState: "active", lastEventSeq: "200" })
      let catalogStates: CatalogSnapshot["sessionArchiveStates"] = {
        "60": { archiveState: "active", lastEventSeq: "200", working: "working" },
      }
      let catalogCalls = 0
      let delayedSa = false
      const central = {
        onEvent: () => () => {},
        sessions: async () => [makeCentralRow(stale60, { turns: [{ id: "3307", state: "running" }] })],
        createPeer: () => delayedSa
          ? new Promise((_resolve, reject) => { setTimeout(() => reject(new Error("slow SA timeout")), 30_000) })
          : Promise.reject(new Error("initial SA failure")),
        catalog: async () => {
          catalogCalls++
          return { snapshot: makeCatalog(["60"], catalogStates), providers: { providers: [] } }
        },
      } as unknown as CentralApi
      const host = { platform, mobile, remoteWorkspaceAgent } as unknown as DeskfleetDesktopApi
      const account = {
        central,
        account: ref({ serverUrl: "https://deskfleet.yetanother.ai", user: { id: "user-1" } }),
        teamId: ref("20"),
        localMachineId: ref(undefined),
        enrollment: ref(null),
        machines: ref([machine]),
      } as unknown as AccountSession
      const store = createWorkspaceAgentSummary({ host, session: account })
      cleanups.push(() => store.dispose())

      // Initial poll observes active@200 working.
      await store.refreshMachine(machine.id, { online: true, unopened: true, machine })
      expect(computeMachineSidebarSummary({
        online: true,
        unopened: true,
        filter: "all",
        hiddenWorkspaceIds: new Set(),
        defaultSessions: [],
        workspaces: [],
        unassignedSessions: [],
        sessionIndicator: () => false,
        saSummary: store.machineState(machine.id),
      }).machineWorking).toBe("working")

      // Catalog updates to idle@630 while SA peer now takes 30s to fail (> 15s poll interval).
      catalogStates = { "60": { archiveState: "active", lastEventSeq: "630", working: false } }
      delayedSa = true
      const callsBefore = catalogCalls
      const stop = store.observeMachine(() => machine.id, () => ({ online: true, unopened: true, machine }))
      cleanups.push(stop)

      await vi.advanceTimersByTimeAsync(90_000)

      expect(catalogCalls).toBeGreaterThan(callsBefore)
      const summary = computeMachineSidebarSummary({
        online: true,
        unopened: true,
        filter: "all",
        hiddenWorkspaceIds: new Set(),
        defaultSessions: [],
        workspaces: [],
        unassignedSessions: [],
        sessionIndicator: () => false,
        saSummary: store.machineState(machine.id),
      })
      expect(summary.workerWorkingById.get("60")).toBe(false)
      expect(summary.machineWorking).toBe(false)
      expect(summary.counts.working).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  test.each([
    { label: "Mac (desktop)", platform: "darwin" as const, mobile: false, remoteWorkspaceAgent: true },
    { label: "iOS (mobile web)", platform: "web" as const, mobile: true, remoteWorkspaceAgent: true },
  ])("$label: unopened machine applies fast SA summary immediately even when slow Central catalog exceeds the 15s poll interval", async ({ platform, mobile, remoteWorkspaceAgent }) => {
    vi.useFakeTimers()
    const OriginalRTC = globalThis.RTCPeerConnection
    try {
      const machine: Machine = {
        id: "72",
        teamId: "20",
        name: "fixture-host.example.test",
        online: true,
        capabilities: { superAgent: true },
      } as unknown as Machine
      const stale60 = makeRecord({ id: "60", title: "Deploy sample settings", archiveState: "active", lastEventSeq: "200" })
      let saStates: Record<string, TestArchiveEntry> = {
        "60": { archiveState: "active", lastEventSeq: "200", working: "working" },
      }
      let slowCatalog = false
      let saSummaryCalls = 0

      class FakeRtcChannel {
        readyState = "connecting"
        binaryType = "arraybuffer"
        bufferedAmount = 0
        bufferedAmountLowThreshold = 0
        onopen: (() => void) | null = null
        onmessage: ((event: { data: ArrayBuffer }) => void) | null = null
        onclose: (() => void) | null = null
        onerror: (() => void) | null = null
        #decoder = new TextDecoder()
        #encoder = new TextEncoder()
        #buffer = ""
        close() { this.readyState = "closed" }
        send(raw: Uint8Array | ArrayBuffer | string) {
          this.#buffer += typeof raw === "string"
            ? raw
            : this.#decoder.decode(raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw, { stream: true })
          for (;;) {
            const newline = this.#buffer.indexOf("\n")
            if (newline < 0) break
            const line = this.#buffer.slice(0, newline).trim()
            this.#buffer = this.#buffer.slice(newline + 1)
            if (!line) continue
            const req = JSON.parse(line) as { id: number | string; method: string }
            const result = req.method === "initialize"
              ? { protocolVersion: 1 }
              : (() => {
                  saSummaryCalls++
                  return { workspaces: [], sessionArchiveStates: saStates, generatedAt: "2025-12-03T00:00:00.000Z" }
                })()
            const bytes = this.#encoder.encode(`${JSON.stringify({ jsonrpc: "2.0", id: req.id, result })}\n`)
            const frame = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
            queueMicrotask(() => {
              this.onmessage?.({ data: frame })
            })
          }
        }
      }
      class FakeRtcPeerConnection {
        connectionState = "new"
        iceConnectionState = "new"
        onicecandidate: (() => void) | null = null
        onconnectionstatechange: (() => void) | null = null
        oniceconnectionstatechange: (() => void) | null = null
        #channel: FakeRtcChannel | undefined
        createDataChannel() {
          this.#channel = new FakeRtcChannel()
          return this.#channel
        }
        async createOffer() { return { type: "offer", sdp: "v=0" } }
        async setLocalDescription() {}
        async setRemoteDescription() {
          this.connectionState = "connected"
          this.iceConnectionState = "connected"
          queueMicrotask(() => {
            if (this.#channel) {
              this.#channel.readyState = "open"
              this.#channel.onopen?.()
            }
          })
        }
        async addIceCandidate() {}
        close() { this.#channel?.close() }
      }
      Object.defineProperty(globalThis, "RTCPeerConnection", { configurable: true, value: FakeRtcPeerConnection })

      const central = {
        onEvent: () => () => {},
        sessions: async () => [makeCentralRow(stale60, { turns: [{ id: "3307", state: "running" }] })],
        createPeer: async () => ({
          peerId: "peer-1",
          iceServers: [],
          authorization: { expiresAt: new Date(Date.now() + 600_000).toISOString() },
        }),
        offerPeer: async () => ({ sdp: "v=0" }),
        candidatePeer: async () => {},
        closePeer: async () => {},
        catalog: () => slowCatalog
          ? new Promise(resolve => {
              setTimeout(() => resolve({
                snapshot: makeCatalog(["60"], { "60": { archiveState: "active", lastEventSeq: "200", working: "working" } }),
                providers: { providers: [] },
              }), 30_000)
            })
          : Promise.resolve({
              snapshot: makeCatalog(["60"], { "60": { archiveState: "active", lastEventSeq: "200", working: "working" } }),
              providers: { providers: [] },
            }),
      } as unknown as CentralApi
      const host = { platform, mobile, remoteWorkspaceAgent } as unknown as DeskfleetDesktopApi
      const account = {
        central,
        account: ref({ serverUrl: "https://deskfleet.yetanother.ai", user: { id: "user-1" } }),
        teamId: ref("20"),
        localMachineId: ref(undefined),
        enrollment: ref(null),
        machines: ref([machine]),
      } as unknown as AccountSession
      const store = createWorkspaceAgentSummary({ host, session: account })
      cleanups.push(() => store.dispose())

      // Seed active@200 working.
      await store.refreshMachine(machine.id, { online: true, unopened: true, machine })
      expect(saSummaryCalls).toBe(1)
      expect(computeMachineSidebarSummary({
        online: true,
        unopened: true,
        filter: "all",
        hiddenWorkspaceIds: new Set(),
        defaultSessions: [],
        workspaces: [],
        unassignedSessions: [],
        sessionIndicator: () => false,
        saSummary: store.machineState(machine.id),
      }).machineWorking).toBe("working")

      // SA summary now reports idle@630 fast, while Central catalog takes 30s (> 15s poll interval).
      saStates = { "60": { archiveState: "active", lastEventSeq: "630", working: false } }
      slowCatalog = true
      const callsBefore = saSummaryCalls
      const stop = store.observeMachine(() => machine.id, () => ({ online: true, unopened: true, machine }))
      cleanups.push(stop)

      await vi.advanceTimersByTimeAsync(90_000)

      expect(saSummaryCalls).toBeGreaterThan(callsBefore)
      const summary = computeMachineSidebarSummary({
        online: true,
        unopened: true,
        filter: "all",
        hiddenWorkspaceIds: new Set(),
        defaultSessions: [],
        workspaces: [],
        unassignedSessions: [],
        sessionIndicator: () => false,
        saSummary: store.machineState(machine.id),
      })
      expect(summary.workerWorkingById.get("60")).toBe(false)
      expect(summary.machineWorking).toBe(false)
      expect(summary.counts.working).toBe(0)
    } finally {
      Object.defineProperty(globalThis, "RTCPeerConnection", { configurable: true, value: OriginalRTC })
      vi.useRealTimers()
    }
  })

  test.each([
    { label: "Mac (desktop)", platform: "darwin" as const, mobile: false, remoteWorkspaceAgent: true },
    { label: "iOS (mobile web)", platform: "web" as const, mobile: true, remoteWorkspaceAgent: true },
  ])("$label: late catalog with higher lastEventSeq supersedes earlier SA summary, while equal-seq keeps SA state and cold start never flashes stale sessions before authoritative data", async ({ platform, mobile, remoteWorkspaceAgent }) => {
    const OriginalRTC = globalThis.RTCPeerConnection
    try {
      const machine: Machine = {
        id: "72",
        teamId: "20",
        name: "fixture-host.example.test",
        online: true,
        capabilities: { superAgent: true },
      } as unknown as Machine
      const stale60 = makeRecord({ id: "60", title: "Deploy sample settings", archiveState: "active", lastEventSeq: "200" })
      let saStates: Record<string, TestArchiveEntry> = {
        "60": { archiveState: "active", lastEventSeq: "200", working: "working" },
      }
      let resolveCatalog!: (value: { snapshot: CatalogSnapshot; providers: { providers: [] } }) => void
      let resolveSaReply!: () => void
      let holdSa = true

      class ControlledRtcChannel {
        readyState = "connecting"
        binaryType = "arraybuffer"
        bufferedAmount = 0
        bufferedAmountLowThreshold = 0
        onopen: (() => void) | null = null
        onmessage: ((event: { data: ArrayBuffer }) => void) | null = null
        onclose: (() => void) | null = null
        onerror: (() => void) | null = null
        #decoder = new TextDecoder()
        #encoder = new TextEncoder()
        #buffer = ""
        close() { this.readyState = "closed" }
        send(raw: Uint8Array | ArrayBuffer | string) {
          this.#buffer += typeof raw === "string"
            ? raw
            : this.#decoder.decode(raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw, { stream: true })
          for (;;) {
            const newline = this.#buffer.indexOf("\n")
            if (newline < 0) break
            const line = this.#buffer.slice(0, newline).trim()
            this.#buffer = this.#buffer.slice(newline + 1)
            if (!line) continue
            const req = JSON.parse(line) as { id: number | string; method: string }
            const respond = () => {
              const result = req.method === "initialize"
                ? { protocolVersion: 1 }
                : { workspaces: [], sessionArchiveStates: saStates, generatedAt: "2025-12-03T00:00:00.000Z" }
              const bytes = this.#encoder.encode(`${JSON.stringify({ jsonrpc: "2.0", id: req.id, result })}\n`)
              const frame = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
              queueMicrotask(() => { this.onmessage?.({ data: frame }) })
            }
            if (req.method !== "initialize" && holdSa) {
              resolveSaReply = respond
            } else {
              respond()
            }
          }
        }
      }
      class ControlledRtcPeerConnection {
        connectionState = "new"
        iceConnectionState = "new"
        onicecandidate: (() => void) | null = null
        onconnectionstatechange: (() => void) | null = null
        oniceconnectionstatechange: (() => void) | null = null
        #channel: ControlledRtcChannel | undefined
        createDataChannel() {
          this.#channel = new ControlledRtcChannel()
          return this.#channel
        }
        async createOffer() { return { type: "offer", sdp: "v=0" } }
        async setLocalDescription() {}
        async setRemoteDescription() {
          this.connectionState = "connected"
          this.iceConnectionState = "connected"
          queueMicrotask(() => {
            if (this.#channel) {
              this.#channel.readyState = "open"
              this.#channel.onopen?.()
            }
          })
        }
        async addIceCandidate() {}
        close() { this.#channel?.close() }
      }
      Object.defineProperty(globalThis, "RTCPeerConnection", { configurable: true, value: ControlledRtcPeerConnection })

      const central = {
        onEvent: () => () => {},
        sessions: async () => [makeCentralRow(stale60, { turns: [{ id: "3307", state: "running" }] })],
        createPeer: async () => ({
          peerId: "peer-1",
          iceServers: [],
          authorization: { expiresAt: new Date(Date.now() + 600_000).toISOString() },
        }),
        offerPeer: async () => ({ sdp: "v=0" }),
        candidatePeer: async () => {},
        closePeer: async () => {},
        catalog: () => new Promise(resolve => { resolveCatalog = resolve }),
      } as unknown as CentralApi
      const host = { platform, mobile, remoteWorkspaceAgent } as unknown as DeskfleetDesktopApi
      const account = {
        central,
        account: ref({ serverUrl: "https://deskfleet.yetanother.ai", user: { id: "user-1" } }),
        teamId: ref("20"),
        localMachineId: ref(undefined),
        enrollment: ref(null),
        machines: ref([machine]),
      } as unknown as AccountSession
      const store = createWorkspaceAgentSummary({ host, session: account })
      cleanups.push(() => store.dispose())

      // Part 1 (Cold start): stale sessions returns first while BOTH catalog and SA are still pending.
      // Collapsed machine row MUST NOT flash working before authoritative data arrives.
      const pending1 = store.refreshMachine(machine.id, { online: true, unopened: true, machine })
      await flushPromises()
      const beforeAuthoritative = computeMachineSidebarSummary({
        online: true,
        unopened: true,
        filter: "all",
        hiddenWorkspaceIds: new Set(),
        defaultSessions: [],
        workspaces: [],
        unassignedSessions: [],
        sessionIndicator: () => false,
        saSummary: store.machineState(machine.id),
      })
      expect(beforeAuthoritative.unknown).toBe(true)
      expect(beforeAuthoritative.machineWorking).toBe(false)
      expect(beforeAuthoritative.counts.working).toBe(0)

      // Part 2 (Late higher-seq catalog): SA resolves FIRST with older active@200 working,
      // then catalog resolves SECOND with newer active@630 working:false -> 630 MUST win!
      resolveSaReply()
      await flushPromises()
      resolveCatalog({
        snapshot: makeCatalog(["60"], { "60": { archiveState: "active", lastEventSeq: "630", working: false } }),
        providers: { providers: [] },
      })
      await pending1
      const afterNewerCatalog = computeMachineSidebarSummary({
        online: true,
        unopened: true,
        filter: "all",
        hiddenWorkspaceIds: new Set(),
        defaultSessions: [],
        workspaces: [],
        unassignedSessions: [],
        sessionIndicator: () => false,
        saSummary: store.machineState(machine.id),
      })
      expect(afterNewerCatalog.workerWorkingById.get("60")).toBe(false)
      expect(afterNewerCatalog.machineWorking).toBe(false)
      expect(afterNewerCatalog.counts.working).toBe(0)

      // Part 3 (Late equal-seq catalog): SA resolves FIRST with active@640 permission,
      // then catalog resolves SECOND with equal-seq active@640 working:false -> SA permission MUST win on tie!
      holdSa = false
      saStates = { "60": { archiveState: "active", lastEventSeq: "640", working: "permission" } }
      const pending2 = store.refreshMachine(machine.id, { online: true, unopened: true, machine })
      await flushPromises()
      resolveCatalog({
        snapshot: makeCatalog(["60"], { "60": { archiveState: "active", lastEventSeq: "640", working: false } }),
        providers: { providers: [] },
      })
      await pending2
      const afterTieCatalog = computeMachineSidebarSummary({
        online: true,
        unopened: true,
        filter: "all",
        hiddenWorkspaceIds: new Set(),
        defaultSessions: [],
        workspaces: [],
        unassignedSessions: [],
        sessionIndicator: () => false,
        saSummary: store.machineState(machine.id),
      })
      expect(afterTieCatalog.workerWorkingById.get("60")).toBe("permission")
      expect(afterTieCatalog.machineWorking).toBe("permission")
      expect(afterTieCatalog.counts.working).toBe(1)
    } finally {
      Object.defineProperty(globalThis, "RTCPeerConnection", { configurable: true, value: OriginalRTC })
    }
  })

  test.each([
    { label: "Mac (desktop)", platform: "darwin" as const, mobile: false, remoteWorkspaceAgent: true },
    { label: "iOS (mobile web)", platform: "web" as const, mobile: true, remoteWorkspaceAgent: true },
  ])("$label: cold start with legacy/503 catalog and slow 30s SA failure still exposes real running Worker across 90s polling", async ({ platform, mobile, remoteWorkspaceAgent }) => {
    vi.useFakeTimers()
    try {
      const machine: Machine = {
        id: "72",
        teamId: "20",
        name: "fixture-host.example.test",
        online: true,
        capabilities: { superAgent: true, mux: "fixed4-v1" },
      } as unknown as Machine
      const running60 = makeRecord({ id: "60", title: "Active Worker", archiveState: "active", lastEventSeq: "200" })
      const central = {
        onEvent: () => () => {},
        sessions: async () => [makeCentralRow(running60, { turns: [{ id: "3307", state: "running" }] })],
        createPeer: () => new Promise((_resolve, reject) => { setTimeout(() => reject(new Error("slow SA failure")), 30_000) }),
        catalog: async () => { throw new Error("503 Service Unavailable") },
      } as unknown as CentralApi
      const host = { platform, mobile, remoteWorkspaceAgent } as unknown as DeskfleetDesktopApi
      const account = {
        central,
        account: ref({ serverUrl: "https://deskfleet.yetanother.ai", user: { id: "user-1" } }),
        teamId: ref("20"),
        localMachineId: ref(undefined),
        enrollment: ref(null),
        machines: ref([machine]),
      } as unknown as AccountSession
      const store = createWorkspaceAgentSummary({ host, session: account })
      cleanups.push(() => store.dispose())

      const stop = store.observeMachine(() => machine.id, () => ({ online: true, unopened: true, machine }))
      cleanups.push(stop)

      await vi.advanceTimersByTimeAsync(90_000)

      const summary = computeMachineSidebarSummary({
        online: true,
        unopened: true,
        filter: "all",
        hiddenWorkspaceIds: new Set(),
        defaultSessions: [],
        workspaces: [],
        unassignedSessions: [],
        sessionIndicator: () => false,
        saSummary: store.machineState(machine.id),
      })
      expect(summary.workerWorkingById.get("60")).toBe("working")
      expect(summary.machineWorking).toBe("working")
      expect(summary.counts.working).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  test.each([
    { label: "Mac (desktop)", platform: "darwin" as const, mobile: false, remoteWorkspaceAgent: true },
    { label: "iOS (mobile web)", platform: "web" as const, mobile: true, remoteWorkspaceAgent: true },
  ])("$label: warm restart with persisted working-less active@200 entry does not flash stale sessions before authoritative catalog arrives", async ({ platform, mobile, remoteWorkspaceAgent }) => {
    const machine: Machine = {
      id: "72",
      teamId: "20",
      name: "fixture-host.example.test",
      online: true,
      capabilities: { superAgent: true, mux: "fixed4-v1" },
    } as unknown as Machine
    const identity = computed(() => ({ serverUrl: "https://deskfleet.yetanother.ai", userId: "user-1", teamId: "20" }))

    // Prior app run saw active@200 working -> localStorage persisted { archiveState: "active", lastEventSeq: "200" } (no working).
    const priorStore = createWorkspaceAgentSummary({ identity })
    cleanups.push(() => priorStore.dispose())
    await priorStore.refreshMachine(machine.id, {
      online: true,
      unopened: false,
      api: {
        summary: async () => ({
          workspaces: [],
          sessionArchiveStates: { "60": { archiveState: "active", lastEventSeq: "200", working: "working" } as TestArchiveEntry },
          generatedAt: "2025-12-03T00:00:00.000Z",
        }),
      } as unknown as SuperAgentApi,
    })

    // Fresh restarted store: Worker 60 finished while app was closed, Central sessions still lags at active@200 running.
    let resolveCatalog!: (value: { snapshot: CatalogSnapshot; providers: { providers: [] } }) => void
    const stale60 = makeRecord({ id: "60", title: "Deploy sample settings", archiveState: "active", lastEventSeq: "200" })
    const central = {
      onEvent: () => () => {},
      sessions: async () => [makeCentralRow(stale60, { turns: [{ id: "3307", state: "running" }] })],
      createPeer: async () => { throw new Error("SA unavailable") },
      catalog: () => new Promise(resolve => { resolveCatalog = resolve }),
    } as unknown as CentralApi
    const host = { platform, mobile, remoteWorkspaceAgent } as unknown as DeskfleetDesktopApi
    const account = {
      central,
      account: ref({ serverUrl: "https://deskfleet.yetanother.ai", user: { id: "user-1" } }),
      teamId: ref("20"),
      localMachineId: ref(undefined),
      enrollment: ref(null),
      machines: ref([machine]),
    } as unknown as AccountSession
    const restarted = createWorkspaceAgentSummary({ host, session: account })
    cleanups.push(() => restarted.dispose())

    const pending = restarted.refreshMachine(machine.id, { online: true, unopened: true, machine })
    await flushPromises()

    // While catalog is still in flight (even after stale sessions arrived and SA failed), must NOT flash working!
    const beforeCatalog = computeMachineSidebarSummary({
      online: true,
      unopened: true,
      filter: "all",
      hiddenWorkspaceIds: new Set(),
      defaultSessions: [],
      workspaces: [],
      unassignedSessions: [],
      sessionIndicator: () => false,
      saSummary: restarted.machineState(machine.id),
    })
    expect(beforeCatalog.machineWorking).toBe(false)
    expect(beforeCatalog.counts.working).toBe(0)

    // Catalog resolves with idle@630 -> stays idle.
    resolveCatalog({
      snapshot: makeCatalog(["60"], { "60": { archiveState: "active", lastEventSeq: "630", working: false } }),
      providers: { providers: [] },
    })
    await pending
    const afterCatalog = computeMachineSidebarSummary({
      online: true,
      unopened: true,
      filter: "all",
      hiddenWorkspaceIds: new Set(),
      defaultSessions: [],
      workspaces: [],
      unassignedSessions: [],
      sessionIndicator: () => false,
      saSummary: restarted.machineState(machine.id),
    })
    expect(afterCatalog.workerWorkingById.get("60")).toBe(false)
    expect(afterCatalog.machineWorking).toBe(false)
    expect(afterCatalog.counts.working).toBe(0)
  })

  test.each([
    { label: "Mac (desktop)", platform: "darwin" as const, mobile: false, remoteWorkspaceAgent: true },
    { label: "iOS (mobile web)", platform: "web" as const, mobile: true, remoteWorkspaceAgent: true },
  ])("$label: warm restart with cached idle@630 shows newer running@700 even when both catalog and SA take 30s (> 15s poll interval)", async ({ platform, mobile, remoteWorkspaceAgent }) => {
    vi.useFakeTimers()
    const OriginalRTC = globalThis.RTCPeerConnection
    try {
      const machine: Machine = {
        id: "72",
        teamId: "20",
        name: "fixture-host.example.test",
        online: true,
        capabilities: { superAgent: true },
      } as unknown as Machine
      const identity = computed(() => ({ serverUrl: "https://deskfleet.yetanother.ai", userId: "user-1", teamId: "20" }))

      // Prior run persisted explicit idle@630.
      const priorStore = createWorkspaceAgentSummary({ identity })
      cleanups.push(() => priorStore.dispose())
      await priorStore.refreshMachine(machine.id, {
        online: true,
        unopened: false,
        api: {
          summary: async () => ({
            workspaces: [],
            sessionArchiveStates: { "60": { archiveState: "active", lastEventSeq: "630", working: false } as TestArchiveEntry },
            generatedAt: "2025-12-03T00:00:00.000Z",
          }),
        } as unknown as SuperAgentApi,
      })

      class SlowRtcChannel {
        readyState = "connecting"
        binaryType = "arraybuffer"
        bufferedAmount = 0
        bufferedAmountLowThreshold = 0
        onopen: (() => void) | null = null
        onmessage: ((event: { data: ArrayBuffer }) => void) | null = null
        onclose: (() => void) | null = null
        onerror: (() => void) | null = null
        #decoder = new TextDecoder()
        #encoder = new TextEncoder()
        #buffer = ""
        close() { this.readyState = "closed" }
        send(raw: Uint8Array | ArrayBuffer | string) {
          this.#buffer += typeof raw === "string"
            ? raw
            : this.#decoder.decode(raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw, { stream: true })
          for (;;) {
            const newline = this.#buffer.indexOf("\n")
            if (newline < 0) break
            const line = this.#buffer.slice(0, newline).trim()
            this.#buffer = this.#buffer.slice(newline + 1)
            if (!line) continue
            const req = JSON.parse(line) as { id: number | string; method: string }
            const reply = () => {
              const result = req.method === "initialize"
                ? { protocolVersion: 1 }
                : {
                    workspaces: [],
                    sessionArchiveStates: { "60": { archiveState: "active", lastEventSeq: "700", working: "working" } },
                    generatedAt: "2025-12-03T00:01:00.000Z",
                  }
              const bytes = this.#encoder.encode(`${JSON.stringify({ jsonrpc: "2.0", id: req.id, result })}\n`)
              const frame = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
              this.onmessage?.({ data: frame })
            }
            if (req.method === "initialize") queueMicrotask(reply)
            else setTimeout(reply, 30_000)
          }
        }
      }
      class SlowRtcPeerConnection {
        connectionState = "new"
        iceConnectionState = "new"
        onicecandidate: (() => void) | null = null
        onconnectionstatechange: (() => void) | null = null
        oniceconnectionstatechange: (() => void) | null = null
        #channel: SlowRtcChannel | undefined
        createDataChannel() {
          this.#channel = new SlowRtcChannel()
          return this.#channel
        }
        async createOffer() { return { type: "offer", sdp: "v=0" } }
        async setLocalDescription() {}
        async setRemoteDescription() {
          this.connectionState = "connected"
          this.iceConnectionState = "connected"
          queueMicrotask(() => {
            if (this.#channel) {
              this.#channel.readyState = "open"
              this.#channel.onopen?.()
            }
          })
        }
        async addIceCandidate() {}
        close() { this.#channel?.close() }
      }
      Object.defineProperty(globalThis, "RTCPeerConnection", { configurable: true, value: SlowRtcPeerConnection })

      const running700 = makeRecord({ id: "60", title: "Deploy sample settings", archiveState: "active", lastEventSeq: "700" })
      const central = {
        onEvent: () => () => {},
        sessions: async () => [makeCentralRow(running700, { turns: [{ id: "3308", state: "running" }] })],
        createPeer: async () => ({
          peerId: "peer-1",
          iceServers: [],
          authorization: { expiresAt: new Date(Date.now() + 600_000).toISOString() },
        }),
        offerPeer: async () => ({ sdp: "v=0" }),
        candidatePeer: async () => {},
        closePeer: async () => {},
        catalog: () => new Promise(resolve => {
          setTimeout(() => resolve({
            snapshot: makeCatalog(["60"], { "60": { archiveState: "active", lastEventSeq: "700", working: "working" } }),
            providers: { providers: [] },
          }), 30_000)
        }),
      } as unknown as CentralApi
      const host = { platform, mobile, remoteWorkspaceAgent } as unknown as DeskfleetDesktopApi
      const account = {
        central,
        account: ref({ serverUrl: "https://deskfleet.yetanother.ai", user: { id: "user-1" } }),
        teamId: ref("20"),
        localMachineId: ref(undefined),
        enrollment: ref(null),
        machines: ref([machine]),
      } as unknown as AccountSession
      const restarted = createWorkspaceAgentSummary({ host, session: account })
      cleanups.push(() => restarted.dispose())

      const stop = restarted.observeMachine(() => machine.id, () => ({ online: true, unopened: true, machine }))
      cleanups.push(stop)

      await vi.advanceTimersByTimeAsync(90_000)

      const summary = computeMachineSidebarSummary({
        online: true,
        unopened: true,
        filter: "all",
        hiddenWorkspaceIds: new Set(),
        defaultSessions: [],
        workspaces: [],
        unassignedSessions: [],
        sessionIndicator: () => false,
        saSummary: restarted.machineState(machine.id),
      })
      expect(summary.unknown).toBe(false)
      expect(summary.workerWorkingById.get("60")).toBe("working")
      expect(summary.machineWorking).toBe("working")
      expect(summary.counts.working).toBe(1)
    } finally {
      Object.defineProperty(globalThis, "RTCPeerConnection", { configurable: true, value: OriginalRTC })
      vi.useRealTimers()
    }
  })

  test.each([
    { label: "Mac (desktop)", platform: "darwin" as const, mobile: false, remoteWorkspaceAgent: true },
    { label: "iOS (mobile web)", platform: "web" as const, mobile: true, remoteWorkspaceAgent: true },
  ])("$label: slow stale SA summary from active@200 resolving at 30s does not re-spin collapsed machine cleared by catalog active@630 at 15s", async ({ platform, mobile, remoteWorkspaceAgent }) => {
    vi.useFakeTimers()
    const OriginalRTC = globalThis.RTCPeerConnection
    try {
      const machine: Machine = {
        id: "72",
        teamId: "20",
        name: "fixture-host.example.test",
        online: true,
        capabilities: { superAgent: true },
      } as unknown as Machine

      let centralSession = makeRecord({ id: "60", title: "Deploy sample settings", archiveState: "active", lastEventSeq: "200" })
      let centralTurnState: "running" | "completed" = "running"
      let catalogStates: CatalogSnapshot["sessionArchiveStates"] = {
        "60": { archiveState: "active", lastEventSeq: "200", working: "working" },
      }
      let saAttempt = 0

      class StaleCrossPollRtcChannel {
        readyState = "connecting"
        binaryType = "arraybuffer"
        bufferedAmount = 0
        bufferedAmountLowThreshold = 0
        onopen: (() => void) | null = null
        onmessage: ((event: { data: ArrayBuffer }) => void) | null = null
        onclose: (() => void) | null = null
        onerror: (() => void) | null = null
        #decoder = new TextDecoder()
        #encoder = new TextEncoder()
        #buffer = ""
        close() { this.readyState = "closed" }
        send(raw: Uint8Array | ArrayBuffer | string) {
          this.#buffer += typeof raw === "string"
            ? raw
            : this.#decoder.decode(raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw, { stream: true })
          for (;;) {
            const newline = this.#buffer.indexOf("\n")
            if (newline < 0) break
            const line = this.#buffer.slice(0, newline).trim()
            this.#buffer = this.#buffer.slice(newline + 1)
            if (!line) continue
            const req = JSON.parse(line) as { id: number | string; method: string }
            const sendResult = (result: unknown) => {
              const bytes = this.#encoder.encode(`${JSON.stringify({ jsonrpc: "2.0", id: req.id, result })}\n`)
              const frame = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
              this.onmessage?.({ data: frame })
            }
            if (req.method === "initialize") {
              queueMicrotask(() => sendResult({ protocolVersion: 1 }))
            } else {
              // Captured at t=0 when Worker 60 was active@200, resolves late at t=30s.
              setTimeout(() => sendResult({
                workspaces: [{
                  workspaceId: "1",
                  working: "working",
                  saActive: false,
                  activeDelegatedSessionIds: ["60"],
                  delegatedCompletedSeqs: {},
                }],
                sessionArchiveStates: {
                  "60": { archiveState: "active", lastEventSeq: "200", working: "working" },
                },
                generatedAt: "2025-12-03T00:00:00.000Z",
              }), 30_000)
            }
          }
        }
      }
      class StaleCrossPollPeerConnection {
        connectionState = "new"
        iceConnectionState = "new"
        onicecandidate: (() => void) | null = null
        onconnectionstatechange: (() => void) | null = null
        oniceconnectionstatechange: (() => void) | null = null
        #channel: StaleCrossPollRtcChannel | undefined
        createDataChannel() {
          this.#channel = new StaleCrossPollRtcChannel()
          return this.#channel
        }
        async createOffer() { return { type: "offer", sdp: "v=0" } }
        async setLocalDescription() {}
        async setRemoteDescription() {
          this.connectionState = "connected"
          this.iceConnectionState = "connected"
          queueMicrotask(() => {
            if (this.#channel) {
              this.#channel.readyState = "open"
              this.#channel.onopen?.()
            }
          })
        }
        async addIceCandidate() {}
        close() { this.#channel?.close() }
      }
      Object.defineProperty(globalThis, "RTCPeerConnection", { configurable: true, value: StaleCrossPollPeerConnection })

      const central = {
        onEvent: () => () => {},
        sessions: async () => [makeCentralRow(centralSession, { turns: [{ id: "3307", state: centralTurnState }] })],
        createPeer: async () => {
          saAttempt++
          if (saAttempt > 1) throw new Error("subsequent SA failure")
          return {
            peerId: "peer-1",
            iceServers: [],
            authorization: { expiresAt: new Date(Date.now() + 600_000).toISOString() },
          }
        },
        offerPeer: async () => ({ sdp: "v=0" }),
        candidatePeer: async () => {},
        closePeer: async () => {},
        catalog: async () => ({ snapshot: makeCatalog(["60"], catalogStates), providers: { providers: [] } }),
      } as unknown as CentralApi
      const host = { platform, mobile, remoteWorkspaceAgent } as unknown as DeskfleetDesktopApi
      const account = {
        central,
        account: ref({ serverUrl: "https://deskfleet.yetanother.ai", user: { id: "user-1" } }),
        teamId: ref("20"),
        localMachineId: ref(undefined),
        enrollment: ref(null),
        machines: ref([machine]),
      } as unknown as AccountSession
      const store = createWorkspaceAgentSummary({ host, session: account })
      cleanups.push(() => store.dispose())

      const stop = store.observeMachine(() => machine.id, () => ({ online: true, unopened: true, machine }))
      cleanups.push(stop)

      // t = 0: initial catalog sees active@200 working while SA attempt #1 is in flight (30s).
      await vi.advanceTimersByTimeAsync(1_000)
      expect(computeMachineSidebarSummary({
        online: true,
        unopened: true,
        filter: "all",
        hiddenWorkspaceIds: new Set(),
        defaultSessions: [],
        workspaces: [],
        unassignedSessions: [],
        sessionIndicator: () => false,
        saSummary: store.machineState(machine.id),
      }).machineWorking).toBe("working")

      // Before t = 15s: Worker 60 completes at active@630 in Central & catalog.
      centralSession = makeRecord({ id: "60", title: "Deploy sample settings", archiveState: "active", lastEventSeq: "630" })
      centralTurnState = "completed"
      catalogStates = { "60": { archiveState: "active", lastEventSeq: "630", working: false } }

      // t = 15s poll clears collapsed machine to idle.
      await vi.advanceTimersByTimeAsync(15_000)
      const at16s = computeMachineSidebarSummary({
        online: true,
        unopened: true,
        filter: "all",
        hiddenWorkspaceIds: new Set(),
        defaultSessions: [],
        workspaces: [],
        unassignedSessions: [],
        sessionIndicator: () => false,
        saSummary: store.machineState(machine.id),
      })
      expect(at16s.workerWorkingById.get("60")).toBe(false)
      expect(at16s.machineWorking).toBe(false)
      expect(at16s.counts.working).toBe(0)

      // t = 30s: stale SA summary #1 resolves with active@200 workspace working, then later SA polls fail through t = 90s.
      await vi.advanceTimersByTimeAsync(75_000)
      const at91s = computeMachineSidebarSummary({
        online: true,
        unopened: true,
        filter: "all",
        hiddenWorkspaceIds: new Set(),
        defaultSessions: [],
        workspaces: [],
        unassignedSessions: [],
        sessionIndicator: () => false,
        saSummary: store.machineState(machine.id),
      })
      expect(at91s.workerWorkingById.get("60")).toBe(false)
      expect(at91s.machineWorking).toBe(false)
      expect(at91s.counts.working).toBe(0)
    } finally {
      Object.defineProperty(globalThis, "RTCPeerConnection", { configurable: true, value: OriginalRTC })
      vi.useRealTimers()
    }
  })

  test.each([
    { label: "Mac (desktop)", platform: "darwin" as const, mobile: false, remoteWorkspaceAgent: true },
    { label: "iOS (mobile web)", platform: "web" as const, mobile: true, remoteWorkspaceAgent: true },
  ])("$label: Worker A advancing to 630 does not freeze independent Workspace B SA routing start/stop, and legacy daemon omitting working keeps delegated ticket working", async ({ platform, mobile, remoteWorkspaceAgent }) => {
    const identity = computed(() => ({ serverUrl: "https://deskfleet.yetanother.ai", userId: "user-1", teamId: "20" }))
    const store = createWorkspaceAgentSummary({ identity })
    cleanups.push(() => store.dispose())

    // Seed Workspace A worker 60 at active@630 working:false (e.g. from catalog) and Workspace B idle.
    await store.refreshMachine("72", {
      online: true,
      unopened: false,
      api: {
        summary: async () => ({
          workspaces: [
            { workspaceId: "1", working: false, saActive: false, activeDelegatedSessionIds: [], delegatedCompletedSeqs: {} },
            { workspaceId: "2", working: false, saActive: false, activeDelegatedSessionIds: [], delegatedCompletedSeqs: {} },
          ],
          sessionArchiveStates: {
            "60": { archiveState: "active", lastEventSeq: "630", working: false } as TestArchiveEntry,
          },
          generatedAt: "2025-12-03T00:00:00.000Z",
        }),
      } as unknown as SuperAgentApi,
    })

    // Part 1: SA summary carries lagging Worker A seq 200, while Workspace B starts independent SA routing.
    await store.refreshMachine("72", {
      online: true,
      unopened: false,
      api: {
        summary: async () => ({
          workspaces: [
            { workspaceId: "1", working: "working", saActive: false, activeDelegatedSessionIds: ["60"], delegatedCompletedSeqs: {} },
            { workspaceId: "2", working: "working", saActive: true, activeDelegatedSessionIds: [], delegatedCompletedSeqs: {} },
          ],
          sessionArchiveStates: {
            "60": { archiveState: "active", lastEventSeq: "200", working: "working" } as TestArchiveEntry,
          },
          generatedAt: "2025-12-03T00:00:10.000Z",
        }),
      } as unknown as SuperAgentApi,
    })
    const afterBStart = computeMachineSidebarSummary({
      online: true,
      unopened: false,
      filter: "all",
      hiddenWorkspaceIds: new Set(),
      defaultSessions: [],
      workspaces: [
        { id: "1", allSessions: [{ id: "60", archiveState: "active" }] },
        { id: "2", allSessions: [] },
      ],
      unassignedSessions: [],
      sessionIndicator: () => false,
      saSummary: store.machineState("72"),
    })
    expect(afterBStart.workspaces.get("1")?.working).toBe(false)
    expect(afterBStart.workspaces.get("2")?.working).toBe("working")
    expect(store.machineState("72")?.workspaces["2"]?.saActive).toBe(true)

    // Part 2: Workspace B finishes routing while Worker A in SA summary is still 200 -> Workspace B MUST clear to false!
    await store.refreshMachine("72", {
      online: true,
      unopened: false,
      api: {
        summary: async () => ({
          workspaces: [
            { workspaceId: "1", working: "working", saActive: false, activeDelegatedSessionIds: ["60"], delegatedCompletedSeqs: {} },
            { workspaceId: "2", working: false, saActive: false, activeDelegatedSessionIds: [], delegatedCompletedSeqs: {} },
          ],
          sessionArchiveStates: {
            "60": { archiveState: "active", lastEventSeq: "200", working: "working" } as TestArchiveEntry,
          },
          generatedAt: "2025-12-03T00:00:20.000Z",
        }),
      } as unknown as SuperAgentApi,
    })
    expect(store.machineState("72")?.workspaces["2"]?.working).toBe(false)
    expect(store.machineState("72")?.workspaces["2"]?.saActive).toBe(false)

    // Part 3 (Legacy daemon): SA ticket is working, legacy daemon omits `working` on active@630,
    // and Central sessions lags at active@200 idle -> unopened machine MUST still count 1 working!
    const legacyResult = computeMachineSidebarSummary({
      online: true,
      unopened: true,
      filter: "all",
      hiddenWorkspaceIds: new Set(),
      defaultSessions: [],
      workspaces: [],
      unassignedSessions: [],
      sessionIndicator: () => false,
      saSummary: {
        status: "ready",
        workspaces: {
          "1": {
            workspaceId: "1",
            unread: false,
            working: "working",
            saActive: false,
            activeDelegatedSessionIds: ["60"],
            delegatedCompletedSeqs: {},
          },
        },
        unopenedSessions: [
          summarizeUnopenedCentralSession(
            makeCentralRow(makeRecord({ id: "60", archiveState: "active", lastEventSeq: "200" }), {
              turns: [{ id: "3307", state: "completed" }],
            }) as never,
          ),
        ],
        sessionArchiveStates: {
          "60": { archiveState: "active", lastEventSeq: "630" },
        },
      },
    })
    expect(legacyResult.machineWorking).toBe("working")
    expect(legacyResult.counts.working).toBe(1)
    expect(platform).toBeTruthy()
    expect(typeof mobile).toBe("boolean")
    expect(remoteWorkspaceAgent).toBe(true)
  })

  test.each([
    { label: "Mac (desktop)", platform: "darwin" as const, mobile: false, remoteWorkspaceAgent: true },
    { label: "iOS (mobile web)", platform: "web" as const, mobile: true, remoteWorkspaceAgent: true },
  ])("$label: stale permission on completed Worker A never overrides running sibling Worker B in same project, and same-workspace independent SA routing starts and stops cleanly", async ({ platform, mobile, remoteWorkspaceAgent }) => {
    const identity = computed(() => ({ serverUrl: "https://deskfleet.yetanother.ai", userId: "user-1", teamId: "20" }))
    const store = createWorkspaceAgentSummary({ identity })
    cleanups.push(() => store.dispose())

    // Part 1 (Mixed state in same project via real daemon computeSaWorkspaceSummary with bound pendingRequests):
    // Worker A had a pending permission at t=0, Worker B was running; by t=15s Worker A finished at active@630 (idle)
    // while Worker B keeps running at active@500. Late stale SA summary from t=0 arrives at t=30s.
    const daemonWsSummary = computeSaWorkspaceSummary({
      workspaceId: "1",
      messages: [],
      tickets: [
        { id: "t-60", title: "A", scope: "A", summary: "", status: "attention", provider: "codex", sessionId: "60", updatedAt: "2025-12-03T00:00:00.000Z" },
        { id: "t-116", title: "B", scope: "B", summary: "", status: "working", provider: "codex", sessionId: "116", updatedAt: "2025-12-03T00:00:00.000Z" },
      ],
      pendingRequests: [{
        kind: "permission",
        ticketId: "t-60",
        item: {
          id: "perm-60",
          sessionId: "60",
          turnId: "3307",
          runGeneration: 1,
          state: "pending",
          createdAt: "2025-12-03T00:00:00.000Z",
          request: { sessionId: "60", toolCall: { toolCallId: "tc-60", title: "Run cmd" }, options: [] },
        },
      }],
    })
    expect(daemonWsSummary.saActive).toBe(false)
    expect(daemonWsSummary.working).toBe("permission")
    expect(daemonWsSummary.activeDelegatedSessionIds).toEqual(expect.arrayContaining(["60", "116"]))

    const staleMixed = computeMachineSidebarSummary({
      online: true,
      unopened: true,
      filter: "all",
      hiddenWorkspaceIds: new Set(),
      defaultSessions: [],
      workspaces: [],
      unassignedSessions: [],
      sessionIndicator: () => false,
      saSummary: {
        status: "ready",
        workspaces: {
          "1": {
            workspaceId: "1",
            unread: false,
            working: daemonWsSummary.working,
            saActive: daemonWsSummary.saActive,
            activeDelegatedSessionIds: daemonWsSummary.activeDelegatedSessionIds,
            delegatedCompletedSeqs: daemonWsSummary.delegatedCompletedSeqs,
          },
        },
        unopenedSessions: [
          summarizeUnopenedCentralSession(
            makeCentralRow(makeRecord({ id: "60", archiveState: "active", lastEventSeq: "630" }), {
              turns: [{ id: "3307", state: "completed" }],
            }) as never,
          ),
          summarizeUnopenedCentralSession(
            makeCentralRow(makeRecord({ id: "116", archiveState: "active", lastEventSeq: "500" }), {
              turns: [{ id: "6888", state: "running" }],
            }) as never,
          ),
        ],
        sessionArchiveStates: {
          "60": { archiveState: "active", lastEventSeq: "630", working: false } as TestArchiveEntry,
          "116": { archiveState: "active", lastEventSeq: "500", working: "working" } as TestArchiveEntry,
        },
      },
    })
    expect(staleMixed.workerWorkingById.get("60")).toBe(false)
    expect(staleMixed.workerWorkingById.get("116")).toBe("working")
    expect(staleMixed.machineWorking).toBe("working")
    expect(staleMixed.counts.working).toBe(1)

    // Also verify opened-machine project row AND saActive:true (concurrent direct SA routing + stale bound permission)
    // do NOT let stale permission on completed Worker A override running sibling B's "working".
    const openedMixed = computeMachineSidebarSummary({
      online: true,
      unopened: false,
      filter: "all",
      hiddenWorkspaceIds: new Set(),
      defaultSessions: [],
      workspaces: [{
        id: "1",
        allSessions: [
          { id: "60", archiveState: "active" },
          { id: "116", archiveState: "active" },
        ],
      }],
      unassignedSessions: [],
      sessionIndicator: s => (s.id === "116" ? "working" : false),
      saSummary: {
        status: "ready",
        workspaces: {
          "1": {
            workspaceId: "1",
            unread: false,
            working: "permission",
            saActive: true,
            activeDelegatedSessionIds: ["60", "116"],
            delegatedCompletedSeqs: {},
          },
        },
        sessionArchiveStates: {
          "60": { archiveState: "active", lastEventSeq: "630", working: false } as TestArchiveEntry,
          "116": { archiveState: "active", lastEventSeq: "500", working: "working" } as TestArchiveEntry,
        },
      },
    })
    expect(openedMixed.workspaces.get("1")?.working).toBe("working")
    expect(openedMixed.workspaces.get("1")?.saWorking).toBe("working")
    expect(openedMixed.machineWorking).toBe("working")
    expect(openedMixed.counts.working).toBe(1)

    // Conversely, when Worker A genuinely still awaits permission (authoritative working="permission")
    // while SA is routing (saActive:true) and unopenedSessions has not loaded yet, "permission" wins.
    const activePermUnloaded = computeMachineSidebarSummary({
      online: true,
      unopened: true,
      filter: "all",
      hiddenWorkspaceIds: new Set(),
      defaultSessions: [],
      workspaces: [],
      unassignedSessions: [],
      sessionIndicator: () => false,
      saSummary: {
        status: "ready",
        workspaces: {
          "1": {
            workspaceId: "1",
            unread: false,
            working: "permission",
            saActive: true,
            activeDelegatedSessionIds: ["60", "116"],
            delegatedCompletedSeqs: {},
          },
        },
        unopenedSessions: [],
        sessionArchiveStates: {
          "60": { archiveState: "active", lastEventSeq: "630", working: "permission" } as TestArchiveEntry,
          "116": { archiveState: "active", lastEventSeq: "500", working: "working" } as TestArchiveEntry,
        },
      },
    })
    expect(activePermUnloaded.machineWorking).toBe("permission")
    expect(activePermUnloaded.counts.working).toBe(1)

    // Part 2 (Same-workspace independent SA routing start & stop while delegated Worker 60 lags at 200 in SA summary):
    await store.refreshMachine("72", {
      online: true,
      unopened: false,
      api: {
        summary: async () => ({
          workspaces: [{ workspaceId: "1", working: false, saActive: false, activeDelegatedSessionIds: [], delegatedCompletedSeqs: {} }],
          sessionArchiveStates: { "60": { archiveState: "active", lastEventSeq: "630", working: false } as TestArchiveEntry },
          generatedAt: "2025-12-03T00:00:00.000Z",
        }),
      } as unknown as SuperAgentApi,
    })

    // Same workspace starts independent SA routing (saActive: true) while summary still has old activeDelegatedSessionIds: ["60"] @ 200.
    await store.refreshMachine("72", {
      online: true,
      unopened: false,
      api: {
        summary: async () => ({
          workspaces: [{ workspaceId: "1", working: "working", saActive: true, activeDelegatedSessionIds: ["60"], delegatedCompletedSeqs: {} }],
          sessionArchiveStates: { "60": { archiveState: "active", lastEventSeq: "200", working: "working" } as TestArchiveEntry },
          generatedAt: "2025-12-03T00:00:10.000Z",
        }),
      } as unknown as SuperAgentApi,
    })
    expect(store.machineState("72")?.workspaces["1"]?.saActive).toBe(true)
    expect(store.machineState("72")?.workspaces["1"]?.working).toBe("working")

    // Same workspace finishes independent SA routing (saActive: false, working: false) while summary still has old 60 @ 200.
    await store.refreshMachine("72", {
      online: true,
      unopened: false,
      api: {
        summary: async () => ({
          workspaces: [{ workspaceId: "1", working: false, saActive: false, activeDelegatedSessionIds: ["60"], delegatedCompletedSeqs: {} }],
          sessionArchiveStates: { "60": { archiveState: "active", lastEventSeq: "200", working: "working" } as TestArchiveEntry },
          generatedAt: "2025-12-03T00:00:20.000Z",
        }),
      } as unknown as SuperAgentApi,
    })
    expect(store.machineState("72")?.workspaces["1"]?.saActive).toBe(false)
    expect(store.machineState("72")?.workspaces["1"]?.working).toBe(false)
    expect(platform).toBeTruthy()
    expect(typeof mobile).toBe("boolean")
    expect(remoteWorkspaceAgent).toBe(true)
  })

  test("in-flight SA summary started before going offline cannot write back stale permission state after offline or reconnect failure", async () => {
    const identity = computed(() => ({ serverUrl: "https://deskfleet.yetanother.ai", userId: "user-1", teamId: "20" }))
    const store = createWorkspaceAgentSummary({ identity })
    cleanups.push(() => store.dispose())

    let resolveInFlight!: (summary: SuperMachineSummary) => void
    const inFlightSummary = new Promise<SuperMachineSummary>(resolve => { resolveInFlight = resolve })

    const onlineRefresh = store.refreshMachine("72", {
      online: true,
      unopened: false,
      api: { summary: () => inFlightSummary } as unknown as SuperAgentApi,
    })

    // Machine transitions offline while the earlier online summary request is still in flight.
    await store.refreshMachine("72", { online: false, unopened: false })

    // Late pre-offline summary resolves with busy permission state; must be discarded.
    resolveInFlight({
      workspaces: [{
        workspaceId: "1",
        working: "permission",
        saActive: true,
        activeDelegatedSessionIds: ["60"],
        delegatedCompletedSeqs: {},
      }],
      sessionArchiveStates: {
        "60": { archiveState: "active", lastEventSeq: "631", working: "permission" } as TestArchiveEntry,
      },
      generatedAt: "2025-12-03T00:01:00.000Z",
    })
    await onlineRefresh

    expect((store.machineState("72")?.sessionArchiveStates?.["60"] as TestArchiveEntry | undefined)?.working).toBeUndefined()
    expect(store.machineState("72")?.workspaces["1"]?.working ?? false).toBe(false)

    // Machine reconnects, and the first post-reconnect summary fails transiently: stale permission must NOT reappear.
    await store.refreshMachine("72", {
      online: true,
      unopened: false,
      api: { summary: async () => { throw new Error("transient reconnect failure") } } as unknown as SuperAgentApi,
    })
    expect((store.machineState("72")?.sessionArchiveStates?.["60"] as TestArchiveEntry | undefined)?.working).toBeUndefined()
    expect(store.machineState("72")?.workspaces["1"]?.working ?? false).toBe(false)
  })
})
