import type { SuperAgentApi } from "@deskfleet/client/desktop-api"
import { getClient } from "@deskfleet/client/platform"
import type { SuperMessage, SuperMessageTicketLinks, SuperSnapshot, SuperTicket } from "@deskfleet/protocol/super-agent"
import type { Meta, StoryObj } from "@storybook/vue3-vite"
import { provide, ref } from "vue"
import { platformClientKey } from "../../composables/usePlatformClient.ts"
import { mockSuperAgentApi } from "../../test/super-agent.ts"
import WorkspaceAgentView from "../../views/WorkspaceAgentView.vue"
import WorkspaceTicketPicker from "./WorkspaceTicketPicker.vue"

const ticketA: SuperTicket = {
  id: "ticket-ios-layout",
  title: "iOS 布局适配与长标题换行及触控区域统一",
  scope: "统一 Mac 与 iOS 事项选择器布局",
  summary: "",
  provider: "codex",
  sessionId: "sess-a",
  accentSlot: 4,
  updatedAt: "2026-12-02T12:00:00.000Z",
}

const ticketB: SuperTicket = {
  id: "ticket-device-qa",
  title: "真机验收",
  scope: "真机端多选归属与改派验证",
  summary: "",
  provider: "codex",
  sessionId: "sess-b",
  accentSlot: 18,
  updatedAt: "2026-12-02T12:01:00.000Z",
}

const ticketC: SuperTicket = {
  id: "ticket-exec-c",
  title: "执行重构",
  scope: "负责执行被改派的具体改动",
  summary: "",
  provider: "codex",
  sessionId: "sess-c",
  accentSlot: 33,
  updatedAt: "2026-12-02T12:02:00.000Z",
}

function makeInteractiveApi(workspaceId: string): SuperAgentApi {
  let state: SuperSnapshot = {
    workspaceId,
    provider: "codex",
    tickets: [{ ...ticketA }, { ...ticketB }, { ...ticketC }],
    messageTicketLinks: {
      "msg-linked": [ticketA.id],
    },
    messages: [
      {
        id: "msg-linked",
        role: "user",
        text: "这条消息已归属到 iOS 布局，可用于测试多选保存、清空和改派执行。",
        createdAt: "2026-12-02T11:50:00.000Z",
        state: "answered",
        ticketIds: [ticketA.id],
      },
      {
        id: "msg-free",
        role: "user",
        text: "未归属讨论：同一条消息可以同时归入 A、B，随后再改派给 C 执行。",
        createdAt: "2026-12-02T11:55:00.000Z",
        state: "answered",
      },
      {
        id: "msg-free-reply",
        role: "assistant",
        text: "收到，可以按需修改归属或单独改派执行。",
        sourceMessageId: "msg-free",
        createdAt: "2026-12-02T11:55:05.000Z",
      },
      {
        id: "msg-routing",
        role: "user",
        text: "调度中的消息：此时应提示调度完成后可修改归属，但允许单独改派执行。",
        createdAt: "2026-12-02T11:58:00.000Z",
        state: "routing",
      },
    ] satisfies SuperMessage[],
  }

  return mockSuperAgentApi({
    snapshot: async () => state,
    stop: async () => state,
    send: async request => {
      state = {
        ...state,
        messages: [...state.messages, { id: request.messageId, role: "user", text: request.text, createdAt: new Date().toISOString(), state: "answered" }],
      }
      return state
    },
    linkMessage: async ({ messageId, ticketIds }) => {
      const nextLinks: SuperMessageTicketLinks = { ...(state.messageTicketLinks ?? {}), [messageId]: [...ticketIds] }
      state = {
        ...state,
        messageTicketLinks: nextLinks,
        messages: state.messages.map(m => m.id === messageId ? { ...m, ticketIds: [...ticketIds] } : m),
      }
      return state
    },
    correct: async ({ messageId, ticketId }) => {
      const existingLinks = state.messageTicketLinks?.[messageId]
      const nextLinks: SuperMessageTicketLinks = { ...(state.messageTicketLinks ?? {}) }
      if (existingLinks !== undefined) {
        nextLinks[messageId] = [...new Set([...existingLinks, ticketId])]
      } else {
        nextLinks[messageId] = [ticketId]
      }
      state = {
        ...state,
        messageTicketLinks: nextLinks,
        messages: state.messages.map(m =>
          m.id === messageId
            ? { ...m, state: "assigned", ticketId, ticketIds: nextLinks[messageId] }
            : m,
        ),
      }
      return state
    },
    settings: async () => state,
  })
}

const meta = {
  title: "Domain/Agent Session/WorkspaceTicketPicker",
  component: WorkspaceTicketPicker,
  parameters: { layout: "padded" },
} satisfies Meta<typeof WorkspaceTicketPicker>

export default meta
type Story = StoryObj<typeof meta>

export const MultipleAndSingleStandalone: Story = {
  args: {
    tickets: [ticketA, ticketB, ticketC],
    modelValue: [ticketA.id],
    mode: "multiple",
  },
  render: () => ({
    components: { WorkspaceTicketPicker },
    setup() {
      const tickets = [ticketA, ticketB, ticketC]
      const multi = ref<string[]>([ticketA.id, ticketB.id])
      const single = ref<string[]>([ticketC.id])
      return { tickets, multi, single }
    },
    template: `
      <div class="grid max-w-2xl grid-cols-1 gap-4 sm:grid-cols-2">
        <div class="rounded-lg border border-ui-border p-3">
          <div class="mb-2 text-xs font-medium text-ui-text-muted">修改归属（多选）</div>
          <WorkspaceTicketPicker v-model="multi" mode="multiple" :tickets="tickets" label="修改归属" />
        </div>
        <div class="rounded-lg border border-ui-border p-3">
          <div class="mb-2 text-xs font-medium text-ui-text-muted">改派执行（单选）</div>
          <WorkspaceTicketPicker v-model="single" mode="single" :tickets="tickets" label="改派执行" />
        </div>
      </div>
    `,
  }),
}

export const MacTimelineInteractive: Story = {
  args: {
    tickets: [ticketA, ticketB, ticketC],
    modelValue: [],
    mode: "multiple",
  },
  render: () => ({
    components: { WorkspaceAgentView },
    setup() {
      const api = makeInteractiveApi("ws-picker-mac")
      return { api }
    },
    template: `
      <div class="flex h-[760px] w-full flex-col bg-ui-canvas text-ui-text">
        <WorkspaceAgentView :api="api" workspace-id="ws-picker-mac" />
      </div>
    `,
  }),
}

export const IosTimelineInteractive: Story = {
  args: {
    tickets: [ticketA, ticketB, ticketC],
    modelValue: [],
    mode: "multiple",
  },
  render: () => ({
    components: { WorkspaceAgentView },
    setup() {
      provide(platformClientKey, { ...getClient(), platform: "web", mobile: true, remoteWorkspaceAgent: true })
      const api = makeInteractiveApi("ws-picker-ios")
      return { api }
    },
    template: `
      <div class="mx-auto flex h-[780px] w-[375px] max-w-full flex-col border border-ui-border bg-ui-canvas text-ui-text">
        <WorkspaceAgentView :api="api" workspace-id="ws-picker-ios" />
      </div>
    `,
  }),
}
