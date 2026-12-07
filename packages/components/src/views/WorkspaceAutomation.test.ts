// @vitest-environment happy-dom
import { flushPromises, mount } from "@vue/test-utils"
import { createPinia } from "pinia"
import { expect, test, vi } from "vitest"
import { nextTick } from "vue"
import { createMemoryHistory, createRouter } from "vue-router"
import type { DeskfleetDesktopApi } from "@deskfleet/client/desktop-api"
import { getClient } from "@deskfleet/client/platform"
import type { SuperSnapshot } from "@deskfleet/protocol/super-agent"
import { platformClientKey } from "../composables/usePlatformClient.ts"
import { i18n } from "../i18n/index.ts"
import WorkspaceAgentView from "./WorkspaceAgentView.vue"

async function flush() {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve()
    await nextTick()
  }
}

test("WorkspaceAgentView offers built-in /automation and $automation and renders delivery evidence on the original ticket", async () => {
  const workspaceId = "ws-auto-1"
  const snap: SuperSnapshot = {
    workspaceId,
    provider: "codex",
    coordinator: "codex",
    coordinatorProviders: [{ id: "codex", name: "Codex" }],
    workerProviders: [{ id: "codex", name: "Codex" }],
    supportsWorkerCommands: true,
    supportsComposerMentions: true,
    supportsAdhdSkill: true,
    supportsAutomationSkill: true,
    automation: {
      configured: true,
      status: "enabled",
      projectKey: "deskfleet-sa",
      defaultsSource: "scripts/acceptance/automation-defaults.json",
    },
    messages: [],
    tickets: [{
      id: "ticket-orig-1",
      title: "Implement automation delivery",
      scope: "Ship shared automation skill and Mac acceptance",
      summary: "Delivered candidate",
      provider: "codex",
      sessionId: "sess-1",
      workerContext: "worktree",
      automation: {
        runId: "auto-demo1",
        phase: "completed",
        fixRoundsUsed: 1,
        maxFixRounds: 3,
        candidateSnapshot: {
          snapshotId: "auto-demo1-r1-abcdef123456",
          mode: "single",
          round: 1,
          baseCommit: "175c5d8700000000000000000000000000000000",
          treeId: "abcdef1234567890abcdef1234567890abcdef12",
          commitId: "fedcba6543210987fedcba6543210987fedcba65",
          refName: "refs/deskfleet/automation-snapshots/auto-demo1-r1-abcdef123456",
          dirty: true,
          changedFileCount: 3,
        },
        checksPassed: true,
        reviewValid: true,
        reviewVerdict: "pass",
        tracks: {
          build: "passed",
          install: "pending_verification",
          launch: "passed",
          functional: "passed",
        },
        remainingBlockerCount: 0,
        pendingItems: [{
          id: "real_app_replace",
          category: "missing_authorization",
          reason: "Real /Applications/DeskFleet SA.app replacement requires explicit authorization.",
        }],
        evidenceDir: "/tmp/evidence/auto-demo1-r1",
        evidenceFiles: ["/tmp/evidence/auto-demo1-r1/report.json"],
        updatedAt: "2026-11-30T00:00:00.000Z",
      },
      updatedAt: "2026-11-30T00:00:00.000Z",
    }],
  }

  const send = vi.fn(async () => snap)
  const api: NonNullable<DeskfleetDesktopApi["superAgent"]> = {
    snapshot: vi.fn(async () => snap),
    send,
    correct: vi.fn(async () => snap),
    settings: vi.fn(async () => snap),
  }

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", name: "home", component: { template: "<div />" } },
      { path: "/workspace/:workspaceId", name: "workspace-agent", component: WorkspaceAgentView },
      { path: "/session/:sessionId", name: "session", component: { template: "<div />" } },
    ],
  })
  await router.push(`/workspace/${workspaceId}`)
  await router.isReady()

  const wrapper = mount(WorkspaceAgentView, {
    props: { api, workspaceId },
    attachTo: document.body,
    global: { plugins: [createPinia(), router, i18n] },
  })
  await flush()

  // 1. Composer offers built-in /automation and $automation and sends directly without needing provider command discovery.
  const textarea = wrapper.get<HTMLTextAreaElement>("textarea")
  await textarea.trigger("focus")
  await textarea.setValue("$auto")
  textarea.element.setSelectionRange(5, 5)
  await textarea.trigger("input")
  await flush()

  const option = document.body.querySelector("[role='option']")
  expect(option?.textContent).toContain("$automation")
  await textarea.trigger("keydown", { key: "Enter" })
  await flush()
  expect(textarea.element.value).toBe("$automation ")
  await textarea.trigger("keydown", { key: "Enter" })
  await flush()
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ workspaceId, text: "$automation" }))

  // 2. Original Ticket card renders attached automation progress, rounds, candidate snapshot, tracks, pending items & evidence.
  await wrapper.get("[data-tickets-menu]").trigger("click")
  await flush()

  await flushPromises()
  const panel = document.body.querySelector("[data-ticket-automation]")
  expect(panel).not.toBeNull()
  expect(panel?.querySelector("[data-ticket-automation-phase]")?.textContent).toContain("completed")
  expect(panel?.querySelector("[data-ticket-automation-rounds]")?.textContent).toContain("1/3")
  expect(panel?.querySelector("[data-ticket-automation-snapshot]")?.textContent).toContain("auto-demo1-r1-abcdef123456")
  expect(panel?.querySelector("[data-ticket-automation-tracks]")?.textContent).toContain("build=passed")
  expect(panel?.querySelector("[data-ticket-automation-tracks]")?.textContent).toContain("install=pending_verification")
  expect(panel?.querySelector("[data-ticket-automation-pending]")?.textContent).toContain("missing_authorization")
  expect(panel?.querySelector("[data-ticket-automation-evidence]")?.textContent).toContain("/tmp/evidence/auto-demo1-r1")

  wrapper.unmount()
})

test("touch WorkspaceAgentView provides tappable automation onboarding, resume control, and scrollable project model sheet", async () => {
  const workspaceId = "ws-auto-ios"
  const pendingSnap: SuperSnapshot = {
    workspaceId,
    provider: "codex",
    coordinator: "claude-code",
    coordinatorProviders: [{ id: "claude-code", name: "Claude Code" }, { id: "codex", name: "Codex" }],
    workerProviders: [{ id: "claude-code", name: "Claude Code" }, { id: "codex", name: "Codex" }],
    supportsAutomationSkill: true,
    automation: {
      configured: false,
      status: "unconfigured",
      projectKey: "deskfleet-sa",
      pendingOnboarding: true,
    },
    messages: [],
    tickets: [{
      id: "ticket-timeout-1",
      title: "Timed out delivery",
      scope: "Deliver iOS OA update",
      summary: "Timed out during acceptance",
      provider: "codex",
      automation: {
        runId: "auto-timeout-1",
        phase: "timed_out",
        fixRoundsUsed: 1,
        maxFixRounds: 3,
        remainingBlockerCount: 0,
        updatedAt: "2026-12-02T00:00:00.000Z",
      },
      updatedAt: "2026-12-02T00:00:00.000Z",
    }],
  }
  const configuredSnap: SuperSnapshot = {
    ...pendingSnap,
    automation: {
      configured: true,
      status: "enabled",
      projectKey: "deskfleet-sa",
      pendingOnboarding: false,
    },
  }
  const resumedSnap: SuperSnapshot = {
    ...configuredSnap,
    tickets: [{
      ...configuredSnap.tickets[0]!,
      automation: {
        ...configuredSnap.tickets[0]!.automation!,
        phase: "running_checks",
      },
    }],
  }

  const automationConfigure = vi.fn(async () => configuredSnap)
  const automationResume = vi.fn(async () => resumedSnap)
  const api: NonNullable<DeskfleetDesktopApi["superAgent"]> = {
    snapshot: vi.fn(async () => pendingSnap),
    send: vi.fn(async () => pendingSnap),
    correct: vi.fn(async () => pendingSnap),
    settings: vi.fn(async () => pendingSnap),
    automationConfigure,
    automationResume,
  }

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", name: "home", component: { template: "<div />" } },
      { path: "/workspace/:workspaceId", name: "workspace-agent", component: WorkspaceAgentView },
      { path: "/session/:sessionId", name: "session", component: { template: "<div />" } },
    ],
  })
  await router.push(`/workspace/${workspaceId}`)
  await router.isReady()

  const touchHost = { ...getClient(), platform: "web" as const, mobile: true, remoteWorkspaceAgent: true }
  const wrapper = mount(WorkspaceAgentView, {
    props: { api, workspaceId },
    attachTo: document.body,
    global: {
      plugins: [createPinia(), router, i18n],
      provide: { [platformClientKey as symbol]: touchHost },
    },
  })
  await flush()

  // 1. Onboarding quick actions appear with 44pt touch height.
  const banner = wrapper.get("[data-automation-onboarding-banner]")
  const customizeBtn = banner.get('[data-automation-onboard-choice="customize"]')
  const useDefaultsBtn = banner.get('[data-automation-onboard-choice="use_defaults"]')
  expect(useDefaultsBtn.classes()).toContain("min-h-11")
  expect(customizeBtn.classes()).toContain("min-h-11")

  await customizeBtn.trigger("click")
  await flush()
  expect(wrapper.get<HTMLTextAreaElement>("textarea").element.value).toContain("/automation configure")

  await useDefaultsBtn.trigger("click")
  await flush()
  expect(automationConfigure).toHaveBeenCalledWith({ workspaceId, choice: "use_defaults" })
  expect(wrapper.find("[data-automation-onboarding-banner]").exists()).toBe(false)

  // 2. Timed-out ticket exposes touch-sized resume button.
  await wrapper.get("[data-tickets-menu]").trigger("click")
  await flush()
  const resumeBtn = document.body.querySelector<HTMLButtonElement>("[data-ticket-automation-resume]")
  expect(resumeBtn).not.toBeNull()
  expect(resumeBtn?.className).toContain("min-h-11")
  resumeBtn?.click()
  await flush()
  expect(automationResume).toHaveBeenCalledWith({ workspaceId, runId: "auto-timeout-1", ticketId: "ticket-timeout-1" })

  // 3. Touch ProjectModelMenu opens inside a scrollable UiScrollArea inside BottomSheet.
  await wrapper.get("[data-project-model-trigger]").trigger("click")
  await flush()
  const modelMenu = document.body.querySelector("[data-project-model-menu]")
  expect(modelMenu).not.toBeNull()
  expect(modelMenu?.closest("[data-ui-scroll-area]")).not.toBeNull()

  wrapper.unmount()
})
