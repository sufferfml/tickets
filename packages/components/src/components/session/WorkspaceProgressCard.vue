<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch, type Component } from "vue"
import { useI18n } from "vue-i18n"
import { Archive, Check, CircleAlert, CircleDashed, CircleDot, CirclePause, Clock, Focus, History, Info, LoaderCircle, MapPin, MessageCircleQuestion, Pause, Pencil, Play, Quote, RotateCcw, RotateCw, TriangleAlert } from "@lucide/vue"
import { resolveTicketBoardState, type SuperTicket } from "@deskfleet/protocol/super-agent"
import PendingReplyIcon from "../common/PendingReplyIcon.vue"
import SessionWorkingIndicator from "../sidebar/SessionWorkingIndicator.vue"
import BoardCardActions from "./BoardCardActions.vue"
import WorkspaceBacklogEditor, { type BacklogEdit } from "./WorkspaceBacklogEditor.vue"
import "../../styles/progress-board.css"

const props = defineProps<{
  ticket: SuperTicket
  waitingReply?: boolean
  waitingPermission?: boolean
  busy?: boolean
  canArchive: boolean
  canRestore: boolean
  touch?: boolean
  focused?: boolean
  canLocate?: boolean
  /** Paused-zone cards share the state label in their section header. */
  compact?: boolean
  /** The composer currently quotes this card. */
  quoted?: boolean
  /** The pause / resume / retry request for this card is still in flight. */
  pending?: "pause" | "resume" | "retry"
  submitEdit?: (payload: BacklogEdit) => Promise<boolean>
}>()

const emit = defineEmits<{
  view: [ticket: SuperTicket]
  focusTicket: [ticket: SuperTicket]
  locateTicket: [ticket: SuperTicket]
  quote: [ticket: SuperTicket]
  archive: [ticket: SuperTicket]
  restore: [ticket: SuperTicket]
  pause: [ticket: SuperTicket]
  resume: [ticket: SuperTicket]
  retryDispatch: [ticket: SuperTicket]
  edit: [payload: BacklogEdit]
}>()

const { t } = useI18n()
const boardState = computed(() => resolveTicketBoardState(props.ticket))
const pausing = computed(() => boardState.value.column === "in_progress" && !boardState.value.isPausedZone
  && (boardState.value.executionState === "pausing" || props.pending === "pause"))

const editing = ref(false)
const cardElement = useTemplateRef<HTMLElement>("cardElement")
watch(() => props.ticket.id, () => { editing.value = false })

function closeEdit() {
  const returnFocus = cardElement.value?.contains(document.activeElement)
  editing.value = false
  if (returnFocus) void nextTick(() => cardElement.value?.querySelector<HTMLButtonElement>('[data-board-actions-trigger]')?.focus())
}

type Tone = "accent" | "warning" | "danger" | "muted"
type StateChip = { tone: Tone; icon: Component; label: string; emphasis?: boolean }

/**
 * Execution state as a small icon plus its label. The column already says
 * Backlog, Completed, or Archived, so only in Progress cards carry a state;
 * the paused zone is labelled by its own header. Only the icon takes the
 * state's tone, and only the states waiting on the human also colour the label,
 * so a calm board still shows at a glance what needs an answer.
 */
const stateChip = computed<StateChip | undefined>(() => {
  const { column, executionState, isPausedZone } = boardState.value
  if (pausing.value || props.waitingPermission || props.waitingReply || column !== "in_progress" || (isPausedZone && props.compact)) return undefined
  const label = t(`superAgent.board.execState.${executionState}`)
  if (isPausedZone) return { tone: "muted", icon: CirclePause, label }
  switch (executionState) {
    case "running":
      return { tone: "accent", icon: CircleDot, label }
    case "waiting_input":
      return undefined
    case "dispatch_failed":
      return { tone: "danger", icon: CircleAlert, label, emphasis: true }
    case "pause_unconfirmed":
      return { tone: "danger", icon: TriangleAlert, label, emphasis: true }
    case "pending_dispatch":
      return { tone: "muted", icon: Clock, label }
    default:
      return { tone: "muted", icon: CircleDashed, label }
  }
})

const showReply = computed(() => props.waitingReply || (!props.waitingPermission && boardState.value.column === "in_progress" && boardState.value.executionState === "waiting_input"))

const titleButton = useTemplateRef<HTMLButtonElement>("titleButton")
function openDetails() {
  if (editing.value) return
  titleButton.value?.focus({ preventScroll: true })
  emit("view", props.ticket)
}
const errorText = computed(() => boardState.value.column !== "archived" && (boardState.value.executionState === "dispatch_failed" || boardState.value.isPausedZone) && props.ticket.dispatchError
  ? props.ticket.dispatchError
  : undefined)

type CardAction = { key: string; label: string; icon: Component; primary?: boolean; pending?: boolean; disabled?: boolean; run: () => void }

/**
 * Actions follow the resolved lifecycle and permission flags. Archive and
 * restore occupy the same trailing position.
 */
const actions = computed<CardAction[]>(() => {
  const { column, executionState, isPausedZone } = boardState.value
  const list: CardAction[] = []
  const locked = props.busy || Boolean(props.pending)
  // Keep confirmation in the quote action so selecting it does not add a row.
  const quote = (primary = false) => list.push({
    key: "quote",
    label: t(props.quoted ? "superAgent.board.actions.quoted" : "superAgent.board.actions.quote"),
    icon: props.quoted ? Check : Quote,
    primary: primary || props.quoted,
    disabled: locked,
    run: () => emit("quote", props.ticket),
  })
  if (column === "backlog") {
    list.push({ key: "edit", label: t("superAgent.board.actions.edit"), icon: Pencil, disabled: locked, run: () => { editing.value = true } })
    quote(true)
  } else if (column === "in_progress" && !isPausedZone) {
    quote(executionState === "waiting_input")
    if (executionState === "dispatch_failed" && props.ticket.canRetryDispatch) {
      list.push({ key: "retry-dispatch", label: t("superAgent.board.actions.retryDispatch"), icon: RotateCw, primary: true, pending: props.pending === "retry", disabled: locked, run: () => emit("retryDispatch", props.ticket) })
    }
    const unconfirmed = executionState === "pause_unconfirmed"
    list.push({
      key: "pause",
      label: t(unconfirmed ? "superAgent.board.actions.retryPause" : "superAgent.board.actions.pauseTicket"),
      icon: Pause,
      primary: unconfirmed,
      pending: props.pending === "pause",
      disabled: locked || executionState === "pausing",
      run: () => emit("pause", props.ticket),
    })
  } else if (isPausedZone) {
    quote()
    list.push({ key: "resume", label: t("superAgent.board.actions.resumeTicket"), icon: Play, primary: true, pending: props.pending === "resume", disabled: locked, run: () => emit("resume", props.ticket) })
  } else if (column === "completed") {
    list.push(
      { key: "focus", label: t(props.focused ? "superAgent.exitFocusTicket" : "superAgent.focusTicket", { name: props.ticket.title }), icon: Focus, primary: props.focused, run: () => emit("focusTicket", props.ticket) },
      { key: "locate", label: t("superAgent.locateTicketMessage", { name: props.ticket.title }), icon: MapPin, disabled: !props.canLocate, run: () => emit("locateTicket", props.ticket) },
    )
    quote()
  }
  return list
})

const trailingAction = computed<CardAction | undefined>(() => {
  const { column, canHumanArchive, canHumanRestore } = boardState.value
  const locked = props.busy || Boolean(props.pending)
  if (column !== "archived" && canHumanArchive && props.canArchive) {
    return { key: "archive", label: t("superAgent.board.actions.archive"), icon: Archive, disabled: locked, run: () => emit("archive", props.ticket) }
  }
  if (column === "archived" && canHumanRestore && props.canRestore) {
    return { key: "restore", label: t("superAgent.board.actions.restore"), icon: RotateCcw, primary: true, disabled: locked, run: () => emit("restore", props.ticket) }
  }
  return undefined
})
</script>

<template>
  <article
    ref="cardElement"
    :data-board-card="ticket.id"
    :data-board-card-column="boardState.column"
    :data-open="editing || undefined"
    :data-sa-accent-slot="ticket.accentSlot"
    :data-board-card-exec="boardState.executionState"
    :data-board-card-quoted="quoted ? '' : undefined"
    :aria-busy="pending ? true : undefined"
    :aria-labelledby="`pb-title-${ticket.id}`"
    :data-touch="touch || undefined"
    tabindex="-1"
    @click="openDetails"
    class="pb-card sa-ticket-accent relative flex min-w-0 shrink-0 flex-col rounded-lg"
  >
    <div class="pb-card-head">
      <div class="min-w-0">
        <h4 :id="`pb-title-${ticket.id}`" class="pb-card-title m-0 min-w-0 text-sm font-medium leading-5">
          <button ref="titleButton" type="button" data-board-card-title
            :title="ticket.title" aria-haspopup="dialog" :disabled="editing"
            class="w-full cursor-pointer text-start"
            :class="boardState.column === 'archived' ? 'block truncate' : 'line-clamp-3 break-words [overflow-wrap:anywhere]'"
            @click.stop="openDetails">{{ ticket.title }}</button>
        </h4>
        <SessionWorkingIndicator v-if="pausing" state="pausing" data-board-card-badge />
        <span v-else-if="showReply || waitingPermission" data-board-card-badge class="inline-flex items-center gap-1">
          <PendingReplyIcon v-if="showReply" />
          <SessionWorkingIndicator v-if="waitingPermission" state="permission" />
        </span>
        <span
          v-else-if="stateChip"
          data-board-card-badge
          :data-pb-tone="stateChip.tone"
          class="inline-flex items-center gap-1 text-xs leading-5 text-ui-text-muted"
          :class="stateChip.emphasis && 'pb-emphasis font-medium'"
        >
          <component :is="stateChip.icon" :size="14" class="shrink-0 text-[var(--pb-tone)]" aria-hidden="true" />
          {{ stateChip.label }}
        </span>
        <!-- Callouts: each one is an icon plus a sentence, so the reason never depends on the tint. -->
        <p v-if="boardState.isPausedZone && ticket.pauseState?.pendingDecision" data-board-card-pending-decision data-pb-tone="warning" class="pb-callout m-0 flex items-start gap-1 text-xs leading-5">
          <MessageCircleQuestion :size="14" class="mt-[3px] shrink-0" aria-hidden="true" />
          <span class="min-w-0 break-words">{{ t("superAgent.board.pendingDecisionHint", { text: ticket.pauseState.pendingDecision }) }}</span>
        </p>
        <p v-if="errorText" data-board-card-error data-pb-tone="danger" class="pb-callout m-0 flex items-start gap-1 text-xs leading-5">
          <CircleAlert :size="14" class="mt-[3px] shrink-0" aria-hidden="true" />
          <span class="min-w-0 break-words">{{ errorText }}</span>
        </p>
        <p v-else-if="!pausing && boardState.column !== 'archived' && boardState.executionState === 'pause_unconfirmed'" data-board-card-unconfirmed data-pb-tone="danger" class="pb-callout m-0 flex items-start gap-1 text-xs leading-5">
          <TriangleAlert :size="14" class="mt-[3px] shrink-0" aria-hidden="true" />
          <span class="min-w-0 break-words">{{ t("superAgent.board.unconfirmedPauseHint", { reason: ticket.pauseState?.unconfirmedReason || stateChip?.label }) }}</span>
        </p>
        <p v-if="boardState.isPausedZone && ticket.pauseState?.sessionResumable === false" data-board-card-non-resumable data-pb-tone="muted" class="pb-callout m-0 flex items-start gap-1 text-xs leading-5">
          <Info :size="14" class="mt-[3px] shrink-0" aria-hidden="true" />
          <span class="min-w-0 break-words">{{ t("superAgent.board.nonResumableHint") }}</span>
        </p>
        <p v-if="boardState.column !== 'archived' && boardState.legacyOrigin === 'legacy_stopped_unclassified'" data-board-card-legacy-stopped data-pb-tone="muted" class="pb-callout m-0 flex items-start gap-1 text-xs leading-5">
          <History :size="14" class="mt-[3px] shrink-0" aria-hidden="true" />
          <span class="min-w-0 break-words">{{ t("superAgent.board.legacyStoppedHint") }}</span>
        </p>
      </div>
      <button v-if="trailingAction?.key === 'restore'"
        type="button" data-board-action="restore"
        :aria-label="`${trailingAction.label} · ${ticket.title}`" :title="trailingAction.label"
        :disabled="trailingAction.disabled" class="pb-card-tools pb-icon-action self-center"
        @click.stop="trailingAction.run()"
      >
        <component :is="trailingAction.icon" :size="15" class="pointer-events-none" aria-hidden="true" />
      </button>
      <BoardCardActions v-else-if="!editing && (actions.length || trailingAction)" v-slot="{ close }"
        :label="t('superAgent.board.actions.more', { name: ticket.title })">
        <button
          v-for="action in actions"
          :key="action.key"
          type="button"
          :data-board-action="action.key"
          :aria-label="['edit', 'focus', 'locate'].includes(action.key) ? action.label : `${action.label} · ${ticket.title}`"
          :title="action.label"
          :aria-pressed="action.key === 'focus' ? Boolean(focused) : undefined"
          :aria-busy="action.pending"
          :disabled="action.disabled"
          class="pb-icon-action"
          :class="action.primary && 'pb-action-primary'"
          @click="close(); action.run()"
        >
          <LoaderCircle v-if="action.pending && action.key !== 'pause'" :size="15" class="animate-spin motion-reduce:animate-none" aria-hidden="true" />
          <component :is="action.icon" v-else :size="15" aria-hidden="true" />
        </button>
        <span v-if="trailingAction" data-board-archive-slot>
          <button
            type="button"
            :data-board-action="trailingAction.key"
            :aria-label="`${trailingAction.label} · ${ticket.title}`"
            :title="trailingAction.label"
            :disabled="trailingAction.disabled"
            class="pb-icon-action"
            @click="close(); trailingAction.run()"
          >
            <component :is="trailingAction.icon" :size="15" aria-hidden="true" />
          </button>
        </span>
      </BoardCardActions>
    </div>
    <Transition name="pb-region">
      <div v-if="editing && boardState.column === 'backlog'" class="pb-card-content" @click.stop>
        <WorkspaceBacklogEditor :ticket="ticket" :busy="busy" :touch="touch" :submit="submitEdit"
          @close="closeEdit" @edit="emit('edit', $event)" />
      </div>
    </Transition>
  </article>
</template>
