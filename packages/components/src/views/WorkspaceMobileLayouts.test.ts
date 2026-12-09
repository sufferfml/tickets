// @vitest-environment happy-dom
import { configureClient, getClient } from "@deskfleet/client/platform"
import type { AgentProviderConfig } from "@deskfleet/protocol/provider"
import type { SuperSnapshot } from "@deskfleet/protocol/super-agent"
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils"
import { createPinia, disposePinia, setActivePinia } from "pinia"
import { afterEach, describe, expect, test, vi } from "vitest"
import { createMemoryHistory, createRouter } from "vue-router"
import { platformClientKey } from "../composables/usePlatformClient.ts"
import { i18n } from "../i18n/index.ts"
import { mockSuperAgentApi } from "../test/super-agent.ts"
import { useWorkspaceAgentMode } from "../services/workspace-agent-navigation.ts"
import { useLayoutStore } from "../stores/layout.ts"
import SettingsView from "./SettingsView.vue"
import LabsSettings from "../components/settings/LabsSettings.vue"
import AppearanceSettings from "../components/settings/AppearanceSettings.vue"
import NewSessionDefaultsSettings from "../components/settings/NewSessionDefaultsSettings.vue"
import WorkspaceAgentView from "./WorkspaceAgentView.vue"

const wrappers: VueWrapper[] = []
const piniaInstances: ReturnType<typeof createPinia>[] = []
const originalHost = getClient()
const originalMatchMedia = window.matchMedia

function stubViewportWidth(width: number): void {
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: width })
  window.matchMedia = vi.fn((query: string) => {
    const min = query.match(/\(min-width:\s*(\d+)px\)/)?.[1]
    const max = query.match(/\(max-width:\s*(\d+(?:\.\d+)?)px\)/)?.[1]
    const coarse = query.includes("pointer: coarse")
    let matches = coarse
    if (min) matches = width >= Number(min)
    else if (max) matches = width <= Number(max)
    return {
      matches,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    } as unknown as MediaQueryList
  })
}

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  for (const pinia of piniaInstances.splice(0)) disposePinia(pinia)
  configureClient(originalHost)
  window.matchMedia = originalMatchMedia
  localStorage.clear()
  document.documentElement.removeAttribute("style")
  i18n.global.locale.value = "en-US"
  useWorkspaceAgentMode().value = false
  vi.restoreAllMocks()
})

const providersFixture: AgentProviderConfig[] = [
  { id: "claude-code", template: "claude-code", name: "Claude Code", env: {} },
  { id: "codex", template: "codex", name: "Codex", env: {} },
]

describe.each([
  { label: "iPhone compact layout (402px)", width: 402, expectedCompact: true },
  { label: "iPad portrait layout (820px)", width: 820, expectedCompact: true },
  { label: "iPad landscape layout (1180px)", width: 1180, expectedCompact: false },
])("Owner Agent mobile flows on $label", ({ width, expectedCompact }) => {
  test("verifies layout mode, Labs/OA settings, responsive defaults form, and touch OA conversation controls", async () => {
    stubViewportWidth(width)
    i18n.global.locale.value = "zh-cmn-Hans-CN"
    const appliedScales: number[] = []
    const touchHost = {
      ...originalHost,
      platform: "web" as const,
      mobile: true,
      remoteWorkspaceAgent: true,
      appearance: undefined,
      setInterfaceTextScale: (percent: number) => {
        appliedScales.push(percent)
        if (percent === 100) document.documentElement.style.removeProperty("--ui-text-scale")
        else document.documentElement.style.setProperty("--ui-text-scale", String(percent / 100))
      },
      agent: {
        ...originalHost.agent,
        control: vi.fn(async (method: string) => {
          if (method === "_deskfleet/session-defaults/get") {
            return {
              defaults: {},
              validation: { coordinator: true, executor: true, permissionMode: true, toolApproval: true },
            }
          }
          if (method === "_deskfleet/session-defaults/coordinator-options") {
            return { models: [], defaultReasoningEfforts: [] }
          }
          if (method === "_deskfleet/agent/configuration") {
            return { provider: { id: "codex", name: "Codex" }, models: null, reasoningEfforts: null, modes: null }
          }
          return undefined
        }) as typeof originalHost.agent.control,
      },
    }
    configureClient(touchHost)

    const pinia = createPinia()
    piniaInstances.push(pinia)
    setActivePinia(pinia)

    const layout = useLayoutStore(pinia)
    expect(layout.compact).toBe(expectedCompact)

    // 1. SettingsView exposes Labs (Owner Agent) and Appearance with coarse touch targets.
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: "/", name: "new-session", component: { template: "<div />" } },
        { path: "/workspaces/:workspaceId/agent", name: "workspace-agent", component: { template: "<div />" } },
        { path: "/sessions/:sessionId", name: "session", component: { template: "<div />" } },
        { path: "/schedules/:scheduleId?", name: "schedules", component: { template: "<div />" } },
        {
          path: "/settings",
          name: "settings",
          component: SettingsView,
          children: [
            { path: "preferences", name: "settings-preferences", component: { template: "<div />" } },
            { path: "appearance", name: "settings-appearance", component: AppearanceSettings },
            { path: "notifications", name: "settings-notifications", component: { template: "<div />" } },
            { path: "agents", name: "settings-agents", component: { template: "<div />" } },
            { path: "mcp-servers", name: "settings-mcp-servers", component: { template: "<div />" } },
            { path: "developer", name: "settings-developer", component: { template: "<div />" } },
            { path: "labs", name: "settings-labs", component: LabsSettings },
            { path: "about", name: "settings-about", component: { template: "<div />" } },
          ],
        },
      ],
    })
    await router.push("/settings/labs")
    await router.isReady()

    const settingsWrapper = mount(SettingsView, {
      attachTo: document.body,
      global: {
        plugins: [pinia, router, i18n],
        provide: { [platformClientKey as symbol]: touchHost },
      },
    })
    wrappers.push(settingsWrapper)
    await flushPromises()

    expect(settingsWrapper.text()).toContain("Owner Agent")
    if (settingsWrapper.find("[data-mobile-settings]").exists()) {
      await settingsWrapper.get("[data-settings-back]").trigger("click")
      await flushPromises()
      expect(settingsWrapper.get('a[href="/settings/labs"]').classes()).toContain("min-h-12.5")
    } else {
      expect(settingsWrapper.get('a[href="/settings/labs"]').classes()).toContain("[@media(pointer:coarse)]:min-h-11")
    }

    // 2. New Session Defaults uses responsive full-width mobile selects and label-wrapped coarse touch radios.
    const defaultsWrapper = mount(NewSessionDefaultsSettings, {
      props: { providers: providersFixture, machineId: "m-1" },
      attachTo: document.body,
      global: {
        plugins: [pinia, i18n],
        provide: { [platformClientKey as symbol]: touchHost },
      },
    })
    wrappers.push(defaultsWrapper)
    await flushPromises()

    const coordSelect = defaultsWrapper.get('[data-control-name="coordinatorProvider"]')
    expect(coordSelect.classes()).toContain("w-full")
    expect(coordSelect.classes()).toContain("[@media(pointer:coarse)]:min-h-11")
    const manualRadio = defaultsWrapper.get("[data-defaults-approval-manual]")
    expect(manualRadio.element.closest("label")?.className).toContain("[@media(pointer:coarse)]:min-h-11")

    // 3. Appearance text size applies --ui-text-scale live on iOS.
    await router.push("/settings/appearance")
    await flushPromises()
    expect(appliedScales).toContain(100)
    expect(document.documentElement.style.getPropertyValue("--ui-text-scale")).toBe("")

    // 4. WorkspaceAgentView renders OA conversation, /automation onboarding quick actions,
    //    scrollable touch ProjectModelMenu, and touch-sized ticket & run archive controls.
    const snap: SuperSnapshot = {
      workspaceId: "ws-mobile-1",
      provider: "codex",
      coordinator: "claude-code",
      coordinatorProviders: [{ id: "claude-code", name: "Claude Code" }, { id: "codex", name: "Codex" }],
      workerProviders: [{ id: "claude-code", name: "Claude Code" }, { id: "codex", name: "Codex" }],
      supportsProactiveFollowUp: true,
      supportsAutomationSkill: true,
      automation: {
        configured: false,
        status: "unconfigured",
        projectKey: "deskfleet-sa",
        pendingOnboarding: true,
      },
      messages: [{
        id: "m-1",
        role: "assistant",
        text: "Owner Agent ready.",
        createdAt: "2026-12-02T00:00:00.000Z",
      }],
      tickets: [{
        id: "t-1",
        title: "Verify OA mobile parity across iPhone and iPad layouts",
        scope: "Ensure all OA flows work smoothly",
        summary: "Ready",
        provider: "codex",
        updatedAt: "2026-12-02T00:00:00.000Z",
      }],
      followUpRuns: [{
        id: "run-1",
        userId: "user-1",
        workspaceId: "ws-mobile-1",
        sourceKind: "schedule",
        sourceId: "sched-1",
        runKey: "sched-1:1",
        scheduleId: "sched-1",
        scheduleTitle: "Daily check",
        startedAt: "2026-12-02T00:00:00.000Z",
        status: "completed",
        delivered: true,
        summary: "All green",
        evidenceAvailability: "available",
        createdAt: "2026-12-02T00:00:00.000Z",
        updatedAt: "2026-12-02T00:00:00.000Z",
      }],
    }
    const api = mockSuperAgentApi({
      snapshot: vi.fn(async () => snap),
      send: vi.fn(async () => snap),
      correct: vi.fn(async () => snap),
      settings: vi.fn(async () => snap),
      archiveFollowUpRun: vi.fn(async () => snap),
      automationConfigure: vi.fn(async () => ({ ...snap, automation: { configured: true, status: "enabled" as const, pendingOnboarding: false } })),
      automationResume: vi.fn(async () => snap),
    })

    const wsWrapper = mount(WorkspaceAgentView, {
      props: { api, workspaceId: "ws-mobile-1" },
      attachTo: document.body,
      global: {
        plugins: [pinia, router, i18n],
        provide: { [platformClientKey as symbol]: touchHost },
      },
    })
    wrappers.push(wsWrapper)
    await flushPromises()

    expect(wsWrapper.get("[data-sa-role-name]").text()).toBe("Owner Agent")
    expect(wsWrapper.find("[data-automation-onboarding-banner]").exists()).toBe(true)

    await wsWrapper.get("[data-tickets-menu]").trigger("click")
    await flushPromises()
    expect(document.body.querySelector("[data-ticket-run-archive]")?.className).toContain("min-h-11")

    await wsWrapper.get("[data-project-model-trigger]").trigger("click")
    await flushPromises()
    expect(document.body.querySelector("[data-project-model-menu]")?.closest("[data-ui-scroll-area]")).not.toBeNull()
    expect(document.body.querySelector("[data-agent-view-usage]")?.className).toContain("min-h-11")
  })
})
