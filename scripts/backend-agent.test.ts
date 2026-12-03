import assert from "node:assert/strict"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import type { AgentClient } from "../apps/daemon/src/acp/connection.ts"
import { BackendAgent, isApprovedPermissionOption } from "./fixtures/backend-agent.ts"

type SessionUpdate = Parameters<AgentClient["onUpdate"]>[0]["update"]

async function runPrompt(cwd: string, selection: string | null) {
  const backend = new BackendAgent()
  const updates: SessionUpdate[] = []
  let offeredOptions: string[] = []
  const connection = await backend.connect({ name: "Fixture Codex", authentication: "existing", env: {} }, {
    onUpdate: async params => {
      updates.push(params.update)
    },
    requestPermission: async request => {
      offeredOptions = request.options.map(option => option.optionId)
      return { outcome: selection ? { outcome: "selected", optionId: selection } : { outcome: "cancelled" } }
    },
  })
  const { sessionId } = await connection.newSession({ cwd, mcpServers: [] })
  const result = await connection.prompt({
    sessionId,
    prompt: [{ type: "text", text: "Read README" }],
  })
  await connection.close()
  return { offeredOptions, updates, result }
}

test("isApprovedPermissionOption classifies approval and rejection options fail-closed", () => {
  for (const id of ["allow", "allow_once", "allow_always", "AllowOnce", "ALLOW_ONCE", "approve", "approve_once", "accept", "yes"]) {
    assert.equal(isApprovedPermissionOption(id), true, `expected ${id} to be approved`)
  }
  for (const id of ["deny", "DENY", "reject", "reject_once", "RejectOnce", "decline", "cancel", "no", "allowDeny", "allowReject", "allow_not_granted", "allow_other", "unknown", ""]) {
    assert.equal(isApprovedPermissionOption(id), false, `expected ${id} to be rejected`)
  }
})

test("BackendAgent offers Allow and Reject, inspects README.md truthfully on approval, skips on rejection, and stays silent on cancel", async t => {
  const dir = await mkdtemp(join(tmpdir(), "df-backend-agent-fixture-"))
  t.after(async () => { await rm(dir, { recursive: true, force: true }) })

  // 0. Approved with no session cwd reports executed: false (NO_CWD) instead of claiming verified absence.
  const noCwd = await runPrompt("", "allow")
  const noCwdTool = noCwd.updates.find(u => u.sessionUpdate === "tool_call_update")
  assert.ok(noCwdTool && noCwdTool.sessionUpdate === "tool_call_update")
  assert.equal(noCwdTool.status, "failed")
  assert.deepEqual(noCwdTool.rawOutput, { path: "README.md", decision: "approved", optionId: "allow", executed: false, errorCode: "NO_CWD" })

  // 1. Approved when README.md is absent reports absence honestly instead of fabricating a read.
  const approvedAbsent = await runPrompt(dir, "allow")
  assert.deepEqual(approvedAbsent.offeredOptions, ["allow", "deny"])
  assert.equal(approvedAbsent.result.stopReason, "end_turn")
  const absentTool = approvedAbsent.updates.find(u => u.sessionUpdate === "tool_call_update")
  assert.ok(absentTool && absentTool.sessionUpdate === "tool_call_update")
  assert.equal(absentTool.status, "completed")
  assert.deepEqual(absentTool.rawOutput, { path: "README.md", decision: "approved", optionId: "allow", executed: true, exists: false, bytes: 0 })
  const absentText = approvedAbsent.updates.filter(u => u.sessionUpdate === "agent_message_chunk").at(-1)
  assert.ok(absentText && absentText.sessionUpdate === "agent_message_chunk" && absentText.content.type === "text")
  assert.match(absentText.content.text, /^Approved \(allow\): .*file absent in workspace/u)
  assert.match(absentText.content.text, /Evidence:\n- Permission decision: approved \(optionId=allow\); .*confirmed file is absent/u)

  // 2. Approved when README.md exists reports exact raw byte length and verbatim first line (preserving leading/internal spaces).
  const rawPayload = Buffer.concat([Buffer.from("  Hello   fixture README\n", "utf8"), Buffer.from([0xff, 0xfe, 0x0a])])
  await writeFile(join(dir, "README.md"), rawPayload)
  const approvedPresent = await runPrompt(dir, "allow")
  const presentTool = approvedPresent.updates.find(u => u.sessionUpdate === "tool_call_update")
  assert.ok(presentTool && presentTool.sessionUpdate === "tool_call_update")
  assert.equal(presentTool.status, "completed")
  assert.deepEqual(presentTool.rawOutput, {
    path: "README.md",
    decision: "approved",
    optionId: "allow",
    executed: true,
    exists: true,
    bytes: rawPayload.byteLength,
    firstLine: "  Hello   fixture README",
  })
  const presentText = approvedPresent.updates.filter(u => u.sessionUpdate === "agent_message_chunk").at(-1)
  assert.ok(presentText && presentText.sessionUpdate === "agent_message_chunk" && presentText.content.type === "text")
  assert.match(presentText.content.text, new RegExp(`^Approved \\(allow\\): .*read README\\.md \\(${rawPayload.byteLength} bytes\\)`, "u"))
  assert.match(presentText.content.text, /first line: "  Hello   fixture README"/u)

  // 3. Rejected (and unrecognized allow_* IDs) do not read README.md even when present and report distinct rejection evidence.
  for (const deniedId of ["deny", "allow_not_granted"]) {
    const rejected = await runPrompt(dir, deniedId)
    assert.equal(rejected.result.stopReason, "end_turn")
    const rejectedTool = rejected.updates.find(u => u.sessionUpdate === "tool_call_update")
    assert.ok(rejectedTool && rejectedTool.sessionUpdate === "tool_call_update")
    assert.equal(rejectedTool.status, "failed")
    assert.deepEqual(rejectedTool.rawOutput, { path: "README.md", decision: "rejected", optionId: deniedId, executed: false })
    const rejectedText = rejected.updates.filter(u => u.sessionUpdate === "agent_message_chunk").at(-1)
    assert.ok(rejectedText && rejectedText.sessionUpdate === "agent_message_chunk" && rejectedText.content.type === "text")
    assert.match(rejectedText.content.text, new RegExp(`^Rejected \\(${deniedId}\\): .*without executing fixture-tool`, "u"))
    assert.doesNotMatch(rejectedText.content.text, /Hello   fixture README/u)
  }

  // 4. Cancelled returns cancelled with no tool_call_update or post-cancel completion chunk.
  const cancelled = await runPrompt(dir, null)
  assert.equal(cancelled.result.stopReason, "cancelled")
  assert.equal(cancelled.updates.some(u => u.sessionUpdate === "tool_call_update"), false)
  assert.equal(cancelled.updates.filter(u => u.sessionUpdate === "agent_message_chunk").length, 1)
})
