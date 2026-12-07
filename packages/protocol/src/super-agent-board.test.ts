import assert from "node:assert/strict"
import { test } from "node:test"
import {
  canArchiveTicketFromState,
  canRestoreTicketFromState,
  inferLegacyArchiveSource,
  parseSuperCreateBacklogTicket,
  parseSuperPauseTicket,
  parseSuperResumeTicket,
  parseSuperRetryTicketDispatch,
  parseSuperUpdateBacklogTicket,
  resolveTicketBoardState,
} from "./super-agent-board.ts"

test("objective parents follow the owner decision and cannot start single-worker operations", () => {
  const child = resolveTicketBoardState({ id: "child", objectiveId: "parent", stage: "in_progress", executionState: "paused" })
  assert.equal(child.canHumanResume, false)
  for (const [state, column, isPaused] of [
    ["working", "in_progress", false], ["blocked", "in_progress", false],
    ["stopped", "in_progress", true], ["accepted", "completed", false],
  ] as const) {
    const board = resolveTicketBoardState({ id: "parent", objective: { state }, stage: "backlog" })
    assert.equal(board.column, column)
    assert.equal(board.isPausedZone, isPaused)
    assert.deepEqual([board.canHumanPause, board.canHumanResume, board.canHumanRetryDispatch], [false, false, false])
  }
})

test("resolves all four fixed columns and pause zone eligibility consistently", () => {
  const backlog = resolveTicketBoardState({ id: "t-1", stage: "backlog", executionState: "idle" })
  assert.equal(backlog.column, "backlog")
  assert.equal(backlog.isPausedZone, false)
  assert.equal(backlog.canHumanArchive, true)
  assert.equal(backlog.canHumanPause, false)
  assert.equal(backlog.canHumanResume, false)

  for (const executionState of ["pending_dispatch", "running", "waiting_input", "dispatch_failed", "pausing", "pause_unconfirmed"] as const) {
    const active = resolveTicketBoardState({ id: `t-${executionState}`, stage: "in_progress", executionState })
    assert.equal(active.column, "in_progress")
    assert.equal(active.isPausedZone, false, executionState)
    assert.equal(active.canHumanArchive, false, `${executionState} must not be archivable`)
    assert.equal(active.canHumanResume, false, executionState)
    assert.equal(active.canHumanPause, executionState !== "pausing", executionState)
  }

  const paused = resolveTicketBoardState({
    id: "t-paused",
    stage: "in_progress",
    executionState: "paused",
    status: "stopped",
    pauseState: { state: "paused", requestedAt: "2026-12-01T00:00:00Z", confirmedAt: "2026-12-01T00:00:01Z", actor: "user" },
  })
  assert.equal(paused.column, "in_progress")
  assert.equal(paused.isPausedZone, true)
  assert.equal(paused.canHumanArchive, true)
  assert.equal(paused.canHumanResume, true)
  assert.equal(paused.canHumanPause, false)

  const completed = resolveTicketBoardState({ id: "t-done", stage: "completed", executionState: "idle" })
  assert.equal(completed.column, "completed")
  assert.equal(completed.canHumanArchive, true)
  assert.equal(completed.canHumanPause, false)
  assert.equal(completed.canHumanResume, false)

  const archived = resolveTicketBoardState({ id: "t-arch", stage: "in_progress", executionState: "paused", archiveState: "archived", archivedFrom: "paused" })
  assert.equal(archived.column, "archived")
  assert.equal(archived.archivedFrom, "paused")
  assert.equal(archived.isPausedZone, false)
  assert.equal(canArchiveTicketFromState({ id: "t-arch", stage: "in_progress", executionState: "paused", archiveState: "archived", archivedFrom: "paused" }), false)
  assert.equal(canRestoreTicketFromState({ id: "t-arch", stage: "in_progress", executionState: "paused", archiveState: "archived", archivedFrom: "paused" }), true)
})

test("legacy stopped tickets are not blindly mapped to user-paused and preserve original IDs", () => {
  // 1. Pre-dispatch stopped (never had a session or output) -> Backlog
  const preDispatch = resolveTicketBoardState({ id: "legacy-pre", status: "stopped" })
  assert.equal(preDispatch.column, "backlog")
  assert.equal(preDispatch.isPausedZone, false)
  assert.equal(preDispatch.legacyOrigin, "pre_dispatch_stopped")

  // 2. Externally/unknown stopped with session but no confirmed user-stop provenance -> main in Progress, NOT paused zone
  const unclassified = resolveTicketBoardState({ id: "legacy-ext", status: "stopped", sessionId: "s-9", summary: "Interrupted" })
  assert.equal(unclassified.column, "in_progress")
  assert.equal(unclassified.executionState, "dispatch_failed")
  assert.equal(unclassified.isPausedZone, false)
  assert.equal(unclassified.canHumanArchive, false)
  assert.equal(unclassified.legacyOrigin, "legacy_stopped_unclassified")

  // 3. Verifiable confirmed user-stop provenance -> Paused zone
  const confirmed = resolveTicketBoardState({ id: "legacy-user", status: "stopped", sessionId: "s-10", legacyOrigin: "confirmed_user_stop" })
  assert.equal(confirmed.column, "in_progress")
  assert.equal(confirmed.executionState, "paused")
  assert.equal(confirmed.isPausedZone, true)
  assert.equal(confirmed.canHumanArchive, true)
})

test("legacy archived records missing archivedFrom resolve deterministically without dispatching", () => {
  assert.equal(inferLegacyArchiveSource({ id: "a-1", archiveState: "archived" }), "backlog")
  assert.equal(inferLegacyArchiveSource({ id: "a-2", archiveState: "archived", status: "stopped" }), "backlog")
  assert.equal(inferLegacyArchiveSource({ id: "a-3", archiveState: "archived", status: "stopped", sessionId: "s-1" }), "paused")
  assert.equal(inferLegacyArchiveSource({ id: "a-4", archiveState: "archived", sessionId: "s-2" }), "completed")
  assert.equal(inferLegacyArchiveSource({ id: "a-5", archiveState: "archived", status: "working", sessionId: "s-3" }), "paused")

  const resolved = resolveTicketBoardState({ id: "a-3", archiveState: "archived", status: "stopped", sessionId: "s-1" })
  assert.equal(resolved.column, "archived")
  assert.equal(resolved.archivedFrom, "paused")
  assert.equal(resolved.legacyOrigin, "legacy_archived_inferred")
})

test("parses and validates board lifecycle RPC payloads", () => {
  const created = parseSuperCreateBacklogTicket({
    workspaceId: "ws-1",
    title: "  登录体验优化  ",
    scope: "  记下初步想法 ",
    requestId: "req-1",
  })
  assert.deepEqual(created, { workspaceId: "ws-1", title: "登录体验优化", scope: "记下初步想法", requestId: "req-1" })
  assert.throws(() => parseSuperCreateBacklogTicket({ workspaceId: "ws-1", title: "   ", requestId: "req-1" }), /title/i)

  const updated = parseSuperUpdateBacklogTicket({ workspaceId: "ws-1", ticketId: "t-1", acceptance: "错误提示明确", expectedVersion: 2 })
  assert.deepEqual(updated, { workspaceId: "ws-1", ticketId: "t-1", acceptance: "错误提示明确", expectedVersion: 2 })
  assert.throws(() => parseSuperUpdateBacklogTicket({ workspaceId: "ws-1", ticketId: "t-1" }), /at least one field/i)

  assert.deepEqual(parseSuperPauseTicket({ workspaceId: "ws-1", ticketId: "t-1", operationId: "op-1", expectedVersion: 3 }), {
    workspaceId: "ws-1", ticketId: "t-1", operationId: "op-1", expectedVersion: 3,
  })
  assert.deepEqual(parseSuperResumeTicket({ workspaceId: "ws-1", ticketId: "t-1", operationId: "op-2", prompt: "继续处理" }), {
    workspaceId: "ws-1", ticketId: "t-1", operationId: "op-2", prompt: "继续处理",
  })
  assert.deepEqual(parseSuperRetryTicketDispatch({ workspaceId: "ws-1", ticketId: "t-1", operationId: "op-3" }), {
    workspaceId: "ws-1", ticketId: "t-1", operationId: "op-3",
  })
})
