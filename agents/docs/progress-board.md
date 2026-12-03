# DeskFleet SA Progress Board & Ticket Lifecycle

The Progress board (`进展`) is a four-column view over existing DeskFleet SA tickets (`SuperTicket`). It does not introduce a separate card store: every card shares the ticket's original ID, title, OA transcript linkage, execution session, and delivery history.

Fixed columns (early-draft `Planned` and `Cancelled` columns are intentionally excluded):

- **Backlog** (`stage: "backlog"`)
- **in Progress** (`stage: "in_progress"`, with an on-demand bottom 1/4 **Paused** zone when at least one confirmed paused card exists)
- **Completed** (`stage: "completed"`)
- **Archived** (`archiveState: "archived"`)

## 1. Session 145 Evidence Audit & Continuation Semantics

Verified directly against Session `145` (`OA 调度与事项暂停修复方案`) and the current repository source:

| Failure / Gap | Verified Code Location | Root Cause | Fix Implemented |
| --- | --- | --- | --- |
| Quoting a stopped ticket and asking to continue fails with `Invalid Super Agent decision` | `apps/daemon/src/super-agent/router.ts` (`hasExplicitResumeIntent`, `allowsStoppedResume`, `parseAction`) | Clause splitting separated `"停止了"` / `"取消了"` from `"继续"` / `"继续进行"`; bare `"继续"` was rejected even when paired with an earlier stop/cancel reference in the same message. | Support cross-clause stop/cancel/pause + continue intent matching while preserving all negative/question/bare-continue rejections; never treat quoting alone as resume authorization. |
| Confirming OA's own multi-ticket resume prompt (`"确认。"`) still fails | `apps/daemon/src/super-agent/service.ts` (`pendingQuestion`) & `router.ts` (`allowsStoppedResume`) | `pendingQuestion` bound only one `ticketId` and only matched option indices or verbatim option strings. | Persist `pendingResumeConfirmation` supporting 1..N explicit `ticketIds`; affirmative replies (`确认`, `好的`, option index/text) authorize ONLY those recorded tickets. |
| Policy rejection falsely shows `"可切换前台协调模型再重试"` | `apps/daemon/src/super-agent/service.ts` (`#scheduleRoute` catch) & `packages/components/src/views/WorkspaceAgentView.vue` | Every routing error was marked `failed` + `retryable: true`; UI rendered `switchHint` for every non-worker `retryable` error. | Convert unconfirmed stopped-resume blocks into a clean system `clarify` prompt (`state: "answered"`, zero dispatch); tag deterministic policy rejections with `failureCode: "policy_rejected"` and `retryable: false`, hiding `switchHint`. |
| OA `stop` or `steer` against an already paused/idle ticket crashes immediately | `apps/daemon/src/super-agent/service.ts` (`#scheduleRoute`) | Unconditionally threw `"The worker has no active turn to interrupt"` before `#apply`. | Treat `stop` on an already paused/idle ticket as an idempotent confirmation answer; downgrade `steer` with no active turn to `backlog` (still subject to the paused-resume gate). |
| Stopping one message leaves queued inputs from other messages on the same ticket running | `apps/daemon/src/super-agent/stop.ts` (`requestWorkspaceStop`) & `worker.ts` (`syncTicketSnapshotStatus`) | Stop scoped only to one `source.id`; sibling queued inputs resumed the Worker and flipped `stopped` back to `working`. | Whole-ticket pause (`pauseTicket`) blocks new dispatches, withdraws all pending/planned intents and queued inputs across all messages on the ticket, and cancels active turns before confirming `paused`. |

### Execution Provider Session Continuation Audit

DeskFleet checks provider session continuation uniformly via `canContinueSession(init)` (`packages/agents/core/src/acp.ts`: `Boolean(sessionCapabilities?.resume) || loadSession === true`), enforced in `apps/daemon/src/agent/conversation.ts` and `apps/daemon/src/agent/runtime.ts`.

| Provider Adapter | Installed Package / Integration | Original-Session New Turn | Process Breakpoint Freeze / Unfreeze | Fallback Behavior |
| --- | --- | --- | --- | --- |
| `codex` | `@agentclientprotocol/codex-acp` `2.3.0` | Supported (`session/resume` -> `thread/resume`; `session/cancel` -> `turn/interrupt` keeps thread usable) | **Not supported** (in-flight stream lost; written files remain unless worktree cleaned on archive) | New session on same ticket ID preserving goal, context, and history if thread/provider unavailable |
| `claude-code` | `@agentclientprotocol/claude-agent-acp` `0.109.0` | Supported (implements both `session/resume` and `session/load`) | **Not supported** | Same fallback |
| `pi` | `pi-acp` `0.0.34` | Supported (`loadSession: true` -> `session/load`) | **Not supported** | Same fallback |
| `cursor`, `antigravity`, `grok`, `omp`, `codebuddy`, `deepseek-harness` | `connectAcpProcess` (`packages/agents/core/src/acp.ts`) | Probed dynamically at session init (`session.capabilities.resume`) | **Not supported** | When `capabilities.resume === false`, card displays non-resumable notice; continuing starts a new turn/session preserving ticket ID, goal, context, and history |

**Product guarantee:** Pausing interrupts the active step and retains ticket goal, context, and history. DeskFleet **does not** promise in-place OS/process breakpoint freeze/unfreeze on any provider.

## 2. State Model & State Transition Table

Each `SuperTicket` stores independent lifecycle dimensions:

- `stage`: `"backlog" | "in_progress" | "completed"` (every new ticket starts at `"backlog"`)
- `executionState`: `"idle" | "pending_dispatch" | "running" | "waiting_input" | "dispatch_failed" | "pausing" | "paused" | "pause_unconfirmed"`
- `archiveState`: `undefined | "archiving" | "archived"`
- `archivedFrom`: `"backlog" | "completed" | "paused"`
- `round`, `roundId`, `latestAcceptance`, `deliveries[]`
- `sourceMessageId`, `dispatchRequestId`, `stateVersion` (optimistic concurrency)

| From State (`column / stage / executionState`) | Event / Operation | Actor | Guard / Invariant | To State | Side Effects |
| --- | --- | --- | --- | --- | --- |
| *(none)* | Record idea (`record_backlog` / `createBacklogTicket`) | Human / OA | Idempotent by `requestId` / `sourceMessageId` | `Backlog` / `backlog` / `idle` | `round=0`, `stateVersion=1`, **0 dispatches** |
| `Backlog` (`backlog / idle`) | Supplement details (`updateBacklogTicket`) | Human | `expectedVersion` matches; not archived | `Backlog` / `backlog` / `idle` | Updates title/scope/acceptance, `stateVersion+1`, **0 dispatches** |
| `Backlog` (`backlog / idle`) | Quote / clarify insufficient info | Human / OA | Missing required goal/decision | `Backlog` / `backlog` / `idle` | Clarify reply only, **0 dispatches** |
| `Backlog` (`backlog / idle`) | Claim & dispatch (`claim` / OA explicit goal) | Scheduler (from OA decision) | Same workspace; unique `dispatchRequestId`; not paused/archived | `in Progress` / `in_progress` / `pending_dispatch` | Persists claim + intent first; `round+1`, new `roundId`, `stateVersion+1` |
| `in Progress` (`pending_dispatch`) | Worker accepts submission receipt | Worker Journal | Matching `roundId` & `submitId` | `in Progress` / `in_progress` / `running` | Associates `sessionId` & `inputId`, `stateVersion+1` |
| `in Progress` (`pending_dispatch`) | Dispatch fails (confirmed non-delivery) | Scheduler | Reconciles journal first by `createId`/`submitId` | `in Progress` / `in_progress` / `dispatch_failed` | Keeps card in place; writes `dispatchError` for safe retry |
| `in Progress` (`dispatch_failed`) | Retry dispatch (`retryTicketDispatch`) | Human | Reconciles original `createId`/`submitId` first to prevent duplicate Worker | `pending_dispatch` or `running` (if already delivered) | Reuses original ticket & session; never spawns duplicate Worker |
| `in Progress` (`running`) | Worker asks permission / elicitation / OA question | Worker / OA | Current `roundId` | `in Progress` / `in_progress` / `waiting_input` | Surfaces prompt on card & chat |
| `in Progress` (`running` / `pending_dispatch` / `waiting_input` / `dispatch_failed` / `pause_unconfirmed`) | Pause ticket (`pauseTicket` / OA `stop`) | Human / OA | Not archived; blocks new dispatches immediately | `in Progress` / `in_progress` / `pausing` | Withdraws all queued intents/inputs on ticket; cancels active turn(s) |
| `in Progress` (`pausing`) | All active executions confirmed stopped | Worker Journal | Zero active turns & zero pending/dispatching inputs | `in Progress` **Paused Zone** (`paused`) | Sets `pauseState.confirmedAt`, `status="stopped"`, card becomes archivable by human |
| `in Progress` (`pausing`) | Stop confirmation fails or times out | Worker Journal / Timer | Confirmation missing/rejected | `in Progress` (`pause_unconfirmed`) | Stays in main `in Progress` (NOT paused zone, NOT archivable); shows `unconfirmedReason` |
| `in Progress` (`running`) | Single Worker process exits (`run: stopped/interrupted/failed`) | Worker Journal | Round not delivered | Stays `in Progress` (`running` or `dispatch_failed`) | **Never** auto-transitions to `Completed` |
| `in Progress` (`running`) | Stale turn completion from older `roundId` | Worker Journal | `intent.roundId !== ticket.roundId` | *(unchanged)* | Fenced; late event cannot end current round |
| `in Progress` (`running`) | Current round accepted & delivery written | OA / Delivery Gate | Current `roundId`, no active intents, writes `summary` + `evidence` + `humanChecks` | `Completed` / `completed` / `idle` | Appends `SuperTicketDeliveryRecord`, `stateVersion+1` |
| `in Progress` **Paused Zone** (`paused`) | Quote & ask question | Human / OA | Quote is context only | `Paused Zone` (`paused`) | OA answers from records, **0 dispatches** |
| `in Progress` **Paused Zone** (`paused`) | Continue (`resumeTicket` / explicit OA continue) with missing decision | Human / OA | `pauseState.pendingDecision` unresolved | `Paused Zone` (`paused`) | Asks missing decision first, **0 dispatches** |
| `in Progress` **Paused Zone** (`paused`) | Continue (`resumeTicket` / explicit OA continue) when ready | Human / OA | Explicit intent or button; unique `operationId` | `in Progress` (`pending_dispatch` -> `running`) **only after scheduling succeeds** | **Exactly 1 dispatch**; if scheduling fails, remains in `Paused Zone` with `dispatchError` written back |
| `Completed` (`completed / idle`) | Quote & Q&A ("如何验证？") | Human / OA | Read-only question | `Completed` / `completed` / `idle` | Direct answer, **0 dispatches** |
| `Completed` (`completed / idle`) | Explicit rework ("窄窗口仍看不到，继续改") | Human -> OA -> Scheduler | Same ticket ID | `in Progress` / `in_progress` / `pending_dispatch` | `round+1`, new `roundId`, updates `latestAcceptance`, **preserves all prior `deliveries[]`** |
| `Backlog` / `Completed` / `Paused Zone` | Archive (`archiveTicket`, `archived: true`) | **Human only** | Server checks actor & source location; no live intents/turns | `Archived` (`archiveState="archived"`) | Persists `archivedFrom`; delegates to existing Worker session archive |
| `in Progress` (non-paused: `pending_dispatch`, `running`, `waiting_input`, `dispatch_failed`, `pausing`, `pause_unconfirmed`) | Archive (`archiveTicket`, `archived: true`) | Any | **Server rejects** | *(unchanged)* | Returns typed permission/state error |
| `Archived` (`archiveState="archived"`) | Restore (`archiveTicket`, `archived: false`) | **Human only** | Server checks actor & `archiveState === "archived"` | Original `archivedFrom` (`Backlog`, `Completed`, or `Paused Zone`) | Delegates to existing Worker session restore; **0 dispatches** |

## 3. Permission Matrix

Server-side validation runs on every entry point (Progress Board, original Tickets popover, direct RPC, and OA/Worker tool boundaries):

| Action | Human (`actor.kind === "user"`) | OA Coordinator | Worker Agent | Automated Rules / Schedules |
| --- | --- | --- | --- | --- |
| Read single card / project Backlog summary | Allowed | Allowed (read-only, current project only) | Scoped to own work | N/A |
| Create Backlog card / Supplement Backlog card | Allowed | Create Backlog card on user idea intent | **Denied** | **Denied** |
| Claim Backlog / Dispatch / Rework / Deliver | Via OA intent or explicit Resume/Retry | Decision only (executed by Scheduler) | **Denied** | **Denied** |
| Pause active `in Progress` card | Allowed | Allowed on explicit user stop request | **Denied** | **Denied** |
| Continue confirmed `Paused` card | Allowed (button or explicit OA request) | Only on explicit user resume request/confirmation | **Denied** | **Denied** |
| Archive (`Backlog`, `Completed`, confirmed `Paused`) | **Allowed** | **Denied** (no schema action + server rejects non-user) | **Denied** | **Denied** |
| Archive ordinary `in Progress` (`running`, `waiting_input`, `pending_dispatch`, `dispatch_failed`, `pausing`, `pause_unconfirmed`) | **Denied** (must confirm pause first) | **Denied** | **Denied** | **Denied** |
| Restore (`Archived` -> `archivedFrom`) | **Allowed** (zero dispatch) | **Denied** | **Denied** | **Denied** |
| Cross-workspace claim / archive / pause / resume | **Denied** (server verifies ticket belongs to `workspaceId`) | **Denied** | **Denied** | **Denied** |

## 4. Legacy Data Mapping Rules & Examples

All legacy tickets keep their original `id` verbatim. Read-time projection is non-destructive and **never** dispatches work on load.

### Legacy `status: "stopped"` Classification (Never Blindly Mapped to User Pause)

| Legacy Record Shape | Projected Column & State | `legacyOrigin` | Rationale |
| --- | --- | --- | --- |
| `status: "stopped"`, no `sessionId`, no worker results/deliveries (stopped during routing or pre-dispatch withdrawal) | `Backlog` (`backlog / idle`) | `pre_dispatch_stopped` | Execution never started; not an active work pause. |
| `status: "stopped"`, has active `intent.stop.state === "stopping"` or `"unconfirmed"` | `in Progress` (`pausing` or `pause_unconfirmed`) | *(none)* | Stop is not confirmed yet; must not enter paused zone or allow archive. |
| `status: "stopped"`, has confirmed SA user-stop (`intent.stop.state === "stopped"`) and executed work (`sessionId` or worker output) | `in Progress` **Paused Zone** (`in_progress / paused`) | `confirmed_user_stop` | Verifiable user-initiated stop on executed work. |
| `status: "stopped"`, has `sessionId` or worker output, but NO SA user-stop record (e.g. external Session UI stop, `session/stop`, or legacy record without intent evidence) | `in Progress` main area (`in_progress / dispatch_failed`) | `legacy_stopped_unclassified` | Historical stop reason unknown; not assumed to be confirmed user pause. User may inspect, explicitly pause, or explicitly continue. |

### Legacy `archiveState: "archived"` Missing `archivedFrom` Compatibility Rules

When an archived ticket lacks persisted `archivedFrom`:

1. If `stage` is persisted: `"backlog" -> "backlog"`, `"completed" -> "completed"`, `"in_progress"` (with `paused`) `-> "paused"`.
2. Else if `status === "stopped"` AND (`sessionId` exists or worker results exist): infer `archivedFrom = "paused"` -> restores to **Paused Zone** with **0 dispatches**.
3. Else if `!sessionId` and no worker results/deliveries: infer `archivedFrom = "backlog"` -> restores to **Backlog** with **0 dispatches**.
4. Else if `status === undefined` or `status === "review"`: infer `archivedFrom = "completed"` -> restores to **Completed** with **0 dispatches**.
5. Else (legacy ticket archived mid-run from older UI with `status` in `queued | working | attention | blocked`): infer `archivedFrom = "paused"` (`legacyOrigin: "legacy_archived_inferred"`) -> restores safely to **Paused Zone** with **0 dispatches** so restoring never unexpectedly starts execution.

### Concrete Legacy Mapping Samples

```json
[
  {
    "input": { "id": "t-legacy-1", "title": "Draft login idea", "scope": "Improve login error copy", "summary": "", "provider": "codex", "updatedAt": "2026-11-20T00:00:00Z" },
    "mapped": { "id": "t-legacy-1", "column": "backlog", "stage": "backlog", "executionState": "idle", "canHumanArchive": true }
  },
  {
    "input": { "id": "t-legacy-2", "title": "Pre-dispatch cancelled", "scope": "Audit deps", "summary": "", "status": "stopped", "provider": "codex", "updatedAt": "2026-11-20T00:00:00Z" },
    "mapped": { "id": "t-legacy-2", "column": "backlog", "stage": "backlog", "executionState": "idle", "legacyOrigin": "pre_dispatch_stopped", "canHumanArchive": true }
  },
  {
    "input": { "id": "t-legacy-3", "title": "Externally stopped worker", "scope": "Fix CSS", "summary": "Interrupted", "status": "stopped", "sessionId": "s-9", "provider": "codex", "updatedAt": "2026-11-20T00:00:00Z" },
    "intents": [],
    "mapped": { "id": "t-legacy-3", "column": "in_progress", "stage": "in_progress", "executionState": "dispatch_failed", "legacyOrigin": "legacy_stopped_unclassified", "isPausedZone": false, "canHumanArchive": false }
  },
  {
    "input": { "id": "t-legacy-4", "title": "User stopped in SA", "scope": "Fix auth", "summary": "Partial", "status": "stopped", "sessionId": "s-10", "provider": "codex", "updatedAt": "2026-11-20T00:00:00Z" },
    "intents": [{ "ticketId": "t-legacy-4", "stop": { "state": "stopped" } }],
    "mapped": { "id": "t-legacy-4", "column": "in_progress", "stage": "in_progress", "executionState": "paused", "legacyOrigin": "confirmed_user_stop", "isPausedZone": true, "canHumanArchive": true }
  },
  {
    "input": { "id": "t-legacy-5", "title": "Old archived stopped ticket", "scope": "Refactor", "summary": "Stopped", "status": "stopped", "sessionId": "s-11", "archiveState": "archived", "provider": "codex", "updatedAt": "2026-11-20T00:00:00Z" },
    "mapped": { "id": "t-legacy-5", "column": "archived", "archivedFrom": "paused", "restoresTo": { "stage": "in_progress", "executionState": "paused", "dispatches": 0 } }
  },
  {
    "input": { "id": "t-legacy-6", "title": "Old archived completed ticket", "scope": "Add tests", "summary": "All passed", "sessionId": "s-12", "archiveState": "archived", "provider": "codex", "updatedAt": "2026-11-20T00:00:00Z" },
    "mapped": { "id": "t-legacy-6", "column": "archived", "archivedFrom": "completed", "restoresTo": { "stage": "completed", "executionState": "idle", "dispatches": 0 } }
  }
]
```

## 5. Grayscale Rollout Switch

- **Daemon flag:** `SuperAgentService` option `enableProgressBoard?: boolean` and environment variable `DESKFLEET_PROGRESS_BOARD=0|1` (or rollback alias `DESKFLEET_DISABLE_PROGRESS_BOARD=1`). Default is enabled (`true`). Exposed to clients as `SuperSnapshot.supportsProgressBoard` and `SuperSnapshot.supportsTicketBoardActions`.
- **Client flag:** `useProgressBoardEnabled()` persisted in `localStorage` under `deskfleet.workspace-agent.progress-board.enabled` and toggleable in Settings -> Labs -> Owner Agent.
- **Safety:** Disabling the switch hides the Progress board UI button without deleting persisted ticket lifecycle fields, delivery history, or Session 145 bugfixes.
