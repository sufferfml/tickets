import { readFile } from "node:fs/promises"
import { join } from "node:path"
import type { AgentClient, AgentConfig, AgentConnection, AgentProvider } from "../../apps/daemon/src/acp/connection.ts"

const APPROVED_PERMISSION_OPTION_IDS = new Set([
  "allow",
  "allow_once",
  "allow_always",
  "approve",
  "approve_once",
  "approve_always",
  "accept",
  "yes",
])

function tokenizeOptionId(optionId: string): string[] {
  return optionId
    .trim()
    .replace(/([a-z0-9])([A-Z])/gu, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/gu, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter(Boolean)
}

export function isApprovedPermissionOption(optionId: string): boolean {
  const canonical = tokenizeOptionId(optionId).join("_")
  return APPROVED_PERMISSION_OPTION_IDS.has(canonical)
}

type FixtureReadObservation =
  | { attempted: false; errorCode: "NO_CWD" }
  | { attempted: true; exists: true; bytes: number; firstLine: string }
  | { attempted: true; exists: false; bytes: 0; errorCode?: string }

async function inspectFixtureFile(cwd: string | undefined, targetPath: string): Promise<FixtureReadObservation> {
  if (!cwd) return { attempted: false, errorCode: "NO_CWD" }
  try {
    const raw = await readFile(join(cwd, targetPath))
    const firstLine = raw.toString("utf8").split(/\r?\n/u)[0] ?? ""
    return {
      attempted: true,
      exists: true,
      bytes: raw.byteLength,
      firstLine,
    }
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code
      : "ERR_READ"
    if (code === "ENOENT") return { attempted: true, exists: false, bytes: 0 }
    return { attempted: true, exists: false, bytes: 0, errorCode: code }
  }
}

/** Fixture ACP provider deliberately waits for approval so archive must cancel a live turn. */
export class BackendAgent implements AgentProvider {
  id = "codex"
  starts = 0
  closes = 0
  managedStarts = 0
  managedCloses = 0
  prompts: string[] = []
  resumes: string[] = []
  blockNextCreation = false
  blockedCreations = 0
  async connect(config: AgentConfig, client: AgentClient): Promise<AgentConnection> {
    this.starts++
    const managed = config.authentication !== "existing"
    if (managed) this.managedStarts++
    let releaseCreation: (() => void) | undefined
    const sessionCwds = new Map<string, string>()
    return {
      initialization: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {} } } },
      newSession: async params => {
        if (managed && this.blockNextCreation) {
          this.blockNextCreation = false; this.blockedCreations++
          await new Promise<void>(resolve => { releaseCreation = resolve })
        }
        const sessionId = "fixture-conversation"
        if (typeof params.cwd === "string" && params.cwd) sessionCwds.set(sessionId, params.cwd)
        return { sessionId, configOptions: [] }
      },
      resume: async params => {
        this.resumes.push(params.sessionId)
        if (typeof params.cwd === "string" && params.cwd) sessionCwds.set(params.sessionId, params.cwd)
        return { configOptions: [] }
      },
      setConfigOption: async () => ({ configOptions: [] }),
      prompt: async params => {
        const prompt = params.prompt.map(block => block.type === "text" ? block.text : "").join("")
        const promptSummary = prompt.replace(/\s+/gu, " ").trim()
        const toolTitle = `Read fixture file for ${prompt}`
        const targetPath = "README.md"
        this.prompts.push(prompt)
        await client.onUpdate({ sessionId: params.sessionId, update: {
          sessionUpdate: "agent_message_chunk", content: { type: "text", text: `Fixture Agent is waiting for approval for ${prompt}. 中文\n` },
        } })
        await client.onUpdate({ sessionId: params.sessionId, update: {
          sessionUpdate: "tool_call", toolCallId: "fixture-tool", title: toolTitle, status: "pending", rawInput: { path: targetPath },
        } })
        const decision = await client.requestPermission!({
          sessionId: params.sessionId, toolCall: { toolCallId: "fixture-tool", title: toolTitle },
          options: [
            { optionId: "allow", name: "Allow", kind: "allow_once" },
            { optionId: "deny", name: "Reject", kind: "reject_once" },
          ],
        }, new AbortController().signal)
        if (decision.outcome.outcome !== "selected") {
          return { stopReason: "cancelled" }
        }
        const optionId = decision.outcome.optionId
        const approved = isApprovedPermissionOption(optionId)
        if (approved) {
          const observed = await inspectFixtureFile(sessionCwds.get(params.sessionId) ?? config.cwd, targetPath)
          const toolStatus = !observed.attempted || ("errorCode" in observed && observed.errorCode) ? "failed" : "completed"
          const rawOutput = !observed.attempted
            ? { path: targetPath, decision: "approved", optionId, executed: false, errorCode: observed.errorCode }
            : observed.exists
              ? { path: targetPath, decision: "approved", optionId, executed: true, exists: true, bytes: observed.bytes, firstLine: observed.firstLine }
              : {
                  path: targetPath,
                  decision: "approved",
                  optionId,
                  executed: true,
                  exists: false,
                  bytes: 0,
                  ...(observed.errorCode ? { errorCode: observed.errorCode } : {}),
                }
          await client.onUpdate({ sessionId: params.sessionId, update: {
            sessionUpdate: "tool_call_update",
            toolCallId: "fixture-tool",
            title: toolTitle,
            status: toolStatus,
            rawOutput,
          } })
          const outcomeText = !observed.attempted
            ? `could not inspect ${targetPath} (no session working directory)`
            : observed.exists
              ? `read ${targetPath} (${observed.bytes} bytes)`
              : observed.errorCode
                ? `checked ${targetPath} (read error: ${observed.errorCode})`
                : `checked ${targetPath} (file absent in workspace)`
          const evidenceDetail = !observed.attempted
            ? `fixture-tool did not execute because no session cwd was configured (errorCode=${observed.errorCode})`
            : observed.exists
              ? `fixture-tool read ${targetPath} (${observed.bytes} bytes, first line: ${JSON.stringify(observed.firstLine)})`
              : observed.errorCode
                ? `fixture-tool attempted ${targetPath} and recorded ${observed.errorCode}`
                : `fixture-tool checked ${targetPath} in workspace and confirmed file is absent (0 bytes)`
          await client.onUpdate({ sessionId: params.sessionId, update: {
            sessionUpdate: "agent_message_chunk",
            content: {
              type: "text",
              text: [
                `Approved (${optionId}): resolved "Fixture Agent is waiting for approval for ${promptSummary}" and ${outcomeText}.`,
                `Evidence:`,
                `- Permission decision: approved (optionId=${optionId}); ${evidenceDetail} (verified).`,
              ].join("\n") + "\n",
            },
          } })
          return { stopReason: "end_turn" }
        }
        await client.onUpdate({ sessionId: params.sessionId, update: {
          sessionUpdate: "tool_call_update",
          toolCallId: "fixture-tool",
          title: toolTitle,
          status: "failed",
          rawOutput: { path: targetPath, decision: "rejected", optionId, executed: false },
        } })
        await client.onUpdate({ sessionId: params.sessionId, update: {
          sessionUpdate: "agent_message_chunk",
          content: {
            type: "text",
            text: [
              `Rejected (${optionId}): resolved "Fixture Agent is waiting for approval for ${promptSummary}" without executing fixture-tool on ${targetPath}.`,
              `Evidence:`,
              `- Permission decision: rejected (optionId=${optionId}); fixture-tool was skipped and ${targetPath} was not accessed (verified).`,
            ].join("\n") + "\n",
          },
        } })
        return { stopReason: "end_turn" }
      },
      steer: async () => ({ outcome: "inactive" }),
      cancel: async () => {},
      close: async () => { this.closes++; if (managed) this.managedCloses++; releaseCreation?.() },
    }
  }
}
