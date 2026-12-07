import { createObjective, continueObjectiveAssignment, reviseObjective, advanceObjective, observeObjectiveResult, objectiveDispatchFailed, recoverObjectiveDispatch, reviewOwnerEvidence, applyOwnerDecision, parseOwnerDecision, type OwnerDecision, type ObjectiveOwner } from "./objective.ts"
import { resolveReportReference, visibleReports, type ReportSelection } from "./report-reference.ts"
import { objectiveReportTail, readReportPage, selectJournalReport } from "./report-journal.ts"
import { organizeHistory, projectWorkers } from "./history.ts"
import type { CatalogSnapshot } from "@deskfleet/native"
import type { SuperHistory } from "@deskfleet/protocol/super-agent"
import { effectiveCoordinatorProfile, validateCoordinatorProfile } from "./profiles.ts"
import { evaluateSessionDefaultsSnapshot, resolveDefaultCoordinator, resolveDefaultExecutorProvider, type SessionDefaultsStore } from "../agent/session-defaults.ts"
import { assertAttachmentBudget, attachmentInfo, previewSuperAttachments, superAttachments, type SuperAttachment, type SuperAttachmentStore } from "./attachments.ts"
import { aborted, isDeepStrictEqual } from "node:util"
import { composerSkillText } from "@deskfleet/protocol/composer-reference"
import { selectedReferences, selectedSkills, workspaceMentions, workspaceReferenceEvidence } from "./mentions.ts"
import { randomUUID } from "node:crypto"
import { executeGit, GitPolicyError } from "../git/execution.ts"
import { parseWorkerReference } from "@deskfleet/client/worker-reference"
import { HistoricalSessionUnavailable, inspectHistoricalWorker, resolveWorkerTarget, type WorkerRegistration } from "./target.ts"
import type { AgentActor, AgentSessionRecord, AgentSnapshot, AgentTurn } from "@deskfleet/protocol/agent"
import type { AgentConfiguration } from "@deskfleet/protocol/agent-configuration"
import { createSuperEvidence, superHistoryExcerpt } from "./evidence.ts"
import { allowsStoppedResume, attachedKeys, frontendContext, hasExplicitResumeIntent, PolicyRejectionError, quotedAttachmentSource, StoppedResumeBlockedError, stoppedTicketContinuationError, ticketOfQuote, routeSuperMessage, type SuperDecisionModel, type SuperRouteResult } from "./router.ts"
import { applySaReadMarkers, computeSaWorkspaceSummary, extractSaVisibleMarkers, inferLegacyArchiveSource, isConfirmedStoppedTurn, isValidAccentSlot, mergeSaMarkerRef, parseSuperCreateBacklogTicket, parseSuperCreateTicket, parseSuperLinkMessage, parseSuperMarkRead, parseSuperPauseTicket, parseSuperResumeTicket, parseSuperRetryTicketDispatch, parseSuperReusedAttachments, parseSuperSendAttribution, parseSuperUpdateBacklogTicket, resolveTicketBoardState, superRequestObject as object, superResourceId as identifier, parseSuperCommandTarget as commandTarget, superMessageText as text, superWorkerCommandName, superWorkerCommandTarget, type SuperCoordinatorOptions, type SuperCoordinatorPhase, type SuperHistorySource, type SuperMachineSummary, type SuperSend, type SuperSessionArchiveState, type SuperSnapshot, type SuperWorkerRequest, type SuperWorkspaceId, type SuperWorkspaceSummary } from "@deskfleet/protocol/super-agent"
import { bumpVisibleSeq, dispatchRecovery, effectiveWorkerSelection, emptyState, errorText, latestRetryableDispatchIntent, missingCoordinatorProvider, missingWorkerDispatch, missingWorkerProvider, note, publicRoom, roomFor, STOP_UNCONFIRMED_MS, superTaskText, userFocus, visibleStopState, type DispatchIntent, type StoredSuperTicket, type SuperRoom, type SuperStateStore, type SuperUserState } from "./state.ts"
import { applyRestoredTicketState, assertCanArchiveTicket, assertCanRestoreTicket, assertHumanBoardActor, assertHumanNativeSessionActor, assertTicketVersion, BoardPolicyError, bumpTicketVersion, classifyTicketWithIntents, createBacklogTicketInRoom, hasBlockingPause, hasOtherLiveRoundIntents, prepareTicketClaimForRound, recordTicketDeliveryAndComplete, requireWorkerControlTicket, requireWorkspaceTicket, updateBacklogTicketInRoom } from "./board.ts"
import { executeTicketPause, requestTicketPause, settleTicketPauseOutcome } from "./pause.ts"
import { buildBoardEvidenceBacklog, buildBoardEvidenceTicket, buildReplacementSessionPrompt, buildStoppedResumeClarifyReply, inspectTicketSessionResumability, pendingDecisionQuestionForResume } from "./board-actions.ts"
import type { RoundDeliveryEvaluator } from "./delivery.ts"
import { adhdCommand } from "@deskfleet/protocol/adhd-command"
import { automationCommand, type AutomationOnboardingChoice, type AutomationRunOverrides } from "@deskfleet/protocol/automation-command"
import { SuperAutomationService, type AutomationAcceptanceRunner, type AutomationCheckRunner } from "./automation-service.ts"
import type { IndependentReviewRunner } from "./automation-review.ts"
import { SelfUpdateDrainController } from "./self-update-drain.ts"
import type { AutomationDrainStatus } from "@deskfleet/protocol/super-agent-automation"
import { activeTurn, deliverSuperIntent, inspectDispatchRetryOutcome, ownedPendingRequests, projectSuperEvents, resolveWorkingIntentInputs, syncTicketSnapshotStatus, type DispatchRetryInspection, type SuperEventProjectionFeedback, type SuperWorkers } from "./worker.ts"
import { HANDOFF_EVIDENCE_MAX_TOTAL_CHARS, READ_ONLY_INVESTIGATION_BOUNDARY } from "./evidence-handoff.ts"
import { routeWorkerCommand, sameCommandTarget } from "./command.ts"
import { answerFromAssignment, questionAssignment, submitWorkerAnswer, workerQuestion, workerQuestionOwner, type WorkerQuestion } from "./worker-question.ts"
import { observeWorkerInputs, requestWorkspaceStop, stopWorkspaceDispatch, withdrawDispatch } from "./stop.ts"
import { leaveArchivedTicket, mergeSessionArchiveState, roomWithArchives, ticketLifecycle } from "./archive.ts"
import { allocateTicketAccent, backfillRoomTicketAccents, recordRoomRecentTicketAccent, releaseTicketAccentOccupancy, restoreTicketAccentOccupancy, roomNeedsTicketAccentBackfill, syncRoomAccentOccupancy } from "./accent.ts"
import { appendMessageTicketLinks, applyTurnSendAttribution, expandEditableMessageGroup, isFoldedOperationMessage, resolveCreateDiscussionLinks, resolveRoomMessageLinks, setMessageTicketLinks } from "./message-links.ts"
import { archivedTicketError, type FollowUpAuthReceipt, type FollowUpRunRecord, type FollowUpRunsPage, type FollowUpSourceRecord, type FollowUpSourcesResponse, type SuperFeedbackItem, type SuperFeedbackProcessResult, type SuperFeedbackPush, type SuperFeedbackSubscribeResult, type SuperWorkerReportReceipt } from "@deskfleet/protocol/super-agent"
import { parseFollowUpAuthMutation, parseFollowUpSourceUpdate, type FollowUpAuthMutation, type FollowUpAuthSummary, type FollowUpSourceKind, type FollowUpSourceUpdateRequest } from "@deskfleet/protocol/super-agent-follow-up"
export interface SuperFollowUpHost {
  pendingRequestsForWorkspace(userId: string, workspaceId: SuperWorkspaceId): (SuperWorkerRequest & { ticketId: string; sourceKind?: FollowUpSourceKind; sourceId?: string; sourceTitle?: string })[]
  authSummary(userId: string, workspaceId?: SuperWorkspaceId): FollowUpAuthSummary
  isTakeoverActive(userId: string): boolean
  syncWorkspaceTakeover(userId: string, workspaceId: SuperWorkspaceId): Promise<void>
  handleAuth(mutation: FollowUpAuthMutation, actor: AgentActor): Promise<FollowUpAuthReceipt>
  listSources(userId: string, workspaceId: SuperWorkspaceId, actor: AgentActor): Promise<FollowUpSourcesResponse>
  updateSource(update: FollowUpSourceUpdateRequest, actor: AgentActor): Promise<FollowUpSourceRecord>
  listRuns(params: { userId: string; workspaceId?: SuperWorkspaceId; sourceKind?: FollowUpSourceKind; sourceId?: string; cursor?: { createdAt: string; id: string }; limit?: number }): Promise<FollowUpRunsPage>
  archiveRun?(params: { workspaceId: string; runRecordId: string; archived: boolean }, actor: AgentActor): Promise<FollowUpRunRecord>
}
import { executeSuperScheduleAction, validTimeZone, type ScheduleCommandHost, type ScheduleExecutionResult } from "./schedule.ts"
import { inspectScheduleRunsWithEvidence } from "./schedule-evidence.ts"
import { parseSuperFeedbackProcess, parseSuperFeedbackSubscribe } from "./feedback-helpers.ts"
import { persistRoomFeedbackItem, persistRoomProcessBranch, reconstructRequestProcess, SuperFeedbackHub } from "./feedback.ts"
import { WorkerFeedbackAttribution } from "./feedback-attribution.ts"
import { createCoordinatorPublicPublisher, handleWorkerFeedbackReport, observeLiveWorkerAcpEvent, observeLiveWorkerPreview, publishProjectedWorkerFeedback, reconcilePendingWorkerFeedback, recordAppliedRouteFeedback } from "./feedback-service.ts"

export type { SuperUserState } from "./state.ts"
import type { SuperWorkspace } from "@deskfleet/protocol/super-agent"
interface Dependencies {
  historyCatalog?: () => Promise<CatalogSnapshot>
  historyOwners?: (ids: string[]) => Promise<Record<string, AgentActor>>
  historyChanged?: () => void
  agents: SuperWorkers
  followUp?: SuperFollowUpHost
  schedules?: ScheduleCommandHost
  registration?: () => WorkerRegistration | undefined
  attachments?: SuperAttachmentStore
  defaultCoordinator?: string
  coordinatorOptions: (id: string, model?: string) => Promise<SuperCoordinatorOptions>
  coordinatorModel: (id: string) => SuperDecisionModel
  store: SuperStateStore
  sessionDefaults?: SessionDefaultsStore
  authorize: (actor: AgentActor) => Promise<AgentActor>
  workspaces: (userId: string, includeDefaultWorker?: boolean) => Promise<SuperWorkspace[]>
  providers: () => { id: string; name: string; template?: string }[]
  ensureDefaultWorkspace: (userId: string) => Promise<string>
  route?: typeof routeSuperMessage
  /** Feature/rollback toggle for real-time main-conversation feedback; defaults to enabled unless DESKFLEET_DISABLE_REPLY_FEEDBACK=1. */
  enableReplyFeedback?: boolean
  /** Grayscale rollout switch for Progress Board and full board lifecycle capabilities; enabled unless DESKFLEET_PROGRESS_BOARD=0 or DESKFLEET_DISABLE_PROGRESS_BOARD=1. */
  enableProgressBoard?: boolean
  /** Optional round-delivery evaluator override for tests. */
  evaluateDelivery?: RoundDeliveryEvaluator
  /** Override stop confirmation timeout before emitting snapshot_dirty for unconfirmed stops (default 15s). */
  stopUnconfirmedMs?: number
  /** Shared self-update drain controller coordinated with the daemon scheduler. */
  drain?: SelfUpdateDrainController
  /** Resolve a Session's checked-out worktree directory for candidate snapshot locking. */
  resolveSessionWorktree?: (sessionId: string) => Promise<string | undefined>
  /** Optional test overrides for automation checks, independent Codex review, and acceptance runners. */
  automationCheckRunner?: AutomationCheckRunner
  automationReviewRunner?: IndependentReviewRunner
  automationAcceptanceRunner?: AutomationAcceptanceRunner
}

interface ActiveRoute {
  controller: AbortController
  revision?: number
  phase: SuperCoordinatorPhase
}

function knownWorkspace(catalog: SuperWorkspace[], id: string): SuperWorkspace {
  const project = catalog.find(item => item.id === id)
  if (!project) throw new Error("Workspace not found in this registration")
  return project
}
function bindWorker(
  room: SuperRoom,
  ticket: SuperRoom["tickets"][number],
  session: AgentSessionRecord,
  options: boolean | { allowReplace?: boolean; resetEventSeq?: boolean } = false,
) {
  const allowReplace = typeof options === "boolean" ? options : Boolean(options.allowReplace)
  const resetEventSeq = typeof options === "boolean" ? false : Boolean(options.resetEventSeq)
  if (ticket.sessionId && ticket.sessionId !== session.id) {
    if (!allowReplace) throw new Error("The ticket already has a different worker")
    ticket.previousSessionIds ??= []
    if (!ticket.previousSessionIds.includes(ticket.sessionId)) ticket.previousSessionIds.push(ticket.sessionId)
    ticket.provider = session.provider
    delete ticket.lastDeliveredSeq
    delete ticket.output
    delete ticket.turnOutput
    ticket.lastEventSeq = resetEventSeq ? "0" : session.lastEventSeq
  } else if (!ticket.sessionId) {
    ticket.provider = session.provider
    ticket.lastEventSeq = resetEventSeq ? "0" : (ticket.lastEventSeq ?? session.lastEventSeq)
  } else {
    ticket.lastEventSeq = resetEventSeq ? (ticket.lastDeliveredSeq ?? "0") : (ticket.lastEventSeq ?? session.lastEventSeq)
  }
  ticket.sessionId = session.id
  if (ticket.objectiveId) {
    const assignment = room.tickets.find(t => t.id === ticket.objectiveId)?.objective?.assignments.find(a => a.ticketId === ticket.id)
    if (assignment) assignment.sessionId = session.id
  }
  for (const message of room.messages) if (message.ticketId === ticket.id && !message.sessionId) message.sessionId = session.id
}
function rewindTicketSeqForRecoveredDelivery(
  room: SuperRoom,
  ticket: StoredSuperTicket,
  snapshot: AgentSnapshot | undefined,
  inputId: string | undefined,
): void {
  if (!snapshot || !ticket.sessionId || snapshot.session.id !== ticket.sessionId) return
  const input = inputId ? snapshot.inputs.find(item => item.id === inputId) : undefined
  const turn = input
    ? snapshot.turns.find(t => t.id === input.turnId || t.initialInputId === input.id)
    : snapshot.turns.at(-1)
  if (turn && room.messages.some(m => m.workerEvent === "result" && m.sessionId === ticket.sessionId && m.turnId === turn.id)) {
    return
  }
  let targetSeq = ticket.lastDeliveredSeq && /^\d+$/u.test(ticket.lastDeliveredSeq) ? ticket.lastDeliveredSeq : "0"
  if (input?.acceptedSeq && /^\d+$/u.test(input.acceptedSeq)) {
    const accepted = BigInt(input.acceptedSeq)
    if (accepted > 0n) {
      const beforeInput = (accepted - 1n).toString()
      if (BigInt(beforeInput) < BigInt(targetSeq) || targetSeq === "0") {
        targetSeq = beforeInput
      }
    }
  }
  const current = ticket.lastEventSeq && /^\d+$/u.test(ticket.lastEventSeq) ? BigInt(ticket.lastEventSeq) : 0n
  if (current > BigInt(targetSeq)) {
    ticket.lastEventSeq = targetSeq
  }
}
/** A personal front desk inside an existing authenticated machine registration. Workers retain their normal lifecycle. */
export class SuperAgentService {
  readonly #deps: Dependencies
  readonly #queues = new Map<string, Promise<void>>()
  readonly #live = new Set<Promise<void>>()
  readonly #watchers = new Map<string, Set<string>>()
  readonly #workerSessions = new Map<string, AgentSessionRecord>()
  readonly #replays = new Map<string, { dirty: boolean }>()
  readonly #pendingRequests = new Map<string, { ticketId: string; requests: SuperWorkerRequest[]; questions: WorkerQuestion[] }>()
  /** Forms that already received a settled automatic attempt (answered or left with the user). Failures stay out so a later replay can retry. */
  readonly #settledWorkerAnswers = new Set<string>()
  readonly #inflightWorkerAnswers = new Set<string>()
  readonly #failedReplays = new Set<string>()
  readonly #rpcSessionArchives = new Set<string>()
  readonly #stop = new AbortController()
  readonly #routes = new Map<string, ActiveRoute>()
  readonly #stopTimers = new Map<string, ReturnType<typeof setTimeout>>()
  readonly #feedback = new SuperFeedbackHub()
  readonly #attribution = new WorkerFeedbackAttribution()
  readonly #drain: SelfUpdateDrainController
  readonly #automation: SuperAutomationService
  #unregisterDrainProbe?: () => void
  #unsubscribe?: () => void
  #unsubscribePreview?: () => void
  constructor(deps: Dependencies) {
    this.#deps = deps
    this.#drain = deps.drain ?? new SelfUpdateDrainController()
    this.#automation = new SuperAutomationService({
      store: deps.store,
      workers: uid => projectWorkers(this.#deps, uid),
      workspaces: uid => this.#deps.workspaces(uid),
      authorize: actor => this.#deps.authorize(actor),
      resolveSessionWorktree: async sessionId => deps.resolveSessionWorktree ? deps.resolveSessionWorktree(sessionId) : undefined,
      notifyChanged: (uid, workspaceId, sourceMessageId) => this.#feedback.notifySnapshotDirty(uid, workspaceId, sourceMessageId),
      drain: this.#drain,
      checkRunner: deps.automationCheckRunner,
      reviewRunner: deps.automationReviewRunner,
      acceptanceRunner: deps.automationAcceptanceRunner,
    })
  }
  get automation(): SuperAutomationService { return this.#automation }
  get drain(): SelfUpdateDrainController { return this.#drain }

  get feedbackEnabled(): boolean {
    return this.#deps.enableReplyFeedback ?? process.env.DESKFLEET_DISABLE_REPLY_FEEDBACK !== "1"
  }
  get progressBoardEnabled(): boolean {
    return this.#deps.enableProgressBoard ?? (process.env.DESKFLEET_PROGRESS_BOARD !== "0" && process.env.DESKFLEET_DISABLE_PROGRESS_BOARD !== "1")
  }
  feedbackMetrics() { return this.#feedback.metrics() }
  notifySnapshotDirty(userId: string, workspaceId: SuperWorkspaceId, sourceMessageId?: string) {
    this.#feedback.notifySnapshotDirty(userId, workspaceId, sourceMessageId)
  }
  #stopUnconfirmedMs(): number {
    return this.#deps.stopUnconfirmedMs ?? STOP_UNCONFIRMED_MS
  }
  #clearStopTimers(uid: string, intentId: string) {
    const prefix = JSON.stringify([uid, intentId]).slice(0, -1) + ","
    for (const [key, timer] of this.#stopTimers) {
      if (key.startsWith(prefix)) {
        clearTimeout(timer)
        this.#stopTimers.delete(key)
      }
    }
  }
  #scheduleStopTimeout(uid: string, intent: DispatchIntent) {
    if (this.#stop.signal.aborted || !intent.stop || intent.stop.state !== "stopping") return
    const timeoutMs = this.#stopUnconfirmedMs()
    const timerKey = JSON.stringify([uid, intent.id, intent.stop.cancelId])
    if (this.#stopTimers.has(timerKey)) return
    const remaining = Math.max(0, intent.stop.requestedAt + timeoutMs + 1 - Date.now())
    const timer = setTimeout(() => {
      this.#stopTimers.delete(timerKey)
      if (this.#stop.signal.aborted) return
      const live = this.#deps.store.get(uid)?.intents.find(item => item.id === intent.id)
      if (!live?.stop || live.stop.cancelId !== intent.stop!.cancelId) return
      if (visibleStopState(live.stop, timeoutMs) === "unconfirmed") {
        this.#feedback.notifySnapshotDirty(uid, live.roomId, live.messageId)
      }
    }, remaining)
    timer.unref()
    this.#stopTimers.set(timerKey, timer)
  }
  #scheduleTicketPauseTimeout(uid: string, workspaceId: SuperWorkspaceId, ticketId: string, operationId: string) {
    if (this.#stop.signal.aborted) return
    const timeoutMs = this.#stopUnconfirmedMs()
    const timerKey = JSON.stringify(["pause", uid, ticketId, operationId])
    if (this.#stopTimers.has(timerKey)) return
    const ticket = this.#deps.store.get(uid)?.rooms.find(r => r.workspaceId === workspaceId)?.tickets.find(t => t.id === ticketId)
    const requestedMs = ticket?.pauseState?.requestedAt ? Date.parse(ticket.pauseState.requestedAt) : Date.now()
    const remaining = Math.max(0, (Number.isFinite(requestedMs) ? requestedMs : Date.now()) + timeoutMs + 1 - Date.now())
    const timer = setTimeout(() => {
      this.#stopTimers.delete(timerKey)
      if (this.#stop.signal.aborted) return
      const live = this.#deps.store.get(uid)?.rooms.find(r => r.workspaceId === workspaceId)?.tickets.find(t => t.id === ticketId)
      if (live?.executionState === "pausing") {
        this.#feedback.notifySnapshotDirty(uid, workspaceId)
      }
    }, remaining)
    timer.unref()
    this.#stopTimers.set(timerKey, timer)
  }
  #extraDelegatedCompletedSeqs(room: SuperRoom): Record<string, string> {
    const seqs: Record<string, string> = {}
    for (const ticket of room.tickets) {
      if (!ticket.sessionId || !ticket.lastDeliveredSeq) continue
      const existing = seqs[ticket.sessionId]
      try {
        if (!existing || BigInt(ticket.lastDeliveredSeq) > BigInt(existing)) seqs[ticket.sessionId] = ticket.lastDeliveredSeq
      } catch {
        seqs[ticket.sessionId] = ticket.lastDeliveredSeq
      }
    }
    return seqs
  }
  #workspacePendingRequests(uid: string, workspaceId: SuperWorkspaceId, room: SuperRoom) {
    const requests = room.tickets.flatMap(ticket => {
      const pending = !ticket.archiveState && ticket.sessionId && this.#pendingRequests.get(JSON.stringify([uid, ticket.sessionId]))
      return pending && pending.ticketId === ticket.id ? pending.requests.map(request => ({ ...request, ticketId: ticket.id })) : []
    })
    if (this.#deps.followUp) {
      const seen = new Set(requests.map(r => JSON.stringify([r.item.sessionId, r.kind, r.item.id])))
      for (const extra of this.#deps.followUp.pendingRequestsForWorkspace(uid, workspaceId)) {
        const key = JSON.stringify([extra.item.sessionId, extra.kind, extra.item.id])
        if (!seen.has(key)) { seen.add(key); requests.push(extra) }
      }
    }
    return requests
  }
  #workspaceSummary(uid: string, workspaceId: SuperWorkspaceId, state: SuperUserState | undefined): SuperWorkspaceSummary {
    const room = roomWithArchives(state?.rooms.find(item => item.workspaceId === workspaceId) ?? roomFor(emptyState(), workspaceId), this.#workerSessions)
    const intents = state?.intents ?? []
    const pub = publicRoom(room, undefined, "", intents, undefined, this.#stopUnconfirmedMs())
    const pendingRequests = this.#workspacePendingRequests(uid, workspaceId, room)
    const activeIntents = intents.filter(intent => intent.roomId === workspaceId && intent.phase !== "withdrawn")
    return computeSaWorkspaceSummary({
      workspaceId,
      messages: pub.messages,
      tickets: pub.tickets,
      messageTicketLinks: pub.messageTicketLinks,
      pendingRequests,
      lastRead: room.lastRead,
      readFloorOrder: room.readFloorOrder,
      readMarkerKeys: room.readMarkerKeys,
      readErrorKeys: room.readErrorKeys,
      activeIntents,
      extraDelegatedCompletedSeqs: this.#extraDelegatedCompletedSeqs(room),
    })
  }
  async #summary(uid: string): Promise<SuperMachineSummary> {
    const state = this.#deps.store.get(uid)
    const visibleWorkspaces = await this.#deps.workspaces(uid)
    const allWorkspaces = await this.#deps.workspaces(uid, true)
    const visibleIds = new Set(visibleWorkspaces.map(w => w.id))
    const privateWorkspaceId = allWorkspaces.find(w => !visibleIds.has(w.id))?.id
    const workspaceIds: SuperWorkspaceId[] = [null, ...visibleWorkspaces.map(w => w.id)]
    const sessionArchiveStates: Record<string, SuperSessionArchiveState> = {}
    const journalStates = await this.#deps.agents.journal.sessionStates?.() ?? await this.#deps.agents.journal.list()
    for (const session of journalStates) mergeSessionArchiveState(sessionArchiveStates, session)
    for (const session of this.#workerSessions.values()) mergeSessionArchiveState(sessionArchiveStates, session)
    return {
      workspaces: workspaceIds.map(wid => this.#workspaceSummary(uid, wid, state)),
      ...(privateWorkspaceId ? { privateWorkspaceId } : {}),
      sessionArchiveStates,
      generatedAt: new Date().toISOString(),
    }
  }
  isSaWorkerSession(sessionId: string, creationOperationId?: string): boolean {
    if (this.#watchers.has(sessionId)) return true
    for (const uid of this.#deps.store.users()) {
      const state = this.#deps.store.get(uid)
      if (!state) continue
      if (state.rooms.some(r => r.tickets.some(t => t.sessionId === sessionId || t.previousSessionIds?.includes(sessionId)))) return true
      if (creationOperationId && state.intents.some(i => i.createId === creationOperationId && i.phase !== "withdrawn")) return true
    }
    return false
  }
  #checkNativeSessionArchive(sessionId: string, context: { actor?: AgentActor; automatic: boolean; snapshot: AgentSnapshot }): boolean {
    for (const uid of this.#deps.store.users()) {
      const state = this.#deps.store.get(uid)
      if (!state) continue
      for (const room of state.rooms) {
        const ticket = room.tickets.find(item => item.sessionId === sessionId)
        if (!ticket) continue
        if (context.automatic) {
          // Automatic worktree cleanup must never auto-archive an active SA ticket;
          // only already human-archived sessions remain eligible for checkout cleanup.
          if (!ticketLifecycle(ticket, this.#workerSessions).archiveState) return false
          continue
        }
        assertHumanNativeSessionActor(context.actor)
        if (this.progressBoardEnabled && context.snapshot.session.archiveState !== "archived" && context.snapshot.session.archiveState !== "archiving") {
          assertCanArchiveTicket({
            actor: context.actor,
            room,
            ticket,
            intents: state.intents,
            workerSnapshot: context.snapshot,
            allowLocalToken: true,
          })
        }
      }
    }
    return true
  }
  #checkNativeSessionRestore(sessionId: string, context: { actor?: AgentActor; snapshot: AgentSnapshot }): void {
    for (const uid of this.#deps.store.users()) {
      const state = this.#deps.store.get(uid)
      if (!state) continue
      for (const room of state.rooms) {
        const ticket = room.tickets.find(item => item.sessionId === sessionId)
        if (!ticket) continue
        assertHumanNativeSessionActor(context.actor)
      }
    }
  }
  async subscribeFeedback(value: unknown, actor: AgentActor, push: (event: SuperFeedbackPush) => void): Promise<{ initial: SuperFeedbackSubscribeResult; unsubscribe: () => void }> {
    if (this.#stop.signal.aborted) throw new Error("Workspace agent is stopping")
    if (!this.feedbackEnabled) throw new Error("Reply feedback is unavailable on this host")
    if (actor.kind !== "user" || !actor.userId || !actor.deviceId) throw new Error("A verified user and device are required")
    const parsed = parseSuperFeedbackSubscribe(value)
    if (parsed.workspaceId !== null) knownWorkspace(await this.#deps.workspaces(actor.userId), parsed.workspaceId)
    return this.#feedback.subscribe(actor.userId, parsed.workspaceId, parsed, push)
  }
  async reportFromWorker(sessionId: string, value: unknown, actor: AgentActor): Promise<SuperWorkerReportReceipt> {
    if (this.#stop.signal.aborted) throw new Error("Workspace agent is stopping")
    const workers = await projectWorkers(this.#deps, actor.userId ?? "")
    return handleWorkerFeedbackReport({ sessionId, value, actor, workers, getState: uid => this.#deps.store.get(uid), transaction: (uid, edit) => this.#transaction(uid, edit), hub: this.#feedback, attribution: this.#attribution })
  }
  #reconcileFeedback(sessionId: string, filterUid?: string) {
    for (const uid of reconcilePendingWorkerFeedback({ sessionId, filterUid, sessions: this.#workerSessions, getState: id => this.#deps.store.get(id), hub: this.#feedback, attribution: this.#attribution })) this.#replay(uid, sessionId)
  }

  #storedDefaults(uid: string) {
    return this.#deps.sessionDefaults?.getForUser(uid)
  }
  #coordinator(uid: string, state: SuperUserState | undefined, configured = this.#deps.providers()) {
    if (state?.coordinatorExplicit && state.coordinatorProviderId !== undefined) {
      return configured.find(provider => provider.id === state.coordinatorProviderId)
    }
    const stored = this.#storedDefaults(uid)
    const configuredDefault = stored ? resolveDefaultCoordinator(stored, configured) : undefined
    if (configuredDefault) return configured.find(provider => provider.id === configuredDefault.provider.id)
    if (state?.coordinatorProviderId !== undefined) return configured.find(provider => provider.id === state.coordinatorProviderId)
    const preferred = configured.filter(provider => (provider.template ?? provider.id) === this.#deps.defaultCoordinator)
    return preferred.length === 1 ? preferred[0] : configured.length === 1 ? configured[0] : undefined
  }
  #coordinatorOverrides(uid: string, state: SuperUserState | undefined, coordinatorId: string, configured = this.#deps.providers()) {
    if (state?.coordinatorExplicit) return state.coordinatorOverrides?.[coordinatorId] ?? {}
    const stored = this.#storedDefaults(uid)
    const configuredDefault = stored ? resolveDefaultCoordinator(stored, configured) : undefined
    if (configuredDefault && configuredDefault.provider.id === coordinatorId) return configuredDefault.overrides
    return state?.coordinatorOverrides?.[coordinatorId] ?? {}
  }
  #transaction<R>(uid: string, edit: (state: SuperUserState) => R) {
    return this.#deps.store.update(uid, () => ({ ...emptyState(), coordinatorProviderId: this.#coordinator(uid, undefined)?.id }), edit)
  }
  #defaultExecutorProvider(uid: string) {
    const configured = this.#deps.providers()
    const stored = this.#storedDefaults(uid)
    return (stored && resolveDefaultExecutorProvider(stored, configured)) || configured[0]?.id || ""
  }
  #room(uid: string, workspaceId: SuperWorkspaceId) {
    const room = this.#deps.store.get(uid)?.rooms.find(room => room.workspaceId === workspaceId)
      ?? roomFor(emptyState(), workspaceId, this.#defaultExecutorProvider(uid))
    return roomWithArchives(room, this.#workerSessions)
  }
  #defaultProvider(uid: string, room: SuperRoom) {
    const configured = this.#deps.providers()
    if (room.explicitProvider) {
      return configured.find(p => p.id === room.provider)?.id || this.#defaultExecutorProvider(uid)
    }
    const stored = this.#storedDefaults(uid)
    const preferred = stored ? resolveDefaultExecutorProvider(stored, configured) : undefined
    return preferred || configured.find(p => p.id === room.provider)?.id || configured[0]?.id || ""
  }
  async #snapshot(uid: string, workspaceId: SuperWorkspaceId) {
    let state = this.#deps.store.get(uid)
    const storedRoom = state?.rooms.find(item => item.workspaceId === workspaceId)
    if (storedRoom && roomNeedsTicketAccentBackfill(storedRoom)) {
      await this.#transaction(uid, saved => {
        const target = saved.rooms.find(item => item.workspaceId === workspaceId)
        if (target) backfillRoomTicketAccents(target, this.#workerSessions)
      })
      state = this.#deps.store.get(uid)
    }
    const room = roomWithArchives(state?.rooms.find(item => item.workspaceId === workspaceId) ?? roomFor(emptyState(), workspaceId), this.#workerSessions)
    const providers = this.#deps.providers()
    const coordinator = this.#coordinator(uid, state, providers)
    const effectiveProvider = this.#defaultProvider(uid, room)
    const snapshot = publicRoom(room, coordinator?.id, effectiveProvider, state?.intents ?? [], message => {
      const route = this.#routes.get(JSON.stringify([uid, message.id]))
      return route && route.revision === message.revision ? route.phase : undefined
    }, this.#stopUnconfirmedMs())
    const storedDefaults = this.#storedDefaults(uid)
    if (storedDefaults && (storedDefaults.defaults.executor || storedDefaults.defaults.permissionMode || storedDefaults.defaults.toolApproval || Object.values(storedDefaults.invalidReasons).some(Boolean))) {
      const evaluated = await evaluateSessionDefaultsSnapshot(storedDefaults, {
        providers: () => providers,
        coordinatorOptions: this.#deps.coordinatorOptions,
        agentConfiguration: (params, actor) => this.#deps.agents.handle("_deskfleet/agent/configuration", params, actor) as Promise<AgentConfiguration | null>,
      }, { kind: "user", userId: uid })
      const mergedSelection = { ...(snapshot.workerSelection ?? {}) }
      if (!room.explicitWorkerSelection && evaluated.validation.executor && evaluated.defaults.executor?.provider === effectiveProvider) {
        if (mergedSelection.model === undefined && evaluated.defaults.executor.model !== undefined) {
          mergedSelection.model = evaluated.defaults.executor.model
        }
        if (mergedSelection.reasoningEffort === undefined && evaluated.defaults.executor.reasoningEffort !== undefined
          && (mergedSelection.model === undefined || mergedSelection.model === evaluated.defaults.executor.model)) {
          mergedSelection.reasoningEffort = evaluated.defaults.executor.reasoningEffort
        }
      }
      if (!room.explicitWorkerMode && evaluated.validation.permissionMode && evaluated.defaults.permissionMode?.provider === effectiveProvider) {
        if (mergedSelection.mode === undefined) mergedSelection.mode = evaluated.defaults.permissionMode.mode
      }
      snapshot.workerSelection = mergedSelection
      if (room.workerAutoApprove === undefined) {
        snapshot.workerAutoApprove = evaluated.defaults.toolApproval === "auto"
          && evaluated.validation.toolApproval
          && (!evaluated.defaults.permissionMode || evaluated.defaults.permissionMode.provider === effectiveProvider)
      }
    }
    snapshot.pendingRequests = this.#workspacePendingRequests(uid, workspaceId, room)
    const sessionArchiveStates: Record<string, SuperSessionArchiveState> = {}
    const journalStates = await this.#deps.agents.journal.sessionStates?.()
    const statesById = journalStates ? new Map(journalStates.map(entry => [entry.id, entry])) : undefined
    for (const ticket of room.tickets) {
      if (!ticket.sessionId) continue
      const durable = statesById?.get(ticket.sessionId)
      if (durable) mergeSessionArchiveState(sessionArchiveStates, durable)
      const worker = this.#workerSessions.get(ticket.sessionId)
      if (worker) mergeSessionArchiveState(sessionArchiveStates, worker)
    }
    if (Object.keys(sessionArchiveStates).length) snapshot.sessionArchiveStates = sessionArchiveStates
    const delegatedCompletedSeqs = computeSaWorkspaceSummary({
      workspaceId,
      messages: snapshot.messages,
      tickets: snapshot.tickets,
      extraDelegatedCompletedSeqs: this.#extraDelegatedCompletedSeqs(room),
    }).delegatedCompletedSeqs
    if (Object.keys(delegatedCompletedSeqs).length) snapshot.delegatedCompletedSeqs = delegatedCompletedSeqs
    if (this.#deps.followUp) {
      snapshot.followUp = this.#deps.followUp.authSummary(uid, workspaceId)
      if (workspaceId !== null) {
        try {
          const runsPage = await this.#deps.followUp.listRuns({ userId: uid, workspaceId, limit: 50 })
          snapshot.followUpRuns = runsPage.runs
          if (runsPage.nextCursor) snapshot.followUpRunsCursor = runsPage.nextCursor
        } catch {
          // Non-fatal: older/test stubs may omit listRuns; snapshot still returns normally.
        }
      }
    }
    if (coordinator) {
      snapshot.coordinatorOverrides = this.#coordinatorOverrides(uid, state, coordinator.id, providers)
      snapshot.coordinatorOptions = await this.#deps.coordinatorOptions(coordinator.id, snapshot.coordinatorOverrides.model)
      snapshot.coordinatorSelection = effectiveCoordinatorProfile(coordinator.template ?? coordinator.id, snapshot.coordinatorOverrides, snapshot.coordinatorOptions)
      const measurement = room.coordinatorMeasurement
      if (measurement && measurement.coordinator === coordinator.id && measurement.selection.model === snapshot.coordinatorSelection.model
        && measurement.selection.reasoningEffort === snapshot.coordinatorSelection.reasoningEffort) snapshot.coordinatorUsage = measurement.usage
    }
    snapshot.supportsWorkerReferences = true
    snapshot.supportsWorkerCommands = true
    snapshot.supportsAdhdSkill = true
    snapshot.supportsAutomationSkill = true
    snapshot.automation = this.#automation.workspaceSummary(room)
    snapshot.supportsStop = true
    snapshot.supportsStoppedReEdit = true
    snapshot.supportsTicketArchive = true
    snapshot.supportsProgressBoard = this.progressBoardEnabled
    snapshot.supportsTicketBoardActions = this.progressBoardEnabled
    snapshot.supportsFollowUpRunArchive = typeof this.#deps.followUp?.archiveRun === "function"
    snapshot.supportsTicketLinks = true
    snapshot.supportsComposerMentions = true
    if (this.feedbackEnabled) {
      snapshot.supportsReplyFeedback = true
      snapshot.feedback = this.#feedback.snapshot(uid, room)
    }
    snapshot.supportsProactiveFollowUp = !!this.#deps.followUp
    snapshot.supportsScheduleCommands = !!this.#deps.schedules
    snapshot.supportsAttachmentPreviews = !!this.#deps.attachments
    snapshot.supportsAttachments = !!this.#deps.attachments
    snapshot.workerProviders = providers.map(({ id, name }) => ({ id, name }))
    // Older clients consume these fields separately. Registration grants both roles.
    snapshot.coordinatorProviders = snapshot.workerProviders
    return snapshot
  }

  /** True while a foreground interactive user message is actively routing in this workspace. */
  isInteractiveBusy(userId: string, workspaceId: SuperWorkspaceId): boolean {
    const room = this.#deps.store.get(userId)?.rooms.find(r => r.workspaceId === workspaceId)
    if (!room) return false
    return room.messages.some(m => m.role === "user" && m.state === "routing" && this.#routes.has(JSON.stringify([userId, m.id])))
  }

  /** Inspect SA delegation context for a Worker session (used by MCP schedule bridge to avoid duplicate creates). */
  workerDelegationForSession(sessionId: string): { userId: string; workspaceId: SuperWorkspaceId; sourceMessageId: string; hasNativeScheduleId?: string } | undefined {
    for (const uid of this.#deps.store.users()) {
      const state = this.#deps.store.get(uid)
      if (!state) continue
      const intent = state.intents.findLast(item => item.sessionId === sessionId)
      if (!intent) continue
      const room = state.rooms.find(r => r.workspaceId === intent.roomId)
      const nativeSchedule = room?.messages.findLast(m => m.sourceMessageId === intent.messageId && m.provenance?.origin === "schedule_receipt" && m.provenance.scheduleId)
      return {
        userId: uid,
        workspaceId: intent.roomId,
        sourceMessageId: intent.messageId,
        ...(nativeSchedule?.provenance?.scheduleId ? { hasNativeScheduleId: nativeSchedule.provenance.scheduleId } : {}),
      }
    }
    return undefined
  }
  #track(job: Promise<void>) {
    this.#live.add(job)
    void job.catch(error => console.error("Workspace agent:", errorText(error))).finally(() => this.#live.delete(job))
  }
  #queue(key: string, fn: () => Promise<void>) {
    const next = (this.#queues.get(key) || Promise.resolve()).catch(() => {}).then(async () => { if (!this.#stop.signal.aborted) await fn() })
    this.#queues.set(key, next)
    this.#track(next.finally(() => { if (this.#queues.get(key) === next) this.#queues.delete(key) }))
  }
  #watch(uid: string, sessionId: string) {
    const users = this.#watchers.get(sessionId) || new Set<string>()
    users.add(uid); this.#watchers.set(sessionId, users)
  }
  async init() {
    this.#deps.agents.setTransitionGuards?.({
      canArchive: (sessionId, context) => this.#checkNativeSessionArchive(sessionId, context),
      canRestore: (sessionId, context) => this.#checkNativeSessionRestore(sessionId, context),
    })
    this.#unsubscribe = this.#deps.agents.onEvent(event => {
      if (event.kind === "command") return
      this.#attribution.observeEvent(event)
      if (event.kind === "acp") {
        const watchers = this.#watchers.get(event.sessionId)
        if (!watchers?.size) return
        for (const uid of observeLiveWorkerAcpEvent({ event, watchers, sessions: this.#workerSessions, getState: id => this.#deps.store.get(id), hub: this.#feedback, attribution: this.#attribution })) this.#replay(uid, event.sessionId)
        return
      }
      if (event.kind === "turn" || event.kind === "input") this.#reconcileFeedback(event.sessionId)
      if (event.kind === "session") {
        const session = event.payload as AgentSessionRecord
        const previous = this.#workerSessions.get(session.id)
        this.#workerSessions.set(session.id, session)
        if (session.archiveState !== "active" && previous?.archiveState !== session.archiveState) {
          const becameInactive = previous?.archiveState === "active"
          for (const uid of this.#watchers.get(session.id) ?? []) this.#track(this.#transaction(uid, state => {
            const changedRooms: SuperWorkspaceId[] = []
            for (const room of state.rooms) {
              const ticket = room.tickets.find(item => item.sessionId === session.id)
              if (ticket) {
                if (becameInactive || session.archiveState === "archived") {
                  if (!ticket.archivedFrom) {
                    const projected = classifyTicketWithIntents(ticket, state.intents)
                    ticket.archivedFrom = inferLegacyArchiveSource(projected)
                  }
                  ticket.archivedAt = session.updatedAt
                }
                if (becameInactive) {
                  leaveArchivedTicket(state, room, ticket.id)
                  releaseTicketAccentOccupancy(room, ticket)
                }
                changedRooms.push(room.workspaceId)
              }
            }
            return changedRooms
          }).then(changedRooms => {
            for (const wid of changedRooms) this.#feedback.notifySnapshotDirty(uid, wid)
          }))
        } else if (session.archiveState === "active" && previous && previous.archiveState !== "active" && !this.#rpcSessionArchives.has(`${session.id}:restore`)) {
          for (const uid of this.#watchers.get(session.id) ?? []) this.#track(this.#transaction(uid, state => {
            const changedRooms: SuperWorkspaceId[] = []
            for (const room of state.rooms) {
              const ticket = room.tickets.find(item => item.sessionId === session.id)
              if (ticket) {
                const needsBoardRestore = Boolean(ticket.archiveState || ticket.archivedAt !== undefined || ticket.archivedFrom || previous.archiveState === "archived")
                if (needsBoardRestore) {
                  if (this.progressBoardEnabled) {
                    applyRestoredTicketState(ticket, ticket.archivedFrom ?? inferLegacyArchiveSource(ticket), session.updatedAt)
                  } else {
                    delete ticket.archivedAt
                    delete ticket.archiveState
                  }
                }
                if (restoreTicketAccentOccupancy(room, ticket) || needsBoardRestore) {
                  changedRooms.push(room.workspaceId)
                }
              }
            }
            return changedRooms
          }).then(changedRooms => {
            for (const wid of changedRooms) this.#feedback.notifySnapshotDirty(uid, wid)
          }))
        }
      }
      for (const uid of this.#watchers.get(event.sessionId) || []) this.#replay(uid, event.sessionId)
    })
    this.#unsubscribePreview = this.#deps.agents.onPreview?.(preview => {
      const watchers = this.#watchers.get(preview.sessionId)
      if (!watchers?.size) return
      observeLiveWorkerPreview({ preview, watchers, sessions: this.#workerSessions, getState: id => this.#deps.store.get(id), hub: this.#feedback, attribution: this.#attribution })
    })
    for (const session of await this.#deps.agents.journal.list()) {
      if (!this.#workerSessions.has(session.id)) this.#workerSessions.set(session.id, session)
    }
    for (const uid of this.#deps.store.users()) {
      let state = this.#deps.store.get(uid)
      if (!state) continue
      // A Worker may have been archived or restored from the regular UI while this front desk was offline.
      const inactive = state.rooms.flatMap(room => room.tickets.filter(ticket => ticketLifecycle(ticket, this.#workerSessions).archiveState
        && (room.focusTicketId === ticket.id || room.pendingQuestion?.ticketId === ticket.id || room.recentTicketIds.includes(ticket.id)
          || state!.intents.some(intent => intent.ticketId === ticket.id && !intent.stop && (intent.phase === "planned" || intent.phase === "working"))))
        .map(ticket => ({ workspaceId: room.workspaceId, ticketId: ticket.id })))
      const restoredOffline = state.rooms.flatMap(room => room.tickets.filter(ticket =>
        !ticketLifecycle(ticket, this.#workerSessions).archiveState
        && Boolean(ticket.archiveState || ticket.archivedAt !== undefined || ticket.archivedFrom))
        .map(ticket => ({ workspaceId: room.workspaceId, ticketId: ticket.id })))
      const needsAccentSync = state.rooms.some(room =>
        roomNeedsTicketAccentBackfill(room)
        || room.tickets.some(ticket => {
          if (!isValidAccentSlot(ticket.accentSlot)) return false
          const archived = Boolean(ticketLifecycle(ticket, this.#workerSessions).archiveState)
          return archived ? ticket.accentCounted !== false : ticket.accentCounted === false
        }))
      if (inactive.length || restoredOffline.length || needsAccentSync) {
        await this.#transaction(uid, saved => {
          for (const { workspaceId, ticketId } of inactive) leaveArchivedTicket(saved, roomFor(saved, workspaceId), ticketId)
          for (const { workspaceId, ticketId } of restoredOffline) {
            const r = roomFor(saved, workspaceId)
            const t = r.tickets.find(item => item.id === ticketId)
            if (t) {
              const workerSession = t.sessionId ? this.#workerSessions.get(t.sessionId) : undefined
              if (this.progressBoardEnabled) {
                applyRestoredTicketState(t, t.archivedFrom ?? inferLegacyArchiveSource(t), workerSession?.updatedAt)
              } else {
                delete t.archivedAt
                delete t.archiveState
              }
            }
          }
          for (const room of saved.rooms) {
            backfillRoomTicketAccents(room, this.#workerSessions)
            syncRoomAccentOccupancy(room, this.#workerSessions)
          }
        })
        state = this.#deps.store.get(uid)!
      }
      for (const room of state.rooms) {
        for (const ticket of room.tickets) {
          if (ticket.sessionId) {
            this.#watch(uid, ticket.sessionId)
            if (ticketLifecycle(ticket, this.#workerSessions).workerContext) this.#replay(uid, ticket.sessionId)
          }
          if (!ticketLifecycle(ticket, this.#workerSessions).archiveState && ticket.executionState === "pausing") {
            const opId = ticket.pauseState?.operationId ?? randomUUID()
            const pauseActor = room.messages.findLast(m => m.role === "user" && m.actor && (!m.ticketId || m.ticketId === ticket.id))?.actor
              ?? { kind: "user", userId: uid, deviceId: "daemon-recovery" }
            this.#scheduleTicketPauseTimeout(uid, room.workspaceId, ticket.id, opId)
            this.#scheduleTicketPause(uid, room.workspaceId, ticket.id, opId, pauseActor)
          }
        }
        for (const ticket of room.tickets) if (ticket.objective && !ticket.archiveState) this.#advanceObjective(uid, room.workspaceId, ticket.id)
        for (const message of room.messages) if (message.role === "user" && message.state === "routing") this.#scheduleRoute(uid, room.workspaceId, message.id)
      }
      for (const intent of state.intents) {
        if (intent.stop) {
          if (intent.stop.state === "stopping") this.#scheduleStopTimeout(uid, intent)
          if (intent.stop.state === "stopping" || intent.stop.state === "unconfirmed") this.#scheduleStop(uid, intent)
          continue
        }
        if (intent.phase === "planned" || intent.phase === "working") this.#scheduleDispatch(uid, intent)
        if (intent.phase === "uncertain") this.#track(this.#reconcile(uid, intent))
      }
    }
    this.#unregisterDrainProbe = this.#drain.registerProbe({
      listActiveWork: async (exemptRunId) => {
        const items: AutomationDrainStatus["activeItems"] = []
        for (const key of this.#routes.keys()) {
          items.push({ kind: "route", id: key })
        }
        for (const uid of this.#deps.store.users()) {
          const state = this.#deps.store.get(uid)
          for (const intent of state?.intents ?? []) {
            if (!intent.stop && (intent.phase === "planned" || intent.phase === "working")) {
              items.push({ kind: "intent", id: intent.id, workspaceId: intent.roomId, ticketId: intent.ticketId, ...(intent.sessionId ? { sessionId: intent.sessionId } : {}) })
            }
          }
          for (const room of state?.rooms ?? []) {
            for (const ticket of room.tickets) {
              if (!ticket.archiveState && ticket.sessionId && (ticket.status === "working" || ticket.status === "queued")) {
                items.push({ kind: "worker_turn", id: `${ticket.id}:${ticket.sessionId}`, workspaceId: room.workspaceId, ticketId: ticket.id, sessionId: ticket.sessionId })
              }
            }
          }
        }
        for (const activeRun of this.#automation.listActiveRuns(exemptRunId)) {
          items.push({ kind: "automation_run", id: activeRun.id, workspaceId: activeRun.workspaceId, ticketId: activeRun.ticketId })
        }
        return items
      },
    })
    await this.#automation.recoverPendingRuns((uid, room, ticketId) => {
      const msg = room.messages.findLast(m => m.role === "user" && m.actor && (!m.ticketId || m.ticketId === ticketId))
      return msg?.actor ?? { kind: "user", userId: uid, deviceId: "daemon-recovery" }
    })
  }
  async close() {
    this.#stop.abort()
    this.#deps.agents.setTransitionGuards?.(undefined)
    this.#unregisterDrainProbe?.()
    this.#unregisterDrainProbe = undefined
    await this.#automation.close()
    for (const timer of this.#stopTimers.values()) clearTimeout(timer)
    this.#stopTimers.clear()
    this.#unsubscribe?.(); this.#unsubscribePreview?.(); this.#feedback.close(); this.#attribution.clear()
    while (this.#live.size) await Promise.allSettled([...this.#live])
  }

  handle(method: "_deskfleet/super-agent/summary", value: unknown, actor: AgentActor): Promise<SuperMachineSummary>
  handle(method: "_deskfleet/super-agent/markRead", value: unknown, actor: AgentActor): Promise<SuperWorkspaceSummary>
  handle(method: "_deskfleet/super-agent/history", value: unknown, actor: AgentActor): Promise<SuperHistory>
  handle(method: "_deskfleet/super-agent/followUpAuth", value: unknown, actor: AgentActor): Promise<FollowUpAuthReceipt>
  handle(method: "_deskfleet/super-agent/followUpSources", value: unknown, actor: AgentActor): Promise<FollowUpSourcesResponse>
  handle(method: "_deskfleet/super-agent/followUpUpdateSource", value: unknown, actor: AgentActor): Promise<FollowUpSourceRecord>
  handle(method: "_deskfleet/super-agent/followUpRuns", value: unknown, actor: AgentActor): Promise<FollowUpRunsPage>
  handle(method: "_deskfleet/super-agent/feedbackProcess", value: unknown, actor: AgentActor): Promise<SuperFeedbackProcessResult>
  handle(method: "_deskfleet/super-agent/automationDrain", value: unknown, actor: AgentActor): Promise<AutomationDrainStatus>
  handle(method: string, value: unknown, actor: AgentActor): Promise<SuperSnapshot>
  async handle(method: string, value: unknown, actor: AgentActor): Promise<SuperSnapshot | SuperMachineSummary | SuperWorkspaceSummary | SuperHistory | FollowUpAuthReceipt | FollowUpSourcesResponse | FollowUpSourceRecord | FollowUpRunsPage | SuperFeedbackProcessResult | AutomationDrainStatus> {
    if (this.#stop.signal.aborted) throw new Error("Workspace agent is stopping")
    if (actor.kind !== "user" || !actor.userId || !actor.deviceId) throw new Error("A verified user and device are required")
    if (method === "_deskfleet/super-agent/summary") {
      return this.#summary(actor.userId)
    }
    if (method === "_deskfleet/super-agent/markRead") {
      const parsed = parseSuperMarkRead(value)
      if (parsed.workspaceId !== null) knownWorkspace(await this.#deps.workspaces(actor.userId), parsed.workspaceId)
      const uid = actor.userId
      const changed = await this.#transaction(uid, state => {
        const room = roomFor(state, parsed.workspaceId, this.#defaultExecutorProvider(uid))
        const archivedView = roomWithArchives(room, this.#workerSessions)
        const pub = publicRoom(archivedView, undefined, "", state.intents, undefined, this.#stopUnconfirmedMs())
        const markers = extractSaVisibleMarkers(pub.messages, pub.tickets, pub.messageTicketLinks)
        const newlyReadKeys = parsed.markerKeys?.length
          ? parsed.markerKeys
          : [
              ...markers
                .filter(marker => (parsed.order !== undefined && marker.order <= parsed.order) || (parsed.key !== undefined && marker.key === parsed.key))
                .map(marker => marker.key),
              ...(parsed.key ? [parsed.key] : []),
            ]
        const applied = applySaReadMarkers(markers, room, newlyReadKeys, parsed.errorKeys ?? [])
        room.readFloorOrder = applied.readFloorOrder
        room.readMarkerKeys = applied.readMarkerKeys
        if (!parsed.markerKeys?.length && parsed.key !== undefined && parsed.order !== undefined && parsed.messageId !== undefined) {
          room.lastRead = mergeSaMarkerRef(applied.lastRead, {
            key: parsed.key,
            order: parsed.order,
            messageId: parsed.messageId,
          })
        } else if (applied.lastRead) {
          room.lastRead = applied.lastRead
        } else {
          delete room.lastRead
        }
        if (applied.readErrorKeys?.length) {
          room.readErrorKeys = applied.readErrorKeys
        }
        return applied.changed
      })
      if (changed) {
        this.#feedback.notifySnapshotDirty(uid, parsed.workspaceId)
      }
      return this.#workspaceSummary(uid, parsed.workspaceId, this.#deps.store.get(uid))
    }
    if (method === "_deskfleet/super-agent/history") {
      const reqObj = object(value)
      const result = await organizeHistory(this.#deps, reqObj.assign === undefined ? actor : await this.#deps.authorize(actor), value)
      if (reqObj.assign !== undefined && this.#deps.followUp?.isTakeoverActive(actor.userId)) {
        const assignObj = object(reqObj.assign)
        if (typeof assignObj.workspaceId === "string" && assignObj.workspaceId) {
          await this.#deps.followUp.syncWorkspaceTakeover(actor.userId, assignObj.workspaceId)
        }
      }
      return result
    }
    if (method === "_deskfleet/super-agent/followUpAuth") {
      if (!this.#deps.followUp) throw new Error("Proactive follow-up is unavailable on this host")
      return this.#deps.followUp.handleAuth(parseFollowUpAuthMutation(value), actor)
    }
    if (method === "_deskfleet/super-agent/followUpSources") {
      if (!this.#deps.followUp) throw new Error("Proactive follow-up is unavailable on this host")
      const arg = object(value)
      const wid = arg.workspaceId === null || arg.workspaceId === undefined ? null : identifier(arg.workspaceId)
      if (wid !== null) knownWorkspace(await this.#deps.workspaces(actor.userId), wid)
      return this.#deps.followUp.listSources(actor.userId, wid, actor)
    }
    if (method === "_deskfleet/super-agent/followUpUpdateSource") {
      if (!this.#deps.followUp) throw new Error("Proactive follow-up is unavailable on this host")
      return this.#deps.followUp.updateSource(parseFollowUpSourceUpdate(value), actor)
    }
    if (method === "_deskfleet/super-agent/followUpRuns") {
      if (!this.#deps.followUp) throw new Error("Proactive follow-up is unavailable on this host")
      const arg = object(value)
      const wid = arg.workspaceId === undefined || arg.workspaceId === null ? undefined : identifier(arg.workspaceId)
      if (wid !== undefined) knownWorkspace(await this.#deps.workspaces(actor.userId), wid)
      const sourceKind = arg.sourceKind === undefined ? undefined : (arg.sourceKind === "schedule" || arg.sourceKind === "session" ? arg.sourceKind as FollowUpSourceKind : (() => { throw new Error("Invalid source kind") })())
      const sourceId = arg.sourceId === undefined ? undefined : identifier(arg.sourceId)
      const rawCursor = arg.cursor === undefined ? undefined : object(arg.cursor)
      const cursor = rawCursor ? { createdAt: identifier(rawCursor.createdAt), id: identifier(rawCursor.id) } : undefined
      const limit = arg.limit === undefined ? undefined : Number(arg.limit)
      if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1 || limit > 200)) throw new Error("Invalid run page limit")
      return this.#deps.followUp.listRuns({ userId: actor.userId, workspaceId: wid, sourceKind, sourceId, cursor, limit })
    }
    if (method === "_deskfleet/super-agent/automationDrain") {
      const req = object(value)
      const action = req.action
      if (action === "enter") {
        this.#drain.enter(typeof req.reason === "string" && req.reason.trim() ? req.reason.trim() : undefined)
        return this.#drain.status()
      }
      if (action === "resume") {
        this.#drain.resume()
        return this.#drain.status()
      }
      if (action === "wait") {
        const timeoutMs = typeof req.timeoutMs === "number" && Number.isFinite(req.timeoutMs) && req.timeoutMs > 0 ? req.timeoutMs : 60_000
        return (await this.#drain.waitForIdle({ timeoutMs })).status
      }
      if (action === "status") {
        return this.#drain.status()
      }
      throw new Error("Invalid automation drain action")
    }
    if (method === "_deskfleet/super-agent/feedbackProcess") {
      if (!this.feedbackEnabled) throw new Error("Reply feedback is unavailable on this host")
      const parsed = parseSuperFeedbackProcess(value)
      if (parsed.workspaceId !== null) knownWorkspace(await this.#deps.workspaces(actor.userId), parsed.workspaceId)
      const room = this.#room(actor.userId, parsed.workspaceId)
      const source = room.messages.find(item => item.id === parsed.sourceMessageId && item.role === "user")
      if (!source) throw new Error("Unknown workspace request")
      const workers = await projectWorkers(this.#deps, actor.userId)
      const liveActivities = this.#feedback.liveActivityForRequest(actor.userId, parsed.workspaceId, parsed.sourceMessageId, source.revision ?? 0)
      const intents = this.#deps.store.get(actor.userId)?.intents.filter(i => i.roomId === parsed.workspaceId && i.messageId === parsed.sourceMessageId && i.phase !== "withdrawn" && i.operation !== "stop") ?? []
      return reconstructRequestProcess({ room, sourceMessageId: parsed.sourceMessageId, workers, liveActivities, intents, afterSeq: parsed.afterSeq, limit: parsed.limit })
    }
    const uid = actor.userId
    const arg = object(value)
    const workspaceId = arg.workspaceId === null ? null : identifier(arg.workspaceId)
    if (workspaceId !== null) knownWorkspace(await this.#deps.workspaces(uid), workspaceId)
    if (method === "_deskfleet/super-agent/automationConfigure") {
      const choice = arg.choice
      if (choice !== "use_defaults" && choice !== "customize" && choice !== "defer") {
        throw new Error("Invalid automation onboarding choice")
      }
      const overrides = arg.overrides && typeof arg.overrides === "object" && !Array.isArray(arg.overrides)
        ? arg.overrides as AutomationRunOverrides
        : {}
      await this.#automation.configureWorkspace(uid, workspaceId, choice as AutomationOnboardingChoice, overrides)
      return this.#snapshot(uid, workspaceId)
    }
    if (method === "_deskfleet/super-agent/automationRun") {
      const ticketId = identifier(arg.ticketId)
      const mergeTicketIds = Array.isArray(arg.mergeTicketIds) ? arg.mergeTicketIds.map(id => identifier(id)) : undefined
      const requirements = typeof arg.requirements === "string" ? arg.requirements : undefined
      const acceptanceCriteria = Array.isArray(arg.acceptanceCriteria) ? arg.acceptanceCriteria.filter((c): c is string => typeof c === "string") : undefined
      const overrides = arg.overrides && typeof arg.overrides === "object" && !Array.isArray(arg.overrides)
        ? arg.overrides as AutomationRunOverrides
        : undefined
      const ticketAuth = arg.ticketAuth && typeof arg.ticketAuth === "object" && !Array.isArray(arg.ticketAuth)
        ? arg.ticketAuth as Record<string, unknown>
        : undefined
      await this.#automation.triggerDelivery({
        uid, workspaceId, ticketId, mergeTicketIds, requirements, acceptanceCriteria, overrides, ticketAuth, actor,
        explicitHandback: arg.explicitHandback === true,
      })
      return this.#snapshot(uid, workspaceId)
    }
    if (method === "_deskfleet/super-agent/automationResume") {
      const runId = arg.runId === undefined ? undefined : identifier(arg.runId)
      const ticketId = arg.ticketId === undefined ? undefined : identifier(arg.ticketId)
      await this.#automation.resumeDelivery({ uid, workspaceId, runId, ticketId, actor })
      return this.#snapshot(uid, workspaceId)
    }
    if (method === "_deskfleet/super-agent/snapshot") {
      if (workspaceId !== null && this.#deps.followUp?.isTakeoverActive(uid)) {
        await this.#deps.followUp.syncWorkspaceTakeover(uid, workspaceId)
      }
      const snapshot = await this.#snapshot(uid, workspaceId)
      if (arg.attachment !== undefined) {
        const { messageId, index } = object(arg.attachment)
        const id = identifier(messageId)
        const message = this.#room(uid, workspaceId).messages.find(item => item.role === "user" && item.id === id)
        if (!this.#deps.attachments || typeof index !== "number" || !Number.isSafeInteger(index) || index < 0 ||
          !message?.attachments?.[index] || !message.attachmentKeys?.length) throw new Error("Attachment unavailable in this conversation")
        snapshot.attachmentPreview = { messageId: id, index, content: await this.#deps.attachments.preview(uid, message.attachmentKeys, index) }
      }
      for (const ticket of snapshot.tickets) {
        if (ticket.sessionId && ticket.workerContext && this.#failedReplays.has(JSON.stringify([uid, ticket.sessionId]))) this.#replay(uid, ticket.sessionId)
      }
      return snapshot
    }
    if (method === "_deskfleet/super-agent/settings") {
      const provider = arg.provider === undefined ? undefined : identifier(arg.provider)
      const coordinator = arg.coordinator === undefined ? undefined : identifier(arg.coordinator)
      const selection = arg.workerSelection === undefined ? undefined : object(arg.workerSelection)
      const selected = selection && {
        provider: identifier(selection.provider),
        model: selection.model === undefined ? undefined : identifier(selection.model),
        reasoningEffort: selection.reasoningEffort === undefined ? undefined : identifier(selection.reasoningEffort),
      }
      const autoApprove = arg.workerAutoApprove
      if (autoApprove !== undefined && typeof autoApprove !== "boolean") throw new Error("Invalid Worker auto-approval setting")
      const rawMode = arg.workerMode === undefined ? undefined : object(arg.workerMode)
      const workerMode = rawMode && { provider: identifier(rawMode.provider), mode: rawMode.mode === null ? null : identifier(rawMode.mode) }
      if (workerMode || autoApprove !== undefined) {
        const authority = await this.#deps.authorize(actor)
        if (workerMode?.mode) {
          const room = this.#room(uid, workspaceId)
          if (workerMode.provider !== (provider ?? this.#defaultProvider(uid, room))) throw new Error("The default worker has changed")
          const choices = selected ?? (room.provider === workerMode.provider ? room.workerSelection : undefined)
          const config = await this.#deps.agents.handle("_deskfleet/agent/configuration", {
            provider: workerMode.provider, workspaceId: workspaceId ?? undefined, model: choices?.model,
            reasoningEffort: choices?.reasoningEffort, cache: true, includeMatrix: false,
          }, authority) as AgentConfiguration | null
          if (config?.provider.id !== workerMode.provider || !config.modes?.options.some(choice => choice.id === workerMode.mode)) throw new Error("The execution Agent does not offer this mode")
        }
      }
      const front = arg.coordinatorSelection === undefined ? undefined : object(arg.coordinatorSelection)
      const frontSelection = front && {
        model: front.model === undefined ? undefined : identifier(front.model),
        reasoningEffort: front.reasoningEffort === undefined ? undefined : identifier(front.reasoningEffort),
      }
      if (front && frontSelection) {
        const id = identifier(front.provider)
        if (!this.#deps.providers().some(entry => entry.id === id)) throw new Error("Unknown coordinator provider for this machine")
        validateCoordinatorProfile(frontSelection, await this.#deps.coordinatorOptions(id, frontSelection.model))
      }
      if (provider === undefined && coordinator === undefined && !selected && !front && !workerMode && autoApprove === undefined) throw new Error("Select a coordinator or worker provider")
      await this.#transaction(uid, state => {
        if (coordinator) {
          if (!this.#deps.providers().some(entry => entry.id === coordinator)) throw new Error("Unknown coordinator provider for this machine")
          state.coordinatorProviderId = coordinator
          state.coordinatorExplicit = true
        }
        if (provider && !this.#deps.providers().some(entry => entry.id === provider)) throw new Error("Unknown worker provider")
        if (front && frontSelection) {
          const current = this.#coordinator(uid, state)?.id
          if (!current || front.provider !== current) throw new Error("The coordinator has changed")
          state.coordinatorProviderId = current
          state.coordinatorExplicit = true
          state.coordinatorOverrides ??= {}
          state.coordinatorOverrides[current] = frontSelection
        }
        if (!provider && !selected && !workerMode && autoApprove === undefined) return
        const room = roomFor(state, workspaceId, this.#defaultExecutorProvider(uid))
        const previousEffectiveProvider = this.#defaultProvider(uid, room)
        if (provider) {
          room.provider = provider
          room.explicitProvider = true
          if (previousEffectiveProvider !== provider) {
            delete room.workerSelection
            delete room.explicitWorkerSelection
            delete room.explicitWorkerMode
          }
        }
        if (selected) {
          if (selected.provider !== this.#defaultProvider(uid, room)) throw new Error("The default worker has changed")
          room.provider = selected.provider
          room.explicitProvider = true
          room.explicitWorkerSelection = true
          room.workerSelection = { ...room.workerSelection, model: selected.model, reasoningEffort: selected.reasoningEffort }
        }
        if (workerMode) {
          if (workerMode.provider !== this.#defaultProvider(uid, room)) throw new Error("The default worker has changed")
          room.provider = workerMode.provider
          room.explicitProvider = true
          room.explicitWorkerMode = true
          room.workerSelection ??= {}
          if (workerMode.mode === null) delete room.workerSelection.mode
          else room.workerSelection.mode = workerMode.mode
        }
        if (autoApprove !== undefined) room.workerAutoApprove = autoApprove
      })
      this.#feedback.notifySnapshotDirty(uid, workspaceId)
    } else if (method === "_deskfleet/super-agent/archiveTicket") {
      assertHumanBoardActor(actor)
      const ticketId = identifier(arg.ticketId)
      const sessionId = arg.sessionId === null ? undefined : identifier(arg.sessionId)
      const operationId = identifier(arg.operationId)
      const archived = arg.archived
      if (typeof archived !== "boolean") throw new Error("Choose whether to archive or restore the ticket")
      if (arg.expectedVersion !== undefined && (typeof arg.expectedVersion !== "number" || !Number.isSafeInteger(arg.expectedVersion) || arg.expectedVersion < 1)) {
        throw new Error("Invalid expectedVersion")
      }
      const expectedVersion = arg.expectedVersion as number | undefined
      const authority = await this.#deps.authorize(actor)
      const verifyTarget = (room: SuperRoom) => {
        const ticket = requireWorkspaceTicket(room, ticketId)
        if (ticket.sessionId !== sessionId) throw new Error("The ticket's Worker has changed. Reopen the ticket and try again.")
        return ticket
      }
      if (sessionId) {
        const preState = this.#deps.store.get(uid)
        const preRoom = this.#room(uid, workspaceId)
        const ticket = verifyTarget(preRoom)
        const workers = await projectWorkers(this.#deps, uid)
        const workerSnapshot = await workers.journal.read(sessionId)
        const { session } = workerSnapshot
        if (session.workspaceId !== ticket.executionWorkspaceId) throw new Error("Worker is outside the ticket workspace")
        const wasArchived = session.archiveState === "archived"
        let archivedFrom = ticket.archivedFrom
        let restoreTo: "backlog" | "completed" | "paused" | undefined
        if (archived) {
          if (this.progressBoardEnabled) {
            const check = assertCanArchiveTicket({
              actor, room: preRoom, ticket, intents: preState?.intents ?? [], workerSnapshot, expectedVersion, operationId,
            })
            if (check.alreadyArchived) return this.#snapshot(uid, workspaceId)
            archivedFrom = check.archivedFrom
          } else {
            if (wasArchived) {
              if (ticket.lastArchiveOperationId !== operationId) assertTicketVersion(ticket, expectedVersion)
              return this.#snapshot(uid, workspaceId)
            }
            assertTicketVersion(ticket, expectedVersion)
          }
        } else {
          const check = assertCanRestoreTicket({
            actor, ticket, expectedVersion, operationId, currentlyArchived: wasArchived || Boolean(ticket.archiveState),
          })
          if (check.alreadyActive) return this.#snapshot(uid, workspaceId)
          restoreTo = check.restoreTo
        }
        const rpcKey = `${sessionId}:${archived ? "archive" : "restore"}`
        this.#rpcSessionArchives.add(rpcKey)
        try {
          await workers.handle(archived ? "_deskfleet/session/archive" : "_deskfleet/session/restore", { sessionId, operationId }, authority)
        } finally {
          this.#rpcSessionArchives.delete(rpcKey)
        }
        const refreshed = await workers.journal.read(sessionId).catch(() => undefined)
        if (refreshed) this.#workerSessions.set(sessionId, refreshed.session)
        const transitionAt = refreshed?.session.updatedAt ?? new Date().toISOString()
        await this.#transaction(uid, state => {
          const room = roomFor(state, workspaceId)
          const liveTicket = room.tickets.find(item => item.id === ticketId)
          if (!liveTicket) return
          liveTicket.lastArchiveOperationId = operationId
          if (archived) {
            liveTicket.archivedFrom = archivedFrom ?? liveTicket.archivedFrom ?? inferLegacyArchiveSource(liveTicket)
            liveTicket.archivedAt = wasArchived ? (liveTicket.archivedAt ?? session.updatedAt ?? transitionAt) : transitionAt
            bumpTicketVersion(liveTicket, liveTicket.archivedAt)
            leaveArchivedTicket(state, room, ticketId)
            releaseTicketAccentOccupancy(room, liveTicket)
          } else {
            if (this.progressBoardEnabled) {
              applyRestoredTicketState(liveTicket, restoreTo ?? liveTicket.archivedFrom ?? inferLegacyArchiveSource(liveTicket), transitionAt)
            } else {
              delete liveTicket.archiveState
              delete liveTicket.archivedAt
              bumpTicketVersion(liveTicket, transitionAt)
            }
            restoreTicketAccentOccupancy(room, liveTicket)
          }
        })
      } else {
        const stopped = await this.#transaction(uid, state => {
          const room = roomFor(state, workspaceId)
          const ticket = verifyTarget(room)
          const now = new Date().toISOString()
          if (archived) {
            const stops = ticket.objective && ticket.objective.state !== "accepted" && !ticket.archiveState
              ? requestWorkspaceStop(state, { workspaceId, messageId: ticket.objective.sourceMessageId,
                revision: room.messages.find(m => m.id === ticket.objective!.sourceMessageId)?.revision ?? 0, ticketId }, authority).intents : []
            if (this.progressBoardEnabled) {
              const check = assertCanArchiveTicket({
                actor, room, ticket, intents: state.intents, expectedVersion, operationId,
              })
              if (check.alreadyArchived) return undefined
              ticket.archivedFrom = check.archivedFrom
            } else {
              if (ticket.archiveState === "archived") {
                if (ticket.lastArchiveOperationId !== operationId) assertTicketVersion(ticket, expectedVersion)
                return undefined
              }
              assertTicketVersion(ticket, expectedVersion)
              ticket.archivedFrom = ticket.archivedFrom ?? inferLegacyArchiveSource(ticket)
            }
            if (state.intents.some(intent => intent.ticketId === ticketId && ["planned", "working", "uncertain"].includes(intent.phase))) {
              throw new Error("Worker assignment is still pending. Stop the request or wait for its outcome before archiving.")
            }
            ticket.lastArchiveOperationId = operationId
            ticket.archiveState = "archived"
            ticket.archivedAt = now
            bumpTicketVersion(ticket, ticket.archivedAt)
            leaveArchivedTicket(state, room, ticketId)
            releaseTicketAccentOccupancy(room, ticket)
            return stops
          } else {
            const check = assertCanRestoreTicket({
              actor, ticket, expectedVersion, operationId, currentlyArchived: Boolean(ticket.archiveState),
            })
            if (check.alreadyActive) return undefined
            ticket.lastArchiveOperationId = operationId
            if (this.progressBoardEnabled) {
              applyRestoredTicketState(ticket, check.restoreTo, now)
            } else {
              delete ticket.archiveState
              delete ticket.archivedAt
              bumpTicketVersion(ticket, now)
            }
            restoreTicketAccentOccupancy(room, ticket)
            return []
          }
        })
        if (!stopped) return this.#snapshot(uid, workspaceId)
        for (const intent of stopped) this.#scheduleStop(uid, intent)
      }
      this.#feedback.notifySnapshotDirty(uid, workspaceId)
    } else if (method === "_deskfleet/super-agent/archiveFollowUpRun") {
      if (!this.#deps.followUp?.archiveRun) throw new Error("Proactive follow-up is unavailable on this host")
      if (workspaceId === null) throw new Error("Workspace is required for follow-up runs")
      const runRecordId = identifier(arg.runRecordId)
      const archived = arg.archived
      if (typeof archived !== "boolean") throw new Error("Choose whether to archive or restore the run record")
      await this.#deps.followUp.archiveRun({ workspaceId, runRecordId, archived }, actor)
      this.#feedback.notifySnapshotDirty(uid, workspaceId)
    } else if (method === "_deskfleet/super-agent/send") {
      if (arg.retry !== undefined && typeof arg.retry !== "boolean") throw new Error("Invalid retry option")
      const rawBlocks = superAttachments(arg.attachments)
      const reusedAttachments = parseSuperReusedAttachments(arg.reusedAttachments)
      const reEditOf = arg.reEditOf === undefined ? undefined : identifier(arg.reEditOf)
      const messageId = identifier(arg.messageId)
      if (reEditOf === messageId) throw new Error("Cannot re-edit the same message")
      const store = this.#deps.attachments
      const trustedPaths = new Set<string>()
      const reusedBlocks: SuperAttachment[] = []
      if (reusedAttachments?.length) {
        if (!store) throw new Error("This machine does not support workspace attachments")
        const existingRoom = this.#deps.store.get(uid)?.rooms.find(r => r.workspaceId === workspaceId)
        for (const ref of reusedAttachments) {
          const sourceMsg = existingRoom?.messages.find(item => item.role === "user" && item.id === ref.messageId)
          if (!sourceMsg?.attachments?.[ref.index] || !sourceMsg.attachmentKeys?.length) {
            throw new Error("Attachment unavailable in this conversation")
          }
          const resolved = await store.resolveReused(uid, sourceMsg.attachmentKeys, ref.index)
          reusedBlocks.push(resolved.block)
          if (resolved.trustedPath) trustedPaths.add(resolved.trustedPath)
        }
      }
      const blocks: SuperAttachment[] = [...reusedBlocks, ...rawBlocks]
      if (blocks.length) assertAttachmentBudget(blocks)
      const attributionTicketId = parseSuperSendAttribution(arg.attributionTicketId)
      const request: SuperSend = {
        workspaceId, messageId,
        text: arg.text === "" && (blocks.length || arg.retry) ? "" : text(arg.text),
        replyTo: arg.replyTo === undefined ? undefined : identifier(arg.replyTo),
        quotedTicketId: arg.quotedTicketId === undefined ? undefined : identifier(arg.quotedTicketId),
        ...(attributionTicketId !== undefined ? { attributionTicketId } : {}),
        ...(reEditOf && { reEditOf }),
        command: commandTarget(arg.command),
        timeZone: validTimeZone(arg.timeZone),
      }
      request.mentions = workspaceMentions(request.text, arg.mentions)
      const hasSkills = selectedSkills(request.mentions).length > 0
      if (hasSkills && !request.command) throw new Error("Select a Worker provider for this skill.")
      if (request.command && !superWorkerCommandName(request.text) && !hasSkills) throw new Error("Enter a worker slash command or select a skill.")
      if (hasSkills) composerSkillText(request.text, request.mentions!, request.command!.provider)
      const key = blocks.length && store ? store.key(request.messageId, blocks) : undefined
      if (blocks.length) {
        if (!store || !key) throw new Error("This machine does not support workspace attachments")
        const existing = this.#deps.store.get(uid)
        const room = existing?.rooms.find(r => r.workspaceId === workspaceId)
        if (existing?.rooms.some(r => r !== room && r.messages.some(m => m.id === request.messageId))) throw new Error("Message ID already used in a different workspace")
        if (request.replyTo && !room?.messages.some(m => m.id === request.replyTo) && !room?.feedbackItems?.some(f => f.itemId === request.replyTo)) throw new Error("Quoted message is outside this workspace conversation")
        const accepted = room?.messages.find(m => m.id === request.messageId)
        if (arg.retry && !accepted) throw new Error("Unknown message to retry")
        if (accepted && (accepted.attachmentKeys?.[0] !== key || accepted.text !== request.text || accepted.replyTo !== request.replyTo || accepted.quotedTicketId !== request.quotedTicketId || accepted.reEditOf !== request.reEditOf || ((!arg.retry || arg.attributionTicketId !== undefined) && accepted.sendAttribution !== request.attributionTicketId))) throw new Error("Message ID already used for a different request")
        if (!accepted && typeof request.attributionTicketId === "string") {
          if (!room?.tickets.some(ticket => ticket.id === request.attributionTicketId)) throw new Error("Unknown ticket in this workspace")
          this.#checkTicketTarget(room, request.attributionTicketId)
        }
        if (!accepted && request.reEditOf) {
          if (!room || !this.#isConfirmedStoppedTurn(room, existing?.intents ?? [], request.reEditOf)) {
            throw new Error("Only a confirmed stopped request can be re-edited")
          }
        }
        await this.#deps.authorize(actor)
        const roots = workspaceId === null ? [] : knownWorkspace(await this.#deps.workspaces(uid), workspaceId).roots
        await store.save(uid, key, blocks, roots, trustedPaths)
      }
      let reconciledAlreadySent = false
      const retryInspections = new Map<string, DispatchRetryInspection>()
      if (arg.retry === true) {
        const beforeState = this.#deps.store.get(uid)
        const beforeRoom = beforeState?.rooms.find(r => r.workspaceId === workspaceId)
        const beforePrior = beforeRoom?.messages.find(m => m.id === request.messageId && m.role === "user")
        if (beforePrior && beforeState) {
          const uncertainIntents = beforeState.intents.filter(intent =>
            intent.roomId === workspaceId && intent.messageId === beforePrior.id && intent.phase === "uncertain")
          for (const uncertainIntent of uncertainIntents) {
            await this.#reconcile(uid, uncertainIntent)
          }
          const afterState = this.#deps.store.get(uid)
          const afterRoom = afterState?.rooms.find(r => r.workspaceId === workspaceId)
          const afterPrior = afterRoom?.messages.find(m => m.id === request.messageId && m.role === "user")
          const stillUncertain = afterState?.intents.find(intent =>
            intent.roomId === workspaceId && intent.messageId === beforePrior.id && intent.phase === "uncertain")
          if (stillUncertain) {
            throw new Error("Delivery status is still unconfirmed. Inspect the worker session before retrying.")
          }
          if (uncertainIntents.length && afterPrior?.state === "assigned") {
            reconciledAlreadySent = true
          }
          if (afterRoom && afterPrior?.state === "failed" && afterState) {
            const candidates = dispatchRecovery(afterRoom, afterState.intents).get(afterPrior.id)
            if (candidates?.length) {
              const workers = await projectWorkers(this.#deps, uid)
              for (const candidate of candidates) {
                if (missingWorkerDispatch(candidate)) continue
                try {
                  retryInspections.set(candidate.id, await inspectDispatchRetryOutcome(workers, candidate, uid))
                } catch {
                  retryInspections.set(candidate.id, { outcome: "unconfirmed", error: "Delivery status is still unconfirmed. Inspect the worker session before retrying." })
                }
              }
            }
          }
        }
      }
      let unconfirmedRetryError: string | undefined
      const deliveredRetrySessions: string[] = []
      const accepted = await this.#transaction(uid, state => {
        const room = roomFor(state, workspaceId, this.#defaultExecutorProvider(uid))
        const prior = room.messages.find(message => message.id === request.messageId)
        if (prior) {
          if (prior.role !== "user" || prior.text !== request.text || prior.replyTo !== request.replyTo ||
            prior.quotedTicketId !== request.quotedTicketId ||
            prior.reEditOf !== request.reEditOf ||
            ((!arg.retry || arg.attributionTicketId !== undefined) && prior.sendAttribution !== request.attributionTicketId) ||
            ((!arg.retry || request.command) && !sameCommandTarget(prior.command, request.command)) ||
            ((!arg.retry || arg.mentions !== undefined) && !isDeepStrictEqual(prior.mentions, request.mentions)) ||
            ((!arg.retry || key !== undefined) && prior.attachmentKeys?.[0] !== key)) throw new Error("Message ID already used for a different request")
          if (arg.retry === true) {
            if (reconciledAlreadySent && prior.state === "assigned") return false
            this.#checkMessageTicketTargets(room, prior)
            const recovery = prior.state === "failed" ? dispatchRecovery(room, state.intents).get(prior.id) : undefined
            if (recovery) {
              const configured = this.#deps.providers()
              const toSchedule: DispatchIntent[] = []
              for (const intent of recovery) {
                const ticket = room.tickets.find(item => item.id === intent.ticketId)!
                if (hasBlockingPause(classifyTicketWithIntents(ticket, state.intents))) {
                  throw new BoardPolicyError("invalid_state", "Wait for pause confirmation to settle before retrying dispatch.")
                }
                const inspection = retryInspections.get(intent.id)
                if (inspection?.rotateCreateId && intent.sessionId) {
                  const deadSessionId = intent.sessionId
                  intent.sessionId = undefined
                  intent.workspaceId = undefined
                  if (ticket.sessionId === deadSessionId) {
                    ticket.previousSessionIds ??= []
                    if (!ticket.previousSessionIds.includes(deadSessionId)) ticket.previousSessionIds.push(deadSessionId)
                    delete ticket.sessionId
                    delete ticket.executionWorkspaceId
                  }
                }
                if (inspection?.session && !intent.sessionId) {
                  if (!this.#workerSessions.has(inspection.session.id)) this.#workerSessions.set(inspection.session.id, inspection.session)
                  bindWorker(room, ticket, inspection.session, { allowReplace: Boolean(intent.resumingFromPaused || intent.replaceSession), resetEventSeq: true })
                  intent.sessionId = inspection.session.id
                  intent.workspaceId = inspection.session.workspaceId
                  ticket.executionWorkspaceId = inspection.session.workspaceId
                }
                if (inspection?.outcome === "delivered") {
                  intent.phase = "sent"
                  intent.inputId = inspection.inputId
                  intent.error = undefined
                  rewindTicketSeqForRecoveredDelivery(room, ticket, inspection.snapshot, inspection.inputId)
                  ticket.stage = "in_progress"
                  const isRunning = Boolean(inspection.snapshot?.turns.some(activeTurn))
                  ticket.executionState = isRunning ? "running" : "pending_dispatch"
                  ticket.status = isRunning ? "working" : "queued"
                  delete ticket.dispatchError
                  if (intent.resumingFromPaused) delete ticket.pauseState
                  bumpTicketVersion(ticket)
                  if (intent.sessionId) deliveredRetrySessions.push(intent.sessionId)
                  recoverObjectiveDispatch(room, ticket, intent)
                  continue
                }
                if (inspection?.outcome === "unconfirmed") {
                  intent.phase = "uncertain"
                  intent.error = inspection.error || "Delivery status is still unconfirmed. Inspect the worker session before retrying."
                  unconfirmedRetryError = intent.error
                  continue
                }
                const readOnly = intent.readOnly === true || ticket.readOnly === true
                let provider = intent.provider
                if (intent.sessionId) {
                  provider = ticket.provider || intent.provider
                } else if (missingWorkerDispatch(intent) || !configured.some(p => p.id === provider)) {
                  provider = prior.command?.provider ?? this.#defaultProvider(uid, room)
                  if (!configured.some(p => p.id === provider)) throw new Error(missingWorkerProvider)
                }
                ticket.provider = provider
                if (!intent.resumingFromPaused) {
                  ticket.stage = "in_progress"
                  ticket.executionState = "pending_dispatch"
                  ticket.status = "queued"
                }
                delete ticket.dispatchError
                if (ticket.summary === intent.error) ticket.summary = ""
                bumpTicketVersion(ticket)
                intent.workerSelection = !intent.sessionId ? effectiveWorkerSelection(room, provider, readOnly) : undefined
                if (!intent.sessionId && !readOnly && provider === room.provider && room.explicitWorkerMode === true && room.workerSelection?.mode === undefined) {
                  intent.explicitWorkerModeReset = true
                } else {
                  delete intent.explicitWorkerModeReset
                }
                if (readOnly) {
                  ticket.readOnly = true
                  intent.readOnly = true
                }
                if (inspection?.rotateCreateId && !intent.sessionId) intent.createId = randomUUID()
                if (inspection?.rotateSubmitId) intent.submitId = randomUUID()
                intent.provider = provider
                intent.actor = actor
                recoverObjectiveDispatch(room, ticket, intent)
                intent.phase = "planned"
                intent.error = undefined
                toSchedule.push(intent)
              }
              if (unconfirmedRetryError) {
                prior.state = "uncertain"
                prior.reason = unconfirmedRetryError
                prior.failureCode = undefined
                prior.retryable = undefined
                return false
              }
              prior.state = "assigned"
              prior.reason = undefined
              prior.failureCode = undefined
              prior.retryable = undefined
              return toSchedule
            }
            if (prior.state !== "failed" || !prior.retryable || state.intents.some(intent => intent.messageId === prior.id && intent.roomId === workspaceId)) {
              throw new Error("This message cannot be safely retried.")
            }
            prior.state = "routing"; prior.reason = undefined; prior.retryable = undefined
            prior.actor = actor; prior.revision = (prior.revision || 0) + 1
            return true
          }
          return false
        }
        if (arg.retry === true) throw new Error("Unknown message to retry")
        if (state.rooms.some(other => other !== room && other.messages.some(message => message.id === request.messageId))) {
          throw new Error("Message ID already used in a different workspace")
        }
        if (request.reEditOf && !this.#isConfirmedStoppedTurn(room, state.intents, request.reEditOf)) {
          throw new Error("Only a confirmed stopped request can be re-edited")
        }
        if (request.replyTo && !room.messages.some(message => message.id === request.replyTo) && !room.feedbackItems?.some(item => item.itemId === request.replyTo)) throw new Error("Quoted message is outside this workspace conversation")
        if (request.quotedTicketId && !room.tickets.some(ticket => ticket.id === request.quotedTicketId)) throw new Error("Quoted ticket is outside this workspace conversation")
        this.#checkMessageTicketTargets(room, request)
        if (typeof request.attributionTicketId === "string") {
          if (!room.tickets.some(ticket => ticket.id === request.attributionTicketId)) throw new Error("Unknown ticket in this workspace")
          this.#checkTicketTarget(room, request.attributionTicketId)
        }
        if (request.command) {
          const baseRoom = roomWithArchives(room, this.#workerSessions)
          const expected = superWorkerCommandTarget({ ...baseRoom, messageTicketLinks: resolveRoomMessageLinks(baseRoom), provider: this.#defaultProvider(uid, room), ...(room.feedbackItems?.length ? { feedback: { cursor: 0, previewGeneration: "", items: room.feedbackItems, processes: [] } } : {}) }, request.replyTo)
          // Session configuration can already reflect a provider change made in the
          // Worker itself. The live registration and catalog are checked before dispatch.
          if (expected.sessionId) expected.provider = request.command.provider
          if (!sameCommandTarget(request.command, expected)) throw new Error("The command target has changed. Select the worker command again.")
        }
        const style = !request.command ? adhdCommand(request.text) : undefined
        if (style) room.adhdEnabled = style.enabled
        const styleOnly = !!style && !style.task && !key && !request.mentions?.length
        if (this.#drain.draining && !styleOnly) {
          throw new Error("DeskFleet SA is draining active tasks for self-update; new tasks are temporarily paused.")
        }
        note(room, request.text, { id: request.messageId, role: "user", state: styleOnly ? "answered" : "routing", replyTo: request.replyTo, ...(request.quotedTicketId && { quotedTicketId: request.quotedTicketId }), ...(request.reEditOf && { reEditOf: request.reEditOf }), actor, revision: 0,
          ...(request.attributionTicketId !== undefined && { sendAttribution: request.attributionTicketId }),
          ...((style || room.adhdEnabled) && { adhdEnabled: !!room.adhdEnabled }),
          ...(request.timeZone && { clientTimeZone: request.timeZone }),
          ...(request.command && { command: request.command }), ...(request.mentions && { mentions: request.mentions }),
          ...(key ? { attachmentKeys: [key], attachments: blocks.map(attachmentInfo) } : {}) })
        if (request.attributionTicketId !== undefined) {
          setMessageTicketLinks(room, [request.messageId], request.attributionTicketId ? [request.attributionTicketId] : [])
          if (typeof request.attributionTicketId === "string") recordRoomRecentTicketAccent(room, request.attributionTicketId)
        }
        if (styleOnly) {
          const reply = note(room, style.enabled ? "ADHD mode is on for this conversation." : "ADHD mode is off.", {
            sourceMessageId: request.messageId, adhdModeNotice: style.enabled ? "enabled" : "disabled",
          })
          if (request.attributionTicketId !== undefined) {
            setMessageTicketLinks(room, [reply.id], request.attributionTicketId ? [request.attributionTicketId] : [])
          }
          bumpVisibleSeq(room, reply)
          return false
        }
        return true
      })
      this.#feedback.notifySnapshotDirty(uid, workspaceId, request.messageId)
      if (unconfirmedRetryError) throw new Error(unconfirmedRetryError)
      if (deliveredRetrySessions.length) {
        for (const sid of deliveredRetrySessions) {
          this.#watch(uid, sid)
          this.#replay(uid, sid)
        }
      }
      if (Array.isArray(accepted)) {
        for (const intent of accepted) {
          if (intent.sessionId) this.#watch(uid, intent.sessionId)
          this.#scheduleDispatch(uid, intent)
        }
      } else if (accepted) {
        const roomNow = this.#room(uid, workspaceId)
        const quotedTicketId = request.quotedTicketId ?? ticketOfQuote(roomNow, roomNow.messages.find(item => item.id === request.replyTo), request.replyTo) ?? roomNow.focusTicketId
        const autoHandled = !request.command
          ? await this.#automation.handleUserMessage({
              uid, workspaceId, messageId: request.messageId, text: request.text,
              replyTo: request.replyTo, actor, targetTicketId: quotedTicketId,
            })
          : { handled: false }
        if (autoHandled.handled) {
          await this.#transaction(uid, state => {
            const liveRoom = roomFor(state, workspaceId)
            const msg = liveRoom.messages.find(item => item.id === request.messageId)
            if (msg && msg.state === "routing") msg.state = "answered"
            if (msg?.sendAttribution !== undefined) {
              const directReplies = liveRoom.messages
                .filter(item => item.role === "assistant" && item.sourceMessageId === msg.id && !isFoldedOperationMessage(liveRoom, item))
                .map(item => ({ id: item.id, actionTicketId: item.ticketId }))
              applyTurnSendAttribution(liveRoom, msg, directReplies, [])
            }
          })
          this.#feedback.notifySnapshotDirty(uid, workspaceId, request.messageId)
        } else {
          if (autoHandled.armedDispatchBrief) {
            const parsedCmd = automationCommand(request.text)
            await this.#transaction(uid, state => {
              const liveRoom = roomFor(state, workspaceId)
              const msg = liveRoom.messages.find(item => item.id === request.messageId)
              if (msg) {
                msg.automationDispatchBrief = autoHandled.armedDispatchBrief
                if (autoHandled.taskText !== undefined) msg.automationTaskText = autoHandled.taskText
                if (parsedCmd?.overrides) msg.automationOverrides = parsedCmd.overrides
              }
            })
          }
          this.#scheduleRoute(uid, workspaceId, request.messageId)
        }
      }
    } else if (method === "_deskfleet/super-agent/stop") {
      if (typeof arg.revision !== "number" || !Number.isSafeInteger(arg.revision) || arg.revision < 0) throw new Error("Invalid request revision")
      if (arg.sharedTurns !== undefined && (!Array.isArray(arg.sharedTurns) || arg.sharedTurns.length > 6)) throw new Error("Invalid shared turn selection")
      const request = { workspaceId, messageId: identifier(arg.messageId), revision: arg.revision,
        ticketId: arg.ticketId === undefined ? undefined : identifier(arg.ticketId),
        sharedTurns: arg.sharedTurns?.map(value => { const turn = object(value); return { ticketId: identifier(turn.ticketId), turnId: identifier(turn.turnId) } }) }
      const authorized = await this.#deps.authorize(actor)
      const { routeId, intents } = await this.#transaction(uid, state => requestWorkspaceStop(state, request, authorized))
      if (routeId) this.#routes.get(JSON.stringify([uid, routeId]))?.controller.abort()
      this.#feedback.abortRequestPreviews(uid, workspaceId, request.messageId, request.revision, request.ticketId)
      this.#feedback.notifySnapshotDirty(uid, workspaceId, request.messageId)
      for (const intent of intents) {
        if (intent.stop?.state === "stopping") this.#scheduleStopTimeout(uid, intent)
        this.#scheduleStop(uid, intent)
      }
    } else if (method === "_deskfleet/super-agent/correct") {
      const messageId = identifier(arg.messageId), ticketId = identifier(arg.ticketId)
      await this.#correct(uid, workspaceId, messageId, ticketId, actor)
      this.#feedback.notifySnapshotDirty(uid, workspaceId, messageId)
      this.#scheduleRoute(uid, workspaceId, messageId)
    } else if (method === "_deskfleet/super-agent/linkMessage") {
      const parsed = parseSuperLinkMessage(value)
      if (parsed.workspaceId !== workspaceId) throw new Error("Workspace mismatch")
      await this.#transaction(uid, state => {
        const room = roomFor(state, workspaceId, this.#defaultExecutorProvider(uid))
        const targetMessage = room.messages.find(item => item.id === parsed.messageId)
        if (!targetMessage || isFoldedOperationMessage(room, targetMessage)) {
          throw new Error("Unknown message in this workspace")
        }
        const currentLinks = resolveRoomMessageLinks(room)[parsed.messageId] ?? []
        for (const tid of parsed.ticketIds) {
          const ticket = room.tickets.find(item => item.id === tid)
          if (!ticket) throw new Error("Unknown ticket in this workspace")
          if (!currentLinks.includes(tid)) this.#checkTicketTarget(room, tid)
        }
        const groupIds = expandEditableMessageGroup(room, parsed.messageId)
        setMessageTicketLinks(room, groupIds, parsed.ticketIds)
      })
      this.#feedback.notifySnapshotDirty(uid, workspaceId, parsed.messageId)
    } else if (method === "_deskfleet/super-agent/createTicket") {
      const parsed = parseSuperCreateTicket(value)
      if (parsed.workspaceId !== workspaceId) throw new Error("Workspace mismatch")
      await this.#transaction(uid, state => {
        const room = roomFor(state, workspaceId, this.#defaultExecutorProvider(uid))
        const targetMessage = room.messages.find(item => item.id === parsed.messageId)
        if (!targetMessage || isFoldedOperationMessage(room, targetMessage)) {
          throw new Error("Unknown message in this workspace")
        }
        const defaultScope = superTaskText(targetMessage).trim().slice(0, 600) || parsed.title
        const ticket: StoredSuperTicket = {
          id: randomUUID(),
          title: parsed.title,
          scope: parsed.scope ?? defaultScope,
          summary: "",
          provider: this.#defaultProvider(uid, room),
          stage: "backlog",
          executionState: "idle",
          round: 0,
          stateVersion: 1,
          sourceMessageId: parsed.messageId,
          updatedAt: new Date().toISOString(),
        }
        allocateTicketAccent(room, ticket, this.#workerSessions)
        room.tickets.push(ticket)
        recordRoomRecentTicketAccent(room, ticket.id)
        const groupIds = expandEditableMessageGroup(room, parsed.messageId)
        appendMessageTicketLinks(room, groupIds, ticket.id)
      })
      this.#feedback.notifySnapshotDirty(uid, workspaceId, parsed.messageId)
    } else if (method === "_deskfleet/super-agent/createBacklogTicket") {
      if (!this.progressBoardEnabled) throw new BoardPolicyError("forbidden", "Progress board is disabled on this host.")
      assertHumanBoardActor(actor)
      const parsed = parseSuperCreateBacklogTicket(value)
      if (parsed.workspaceId !== workspaceId) throw new Error("Workspace mismatch")
      await this.#transaction(uid, state => {
        const room = roomFor(state, workspaceId, this.#defaultExecutorProvider(uid))
        createBacklogTicketInRoom(room, parsed, this.#defaultProvider(uid, room), (r, t) => allocateTicketAccent(r, t, this.#workerSessions))
      })
      this.#feedback.notifySnapshotDirty(uid, workspaceId)
    } else if (method === "_deskfleet/super-agent/updateBacklogTicket") {
      if (!this.progressBoardEnabled) throw new BoardPolicyError("forbidden", "Progress board is disabled on this host.")
      assertHumanBoardActor(actor)
      const parsed = parseSuperUpdateBacklogTicket(value)
      if (parsed.workspaceId !== workspaceId) throw new Error("Workspace mismatch")
      await this.#transaction(uid, state => {
        const room = roomFor(state, workspaceId, this.#defaultExecutorProvider(uid))
        updateBacklogTicketInRoom(room, parsed, state.intents)
      })
      this.#feedback.notifySnapshotDirty(uid, workspaceId)
    } else if (method === "_deskfleet/super-agent/pauseTicket") {
      if (!this.progressBoardEnabled) throw new BoardPolicyError("forbidden", "Progress board is disabled on this host.")
      assertHumanBoardActor(actor)
      const parsed = parseSuperPauseTicket(value)
      if (parsed.workspaceId !== workspaceId) throw new Error("Workspace mismatch")
      const authorized = await this.#deps.authorize(actor)
      const pauseReq = await this.#transaction(uid, state => requestTicketPause(state, parsed, authorized))
      this.#feedback.notifySnapshotDirty(uid, workspaceId)
      if (!pauseReq.confirmedImmediately && !pauseReq.alreadyRequested) {
        this.#scheduleTicketPauseTimeout(uid, workspaceId, parsed.ticketId, parsed.operationId)
        this.#scheduleTicketPause(uid, workspaceId, parsed.ticketId, parsed.operationId, authorized)
      }
    } else if (method === "_deskfleet/super-agent/resumeTicket") {
      if (!this.progressBoardEnabled) throw new BoardPolicyError("forbidden", "Progress board is disabled on this host.")
      assertHumanBoardActor(actor)
      const parsed = parseSuperResumeTicket(value)
      if (parsed.workspaceId !== workspaceId) throw new Error("Workspace mismatch")
      const authorized = await this.#deps.authorize(actor)
      requireWorkerControlTicket(this.#room(uid, workspaceId), parsed.ticketId)
      const workers = await projectWorkers(this.#deps, uid)
      const existingState = this.#deps.store.get(uid)
      const duplicateIntent = existingState?.intents.find(intent =>
        intent.roomId === workspaceId && intent.ticketId === parsed.ticketId && intent.dispatchRequestId === parsed.operationId && intent.phase !== "withdrawn")
      if (duplicateIntent) {
        if (duplicateIntent.phase === "uncertain") await this.#reconcile(uid, duplicateIntent)
        return this.#snapshot(uid, workspaceId)
      }
      const priorUncertainResume = existingState?.intents.findLast(intent =>
        intent.roomId === workspaceId && intent.ticketId === parsed.ticketId && intent.resumingFromPaused === true && intent.phase === "uncertain")
      if (priorUncertainResume) {
        const inspection = await inspectDispatchRetryOutcome(workers, priorUncertainResume, uid)
        if (inspection.outcome === "unconfirmed") {
          throw new Error(inspection.error || "Delivery status is still unconfirmed. Inspect the worker session before retrying.")
        }
        if (inspection.outcome === "delivered") {
          const recoveredSessionId = await this.#transaction(uid, state => {
            const room = roomFor(state, workspaceId)
            const ticket = room.tickets.find(t => t.id === parsed.ticketId)
            const live = state.intents.find(i => i.id === priorUncertainResume.id)
            if (!ticket || !live || live.phase !== "uncertain" || hasBlockingPause(ticket) || ticketLifecycle(ticket, this.#workerSessions).archiveState) return undefined
            if (inspection.session && !live.sessionId) {
              if (!this.#workerSessions.has(inspection.session.id)) this.#workerSessions.set(inspection.session.id, inspection.session)
              bindWorker(room, ticket, inspection.session, { allowReplace: Boolean(live.resumingFromPaused || live.replaceSession), resetEventSeq: true })
              live.sessionId = inspection.session.id
              live.workspaceId = inspection.session.workspaceId
              ticket.executionWorkspaceId = inspection.session.workspaceId
            }
            live.phase = "sent"
            live.inputId = inspection.inputId
            live.error = undefined
            rewindTicketSeqForRecoveredDelivery(room, ticket, inspection.snapshot, inspection.inputId)
            ticket.stage = "in_progress"
            const isRunning = Boolean(inspection.snapshot?.turns.some(activeTurn))
            ticket.executionState = isRunning ? "running" : "pending_dispatch"
            ticket.status = isRunning ? "working" : "queued"
            delete ticket.dispatchError
            delete ticket.pauseState
            bumpTicketVersion(ticket)
            return live.sessionId
          })
          this.#feedback.notifySnapshotDirty(uid, workspaceId)
          if (recoveredSessionId) {
            this.#watch(uid, recoveredSessionId)
            this.#replay(uid, recoveredSessionId)
          }
          return this.#snapshot(uid, workspaceId)
        }
        await this.#transaction(uid, state => {
          const live = state.intents.find(i => i.id === priorUncertainResume.id)
          if (live && live.phase === "uncertain") {
            live.phase = "failed"
            live.error = inspection.error || "Previous resume dispatch was rejected."
          }
        })
      }
      const preRoom = this.#room(uid, workspaceId)
      const preTicket = requireWorkerControlTicket(preRoom, parsed.ticketId)
      if (preTicket.archiveState) throw new BoardPolicyError("invalid_state", "Archived tickets must be restored before continuing.")
      const projected = classifyTicketWithIntents(preTicket, this.#deps.store.get(uid)?.intents ?? [])
      const resolved = resolveTicketBoardState(projected)
      if (hasBlockingPause(projected)) {
        throw new BoardPolicyError("invalid_state", "Wait for pause confirmation to settle before continuing this ticket.")
      }
      if (!resolved.isPausedZone) {
        throw new BoardPolicyError("invalid_state", "Only a confirmed paused ticket can be resumed from the paused zone.")
      }
      assertTicketVersion(preTicket, parsed.expectedVersion)
      const missingDecision = pendingDecisionQuestionForResume(preTicket, parsed.prompt)
      if (missingDecision) {
        await this.#transaction(uid, state => {
          const room = roomFor(state, workspaceId)
          const ticket = requireWorkerControlTicket(room, parsed.ticketId)
          if (ticket.lastResumeDecisionOpId === parsed.operationId) return
          ticket.lastResumeDecisionOpId = parsed.operationId
          const reply = note(room, missingDecision, { ticketId: ticket.id, sessionId: ticket.sessionId })
          bumpVisibleSeq(room, reply)
          room.pendingQuestion = { ticketId: ticket.id, options: [] }
          room.pendingResumeConfirmation = { ticketIds: [ticket.id], messageId: reply.id, awaitingDecision: true }
        })
        this.#feedback.notifySnapshotDirty(uid, workspaceId)
        return this.#snapshot(uid, workspaceId)
      }
      const resumability = await inspectTicketSessionResumability(workers, preTicket)
      const intentToSchedule = await this.#transaction(uid, state => {
        const room = roomFor(state, workspaceId, this.#defaultExecutorProvider(uid))
        const ticket = requireWorkerControlTicket(room, parsed.ticketId)
        if (state.intents.some(i => i.roomId === workspaceId && i.ticketId === ticket.id && i.dispatchRequestId === parsed.operationId && i.phase !== "withdrawn")) {
          return undefined
        }
        if (ticketLifecycle(ticket, this.#workerSessions).archiveState) {
          throw new BoardPolicyError("invalid_state", "Archived tickets must be restored before continuing.")
        }
        const projectedNow = classifyTicketWithIntents(ticket, state.intents)
        const resolvedNow = resolveTicketBoardState(projectedNow)
        if (hasBlockingPause(projectedNow)) {
          throw new BoardPolicyError("invalid_state", "Wait for pause confirmation to settle before continuing this ticket.")
        }
        if (!resolvedNow.isPausedZone) {
          throw new BoardPolicyError("invalid_state", "Only a confirmed paused ticket can be resumed from the paused zone.")
        }
        assertTicketVersion(ticket, parsed.expectedVersion)
        const priorPauseState = ticket.pauseState ? { ...ticket.pauseState } : undefined
        const priorAcceptance = ticket.latestAcceptance
        const priorAcceptanceMessageId = ticket.acceptanceMessageId
        const basePrompt = parsed.prompt?.trim()
          || `继续原事项「${ticket.title}」：${ticket.latestAcceptance || ticket.scope}`
        const prompt = resumability.resumable
          ? basePrompt
          : buildReplacementSessionPrompt(ticket, basePrompt, resumability.reason)
        const sourceMsg = note(room, basePrompt, {
          id: `resume:${parsed.operationId}`,
          role: "user",
          state: "assigned",
          ticketId: ticket.id,
          quotedTicketId: ticket.id,
          actor: authorized,
          revision: 0,
        })
        const claim = prepareTicketClaimForRound({
          ticket,
          sourceMessageId: sourceMsg.id,
          dispatchRequestId: parsed.operationId,
          acceptanceUpdate: parsed.acceptanceUpdate,
          resumingFromPaused: true,
          intents: state.intents,
        })
        if (claim.duplicate) return undefined
        const provider = resumability.resumable
          ? (ticket.provider || this.#defaultProvider(uid, room))
          : this.#defaultProvider(uid, room)
        const intent: DispatchIntent = {
          id: randomUUID(),
          roomId: workspaceId,
          messageId: sourceMsg.id,
          ticketId: ticket.id,
          actor: authorized,
          provider,
          workerSelection: !resumability.resumable ? effectiveWorkerSelection(room, provider, ticket.readOnly === true) : undefined,
          ...(ticket.readOnly ? { readOnly: true } : {}),
          sessionId: resumability.resumable ? ticket.sessionId : undefined,
          workspaceId: resumability.resumable ? ticket.executionWorkspaceId : undefined,
          prompt,
          createId: randomUUID(),
          submitId: randomUUID(),
          operation: "submit",
          priorTicketStatus: ticket.status ?? null,
          priorStage: "in_progress",
          priorExecutionState: "paused",
          ...(priorPauseState ? { priorPauseState } : {}),
          priorAcceptance,
          priorAcceptanceMessageId,
          round: claim.round,
          roundId: claim.roundId,
          dispatchRequestId: parsed.operationId,
          resumingFromPaused: true,
          ...(!resumability.resumable ? { replaceSession: true } : {}),
          phase: "planned",
        }
        state.intents.push(intent)
        note(room, ticket.title, { kind: "dispatch", ticketId: ticket.id, sessionId: intent.sessionId, sourceMessageId: sourceMsg.id, reason: "User resumed paused ticket." })
        return intent
      })
      this.#feedback.notifySnapshotDirty(uid, workspaceId)
      if (intentToSchedule) {
        if (intentToSchedule.sessionId) this.#watch(uid, intentToSchedule.sessionId)
        this.#scheduleDispatch(uid, intentToSchedule)
      }
    } else if (method === "_deskfleet/super-agent/retryTicketDispatch") {
      if (!this.progressBoardEnabled) throw new BoardPolicyError("forbidden", "Progress board is disabled on this host.")
      assertHumanBoardActor(actor)
      const parsed = parseSuperRetryTicketDispatch(value)
      if (parsed.workspaceId !== workspaceId) throw new Error("Workspace mismatch")
      const authorized = await this.#deps.authorize(actor)
      const stateNow = this.#deps.store.get(uid)
      const roomNow = this.#room(uid, workspaceId)
      const ticketNow = requireWorkerControlTicket(roomNow, parsed.ticketId)
      if (ticketNow.lastRetryOperationId === parsed.operationId) {
        return this.#snapshot(uid, workspaceId)
      }
      if (ticketNow.archiveState) throw new BoardPolicyError("invalid_state", "Archived tickets cannot retry dispatch.")
      const projectedRetryNow = classifyTicketWithIntents(ticketNow, stateNow?.intents ?? [])
      const resolvedRetryNow = resolveTicketBoardState(projectedRetryNow)
      if (hasBlockingPause(projectedRetryNow)) {
        throw new BoardPolicyError("invalid_state", "Wait for pause confirmation to settle before retrying dispatch.")
      }
      assertTicketVersion(ticketNow, parsed.expectedVersion)
      const targetIntent = latestRetryableDispatchIntent(ticketNow, stateNow?.intents ?? [], workspaceId)
      if (!targetIntent || (resolvedRetryNow.executionState !== "dispatch_failed" && !(resolvedRetryNow.isPausedZone && targetIntent.resumingFromPaused === true))) {
        throw new BoardPolicyError("invalid_state", "No failed or unconfirmed dispatch found for this ticket.")
      }
      const workers = await projectWorkers(this.#deps, uid)
      const inspection = await inspectDispatchRetryOutcome(workers, targetIntent, uid)
      if (inspection.outcome === "unconfirmed") {
        await this.#transaction(uid, state => {
          const live = state.intents.find(i => i.id === targetIntent.id)
          if (live) {
            live.phase = "uncertain"
            live.error = inspection.error || "Delivery status is still unconfirmed. Inspect the worker session before retrying."
          }
        })
        this.#feedback.notifySnapshotDirty(uid, workspaceId)
        throw new Error(inspection.error || "Delivery status is still unconfirmed. Inspect the worker session before retrying.")
      }
      const retryOutcome = await this.#transaction(uid, state => {
        const room = roomFor(state, workspaceId, this.#defaultExecutorProvider(uid))
        const ticket = requireWorkerControlTicket(room, parsed.ticketId)
        if (ticket.lastRetryOperationId === parsed.operationId) return { kind: "noop" as const }
        if (ticketLifecycle(ticket, this.#workerSessions).archiveState) {
          throw new BoardPolicyError("invalid_state", "Archived tickets cannot retry dispatch.")
        }
        const projectedRetryTx = classifyTicketWithIntents(ticket, state.intents)
        const resolvedRetryTx = resolveTicketBoardState(projectedRetryTx)
        if (hasBlockingPause(projectedRetryTx)) {
          throw new BoardPolicyError("invalid_state", "Wait for pause confirmation to settle before retrying dispatch.")
        }
        assertTicketVersion(ticket, parsed.expectedVersion)
        const latestLive = latestRetryableDispatchIntent(ticket, state.intents, workspaceId)
        if (!latestLive || latestLive.id !== targetIntent.id || (resolvedRetryTx.executionState !== "dispatch_failed" && !(resolvedRetryTx.isPausedZone && latestLive.resumingFromPaused === true))) {
          throw new BoardPolicyError("invalid_state", "This dispatch is already being processed or settled.")
        }
        const live = latestLive
        ticket.lastRetryOperationId = parsed.operationId
        if (inspection.rotateCreateId && live.sessionId) {
          const deadSessionId = live.sessionId
          live.sessionId = undefined
          live.workspaceId = undefined
          if (ticket.sessionId === deadSessionId) {
            ticket.previousSessionIds ??= []
            if (!ticket.previousSessionIds.includes(deadSessionId)) ticket.previousSessionIds.push(deadSessionId)
            delete ticket.sessionId
            delete ticket.executionWorkspaceId
          }
        }
        if (inspection.session && !live.sessionId) {
          if (!this.#workerSessions.has(inspection.session.id)) this.#workerSessions.set(inspection.session.id, inspection.session)
          bindWorker(room, ticket, inspection.session, { allowReplace: Boolean(live.resumingFromPaused || live.replaceSession), resetEventSeq: true })
          live.sessionId = inspection.session.id
          live.workspaceId = inspection.session.workspaceId
          ticket.executionWorkspaceId = inspection.session.workspaceId
        }
        if (inspection.outcome === "delivered") {
          live.phase = "sent"
          live.inputId = inspection.inputId
          live.error = undefined
          rewindTicketSeqForRecoveredDelivery(room, ticket, inspection.snapshot, inspection.inputId)
          ticket.stage = "in_progress"
          const isRunning = Boolean(inspection.snapshot?.turns.some(activeTurn))
          ticket.executionState = isRunning ? "running" : "pending_dispatch"
          ticket.status = isRunning ? "working" : "queued"
          delete ticket.dispatchError
          delete ticket.pauseState
          bumpTicketVersion(ticket)
          const orig = room.messages.find(m => m.id === live.messageId)
          if (orig) { orig.state = "assigned"; orig.reason = "The worker journal confirmed receipt."; orig.failureCode = undefined; orig.retryable = undefined }
          return { kind: "delivered" as const, sessionId: live.sessionId }
        }
        if (inspection.rotateCreateId && !live.sessionId) live.createId = randomUUID()
        if (inspection.rotateSubmitId) live.submitId = randomUUID()
        live.actor = authorized
        live.phase = "planned"
        live.error = undefined
        if (!live.resumingFromPaused) {
          ticket.stage = "in_progress"
          ticket.executionState = "pending_dispatch"
          ticket.status = "queued"
        }
        delete ticket.dispatchError
        bumpTicketVersion(ticket)
        const orig = room.messages.find(m => m.id === live.messageId)
        if (orig) { orig.state = "assigned"; orig.reason = undefined; orig.failureCode = undefined; orig.retryable = undefined }
        return { kind: "schedule" as const, intent: live }
      })
      if (retryOutcome.kind !== "noop") this.#feedback.notifySnapshotDirty(uid, workspaceId)
      if (retryOutcome.kind === "delivered" && retryOutcome.sessionId) {
        this.#watch(uid, retryOutcome.sessionId)
        this.#replay(uid, retryOutcome.sessionId)
      } else if (retryOutcome.kind === "schedule") {
        if (retryOutcome.intent.sessionId) this.#watch(uid, retryOutcome.intent.sessionId)
        this.#scheduleDispatch(uid, retryOutcome.intent)
      }
    } else throw new Error("Unknown workspace agent operation")
    return this.#snapshot(uid, workspaceId)
  }

  #checkTicketTarget(room: SuperRoom, id: string | undefined) {
    const ticket = id && room.tickets.find(item => item.id === id)
    if (ticket && (ticketLifecycle(ticket, this.#workerSessions).archiveState || ticket.objectiveId && room.tickets.find(t => t.id === ticket.objectiveId)?.archiveState)) throw new Error(archivedTicketError)
  }

  #checkMessageTicketTargets(room: SuperRoom, ref: { correctedTicketId?: string; quotedTicketId?: string; replyTo?: string }) {
    this.#checkTicketTarget(room, ref.correctedTicketId)
    this.#checkTicketTarget(room, ref.quotedTicketId)
    if (ref.replyTo) {
      this.#checkTicketTarget(room, ticketOfQuote(room, room.messages.find(item => item.id === ref.replyTo), ref.replyTo))
    }
  }

  #isConfirmedStoppedTurn(room: SuperRoom, intents: DispatchIntent[], sourceMessageId: string): boolean {
    const relevantIntents = intents.filter(intent => intent.roomId === room.workspaceId && intent.messageId === sourceMessageId && intent.operation !== "stop")
    for (const intent of relevantIntents) {
      if (intent.stop) {
        const stopState = visibleStopState(intent.stop, this.#stopUnconfirmedMs())
        if (stopState === "stopping" || stopState === "unconfirmed" || stopState === "finished") return false
      } else if (intent.phase === "planned" || intent.phase === "working" || intent.phase === "uncertain") {
        return false
      }
    }
    const pub = publicRoom(roomWithArchives(room, this.#workerSessions), undefined, "", intents, undefined, this.#stopUnconfirmedMs())
    return isConfirmedStoppedTurn(pub.messages, pub.tickets, sourceMessageId)
  }

  async #correct(uid: string, id: SuperWorkspaceId, messageId: string, ticketId: string, actor: AgentActor) {
    await this.#transaction(uid, state => {
      const room = roomFor(state, id)
      const target = room.tickets.find(ticket => ticket.id === ticketId)
      const original = room.messages.find(message => message.id === messageId && message.role === "user")
      if (!target || !original) throw new Error("Unknown ticket or original message")
      this.#checkTicketTarget(room, ticketId)
      if (original.command) throw new Error("This command is bound to its selected worker. Send a new command to choose another.")
      const intents = state.intents.filter(intent => intent.roomId === id && intent.messageId === messageId)
      if (original.state === "transferred" || original.state === "stopped" || intents.some(intent => intent.stop || !["planned", "withdrawn"].includes(intent.phase))) {
        throw new Error("This message may already have reached its worker. Inspect the linked session and send a new instruction to correct the work; it has not been sent again.")
      }
      for (const intent of intents.filter(item => item.phase === "planned")) {
        withdrawDispatch(state, room, intent)
      }
      original.corrections ??= []
      original.corrections.push({ fromTicketId: original.correctedTicketId || original.ticketId, toTicketId: ticketId, actor, createdAt: new Date().toISOString() })
      original.ticketId = undefined; original.sessionId = undefined; delete original.sendAttribution
      original.correctedTicketId = ticketId; original.state = "routing"; original.reason = undefined
      original.revision = (original.revision || 0) + 1; original.actor = actor; original.retryable = undefined
    })
  }

  #scheduleRoute(uid: string, workspaceId: SuperWorkspaceId, messageId: string) {
    this.#queue(JSON.stringify(["route", uid, workspaceId]), async () => {
      const room = this.#room(uid, workspaceId)
      const message = room.messages.find(item => item.id === messageId)
      if (message?.state !== "routing" || !message.actor) return
      const revision = message.revision
      const key = JSON.stringify([uid, messageId])
      const controller = new AbortController()
      const route: ActiveRoute = { controller, revision, phase: "processing" }
      this.#routes.set(key, route)
      const signal = AbortSignal.any([this.#stop.signal, controller.signal])
      const historySources: SuperHistorySource[] = []
      let measurement: SuperRoom["coordinatorMeasurement"]
      let routeFailed = false
      try {
        this.#checkMessageTicketTargets(room, message)
        const actor = await this.#deps.authorize(message.actor)
        const workers = await projectWorkers(this.#deps, uid)
        const workspaces = await this.#deps.workspaces(uid)
        if (workspaceId !== null) knownWorkspace(workspaces, workspaceId)
        if (message.command) {
          const providers = this.#deps.providers()
          route.phase = "matchingTicket"
          const decision = await routeWorkerCommand(workers, actor, room, message, message.command, providers)
          if (!signal.aborted) await this.#apply(uid, workspaceId, messageId, revision, decision, actor, workspaces, providers, new Map(), new Map(), [])
          return
        }
        const reference = parseWorkerReference(superTaskText(message))
        if (reference) {
          const prompt = reference.text || (attachedKeys(room, message).length ? "Review the attached material." : "")
          if (!prompt) throw new Error("Add a task after the worker ID or attach a file.")
          const quoted = room.messages.find(item => item.id === message.replyTo)
          const providers = this.#deps.providers()
          route.phase = "matchingTicket"
          const { decision, historicalWorkspace } = await resolveWorkerTarget({
            target: reference.target, prompt, actor, providers, registration: this.#deps.registration?.(), workers: workers, room,
            projects: workspaces, workspaces: workspaceId === null ? await this.#deps.workspaces(uid, true) : workspaces,
            quotedTicketId: message.quotedTicketId ?? ticketOfQuote(room, quoted), correctedTicketId: message.correctedTicketId, quoteText: quoted?.text,
          })
          const historical = new Map<string, AgentSessionRecord>()
          const sessionId = reference.target.sessionId
          if (historicalWorkspace) historical.set(sessionId, await inspectHistoricalWorker(workers, sessionId, historicalWorkspace, actor))
          if (!signal.aborted) await this.#apply(uid, workspaceId, messageId, revision, decision, actor, workspaces,
            providers, historical, new Map(), [], undefined, { sessionId, prompt })
          return
        }
        const history = workspaceId === null ? [] : (await workers.journal.list()).filter(item => item.workspaceId === workspaceId)
        const providers = this.#deps.providers()
        const scheduleHost = this.#deps.schedules
        const routeSchedules = scheduleHost
          ? scheduleHost.listSchedules()
              .filter(task => workspaceId === null || task.workspaceId === workspaceId)
              .map(task => {
                const sub = scheduleHost.getScheduleSubscription?.(uid, task.workspaceId, task.id)
                const active = task.runs.find(r => r.state === "running" || r.state === "claimed")
                const followUpStatus = sub?.awaitingAuthorization
                  ? "awaiting_authorization" as const
                  : sub?.enabled
                    ? "active" as const
                    : sub
                      ? "paused" as const
                      : "not_subscribed" as const
                return {
                  id: task.id, title: task.title, workspaceId: task.workspaceId, enabled: task.enabled,
                  trigger: task.trigger, targetKind: (task.target.kind === "existing" ? "existing" : task.target.context) as "worktree" | "directory" | "existing",
                  ...(task.target.kind === "existing" ? { sessionId: task.target.sessionId } : {}),
                  ...(task.nextRunAt ? { nextRunAt: task.nextRunAt } : {}),
                  followUpStatus,
                  ...(sub ? { followUpEnabled: sub.enabled, deliveryPolicy: sub.deliveryPolicy } : {}),
                  ...(active ? { activeRun: { runId: active.id, state: active.state as "claimed" | "running", startedAt: active.startedAt, ...(active.sessionId ? { sessionId: active.sessionId } : {}) } } : {}),
                  ...(task.lastRun ? {
                    lastRunState: task.lastRun.state,
                    lastRun: {
                      runId: task.lastRun.id, state: task.lastRun.state, startedAt: task.lastRun.startedAt,
                      ...(task.lastRun.finishedAt ? { finishedAt: task.lastRun.finishedAt } : {}),
                      ...(task.lastRun.sessionId ? { sessionId: task.lastRun.sessionId } : {}),
                      ...(task.lastRun.error ? { error: task.lastRun.error } : {}),
                    },
                  } : {}),
                }
              })
          : undefined
        const followUpCtx = this.#deps.followUp
          ? (() => {
              const summary = this.#deps.followUp!.authSummary(uid, workspaceId)
              return {
                authorized: summary.authorized,
                adoptAllSchedules: summary.adoptAllSchedules === true,
                pendingAuthScheduleCount: summary.pendingAuthScheduleCount ?? 0,
              }
            })()
          : undefined
        const reportSelection = message.correctedTicketId || message.quotedTicketId ? undefined : await selectJournalReport(workers.journal, uid, room, message)
        const context = frontendContext(room, message, workspaces, providers, history, routeSchedules, followUpCtx, {
          progressBoardEnabled: this.progressBoardEnabled,
          intents: this.#deps.store.get(uid)?.intents ?? [],
          reportSelection,
        })
        context.workerQuestions = room.tickets.flatMap(ticket => {
          if (!ticket.sessionId || ticket.archiveState || ticket.status === "stopped" || hasBlockingPause(ticket) || ticket.executionState === "paused" || context.quote?.ticketId && context.quote.ticketId !== ticket.id) return []
          const pending = this.#pendingRequests.get(JSON.stringify([uid, ticket.sessionId]))
          return pending?.ticketId === ticket.id ? pending.questions : []
        })
        const keys = attachedKeys(room, message)
        const references = selectedReferences(message.mentions)
        if (keys.length || references.length) {
          route.phase = "readingContext"
          if (keys.length && !this.#deps.attachments) throw new Error("Stored workspace attachments are unavailable")
          const files = keys.length ? await this.#deps.attachments!.load(uid, keys) : []
          const { evidence, files: selectedFiles } = await workspaceReferenceEvidence(workers, actor, room, references, historySources)
          context.attachments = await previewSuperAttachments([...files, ...evidence], selectedFiles)
          route.phase = "processing"
        }
        const state = this.#deps.store.get(uid)
        const front = this.#coordinator(uid, state, providers)
        if (!front) throw new Error(missingCoordinatorProvider)
        context.coordinator = front.id
        const overrides = this.#coordinatorOverrides(uid, state, front.id, providers)
        context.coordinatorSelection = effectiveCoordinatorProfile(front.template ?? front.id, overrides,
          await this.#deps.coordinatorOptions(front.id, overrides.model))
        const evidence = createSuperEvidence({
          listRoots: async id => knownWorkspace(await this.#deps.workspaces(uid), id).roots,
          listSessionRoots: async sessionId => {
            const catalog = await this.#deps.historyCatalog?.()
            if (!catalog) throw new Error("Catalog unavailable")
            const tree = catalog.workspaces.flatMap(w => w.worktrees).find(wt => wt.sessionId === sessionId)
              ?? catalog.sessions.find(wt => wt.sessionId === sessionId)
            if (!tree?.directories.length) throw new Error("Session worktree unavailable")
            return tree.directories.map(d => d.path)
          },
          readGitBranches: async id => {
            knownWorkspace(await this.#deps.workspaces(uid), id)
            return JSON.stringify(await workers.handle("_deskfleet/git/branches", { workspaceId: id }, actor))
          },
          readGitStatus: async (id, mode) => {
            const snapshot = await workers.journal.read(id)
            const expected = workspaceId ?? room.tickets.find(t => t.sessionId === id)?.executionWorkspaceId
            if (!expected || snapshot.session.workspaceId !== expected) throw new Error("Session is outside this workspace")
            return JSON.stringify(await workers.handle("_deskfleet/git/status", { sessionId: id, ...(mode ? { mode } : {}) }, actor))
          },
          readReport: async (id, offset) => {
            await this.#deps.authorize(actor)
            return readReportPage(workers.journal, uid, this.#room(uid, workspaceId), messageId, id, offset)
          },
          readTicket: async id => {
            const latestRoom = this.#room(uid, workspaceId)
            const t = latestRoom.tickets.find(t => t.id === id)
            if (!t) throw new Error("Unknown ticket")
            if (t.archiveState) throw new Error(archivedTicketError)
            return buildBoardEvidenceTicket(latestRoom, t, this.#deps.store.get(uid)?.intents ?? [])
          },
          readBacklog: async () => {
            const latestRoom = this.#room(uid, workspaceId)
            return buildBoardEvidenceBacklog(latestRoom, this.#deps.store.get(uid)?.intents ?? [])
          },
          readHistory: async (id, after) => {
            const snapshot = await workers.journal.read(id)
            const expected = workspaceId
              ?? room.tickets.find(t => t.sessionId === id)?.executionWorkspaceId
              ?? scheduleHost?.listSchedules().find(t =>
                (t.target.kind === "existing" && t.target.sessionId === id) || t.runs.some(r => r.sessionId === id))?.workspaceId
            if (!expected || snapshot.session.workspaceId !== expected) throw new Error("Session is outside this workspace")
            const end = BigInt(snapshot.session.lastEventSeq)
            const from = after ?? (end > 100n ? end - 100n : 0n).toString()
            if (!/^\d+$/u.test(from)) throw new Error("Invalid history cursor")
            const page = await workers.journal.history(id, from, 100)
            const excerpt = superHistoryExcerpt(page)
            const shown = JSON.parse(excerpt) as { nextAfterSeq?: string; messages: unknown[] }
            if (shown.messages.length && shown.nextAfterSeq) historySources.push({ sessionId: id, afterSeq: from, throughSeq: shown.nextAfterSeq })
            return excerpt
          },
          readSchedule: scheduleHost ? async id => {
            const task = scheduleHost.listSchedules().find(item => item.id === id && (workspaceId === null || item.workspaceId === workspaceId))
            if (!task) throw new Error("Schedule is outside this workspace")
            const sub = scheduleHost.getScheduleSubscription?.(uid, task.workspaceId, task.id)
            const persisted = await scheduleHost.listScheduleRuns?.(uid, task.workspaceId, task.id, 10) ?? []
            const recentRuns = await inspectScheduleRunsWithEvidence({
              userId: uid, task, persistedRuns: persisted, journal: workers.journal, limit: 3,
            })
            const activeRun = recentRuns.find(r => r.evidenceStatus === "in_progress")
            return JSON.stringify({ ...task, followUp: sub, ...(activeRun ? { activeRun } : {}), recentRuns })
          } : undefined,
          readScheduleRuns: scheduleHost ? async (id, limit, runId) => {
            const task = scheduleHost.listSchedules().find(item => item.id === id && (workspaceId === null || item.workspaceId === workspaceId))
            if (!task) throw new Error("Schedule is outside this workspace")
            const sub = scheduleHost.getScheduleSubscription?.(uid, task.workspaceId, task.id)
            let persisted: Awaited<ReturnType<NonNullable<ScheduleCommandHost["listScheduleRuns"]>>>
            if (runId && scheduleHost.getScheduleRun) {
              const exact = await scheduleHost.getScheduleRun(uid, task.workspaceId, task.id, runId)
              persisted = exact ? [exact] : []
            } else {
              persisted = await scheduleHost.listScheduleRuns?.(uid, task.workspaceId, task.id, runId ? 200 : Math.max(limit ?? 10, 10)) ?? []
            }
            const runs = await inspectScheduleRunsWithEvidence({
              userId: uid, task, persistedRuns: persisted, journal: workers.journal, runId, limit: runId ? 1 : (limit ?? 5),
            })
            return JSON.stringify({
              scheduleId: task.id,
              title: task.title,
              followUp: sub,
              runs,
              ...(runId && !runs.length ? { notFoundRunId: runId } : {}),
            })
          } : undefined,
        })
        const coordinator = context.coordinator
        const selection = context.coordinatorSelection ?? {}
        signal.throwIfAborted()
        const onPublicMessage = createCoordinatorPublicPublisher({
          uid, workspaceId, sourceMessageId: messageId, revision: revision ?? 0, signal, hub: this.#feedback, track: job => this.#track(job),
          persistItem: async item => {
            if (signal.aborted) return
            await this.#transaction(uid, saved => {
              const liveRoom = roomFor(saved, workspaceId), liveSource = liveRoom.messages.find(entry => entry.id === messageId && entry.role === "user")
              if (liveSource?.state === "routing" && (liveSource.revision ?? 0) === (revision ?? 0)) persistRoomFeedbackItem(liveRoom, item)
            })
          },
        })
        const routing = (this.#deps.route || routeSuperMessage)(context, {
          evidence, model: this.#deps.coordinatorModel(coordinator), signal, onUsage: usage => { measurement = { coordinator, selection, usage } },
          onPhase: phase => { route.phase = phase; this.#feedback.notifySnapshotDirty(uid, workspaceId, messageId) },
          onPublicMessage,
        })
        // A provider or an in-flight evidence read can finish after abort. Free this project's routing queue now.
        const decision = await Promise.race([routing, aborted(signal, controller).then(() => undefined)])
        if (!decision || signal.aborted) return
        if (decision.actions.every(action => action.kind === "answer" || action.kind === "clarify")) route.phase = "replying"
        const turnIds = new Map<string, string>(), legacy = new Map<string, AgentSessionRecord>()
        const scheduleResults = new Map<number, ScheduleExecutionResult>()
        const resumeChecks = new Map<string, { resumable: boolean; reason?: string }>()
        for (const [index, action] of decision.actions.entries()) {
          if (action.kind === "answer_worker_question") {
            const authorized = await this.#deps.authorize(actor)
            await submitWorkerAnswer(workers, () => questionAssignment(this.#deps.store.get(uid), workspaceId, action.ticketId), action, authorized, messageId, signal)
          }
          if (action.kind === "schedule") {
            if (!scheduleHost) throw new Error("Scheduled tasks are unavailable on this machine")
            const outcome = await executeSuperScheduleAction({
              action, actionIndex: index, sourceMessageId: messageId, sourceRevision: revision ?? 0,
              sourceText: superTaskText(message), clientTimeZone: message.clientTimeZone, workspaceId, room,
              actor, workspaces, providers, workers, host: scheduleHost,
            })
            scheduleResults.set(index, outcome)
          }
          if (action.kind === "create" && action.sessionId) {
            if (!workspaceId) throw new Error("Historical worker is outside this workspace")
            const workspace = knownWorkspace(workspaces, workspaceId)
            legacy.set(action.sessionId, await inspectHistoricalWorker(workers, action.sessionId, workspace, actor))
          }
          if (action.kind === "continue") {
            const ticket = room.tickets.find(item => item.id === action.ticketId)
            if (ticket && (ticket.status === "stopped" || ticket.executionState === "paused")) {
              const check = await inspectTicketSessionResumability(workers, ticket)
              resumeChecks.set(ticket.id, { resumable: check.resumable, reason: check.reason })
            }
          }
          if (action.kind === "deliver") {
            const ticket = room.tickets.find(item => item.id === action.ticketId)
            if (ticket?.sessionId) {
              const snapshot = await workers.journal.read(ticket.sessionId).catch(() => undefined)
              if (snapshot && (snapshot.turns.some(activeTurn) || snapshot.inputs.some(inp => inp.state === "pending" || inp.state === "dispatching"))) {
                throw new PolicyRejectionError("Cannot record delivery while a Worker turn or queued input is still active on this ticket.")
              }
            }
          }
          if ((action.kind === "stop" && !this.progressBoardEnabled) || (action.kind === "continue" && action.delivery === "steer")) {
            const ticket = room.tickets.find(item => item.id === action.ticketId)
            if (ticket?.objective || ticket?.objectiveId) continue
            if (ticket?.sessionId) {
              const snapshot = await workers.journal.read(ticket.sessionId).catch(() => undefined)
              if (snapshot && snapshot.session.workspaceId !== ticket.executionWorkspaceId) throw new Error("Worker workspace changed")
              const active = snapshot?.turns.findLast(activeTurn)
              if (active) {
                turnIds.set(ticket.id, active.id)
              } else if (action.kind === "continue" && action.delivery === "steer") {
                // Session 145 fix: do not crash when steer targets a session whose active turn already ended.
                action.delivery = "backlog"
              } else if (action.kind === "stop") {
                throw new HistoricalSessionUnavailable(ticket.sessionId, "The worker has no active turn to interrupt")
              }
            } else if (action.kind === "continue" && action.delivery === "steer") {
              action.delivery = "backlog"
            } else if (action.kind === "stop") {
              throw new Error("Ticket has no active worker to interrupt")
            }
          }
        }
        await this.#apply(uid, room.workspaceId, messageId, revision, decision, actor, workspaces, providers, legacy, turnIds, historySources, measurement, undefined, scheduleResults, resumeChecks, reportSelection)
      } catch (error) {
        if (signal.aborted) return
        routeFailed = await this.#transaction(uid, state => {
          const failedRoom = roomFor(state, workspaceId)
          const current = failedRoom.messages.find(item => item.id === messageId)
          if (current?.state !== "routing" || current.revision !== revision) return false
          if (measurement) failedRoom.coordinatorMeasurement = measurement
          // Session 145 fix: when stopped/paused resume policy blocks an implicit continue, turn into a clean
          // clarification asking the user to confirm (0 dispatches, NO failed state, NO model-switch hint).
          if (error instanceof StoppedResumeBlockedError) {
            const clarify = buildStoppedResumeClarifyReply(failedRoom, error.ticketIds)
            const reply = note(failedRoom, clarify.text, {
              ticketId: clarify.ticketId,
              sourceMessageId: current.id,
              options: clarify.options,
            })
            bumpVisibleSeq(failedRoom, reply)
            current.state = "answered"
            current.reason = "Explicit confirmation required before resuming stopped/paused ticket(s)."
            current.failureCode = undefined
            current.retryable = undefined
            failedRoom.pendingResumeConfirmation = {
              ticketIds: [...error.ticketIds],
              messageId: reply.id,
              options: clarify.options,
            }
            if (clarify.ticketId) {
              failedRoom.pendingQuestion = { ticketId: clarify.ticketId, options: clarify.options }
            }
            return true
          }
          const isStoppedResumeError = error instanceof PolicyRejectionError && error.message === stoppedTicketContinuationError
          const isPolicyError = error instanceof PolicyRejectionError || error instanceof BoardPolicyError
          current.state = "failed"
          current.reason = errorText(error)
          current.failureCode = isStoppedResumeError ? "stopped_resume_required" : isPolicyError ? "policy_rejected" : undefined
          current.retryable = isPolicyError ? false : true
          if (historySources.length) current.historySources = historySources
          if (error instanceof HistoricalSessionUnavailable) current.sessionId = error.sessionId
          bumpVisibleSeq(failedRoom, current)
          return true
        })
      } finally {
        this.#routes.delete(key)
        if (routeFailed) this.#feedback.notifySnapshotDirty(uid, workspaceId, messageId)
      }
    })
  }

  async #apply(uid: string, workspaceId: SuperWorkspaceId, messageId: string, revision: number | undefined, decision: SuperRouteResult,
    actor: AgentActor, catalog: SuperWorkspace[], providers: ReturnType<Dependencies["providers"]>,
    historical: Map<string, AgentSessionRecord>, turns: Map<string, string>, historySources: SuperHistorySource[], measurement?: SuperRoom["coordinatorMeasurement"], direct?: { sessionId: string; prompt: string }, scheduleResults?: Map<number, ScheduleExecutionResult>, resumeChecks?: Map<string, { resumable: boolean; reason?: string }>, preparedSelection?: ReportSelection) {
    const next = await this.#transaction(uid, state => {
      const room = roomFor(state, workspaceId)
      const source = room.messages.find(message => message.id === messageId)
      const schedule: {
        objectives: string[]
        stops: DispatchIntent[]
        intents: DispatchIntent[]
        pauses: { ticketId: string; operationId: string }[]
        handoff?: { workspaceId: string; messageId: string }
        feedbackItems: SuperFeedbackItem[]
      } = { objectives: [], stops: [], intents: [], pauses: [], feedbackItems: [] }
      if (source?.state !== "routing" || source.revision !== revision) return schedule
      this.#checkMessageTicketTargets(room, source)
      if (measurement) room.coordinatorMeasurement = measurement
      if (!decision.actions.length) throw new Error("The front desk could not determine a response")
      const cited = !source.correctedTicketId && !source.quotedTicketId ? preparedSelection ?? resolveReportReference(room, source) : undefined
      if (cited?.report && !visibleReports(room, source.id).some(m => m.id === cited.report!.messageId)) throw new Error("Report unavailable")
      const readReports = decision.collectedEvidence?.flatMap(item => item.request.kind === "report" && !item.result.startsWith("Evidence unavailable") ? [item.request.messageId] : []) ?? []
      source.sourceReportId = cited?.report?.messageId ?? readReports.at(-1)
      source.historySources = historySources.length ? historySources : undefined
      const chosen = new Set<string>()
      const directReplies: { id: string; actionTicketId?: string }[] = []
      const split = decision.actions.filter(action => ["create", "claim", "continue", "stop"].includes(action.kind)).length > 1
      let question: SuperRoom["pendingQuestion"]
      let nextResumeConfirmation: SuperRoom["pendingResumeConfirmation"]
      for (const [actionIndex, action] of decision.actions.entries()) {
        if (action.kind === "objective" || action.kind === "revise_objective") {
          if (decision.actions.length !== 1) throw new Error("Manage one objective at a time")
          const parent = action.kind === "objective" ? createObjective(room, source, action, this.#defaultProvider(uid, room)) : reviseObjective(room, action, source)
          allocateTicketAccent(room, parent, this.#workerSessions)
          chosen.add(parent.id)
          schedule.objectives.push(parent.id)
          continue
        }
        if (action.kind === "continue") {
          const target = room.tickets.find(t => t.id === action.ticketId)
          if (target?.objective) throw new Error("Select an assignment to continue, or revise the objective's criteria")
          if (target?.objectiveId) {
            if (target.archiveState || hasBlockingPause(target) || (target.executionState === "paused" && !action.resumeStopped)) {
              throw new BoardPolicyError("invalid_state", "Wait for an active or explicitly resumed assignment before continuing.")
            }
            const prompt = cited?.report && cited.excerpt ? `${action.prompt}\n\nQuoted report ${cited.report.messageId}:\n${cited.excerpt}` : action.prompt
            const parent = continueObjectiveAssignment(room, target, prompt, action.resumeStopped)
            schedule.objectives.push(parent.id)
            chosen.add(parent.id)
            continue
          }
        }
        if (action.kind === "stop") {
          const target = room.tickets.find(t => t.id === action.ticketId)
          const parent = target?.objectiveId ? room.tickets.find(t => t.id === target.objectiveId) : target
          if (parent?.objective) {
            const request = room.messages.find(m => m.id === parent.objective!.sourceMessageId)!
            const stopped = requestWorkspaceStop(state, { workspaceId, messageId: request.id, revision: request.revision ?? 0, ticketId: action.ticketId }, actor)
            schedule.stops.push(...stopped.intents)
            chosen.add(parent.id)
            continue
          }
        }
        if (action.kind === "schedule") {
          const outcome = scheduleResults?.get(actionIndex)
          if (!outcome) throw new Error("Missing schedule execution outcome")
          if (outcome.handoffWorkspaceId && workspaceId === null && !source.sourceMessageId) {
            const target = knownWorkspace(catalog, outcome.handoffWorkspaceId)
            const destination = roomFor(state, target.id, this.#defaultExecutorProvider(uid))
            const id = randomUUID()
            note(destination, superTaskText(source), { id, role: "user", ...((source.adhdEnabled || destination.adhdEnabled) && { adhdEnabled: true }), sourceMessageId: source.id, sourceWorkspaceId: workspaceId, actor, revision: 0, state: "routing", ...(source.clientTimeZone ? { clientTimeZone: source.clientTimeZone } : {}) })
            source.targetWorkspaceId = target.id; source.state = "transferred"; source.reason = decision.reason
            const handoffNotice = note(room, outcome.text, { sourceMessageId: source.id, targetWorkspaceId: target.id })
            bumpVisibleSeq(room, handoffNotice)
            schedule.handoff = { workspaceId: target.id, messageId: id }
            return schedule
          }
          const schedNote = note(room, outcome.text, {
            sourceMessageId: source.id,
            sessionId: outcome.provenance?.sessionId,
            provenance: outcome.provenance,
            ...(outcome.clarifyOptions?.length ? { options: outcome.clarifyOptions } : {}),
          })
          directReplies.push({ id: schedNote.id })
          bumpVisibleSeq(room, schedNote)
          continue
        }
        if (action.kind === "handoff") {
          if (source.mentions?.length) throw new Error("These references belong to the current workspace. Open the destination project and select its references.")
          if (decision.actions.length !== 1 || action.workspaceId === workspaceId || source.sourceMessageId) throw new Error("Invalid or repeated workspace transfer")
          const target = knownWorkspace(catalog, action.workspaceId)
          const destination = roomFor(state, target.id, this.#defaultExecutorProvider(uid))
          const id = randomUUID()
          const keys = attachedKeys(room, source)
          const attachments = [...source.attachments ?? [], ...quotedAttachmentSource(room, source)?.attachments ?? []]
          const handoffContext = decision.evidenceSummary && !action.context.includes(decision.evidenceSummary)
            ? `${action.context}\n\nCollected foreground evidence:\n${decision.evidenceSummary}`.slice(0, HANDOFF_EVIDENCE_MAX_TOTAL_CHARS)
            : action.context
          note(destination, superTaskText(source), { id, role: "user", ...((source.adhdEnabled || destination.adhdEnabled) && { adhdEnabled: true }), ...(keys.length ? { attachmentKeys: keys, attachments } : {}), sourceMessageId: source.id, sourceWorkspaceId: workspaceId, actor, revision: 0, state: "routing", context: handoffContext })
          source.targetWorkspaceId = target.id; source.state = "transferred"; source.reason = decision.reason
          schedule.handoff = { workspaceId: target.id, messageId: id }
          return schedule
        }
        let ticket = "ticketId" in action && action.ticketId ? room.tickets.find(item => item.id === action.ticketId) : undefined
        if ("ticketId" in action && action.ticketId && !ticket) throw new Error("Coordinator selected an unknown Ticket")
        if (ticket) this.#checkTicketTarget(room, ticket.id)
        if (action.kind === "answer_worker_question") {
          chosen.add(action.ticketId)
          continue
        }
        if (action.kind === "answer" || action.kind === "clarify") {
          const replyTicket = ticket && (source.sendAttribution === undefined || source.sendAttribution === ticket.id) ? ticket : undefined
          const reply = note(room, text(action.text), {
            ticketId: replyTicket?.id,
            sessionId: replyTicket?.sessionId,
            sourceMessageId: source.id,
            sourceReportId: source.sourceReportId,
            ...(action.kind === "clarify" && cited?.choices && { reportChoices: cited.choices }),
            historySources: source.historySources,
            options: action.options,
          })
          directReplies.push({ id: reply.id, actionTicketId: ticket?.id })
          bumpVisibleSeq(room, reply)
          if (ticket) chosen.add(ticket.id)
          if (ticket && action.options?.length) question = { ticketId: ticket.id, options: [...action.options], optionDisposition: action.optionDisposition }
          if (action.kind === "clarify") {
            const explicitResumeIds = action.resumeTicketIds?.filter(id => room.tickets.some(t => t.id === id && (t.status === "stopped" || t.executionState === "paused")))
            if (explicitResumeIds?.length) {
              nextResumeConfirmation = { ticketIds: explicitResumeIds, messageId: reply.id, ...(action.options?.length ? { options: [...action.options] } : {}) }
            } else if (ticket && (ticket.status === "stopped" || ticket.executionState === "paused") && action.options?.some(opt => hasExplicitResumeIntent(opt))) {
              nextResumeConfirmation = { ticketIds: [ticket.id], messageId: reply.id, options: [...action.options] }
            }
          }
          continue
        }
        if (action.kind === "record_backlog") {
          const { ticket: backlogTicket } = createBacklogTicketInRoom(
            room,
            {
              workspaceId,
              requestId: `oa:${source.id}:${actionIndex}`,
              title: text(action.title),
              scope: text(action.scope),
              ...(action.acceptance ? { acceptance: text(action.acceptance) } : {}),
              sourceMessageId: source.id,
            },
            this.#defaultProvider(uid, room),
            (r, t) => allocateTicketAccent(r, t, this.#workerSessions),
          )
          chosen.add(backlogTicket.id)
          const reply = note(room, `已在 Backlog 记录事项「${backlogTicket.title}」（暂不派工）。`, {
            ticketId: backlogTicket.id,
            sourceMessageId: source.id,
          })
          bumpVisibleSeq(room, reply)
          continue
        }
        if (action.kind === "deliver") {
          if (!ticket) throw new Error("Delivering requires a ticket")
          const projectedDeliver = classifyTicketWithIntents(ticket, state.intents)
          const resolvedDeliver = resolveTicketBoardState(projectedDeliver)
          if (
            resolvedDeliver.column !== "in_progress"
            || resolvedDeliver.isPausedZone
            || hasBlockingPause(projectedDeliver)
            || resolvedDeliver.executionState === "dispatch_failed"
            || hasOtherLiveRoundIntents(state, ticket)
          ) {
            throw new PolicyRejectionError("Only an active in-progress ticket with no running dispatch can record delivery.")
          }
          const delivery = recordTicketDeliveryAndComplete(ticket, {
            summary: action.summary,
            evidence: action.evidence,
            humanChecks: action.humanChecks,
            sourceMessageId: source.id,
          })
          chosen.add(ticket.id)
          const reply = note(room, `「${ticket.title}」第 ${delivery.round} 轮已记录交付并转入 Completed：${delivery.summary}`, {
            ticketId: ticket.id,
            sessionId: ticket.sessionId,
            sourceMessageId: source.id,
          })
          bumpVisibleSeq(room, reply)
          continue
        }
        if (action.kind === "stop" && this.progressBoardEnabled) {
          if (!ticket) throw new Error("Stopping requires a ticket")
          const projected = classifyTicketWithIntents(ticket, state.intents)
          const resolved = resolveTicketBoardState(projected)
          if (resolved.isPausedZone) {
            const reply = note(room, `「${ticket.title}」已处于暂停状态。`, { ticketId: ticket.id, sessionId: ticket.sessionId, sourceMessageId: source.id })
            bumpVisibleSeq(room, reply)
            chosen.add(ticket.id)
            continue
          }
          if (resolved.stage !== "in_progress") {
            const reply = note(room, `「${ticket.title}」当前没有运行中的执行轮次。`, { ticketId: ticket.id, sessionId: ticket.sessionId, sourceMessageId: source.id })
            bumpVisibleSeq(room, reply)
            chosen.add(ticket.id)
            continue
          }
          const operationId = `oa-pause:${source.id}:${actionIndex}`
          const pauseReq = requestTicketPause(state, { workspaceId, ticketId: ticket.id, operationId, reason: action.prompt }, actor)
          chosen.add(ticket.id)
          if (!pauseReq.confirmedImmediately && !pauseReq.alreadyRequested) {
            schedule.pauses.push({ ticketId: ticket.id, operationId })
          }
          const reply = note(room, pauseReq.confirmedImmediately ? `已暂停事项「${ticket.title}」。` : `正在暂停事项「${ticket.title}」，等待相关执行确认停止。`, {
            ticketId: ticket.id,
            sessionId: ticket.sessionId,
            sourceMessageId: source.id,
          })
          bumpVisibleSeq(room, reply)
          continue
        }
        if (action.kind !== "create" && action.kind !== "claim" && action.kind !== "continue" && action.kind !== "stop") throw new Error("Unknown routing action")
        const dispatchRequestId = `dispatch:${source.id}:${actionIndex}`
        let resumingFromPaused = false
        let replaceSession = false
        let replacementReason: string | undefined
        let claimRound: { round: number; roundId: string; duplicate: boolean } | undefined
        const priorStage = ticket ? classifyTicketWithIntents(ticket, state.intents).stage : undefined
        const priorExecutionState = ticket ? classifyTicketWithIntents(ticket, state.intents).executionState : undefined
        if (action.kind === "create") {
          const old = action.sessionId ? historical.get(action.sessionId) : undefined
          if (old && !this.#workerSessions.has(old.id)) this.#workerSessions.set(old.id, old)
          if (old && this.#workerSessions.get(old.id)?.archiveState !== "active") throw new Error("The historical Worker was archived before it could be assigned.")
          const ownedByAnother = action.sessionId && this.#deps.store.users().some(other => other !== uid &&
            this.#deps.store.get(other)?.rooms.some(r => r.tickets.some(t => t.sessionId === action.sessionId)))
          if (action.sessionId && (!old || ownedByAnother || state.rooms.some(r => r.tickets.some(t => t.sessionId === action.sessionId)))) throw new Error("Historical session is already assigned. Continue its existing ticket.")
          const provider = old?.provider || action.provider || this.#defaultProvider(uid, room)
          if (action.provider && !providers.some(p => p.id === action.provider)) throw new Error("Unknown worker provider")
          const nowIso = new Date().toISOString()
          // All new tickets start at Backlog, then are claimed into in_progress with persisted dispatchRequestId.
          ticket = {
            id: randomUUID(), title: text(action.title), scope: text(action.scope), summary: "",
            ...(action.readOnly ? { readOnly: true } : {}),
            provider, stage: "backlog", executionState: "idle", round: 0, stateVersion: 1,
            sourceMessageId: source.id,
            historySources: source.historySources, updatedAt: nowIso, referenceTicketId: ticket?.id,
            sessionId: old?.id, executionWorkspaceId: old?.workspaceId, lastEventSeq: old?.lastEventSeq,
          }
          allocateTicketAccent(room, ticket, this.#workerSessions)
          room.tickets.push(ticket)
          claimRound = prepareTicketClaimForRound({
            ticket,
            sourceMessageId: source.id,
            dispatchRequestId,
            intents: state.intents,
          })
          const discussionIds = resolveCreateDiscussionLinks(room, source, action)
          if (discussionIds.length) appendMessageTicketLinks(room, discussionIds, ticket.id)
        }
        if (!ticket) throw new Error("A worker action requires a ticket")
        if (source.command) {
          if (source.command.sessionId && ticket.sessionId !== source.command.sessionId) throw new Error("The command's worker has changed.")
          ticket.provider = source.command.provider
        }
        if (direct && ticket.sessionId !== direct.sessionId) throw new Error("The selected ticket no longer points to that worker.")
        if (source.correctedTicketId && ticket.id !== source.correctedTicketId) throw new Error("Routing disagreed with the user's correction. No work was sent.")
        if (chosen.has(ticket.id) && schedule.intents.some(intent => intent.ticketId === ticket!.id)) throw new Error("Duplicate worker action for a ticket")
        const originalText = direct?.prompt ?? cited?.instruction ?? superTaskText(source)
        const quoted = source.replyTo ? room.messages.find(m => m.id === source.replyTo) : undefined
        const projectedTicket = classifyTicketWithIntents(ticket, state.intents)
        const resolvedTicket = resolveTicketBoardState(projectedTicket)
        const priorPauseState = ticket.pauseState ? { ...ticket.pauseState } : undefined
        const priorTicketStatus = action.kind === "create" ? undefined : ticket.status ?? null
        if (action.kind === "claim") {
          if (hasBlockingPause(projectedTicket)) {
            throw new PolicyRejectionError("This ticket is pausing or waiting for stop confirmation and cannot accept a new dispatch.")
          }
          if (ticket.status === "stopped" || resolvedTicket.isPausedZone) {
            throw new StoppedResumeBlockedError([ticket.id])
          }
          if (resolvedTicket.column !== "backlog") {
            throw new PolicyRejectionError("Only Backlog tickets can be claimed; use continue for active or Completed tickets.")
          }
        }
        if (action.kind === "continue" && (ticket.status === "stopped" || resolvedTicket.isPausedZone)) {
          const quote = source.correctedTicketId
            ? { ticketId: source.correctedTicketId }
            : source.quotedTicketId
              ? { ticketId: source.quotedTicketId }
              : quoted ? { ticketId: ticketOfQuote(room, quoted) } : undefined
          if (!allowsStoppedResume(originalText, room.pendingQuestion, room.focusTicketId, quote, ticket.id, room.pendingResumeConfirmation)) {
            throw new PolicyRejectionError(stoppedTicketContinuationError)
          }
          if (ticket.pauseState?.pendingDecision) {
            const stripped = originalText.replace(/(?:请)?(?:继续|恢复|重启|重跑|确认|好的|可以|同意|执行|原事项|这个事项|这张卡|pause|resume|continue|confirm|yes|ok)[\s，,。！!、.]*/giu, "").trim()
            if (!stripped) {
              const missingQuestion = pendingDecisionQuestionForResume(ticket, undefined)
              if (missingQuestion) {
                const reply = note(room, missingQuestion, { ticketId: ticket.id, sessionId: ticket.sessionId, sourceMessageId: source.id })
                bumpVisibleSeq(room, reply)
                chosen.add(ticket.id)
                question = { ticketId: ticket.id, options: [] }
                nextResumeConfirmation = { ticketIds: [ticket.id], messageId: reply.id, awaitingDecision: true }
                continue
              }
            }
          }
          resumingFromPaused = true
          const check = resumeChecks?.get(ticket.id)
          if (ticket.sessionId && check && !check.resumable) {
            replaceSession = true
            replacementReason = check.reason
          }
        }
        if ((!ticket.sessionId || replaceSession) && !source.command && !providers.some(p => p.id === ticket.provider)) {
          ticket.provider = this.#defaultProvider(uid, room)
        }
        chosen.add(ticket.id)
        const priorAcceptance = ticket.latestAcceptance
        const priorAcceptanceMessageId = ticket.acceptanceMessageId
        if ((action.kind === "continue" || action.kind === "claim") && action.acceptanceUpdate) {
          ticket.latestAcceptance = text(action.acceptanceUpdate)
          ticket.acceptanceMessageId = source.id
        }
        if (action.kind === "claim" || action.kind === "continue") {
          claimRound = prepareTicketClaimForRound({
            ticket,
            sourceMessageId: source.id,
            dispatchRequestId,
            acceptanceUpdate: action.acceptanceUpdate ? text(action.acceptanceUpdate) : undefined,
            rework: action.kind === "continue" && (action.rework === true || resolvedTicket.stage === "completed"),
            resumingFromPaused,
            intents: state.intents,
          })
          if (claimRound.duplicate) continue
        }
        const workerPrompt = text(action.prompt)
        const evidenceSummary = action.kind !== "stop" ? decision.evidenceSummary : undefined
        const readOnly = ticket.readOnly === true || (action.kind === "create" && action.readOnly === true)
        // Keep the user's authority verbatim. When forwarding a rewritten assignment or foreground evidence, make its recipient explicit.
        let prompt = workerPrompt
        if (split) prompt = [workerPrompt, source.context].filter(Boolean).join("\n\n")
        else if (action.kind !== "stop" && (workerPrompt !== originalText || source.context || evidenceSummary)) {
          prompt = [
            `Original user request to the coordinator:\n${originalText}`,
            source.context && `Handoff context:\n${source.context}`,
            `You are the Worker assigned to this request. Carry out the assignment and return the result within the user's constraints.\n${workerPrompt === originalText ? "" : workerPrompt}`.trimEnd(),
          ].filter(Boolean).join("\n\n")
        }
        if (replaceSession) {
          prompt = buildReplacementSessionPrompt(ticket, prompt, replacementReason)
        }
        // New workers cannot see the front desk. Carry the selected scope and the specific
        // quoted result (or cited ticket summary) alongside their assigned instruction.
        const reference = action.kind === "create" && ticket.referenceTicketId ? room.tickets.find(t => t.id === ticket!.referenceTicketId) : undefined
        const relevantQuote = !split || quoted?.ticketId === ticket.id || (reference && quoted?.ticketId === reference.id)
        const citedText = cited?.report && (!split || cited.report.ticketId === ticket.id || cited.report.ticketId === reference?.id) ? cited.excerpt : undefined
        const background = citedText || ((relevantQuote && quoted?.text) || reference?.summary || "").slice(0, 5000)
        const parts = source.automationDispatchBrief && action.kind !== "stop"
          ? [source.automationDispatchBrief, prompt]
          : [prompt]
        if ((action.kind === "create" || action.kind === "claim") && readOnly && !prompt.includes(READ_ONLY_INVESTIGATION_BOUNDARY)) parts.push(READ_ONLY_INVESTIGATION_BOUNDARY)
        if ((action.kind === "create" || action.kind === "claim") && !prompt.includes(ticket.scope)) parts.push(`Ticket scope:\n${ticket.scope}`)
        if (evidenceSummary && !prompt.includes(evidenceSummary)) parts.push(`Collected foreground evidence:\n${evidenceSummary}`)
        if (action.kind !== "stop" && background && !prompt.includes(background)) parts.push(`Quoted background:\n${background}`)
        const keys = action.kind === "stop" ? [] : attachedKeys(room, source, relevantQuote && !source.command)
        const skills = selectedSkills(source.mentions), references = selectedReferences(source.mentions)
        const intentSessionId = replaceSession ? undefined : ticket.sessionId
        const intentWorkspaceId = replaceSession ? undefined : ticket.executionWorkspaceId
        const intent: DispatchIntent = {
          ...(source.adhdEnabled && !source.command && action.kind !== "stop" && { adhdEnabled: true }),
          ...(readOnly && { readOnly: true }),
          ...(source.automationDispatchBrief && !source.command && action.kind !== "stop" && { automationDispatch: true }),
          ...(skills.length && { skills }), ...(references.length && { references }),
          ...(keys.length ? { attachmentKeys: keys } : {}),
          id: randomUUID(), roomId: workspaceId, messageId, ticketId: ticket.id, actor, provider: ticket.provider,
          workerSelection: !intentSessionId ? effectiveWorkerSelection(room, ticket.provider, readOnly) : undefined,
          ...(!intentSessionId && !readOnly && ticket.provider === room.provider && room.explicitWorkerMode === true && room.workerSelection?.mode === undefined
            ? { explicitWorkerModeReset: true }
            : {}),
          sessionId: intentSessionId, workspaceId: intentWorkspaceId,
          prompt: source.command ? composerSkillText(source.text, source.mentions ?? [], source.command.provider) : parts.join("\n\n"), commandName: source.command ? superWorkerCommandName(source.text) : undefined,
          createId: randomUUID(), submitId: randomUUID(),
          operation: action.kind === "stop" ? "stop" : action.kind === "continue" && action.delivery === "steer" ? "steer" : "submit",
          adoptHistory: action.kind === "create" && action.sessionId ? true : undefined,
          priorTicketStatus, priorAcceptance, priorAcceptanceMessageId,
          ...(priorStage ? { priorStage } : {}),
          ...(priorExecutionState ? { priorExecutionState } : {}),
          ...(priorPauseState ? { priorPauseState } : {}),
          ...(claimRound ? { round: claimRound.round, roundId: claimRound.roundId } : {}),
          dispatchRequestId,
          ...(resumingFromPaused ? { resumingFromPaused: true } : {}),
          ...(replaceSession ? { replaceSession: true } : {}),
          turnId: turns.get(ticket.id), context: action.kind === "create" ? action.context : undefined,
          ...(action.kind === "create" && action.baseBranch ? { baseBranch: action.baseBranch } : {}), phase: "planned",
        }
        state.intents.push(intent); schedule.intents.push(intent)
        ticket.updatedAt = new Date().toISOString()
        if (action.kind !== "stop" && !resumingFromPaused && ticket.status !== "working" && ticket.status !== "attention") ticket.status = "queued"
        note(room, ticket.title, { kind: "dispatch", ticketId: ticket.id, sessionId: intent.sessionId, sourceMessageId: source.id, reason: decision.reason })
      }
      const focus = chosen.size === 1 ? [...chosen][0] : undefined
      userFocus(room, focus); room.pendingQuestion = question
      room.pendingResumeConfirmation = nextResumeConfirmation
      const attachSourceTicket = !!focus && (schedule.intents.length > 0 || schedule.objectives.length > 0 || source.sendAttribution === undefined || source.sendAttribution === focus)
      source.ticketId = attachSourceTicket ? focus : undefined
      source.sessionId = attachSourceTicket ? room.tickets.find(item => item.id === focus)?.sessionId : undefined
      source.state = schedule.intents.length || schedule.objectives.length ? "assigned" : "answered"; source.reason = decision.reason
      applyTurnSendAttribution(room, source, directReplies, schedule.intents.map(intent => intent.ticketId))
      const feedbackFocus = schedule.intents.length || schedule.objectives.length
        ? focus
        : source.sendAttribution !== undefined
          ? (source.sendAttribution ?? undefined)
          : focus
      if (source.sendAttribution === undefined && room.messageLinks && Object.prototype.hasOwnProperty.call(room.messageLinks, source.id) && chosen.size > 0) {
        for (const tid of chosen) appendMessageTicketLinks(room, [source.id], tid)
      }
      schedule.feedbackItems.push(...recordAppliedRouteFeedback({ room, source, focus: feedbackFocus, intents: schedule.intents, publicFeedback: decision.publicFeedback }))
      return schedule
    })
    for (const id of next.objectives) this.#advanceObjective(uid, workspaceId, id)
    for (const intent of next.stops) this.#scheduleStop(uid, intent)
    for (const item of next.feedbackItems) this.#feedback.upsertItem(uid, workspaceId, item)
    this.#feedback.notifySnapshotDirty(uid, workspaceId, messageId)
    for (const pause of next.pauses) {
      this.#scheduleTicketPauseTimeout(uid, workspaceId, pause.ticketId, pause.operationId)
      this.#scheduleTicketPause(uid, workspaceId, pause.ticketId, pause.operationId, actor)
    }
    if (next.handoff) {
      this.#feedback.notifySnapshotDirty(uid, next.handoff.workspaceId, next.handoff.messageId)
      this.#scheduleRoute(uid, next.handoff.workspaceId, next.handoff.messageId)
    }
    for (const intent of next.intents) {
      if (intent.automationDispatch) {
        const roomNow = this.#room(uid, workspaceId)
        const sourceMsg = roomNow.messages.find(m => m.id === messageId)
        const targetTicket = roomNow.tickets.find(t => t.id === intent.ticketId)
        if (targetTicket) {
          await this.#automation.armTicketForDelivery({
            uid,
            workspaceId,
            ticketId: targetTicket.id,
            requirements: sourceMsg?.automationTaskText || targetTicket.scope || targetTicket.title,
            acceptanceCriteria: targetTicket.latestAcceptance ? [targetTicket.latestAcceptance] : [],
            overrides: sourceMsg?.automationOverrides,
            sourceMessageId: messageId,
          })
        }
      }
      if (intent.sessionId) this.#watch(uid, intent.sessionId)
      this.#scheduleDispatch(uid, intent)
    }
  }

  /** Reconcile previously unknown delivery only from durable evidence. This method cannot send work. */
  async #reconcile(uid: string, intent: DispatchIntent) {
    const workers = await projectWorkers(this.#deps, uid)
    const inspection = await inspectDispatchRetryOutcome(workers, intent, uid).catch(() => undefined)
    if (!inspection || inspection.outcome === "unconfirmed") return
    const confirmed = inspection.outcome === "delivered"
    const rejected = inspection.outcome === "retry"
    const reconciled = await this.#transaction(uid, state => {
      const live = state.intents.find(item => item.id === intent.id)
      if (live?.phase !== "uncertain") return undefined
      const room = roomFor(state, intent.roomId)
      const ticket = room.tickets.find(item => item.id === intent.ticketId)
      const original = room.messages.find(item => item.id === intent.messageId)
      if (inspection.session && ticket && !live.sessionId) {
        if (!this.#workerSessions.has(inspection.session.id)) this.#workerSessions.set(inspection.session.id, inspection.session)
        bindWorker(room, ticket, inspection.session, { allowReplace: Boolean(live.resumingFromPaused || live.replaceSession), resetEventSeq: true })
        live.sessionId = inspection.session.id
        live.workspaceId = inspection.session.workspaceId
        ticket.executionWorkspaceId = inspection.session.workspaceId
      }
      live.phase = rejected ? "failed" : "sent"
      live.error = rejected ? inspection.error || "The original worker operation was rejected." : undefined
      if (confirmed) live.inputId = inspection.inputId
      if (ticket && rejected) objectiveDispatchFailed(room, ticket, live)
      if (ticket && confirmed) recoverObjectiveDispatch(room, ticket, live)
      if (original) {
        original.state = rejected ? "failed" : "assigned"
        original.reason = live.error || "The worker journal confirmed receipt."
        if (rejected) bumpVisibleSeq(room, original)
      }
      const snapshot = inspection.snapshot
      if (ticket) {
        const canMutateTicketState = !live.stop && !hasBlockingPause(ticket) && (live.resumingFromPaused === true || ticket.executionState !== "paused")
        if (!rejected && snapshot) {
          rewindTicketSeqForRecoveredDelivery(room, ticket, snapshot, inspection.inputId)
          if (canMutateTicketState && (ticket.status === "blocked" || ticket.executionState === "dispatch_failed" || live.resumingFromPaused)) {
            if (snapshot.turns.some(activeTurn)) {
              ticket.status = "working"
              ticket.executionState = "running"
            } else if (snapshot.inputs.some(i => i.state === "pending" || i.state === "dispatching")) {
              ticket.status = "queued"
              ticket.executionState = "pending_dispatch"
            } else if (!this.progressBoardEnabled && snapshot.turns.at(-1)?.state === "completed") {
              delete ticket.status
            } else {
              ticket.status = "queued"
              ticket.executionState = "pending_dispatch"
            }
            if ([...snapshot.permissions, ...snapshot.elicitations].some(req => req.state === "pending")) {
              ticket.status = "attention"
              ticket.executionState = "waiting_input"
            }
            delete ticket.dispatchError
            if (live.resumingFromPaused) delete ticket.pauseState
            bumpTicketVersion(ticket)
          }
        } else if (rejected && canMutateTicketState) {
          if (live.resumingFromPaused) {
            ticket.stage = "in_progress"
            ticket.executionState = "paused"
            ticket.status = "stopped"
            ticket.dispatchError = live.error
          } else {
            ticket.stage = "in_progress"
            ticket.executionState = "dispatch_failed"
            ticket.status = "blocked"
            ticket.dispatchError = live.error
          }
          bumpTicketVersion(ticket)
        }
      }
      note(room, live.error || "The worker journal confirmed the original delivery.", { kind: "delivery", role: "worker", ticketId: intent.ticketId, sessionId: live.sessionId, sourceMessageId: intent.messageId })
      return { sessionId: live.sessionId, confirmed }
    })
    if (reconciled) {
      const objectiveId = this.#room(uid, intent.roomId).tickets.find(t => t.id === intent.ticketId)?.objectiveId
      if (objectiveId) this.#advanceObjective(uid, intent.roomId, objectiveId)
      const watchSessionId = reconciled.sessionId ?? inspection.session?.id
      if (watchSessionId) {
        this.#watch(uid, watchSessionId)
        if (reconciled.confirmed) this.#replay(uid, watchSessionId)
      }
      this.#feedback.notifySnapshotDirty(uid, intent.roomId, intent.messageId)
    }
  }

  #scheduleTicketPause(uid: string, workspaceId: SuperWorkspaceId, ticketId: string, operationId: string, actor: AgentActor) {
    this.#queue(JSON.stringify(["dispatch", uid, ticketId]), async () => {
      const stateBefore = this.#deps.store.get(uid)
      const roomBefore = stateBefore?.rooms.find(r => r.workspaceId === workspaceId)
      const ticketBefore = roomBefore?.tickets.find(t => t.id === ticketId)
      if (!ticketBefore || ticketBefore.archiveState || ticketBefore.executionState === "paused") return
      const ticketIntents = (stateBefore?.intents ?? []).filter(i => i.roomId === workspaceId && i.ticketId === ticketId && i.operation !== "stop")
      const workers = await projectWorkers(this.#deps, uid)
      const outcome = await executeTicketPause({
        workers,
        ticket: ticketBefore,
        intents: ticketIntents,
        actor,
        authorize: this.#deps.authorize,
        operationId,
      })
      await this.#transaction(uid, state => {
        const liveRoom = roomFor(state, workspaceId)
        const liveTicket = liveRoom.tickets.find(t => t.id === ticketId)
        if (!liveTicket || liveTicket.archiveState) return
        if (!liveTicket.sessionId && outcome.snapshot) {
          if (!this.#workerSessions.has(outcome.snapshot.session.id)) this.#workerSessions.set(outcome.snapshot.session.id, outcome.snapshot.session)
          bindWorker(liveRoom, liveTicket, outcome.snapshot.session)
          liveTicket.executionWorkspaceId = outcome.snapshot.session.workspaceId
        }
        settleTicketPauseOutcome(state, liveRoom, liveTicket, outcome)
      })
      this.#feedback.notifySnapshotDirty(uid, workspaceId)
      if (outcome.snapshot) {
        this.#watch(uid, outcome.snapshot.session.id)
        this.#replay(uid, outcome.snapshot.session.id)
      }
    })
  }

  #scheduleStop(uid: string, intent: DispatchIntent) {
    // A create/submit already on the wire must save its receipt before resolving this request.
    this.#queue(JSON.stringify(["dispatch", uid, intent.ticketId]), async () => {
      const live = this.#deps.store.get(uid)?.intents.find(item => item.id === intent.id)
      if (!live?.stop || !["stopping", "unconfirmed"].includes(live.stop.state)) return
      const result = await projectWorkers(this.#deps, uid)
        .then(workers => stopWorkspaceDispatch(workers, live, this.#deps.authorize))
        .catch(() => ({ state: "unconfirmed" as const, snapshot: undefined, undelivered: false }))
      if (result.state === live.stop.state && (!result.snapshot || !observeWorkerInputs([live], result.snapshot))) {
        if (live.stop.state === "stopping") this.#scheduleStopTimeout(uid, live)
        return
      }
      const outcome = await this.#transaction(uid, state => {
        const saved = state.intents.find(item => item.id === live.id)
        if (!saved?.stop || saved.stop.cancelId !== live.stop!.cancelId) return undefined
        saved.stop.state = result.state
        const room = roomFor(state, saved.roomId)
        const ticket = room.tickets.find(item => item.id === saved.ticketId)
        if (!saved.sessionId && ticket && result.snapshot) {
          if (!this.#workerSessions.has(result.snapshot.session.id)) this.#workerSessions.set(result.snapshot.session.id, result.snapshot.session)
          bindWorker(room, ticket, result.snapshot.session)
          saved.sessionId = result.snapshot.session.id
          ticket.executionWorkspaceId = saved.workspaceId
        }
        if (result.undelivered) withdrawDispatch(state, room, saved, result.snapshot)
        if (result.snapshot) {
          observeWorkerInputs(state.intents, result.snapshot)
          if (result.state === "stopped" && ticket?.status === "queued" && BigInt(ticket.lastEventSeq ?? "0") <= BigInt(result.snapshot.session.lastEventSeq) &&
            !result.snapshot.turns.some(activeTurn) && !result.snapshot.inputs.some(i => i.state === "pending" || i.state === "dispatching") &&
            !state.intents.some(i => i.ticketId === saved.ticketId && !i.stop && (i.phase === "planned" || i.phase === "working"))) {
            ticket.status = "stopped"
            if (room.pendingQuestion?.ticketId === ticket.id) room.pendingQuestion = undefined
          }
        }
        return { roomId: saved.roomId, messageId: saved.messageId, stopState: saved.stop.state }
      })
      if (outcome) {
        if (outcome.stopState === "stopping") this.#scheduleStopTimeout(uid, live)
        else this.#clearStopTimers(uid, live.id)
        this.#feedback.notifySnapshotDirty(uid, outcome.roomId, outcome.messageId)
      }
      if (!live.sessionId && result.snapshot) {
        this.#watch(uid, result.snapshot.session.id)
        this.#replay(uid, result.snapshot.session.id)
      }
    })
  }

  #scheduleDispatch(uid: string, intent: DispatchIntent) {
    this.#queue(JSON.stringify(["dispatch", uid, intent.ticketId]), async () => {
      const current = () => this.#deps.store.get(uid)?.intents.find(item => item.id === intent.id)
      for (const prior of this.#deps.store.get(uid)?.intents ?? []) {
        if (prior.ticketId === intent.ticketId && prior.phase === "uncertain") await this.#reconcile(uid, prior)
      }
      // The predecessor may have created this Ticket's Session after this intent was enqueued.
      const precheckDirty = await this.#transaction(uid, state => {
        const live = state.intents.find(i => i.id === intent.id)
        const room = roomFor(state, intent.roomId)
        const ticket = room.tickets.find(item => item.id === intent.ticketId)
        if (!live || !ticket || live.phase !== "planned") return false
        const parent = ticket.objectiveId ? room.tickets.find(t => t.id === ticket.objectiveId) : undefined
        const assignment = parent?.objective?.assignments.find(a => a.ticketId === ticket.id)
        if (ticketLifecycle(ticket, this.#workerSessions).archiveState || hasBlockingPause(ticket) || parent?.archiveState || assignment && assignment.intentId !== live.id) {
          withdrawDispatch(state, room, live)
          return true
        }
        const earlier = state.intents.slice(0, state.intents.indexOf(live)).find(i => i.ticketId === ticket.id && i.phase === "uncertain")
        if (earlier && live.operation !== "stop") {
          live.phase = "failed"; live.error = "A previous worker operation has no confirmed outcome. Inspect the original session before sending more work."
          const source = room.messages.find(m => m.id === live.messageId)
          if (source) {
            source.state = "failed"; source.reason = live.error
            bumpVisibleSeq(room, source)
          }
          if (live.resumingFromPaused) {
            ticket.stage = "in_progress"
            ticket.executionState = "paused"
            ticket.status = "stopped"
            ticket.dispatchError = live.error
          } else {
            ticket.stage = "in_progress"
            ticket.executionState = "dispatch_failed"
            ticket.status = "blocked"
            ticket.dispatchError = live.error
            ticket.summary = live.error
          }
          bumpTicketVersion(ticket)
          note(room, live.error, { kind: "delivery", role: "worker", ticketId: ticket.id, sourceMessageId: live.messageId })
          return true
        }
        if (!live.sessionId && !live.replaceSession && ticket.sessionId) live.sessionId = ticket.sessionId
        return false
      })
      if (precheckDirty) this.#feedback.notifySnapshotDirty(uid, intent.roomId, intent.messageId)
      const workers = await projectWorkers(this.#deps, uid)
      await deliverSuperIntent({
        workers, current, authorize: this.#deps.authorize, suspended: () => this.#stop.signal.aborted,
        autoApproveNewWorker: () => this.#room(uid, intent.roomId).workerAutoApprove,
        inspectHistory: async (sessionId, authority) => {
          const workspace = knownWorkspace(await this.#deps.workspaces(uid, intent.roomId === null), intent.workspaceId || intent.roomId || "")
          await inspectHistoricalWorker(workers, sessionId, workspace, authority)
        },
        workspace: async () => {
          const selected = current()
          if (!selected || !selected.sessionId && !this.#deps.providers().some(item => item.id === selected.provider)) throw new Error(missingWorkerProvider)
          if (this.#stop.signal.aborted) throw new Error("Workspace agent is stopping")
          const id = intent.roomId || await this.#deps.ensureDefaultWorkspace(uid)
          const workspace = knownWorkspace(await this.#deps.workspaces(uid, intent.roomId === null), id)
          if (selected.workspaceId && selected.workspaceId !== workspace.id) throw new Error("The ticket's execution workspace has changed")
          if (selected.context || selected.sessionId) return { id, context: selected.context || "directory" }
          const gitRoots = await Promise.all(workspace.roots.map(async path => {
            try { await executeGit(["-C", path, "rev-parse", "--verify", "HEAD^{commit}"]); return true }
            catch (error) { if (error instanceof GitPolicyError) throw error; return false }
          }))
          return { id, context: gitRoots.length && gitRoots.every(Boolean) ? "worktree" : "directory" }
        },
        loadAttachments: async keys => {
          if (!this.#deps.attachments) throw new Error("Stored workspace attachments are unavailable")
          return this.#deps.attachments.load(uid, keys)
        },
        checkpoint: async (patch, bound) => {
          await this.#transaction(uid, state => {
            const saved = state.intents.find(item => item.id === intent.id)
            // Archiving can cross a native submit. Its confirmed receipt still belongs in the transcript.
            if (!saved || saved.phase === "withdrawn" && (saved.stop || patch.phase !== "sent" || !saved.sessionId)) throw new Error("Dispatch has been withdrawn")
            Object.assign(saved, patch)
            const room = roomFor(state, saved.roomId)
            const ticket = room.tickets.find(item => item.id === saved.ticketId)!
            if (saved.workspaceId) ticket.executionWorkspaceId = saved.workspaceId
            if (patch.provider && ticket.sessionId === saved.sessionId) ticket.provider = patch.provider
            if (bound) {
              if (!this.#workerSessions.has(bound.id)) this.#workerSessions.set(bound.id, bound)
              bindWorker(room, ticket, bound, Boolean(saved.resumingFromPaused || saved.replaceSession))
            }
            if (saved.phase === "sent" && !saved.stop && !hasBlockingPause(ticket)) {
              if (saved.resumingFromPaused && (ticket.executionState === "paused" || ticket.status === "stopped")) {
                ticket.stage = "in_progress"
                ticket.executionState = ticket.status === "working" ? "running" : "pending_dispatch"
                ticket.status = ticket.status === "working" ? "working" : "queued"
                delete ticket.pauseState
                delete ticket.dispatchError
                delete ticket.legacyOrigin
                bumpTicketVersion(ticket)
              } else if (ticket.executionState === "dispatch_failed") {
                ticket.stage = "in_progress"
                ticket.executionState = ticket.status === "working" ? "running" : "pending_dispatch"
                ticket.status = ticket.status === "working" ? "working" : "queued"
                delete ticket.dispatchError
                bumpTicketVersion(ticket)
              }
            }
            if (saved.inputId && saved.sessionId) {
              const original = room.messages.find(m => m.id === saved.messageId && m.ticketId === saved.ticketId)
              if (original) original.inputId = saved.inputId
              const sourceMsg = original ?? room.messages.find(m => m.id === saved.messageId && m.role === "user")
              persistRoomProcessBranch(room, saved.messageId, sourceMsg?.revision ?? 0, {
                ticketId: saved.ticketId, sessionId: saved.sessionId, inputId: saved.inputId,
                ...(saved.deliveredTurnId ? { turnId: saved.deliveredTurnId } : {}), activityCount: 0,
              })
              for (const report of room.messages) {
                if (report.role !== "worker" || report.sessionId !== saved.sessionId || report.inputId !== saved.inputId) continue
                report.sourceMessageId = saved.messageId
                if (original && report.turnId) original.turnId = report.turnId
              }
            }
            if (saved.phase === "failed" && ticket.objectiveId) objectiveDispatchFailed(room, ticket, saved)
            if (saved.phase === "failed" || saved.phase === "uncertain") {
              const original = room.messages.find(msg => msg.id === saved.messageId)
              if (original) {
                original.state = saved.phase; original.reason = saved.error
                bumpVisibleSeq(room, original)
              }
              const errMsg = saved.error || "Dispatch failed"
              if (saved.resumingFromPaused) {
                // Failed resume MUST remain in the Paused zone on the original card with the failure reason.
                ticket.stage = "in_progress"
                ticket.executionState = "paused"
                ticket.status = "stopped"
                ticket.dispatchError = errMsg
                ticket.pauseState = {
                  ...(ticket.pauseState ?? { requestedAt: new Date().toISOString(), actor: "user" as const }),
                  state: "paused",
                  confirmedAt: ticket.pauseState?.confirmedAt ?? new Date().toISOString(),
                  actor: "user",
                }
              } else {
                ticket.stage = "in_progress"
                ticket.executionState = "dispatch_failed"
                ticket.status = "blocked"
                ticket.dispatchError = errMsg
                if (!ticket.summary) ticket.summary = errMsg
              }
              bumpTicketVersion(ticket)
              note(room, errMsg, { kind: "delivery", role: "worker", ticketId: ticket.id, sessionId: ticket.sessionId, sourceMessageId: saved.messageId })
            }
          })
          if (patch.phase === "failed" || patch.phase === "uncertain" || patch.phase === "sent" || bound || patch.inputId) {
            this.#feedback.notifySnapshotDirty(uid, intent.roomId, intent.messageId)
          }
          if (bound) this.#watch(uid, bound.id)
          const reconciledSessionId = patch.sessionId ?? bound?.id ?? current()?.sessionId
          if (reconciledSessionId) this.#reconcileFeedback(reconciledSessionId, uid)
        },
      })
      const saved = current()
      const parentId = this.#room(uid, intent.roomId).tickets.find(t => t.id === intent.ticketId)?.objectiveId
      if (parentId && saved?.phase === "failed") this.#advanceObjective(uid, intent.roomId, parentId)
      if (saved?.sessionId) this.#replay(uid, saved.sessionId)
    })
  }

  #advanceObjective(uid: string, workspaceId: SuperWorkspaceId, parentId: string) {
    this.#queue(JSON.stringify(["objective", uid, workspaceId, parentId]), async () => {
      const plan = await this.#transaction(uid, state => {
        const room = roomFor(state, workspaceId)
        const parent = room.tickets.find(t => t.id === parentId) as ObjectiveOwner | undefined
        if (!parent?.objective || parent.archiveState) return undefined
        const actor = room.messages.find(m => m.id === parent.objective.sourceMessageId)?.actor
        if (!actor) return undefined
        const intents = advanceObjective(state, room, parent, actor)
        return { intents, parent, actor }
      })
      if (!plan || this.#stop.signal.aborted) return
      this.#feedback.notifySnapshotDirty(uid, workspaceId)
      for (const intent of plan.intents) this.#scheduleDispatch(uid, intent)
      const { parent } = plan
      const decisionId = parent.objective.decisionId
      if (parent.objective.state !== "awaiting_owner" || !decisionId) return
      let decision: OwnerDecision
      try {
        await this.#deps.authorize(plan.actor)
        const state = this.#deps.store.get(uid)
        const coordinator = this.#coordinator(uid, state)
        if (!coordinator) throw new Error(missingCoordinatorProvider)
        const overrides = this.#coordinatorOverrides(uid, state, coordinator.id)
        const opts = await this.#deps.coordinatorOptions(coordinator.id, overrides.model)
        const selection = effectiveCoordinatorProfile(coordinator.template ?? coordinator.id, overrides, opts)
        const raw = await this.#deps.coordinatorModel(coordinator.id)(reviewOwnerEvidence(parent), this.#stop.signal, [], { selection })
        decision = parseOwnerDecision(raw)
        if (decision.disposition === "revise" && !parent.objective.assignments.some(a => a.key === decision.assignmentKey && a.role !== "verify")) throw new Error("The owner did not specify which assignment needs revision")
      } catch (error) {
        if (this.#stop.signal.aborted) return
        decision = { disposition: "blocked" as const, text: errorText(error) }
      }
      if (this.#stop.signal.aborted) return
      const revised = await this.#transaction(uid, state => {
        const room = roomFor(state, workspaceId)
        const live = room.tickets.find(t => t.id === parentId) as ObjectiveOwner | undefined
        if (!live?.objective) return false
        applyOwnerDecision(room, live, decisionId, decision)
        return live.objective.state === "working"
      })
      this.#feedback.notifySnapshotDirty(uid, workspaceId)
      if (revised) this.#advanceObjective(uid, workspaceId, parentId)
    })
  }

  /**
   * `answered` / `skipped` settle the form. `unavailable` keeps it unsettled so a
   * later replay can try again once the coordinator or source actor is ready.
   * A later user message that already owns this ticket is a deliberate skip:
   * chat routing answers the form, and retrying here would loop forever.
   */
  async #answerFromAssignment(uid: string, room: SuperRoom, question: WorkerQuestion, parent: DispatchIntent): Promise<"answered" | "skipped" | "unavailable"> {
    const source = room.messages.find(m => m.id === parent.messageId && m.role === "user" && m.state !== "stopped")
    if (!source?.actor) return "unavailable"
    const state = this.#deps.store.get(uid)
    const coordinator = this.#coordinator(uid, state)
    if (!coordinator) return "unavailable"
    const live = () => questionAssignment(this.#deps.store.get(uid), room.workspaceId, question.ticketId, source.id)
    if (!live().ticket) return "skipped"
    const actor = await this.#deps.authorize(source.actor)
    const overrides = this.#coordinatorOverrides(uid, state, coordinator.id, this.#deps.providers())
    const selection = effectiveCoordinatorProfile(coordinator.template ?? coordinator.id, overrides,
      await this.#deps.coordinatorOptions(coordinator.id, overrides.model))
    const answer = await answerFromAssignment(this.#deps.coordinatorModel(coordinator.id), selection, question, parent.prompt, this.#stop.signal)
    if (!answer) return "skipped"
    if (!live().ticket) return "skipped"
    const workers = await projectWorkers(this.#deps, uid)
    const authorized = await this.#deps.authorize(actor)
    await submitWorkerAnswer(workers, live, answer, authorized, source.id, this.#stop.signal)
    return "answered"
  }

  #replay(uid: string, sessionId: string) {
    if (this.#stop.signal.aborted) return
    const key = JSON.stringify([uid, sessionId])
    const prior = this.#replays.get(key)
    if (prior) { prior.dirty = true; return }
    const slot = { dirty: true }
    this.#replays.set(key, slot)
    this.#track((async () => {
      try {
        do {
          slot.dirty = false
          const state = this.#deps.store.get(uid)
          for (const prior of state?.intents ?? []) if (prior.sessionId === sessionId && prior.phase === "uncertain") await this.#reconcile(uid, prior)
          const room = state?.rooms.find(r => r.tickets.some(t => t.sessionId === sessionId))
          const bound = room?.tickets.find(t => t.sessionId === sessionId)
          if (!room || !bound) { this.#pendingRequests.delete(key); return }
          const snapshot = await (await projectWorkers(this.#deps, uid)).journal.read(sessionId)
          if (snapshot.session.workspaceId !== bound.executionWorkspaceId) { this.#pendingRequests.delete(key); return }
          this.#attribution.observeSnapshot(snapshot)
          const resolvedInputs = await resolveWorkingIntentInputs(state?.intents ?? [], sessionId, snapshot, this.#deps.agents.journal)
          const prevPending = this.#pendingRequests.get(key)
          const requests = ownedPendingRequests(bound, snapshot, state?.intents ?? [])
          const assignedQuestions = requests.flatMap(req => {
            const question = workerQuestion(bound.id, req)
            const parent = question && workerQuestionOwner(bound, snapshot, state?.intents ?? [], question.elicitationId)
            return question && parent ? [{ question, parent }] : []
          })
          const nextPending = requests.length && snapshot.session.archiveState === "active" && snapshot.session.lifecycle === "ready"
            ? { ticketId: bound.id, requests, questions: assignedQuestions.map(item => item.question) }
            : undefined
          const pendingChanged = !isDeepStrictEqual(prevPending, nextPending)
          if (nextPending) this.#pendingRequests.set(key, nextPending)
          else this.#pendingRequests.delete(key)
          const liveForms = new Set(assignedQuestions.map(item => JSON.stringify([uid, sessionId, item.question.elicitationId])))
          for (const settled of this.#settledWorkerAnswers) {
            const [settledUid, settledSession] = JSON.parse(settled) as [string, string, string]
            if (settledUid === uid && settledSession === sessionId && !liveForms.has(settled)) this.#settledWorkerAnswers.delete(settled)
          }
          for (const { question, parent } of assignedQuestions) {
            const formKey = JSON.stringify([uid, sessionId, question.elicitationId])
            if (this.#settledWorkerAnswers.has(formKey) || this.#inflightWorkerAnswers.has(formKey)) continue
            this.#inflightWorkerAnswers.add(formKey)
            this.#track((async () => {
              try {
                const outcome = await this.#answerFromAssignment(uid, room, question, parent)
                if (outcome !== "unavailable") this.#settledWorkerAnswers.add(formKey)
              } finally {
                this.#inflightWorkerAnswers.delete(formKey)
              }
            })())
          }
          let from = bound.lastEventSeq || "0"
          const through = BigInt(snapshot.session.lastEventSeq)
          let notifiedInLoop = false
          let pageHadTerminal = false
          while (!this.#stop.signal.aborted && BigInt(from) < through) {
            // Events can arrive between reading the snapshot and fetching its history.
            // Apply later events with their own snapshot so an older running turn cannot mask completion.
            const events = await this.#deps.agents.journal.history(sessionId, from, 200)
            const page = events.filter(event => BigInt(event.seq) <= through)
            if (page.length < events.length) slot.dirty = true
            if (!page.length || BigInt(page.at(-1)!.seq) <= BigInt(from)) break
            if (bound.objectiveId && page.some(e => e.kind === "turn" && !activeTurn(e.payload as AgentTurn))) pageHadTerminal = true
            let projectedFeedback: SuperEventProjectionFeedback | undefined
            let completedTurnHandback: { turnId: string; eventSeq: string; turnState: string; finalText: string; actor: AgentActor } | undefined
            await this.#transaction(uid, state => {
              const liveRoom = roomFor(state, room.workspaceId)
              const ticket = liveRoom.tickets.find(t => t.id === bound.id && t.sessionId === sessionId)
              if (ticket) {
                const priorMsgCount = liveRoom.messages.length
                for (const [intentId, matchedInputId] of resolvedInputs) {
                  const liveIntent = state.intents.find(i => i.id === intentId && !i.inputId)
                  if (liveIntent) liveIntent.inputId = matchedInputId
                }
                ticket.provider = snapshot.session.provider
                observeWorkerInputs(state.intents, snapshot)
                projectSuperEvents(liveRoom, ticket, page, snapshot, state.intents, feedback => { projectedFeedback = feedback }, {
                  evaluateDelivery: this.#deps.evaluateDelivery,
                  enforceDeliveryGate: this.progressBoardEnabled,
                })
                syncTicketSnapshotStatus(ticket, snapshot, state.intents)
                const newResult = liveRoom.messages.slice(priorMsgCount).findLast(m => m.workerEvent === "result" && m.ticketId === ticket.id && m.turnId)
                if (newResult?.turnId) {
                  const turn = snapshot.turns.find(t => t.id === newResult.turnId)
                  const matchingIntent = state.intents.find(i =>
                    i.ticketId === ticket.id
                    && i.sessionId === sessionId
                    && (i.deliveredTurnId === newResult.turnId || (newResult.inputId && i.inputId === newResult.inputId)))
                  const staleResultRound = Boolean(ticket.roundId && matchingIntent && matchingIntent.roundId !== ticket.roundId)
                  const sourceActor = liveRoom.messages.findLast(m => m.role === "user" && m.actor && (!m.ticketId || m.ticketId === ticket.id))?.actor
                    ?? { kind: "user", userId: uid, deviceId: "worker-event" }
                  if (turn?.state === "completed" && !staleResultRound) {
                    completedTurnHandback = {
                      turnId: turn.id,
                      eventSeq: ticket.lastDeliveredSeq ?? ticket.lastEventSeq ?? snapshot.session.lastEventSeq,
                      turnState: turn.state,
                      finalText: newResult.text,
                      actor: sourceActor,
                    }
                  }
                }
              }
            })
            publishProjectedWorkerFeedback({ uid, workspaceId: room.workspaceId, room: this.#room(uid, room.workspaceId), projected: projectedFeedback, hub: this.#feedback })
            if (completedTurnHandback) {
              void this.#automation.observeWorkerTurnCompleted({
                uid,
                workspaceId: room.workspaceId,
                ticketId: bound.id,
                ...completedTurnHandback,
              }).catch(error => console.error("Automation turn handback failed:", errorText(error)))
            }
            notifiedInLoop = true
            from = page.at(-1)!.seq
          }
          // A fast turn can finish while the input receipt is still being committed.
          // Its terminal event is already consumed when that commit requests the next replay.
          const last = snapshot.turns.at(-1)
          const pending = snapshot.inputs.some(i => i.state === "pending" || i.state === "dispatching")
          const observed = this.#room(uid, room.workspaceId).tickets.find(t => t.id === bound.id)
          let tailDirty = false
          if (last && !activeTurn(last) && !pending && observed?.status === "queued" && from === snapshot.session.lastEventSeq
            && (!this.progressBoardEnabled || last.state === "cancelled" && observed.executionState === "paused")) {
            const settled = await this.#transaction(uid, current => {
              const r = roomFor(current, room.workspaceId)
              const t = r.tickets.find(t => t.id === bound.id)
              if (!t || t.status !== "queued" || hasBlockingPause(t) || t.lastEventSeq !== from || current.intents.some(i => i.ticketId === t.id && (i.phase === "planned" || i.phase === "working"))) return false
              if (this.progressBoardEnabled && (last.state !== "cancelled" || t.executionState !== "paused")) return false
              if (r.messages.some(m => m.workerEvent === "result" && m.sessionId === sessionId && m.turnId === last.id)) {
                t.status = last.state === "completed" ? undefined : last.state === "cancelled" ? "stopped" : "blocked"
                if (t.status === "stopped" && r.pendingQuestion?.ticketId === t.id) r.pendingQuestion = undefined
                return true
              }
              return false
            })
            if (settled) tailDirty = true
          }
          if (bound.objectiveId && (pageHadTerminal || room.messages.some(m => m.sessionId === sessionId && m.workerEvent === "result" && !m.objectiveAttempt))) {
            const original = await objectiveReportTail(this.#deps.agents.journal, uid, this.#room(uid, room.workspaceId), bound,
              snapshot, state?.intents ?? [], resolvedInputs, actor => this.#deps.authorize(actor))
            const changed = await this.#transaction(uid, state => {
              const liveRoom = roomFor(state, room.workspaceId)
              const ticket = liveRoom.tickets.find(t => t.id === bound.id)
              if (!ticket) return
              for (const [intentId, inputId] of resolvedInputs) {
                const intent = state.intents.find(i => i.id === intentId)
                if (intent && !intent.inputId) intent.inputId = inputId
              }
              return observeObjectiveResult(state, liveRoom, ticket, snapshot, original)
            })
            if (changed) this.#advanceObjective(uid, room.workspaceId, bound.objectiveId)
          }
          const intents = this.#deps.store.get(uid)?.intents ?? []
          // A fast steer can be delivered before the front desk checkpoints its input receipt.
          if (observeWorkerInputs(intents, snapshot)) {
            const inputsChanged = await this.#transaction(uid, current => observeWorkerInputs(current.intents, snapshot))
            if (inputsChanged) tailDirty = true
          }
          if (tailDirty || (pendingChanged && !notifiedInLoop)) {
            this.#feedback.notifySnapshotDirty(uid, room.workspaceId)
          }
          this.#reconcileFeedback(sessionId, uid)
          for (const intent of intents) {
            if (intent.sessionId === sessionId && (intent.stop?.state === "stopping" || intent.stop?.state === "unconfirmed")) this.#scheduleStop(uid, intent)
          }
        } while (slot.dirty && !this.#stop.signal.aborted)
        this.#failedReplays.delete(key)
      } catch (error) {
        this.#pendingRequests.delete(key)
        this.#failedReplays.add(key)
        throw error
      } finally { this.#replays.delete(key) }
    })())
  }
}
