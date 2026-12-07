import { afterEach, expect, test, vi } from "vitest"
import type { AgentSignalingApi } from "@deskfleet/client/agent"
import { AgentClient } from "./agent-client.ts"
import { createWorkspaceAgentClient } from "./workspace-agent-client.ts"

const unusedSignaling: AgentSignalingApi = {
  offer: async () => { throw new Error("unused") },
  candidate: async () => {},
  close: async () => {},
  onEvent: () => () => {},
}

afterEach(() => {
  vi.restoreAllMocks()
})

test("createWorkspaceAgentClient forwards automation and follow-up archive RPCs over ACP", async () => {
  const calls: { method: string; params: unknown }[] = []
  vi.spyOn(AgentClient.prototype, "call").mockImplementation(async (method, params) => {
    calls.push({ method, params })
    if (method === "initialize") return { protocolVersion: 1 }
    if (method === "_deskfleet/super-agent/automationDrain") {
      return { draining: false, activeCount: 0, activeItems: [] }
    }
    return { workspaceId: "ws-1", provider: "codex", tickets: [], messages: [] }
  })

  const { api, close } = createWorkspaceAgentClient(unusedSignaling, () => true)
  try {
    await api.automationConfigure!({ workspaceId: "ws-1", choice: "use_defaults" })
    await api.automationRun!({ workspaceId: "ws-1", ticketId: "t-1" })
    await api.automationResume!({ workspaceId: "ws-1", runId: "auto-1", ticketId: "t-1" })
    const drain = await api.automationDrain!({ action: "status" })
    await api.archiveFollowUpRun!({ workspaceId: "ws-1", runRecordId: "run-1", archived: true })

    expect(drain).toEqual({ draining: false, activeCount: 0, activeItems: [] })
    expect(calls.map(item => item.method)).toEqual([
      "initialize",
      "_deskfleet/super-agent/automationConfigure",
      "_deskfleet/super-agent/automationRun",
      "_deskfleet/super-agent/automationResume",
      "_deskfleet/super-agent/automationDrain",
      "_deskfleet/super-agent/archiveFollowUpRun",
    ])
    expect(calls[1]?.params).toEqual({ workspaceId: "ws-1", choice: "use_defaults" })
    expect(calls[2]?.params).toEqual({ workspaceId: "ws-1", ticketId: "t-1" })
    expect(calls[3]?.params).toEqual({ workspaceId: "ws-1", runId: "auto-1", ticketId: "t-1" })
    expect(calls[5]?.params).toEqual({ workspaceId: "ws-1", runRecordId: "run-1", archived: true })
  } finally {
    close()
  }
})
