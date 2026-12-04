<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch, type Component } from "vue"
import { useI18n } from "vue-i18n"
import { Archive, Check, CircleAlert, CircleDashed, CirclePause, Clock, Eye, History, Info, ListChecks, LoaderCircle, MessageCircleQuestion, Pause, Pencil, Play, Quote, RotateCcw, RotateCw, Square, TriangleAlert } from "@lucide/vue"
import { resolveTicketBoardState, type SuperTicket } from "@deskfleet/protocol/super-agent"
import "../../styles/progress-board.css"

const props = defineProps<{
  ticket: SuperTicket
  busy?: boolean
  canArchive: boolean
  canRestore: boolean
  touch?: boolean
  expanded?: boolean
  /** Paused-zone cards drop the scope excerpt and the state chip so the 1/4 zone fits a whole card. */
  compact?: boolean
  /** The composer currently quotes this card. */
  quoted?: boolean
  /** The pause / resume / retry request for this card is still in flight. */
  pending?: "pause" | "resume" | "retry"
  submitSupplement?: (payload: { ticketId: string; title: string; scope: string; acceptance: string; expectedVersion?: number }) => Promise<boolean>
}>()

const emit = defineEmits<{
  toggleView: [ticket: SuperTicket]
  quote: [ticket: SuperTicket]
  archive: [ticket: SuperTicket]
  restore: [ticket: SuperTicket]
  pause: [ticket: SuperTicket]
  resume: [ticket: SuperTicket]
  retryDispatch: [ticket: SuperTicket]
  supplement: [payload: { ticketId: string; title: string; scope: string; acceptance: string; expectedVersion?: number }]
}>()

const { t } = useI18n()
const boardState = computed(() => resolveTicketBoardState(props.ticket))
const latestDelivery = computed(() => props.ticket.deliveries?.at(-1))
const humanChecks = computed(() => latestDelivery.value?.humanChecks ?? [])

const editing = ref(false)
const editTitle = ref("")
const editScope = ref("")
const editAcceptance = ref("")
const editTitleInput = useTemplateRef<HTMLInputElement>("editTitleInput")
let composing = false

watch(() => props.ticket.id, () => {
  editing.value = false
})

function openEdit() {
  editTitle.value = props.ticket.title
  editScope.value = props.ticket.scope
  editAcceptance.value = props.ticket.latestAcceptance ?? ""
  editing.value = true
  void nextTick(() => editTitleInput.value?.focus())
}

function cancelEdit() {
  editing.value = false
  composing = false
}

function onEditEscape(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.isComposing || composing || event.keyCode === 229) return
  cancelEdit()
}

async function submitEdit() {
  if (props.busy) return
  const title = editTitle.value.trim()
  if (!title) return
  const payload = {
    ticketId: props.ticket.id,
    title,
    scope: editScope.value.trim() || title,
    acceptance: editAcceptance.value.trim(),
    expectedVersion: props.ticket.stateVersion,
  }
  if (props.submitSupplement) {
    const ok = await props.submitSupplement(payload)
    if (ok) {
      editing.value = false
      composing = false
    }
    return
  }
  emit("supplement", payload)
  editing.value = false
}

function onEditEnter(event: KeyboardEvent) {
  if (props.busy || event.isComposing || composing || event.keyCode === 229) return
  event.preventDefault()
  void submitEdit()
}

type Tone = "accent" | "warning" | "danger" | "muted"
type StateChip = { tone: Tone; icon: Component; label: string; live?: boolean; spin?: boolean }

/**
 * Execution state as icon + label + tone. The column already says Backlog,
 * Completed, or Archived, so only in Progress cards carry a state chip; the
 * paused zone is labelled by its own header.
 */
const stateChip = computed<StateChip | undefined>(() => {
  const { column, executionState, isPausedZone } = boardState.value
  if (column !== "in_progress" || (isPausedZone && props.compact)) return undefined
  const label = t(`superAgent.board.execState.${executionState}`)
  if (isPausedZone) return { tone: "muted", icon: CirclePause, label }
  switch (executionState) {
    case "running":
      return { tone: "accent", icon: LoaderCircle, label, live: true }
    case "waiting_input":
      return { tone: "warning", icon: MessageCircleQuestion, label }
    case "dispatch_failed":
      return { tone: "danger", icon: CircleAlert, label }
    case "pausing":
      return { tone: "warning", icon: LoaderCircle, label, spin: true }
    case "pause_unconfirmed":
      return { tone: "danger", icon: TriangleAlert, label }
    case "pending_dispatch":
      return { tone: "muted", icon: Clock, label }
    default:
      return { tone: "muted", icon: CircleDashed, label }
  }
})

/** A delivered card leads with what was delivered; the original scope stays in the expanded details. */
const showScope = computed(() => !editing.value && !props.compact && Boolean(props.ticket.scope) && props.ticket.scope !== props.ticket.title
  && !(boardState.value.column === "completed" && latestDelivery.value))
const showRound = computed(() => (props.ticket.round ?? 0) > 0 && boardState.value.column !== "backlog" && !props.compact)
const archivedFromLabel = computed(() => boardState.value.column === "archived" && boardState.value.archivedFrom
  ? t(`superAgent.board.archivedFrom.${boardState.value.archivedFrom}`)
  : undefined)
const errorText = computed(() => (boardState.value.executionState === "dispatch_failed" || boardState.value.isPausedZone) && props.ticket.dispatchError
  ? props.ticket.dispatchError
  : undefined)
/** The rail repeats the chip's tone so a column of cards can be read by its edges. */
const railTone = computed<Tone | undefined>(() => stateChip.value?.tone ?? (humanChecks.value.length ? "warning" : undefined))

type CardAction = { key: string; label: string; icon?: Component; primary?: boolean; pending?: boolean; disabled?: boolean; run: () => void }

/**
 * The exact action set per column and state. One action per card is primary
 * (accent, with an icon); the rest stay quiet text so they never compete with
 * the title. Archive and restore keep their shared trailing slot.
 */
const actions = computed<CardAction[]>(() => {
  const { column, executionState, isPausedZone } = boardState.value
  const list: CardAction[] = []
  const locked = props.busy || Boolean(props.pending)
  const view = (label: string) => list.push({ key: "view", label, icon: Eye, run: () => emit("toggleView", props.ticket) })
  // The quoted state lives on the action itself: adding a chip row would push the action bar out of a short zone.
  const quote = (label: string, primary = false) => list.push({
    key: "quote",
    label: props.quoted ? t("superAgent.board.actions.quoted") : label,
    icon: props.quoted ? Check : Quote,
    primary: primary || props.quoted,
    run: () => emit("quote", props.ticket),
  })
  if (column === "backlog") {
    list.push({ key: "supplement", label: t("superAgent.board.actions.supplement"), icon: Pencil, disabled: locked, run: openEdit })
    quote(t("superAgent.board.actions.quote"), true)
  } else if (column === "in_progress" && !isPausedZone) {
    view(t("superAgent.board.actions.view"))
    quote(t("superAgent.board.actions.quote"), executionState === "waiting_input")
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
    view(t("superAgent.board.actions.view"))
    quote(t("superAgent.board.actions.quote"))
    list.push({ key: "resume", label: t("superAgent.board.actions.resumeTicket"), icon: Play, primary: true, pending: props.pending === "resume", disabled: locked, run: () => emit("resume", props.ticket) })
  } else if (column === "completed") {
    view(t("superAgent.board.actions.viewDelivery"))
    quote(t("superAgent.board.actions.feedbackInOa"), true)
  } else if (column === "archived") {
    view(t("superAgent.board.actions.view"))
  }
  for (const action of list) if (action.key === "view" || action.key === "quote") action.disabled = locked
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

function actionClass(primary = false) {
  return [
    "inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 text-xs font-medium leading-5 ui-motion disabled:opacity-50",
    props.touch ? "min-h-11 px-2.5" : "min-h-6",
    primary ? "text-ui-accent hover:bg-ui-accent/10" : "text-ui-text-muted hover:bg-ui-hover hover:text-ui-text",
  ]
}
</script>

<template>
  <article
    :data-board-card="ticket.id"
    :data-board-card-column="boardState.column"
    :data-board-card-exec="boardState.executionState"
    :data-board-card-quoted="quoted ? '' : undefined"
    :data-pb-tone="railTone"
    :data-pb-rail="railTone && !compact ? '' : undefined"
    :aria-busy="pending ? true : undefined"
    tabindex="-1"
    class="pb-card relative flex min-w-0 flex-col squircle-lg border border-ui-border bg-ui-surface shadow-ui-card"
    :class="compact ? 'gap-1 p-2' : 'gap-1.5 p-2.5'"
  >
    <h4 class="m-0 min-w-0 break-words font-semibold leading-snug text-ui-text" :class="compact ? 'line-clamp-2 text-[13px]' : 'text-sm'" :title="compact ? ticket.title : undefined">
      {{ ticket.title }}
    </h4>

    <div v-if="stateChip || showRound || archivedFromLabel" class="flex flex-wrap items-center gap-1">
      <span
        v-if="stateChip"
        data-board-card-badge
        :data-pb-tone="stateChip.tone"
        class="pb-chip inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-xs font-medium leading-none"
      >
        <span v-if="stateChip.live" class="ui-status-dot ui-status-live" aria-hidden="true" />
        <component :is="stateChip.icon" v-else :size="12" :class="stateChip.spin && 'animate-spin motion-reduce:animate-none'" aria-hidden="true" />
        {{ stateChip.label }}
      </span>
      <span v-if="showRound" data-board-card-round class="inline-flex items-center rounded-full bg-ui-badge px-1.5 py-0.5 text-xs leading-none text-ui-text-muted">
        {{ t("superAgent.board.roundBadge", { round: ticket.round }) }}
      </span>
      <span v-if="archivedFromLabel" data-board-card-archived-from class="inline-flex items-center gap-1 rounded-full bg-ui-badge px-1.5 py-0.5 text-xs leading-none text-ui-text-muted">
        <History :size="12" aria-hidden="true" />{{ archivedFromLabel }}
      </span>
    </div>

    <p v-if="showScope" class="m-0 line-clamp-2 break-words text-xs leading-relaxed text-ui-text-muted">
      {{ ticket.scope }}
    </p>

    <!-- Callouts: each one is an icon plus a sentence, so the reason never depends on the tint. -->
    <p v-if="errorText" data-board-card-error data-pb-tone="danger" class="pb-callout m-0 flex items-start gap-1.5 text-xs leading-snug">
      <CircleAlert :size="14" class="mt-px shrink-0" aria-hidden="true" />
      <span class="min-w-0 break-words">{{ errorText }}</span>
    </p>
    <p v-else-if="boardState.executionState === 'pause_unconfirmed'" data-board-card-unconfirmed data-pb-tone="danger" class="pb-callout m-0 flex items-start gap-1.5 text-xs leading-snug">
      <TriangleAlert :size="14" class="mt-px shrink-0" aria-hidden="true" />
      <span class="min-w-0 break-words">{{ t("superAgent.board.unconfirmedPauseHint", { reason: ticket.pauseState?.unconfirmedReason || stateChip?.label }) }}</span>
    </p>
    <p v-if="boardState.isPausedZone && ticket.pauseState?.pendingDecision" data-board-card-pending-decision data-pb-tone="warning" class="pb-callout m-0 flex items-start gap-1.5 text-xs leading-snug">
      <MessageCircleQuestion :size="14" class="mt-px shrink-0" aria-hidden="true" />
      <span class="min-w-0 break-words">{{ t("superAgent.board.pendingDecisionHint", { text: ticket.pauseState.pendingDecision }) }}</span>
    </p>
    <p v-if="boardState.isPausedZone && ticket.pauseState?.sessionResumable === false" data-board-card-non-resumable data-pb-tone="muted" class="pb-callout m-0 flex items-start gap-1.5 text-xs leading-snug">
      <Info :size="14" class="mt-px shrink-0" aria-hidden="true" />
      <span class="min-w-0 break-words">{{ t("superAgent.board.nonResumableHint") }}</span>
    </p>
    <p v-if="boardState.legacyOrigin === 'legacy_stopped_unclassified'" data-board-card-legacy-stopped data-pb-tone="muted" class="pb-callout m-0 flex items-start gap-1.5 text-xs leading-snug">
      <History :size="14" class="mt-px shrink-0" aria-hidden="true" />
      <span class="min-w-0 break-words">{{ t("superAgent.board.legacyStoppedHint") }}</span>
    </p>

    <p v-if="boardState.column === 'completed' && latestDelivery" data-board-card-delivery-summary class="m-0 line-clamp-2 break-words text-xs leading-relaxed text-ui-text">
      {{ latestDelivery.summary }}
    </p>
    <div v-if="boardState.column === 'completed' && humanChecks.length && !expanded" data-board-card-checks data-pb-tone="warning" class="pb-callout flex items-start gap-1.5 text-xs leading-snug">
      <ListChecks :size="14" class="mt-px shrink-0" aria-hidden="true" />
      <div class="min-w-0">
        <p class="m-0 font-medium">{{ t("superAgent.board.awaitingAcceptance", { count: humanChecks.length }) }}</p>
        <ul class="m-0 mt-1 flex flex-col gap-1">
          <li v-for="(item, idx) in humanChecks.slice(0, 2)" :key="idx" class="flex gap-1.5 break-words">
            <Square :size="12" class="mt-0.5 shrink-0" aria-hidden="true" />
            <span class="min-w-0">{{ item }}</span>
          </li>
          <li v-if="humanChecks.length > 2" class="text-ui-text-muted">{{ t("superAgent.board.moreChecks", { count: humanChecks.length - 2 }) }}</li>
        </ul>
      </div>
    </div>

    <!-- Expanded read-only details / delivery evidence -->
    <div v-if="expanded && !editing" data-board-card-details class="flex flex-col gap-2 border-t border-ui-border pt-2 text-xs leading-relaxed text-ui-text-muted">
      <div v-if="ticket.scope">
        <p class="m-0 font-medium text-ui-text">{{ t("superAgent.board.scopeLabel") }}</p>
        <p class="m-0 whitespace-pre-wrap break-words text-ui-text">{{ ticket.scope }}</p>
      </div>
      <div v-if="ticket.latestAcceptance">
        <p class="m-0 font-medium text-ui-text">{{ t("superAgent.board.latestAcceptance") }}</p>
        <p class="m-0 whitespace-pre-wrap break-words text-ui-text">{{ ticket.latestAcceptance }}</p>
      </div>
      <template v-if="latestDelivery">
        <div v-if="latestDelivery.evidence.length">
          <p class="m-0 font-medium text-ui-text">{{ t("superAgent.board.deliveryEvidence") }}</p>
          <ul class="m-0 flex flex-col gap-0.5 text-ui-text">
            <li v-for="(item, idx) in latestDelivery.evidence" :key="idx" class="flex gap-1.5 break-words">
              <span aria-hidden="true" class="shrink-0">·</span>
              <span class="min-w-0">{{ item }}</span>
            </li>
          </ul>
        </div>
        <div v-if="humanChecks.length">
          <p class="m-0 font-medium text-ui-text">{{ t("superAgent.board.deliveryChecks") }}</p>
          <ul class="m-0 flex flex-col gap-1 text-ui-text">
            <li v-for="(item, idx) in humanChecks" :key="idx" class="flex gap-1.5 break-words">
              <Square :size="12" class="mt-0.5 shrink-0" aria-hidden="true" />
              <span class="min-w-0">{{ item }}</span>
            </li>
          </ul>
        </div>
        <details v-if="(ticket.deliveries?.length ?? 0) > 1">
          <summary class="cursor-pointer font-medium text-ui-text">
            {{ t("superAgent.board.deliveryHistory", { count: ticket.deliveries!.length }) }}
          </summary>
          <ul class="mt-1 flex flex-col gap-1 text-ui-text">
            <li v-for="entry in ticket.deliveries" :key="`${entry.round}-${entry.deliveredAt}`" class="break-words">
              <span class="text-ui-text-muted">{{ t("superAgent.board.roundBadge", { round: entry.round }) }}</span> {{ entry.summary }}
            </li>
          </ul>
        </details>
      </template>
    </div>

    <!-- Inline Backlog supplement form -->
    <form v-if="editing && boardState.column === 'backlog'" data-board-supplement-form class="flex flex-col gap-2 border-t border-ui-border pt-2" @submit.prevent="submitEdit" @keydown.escape="onEditEscape">
      <div class="flex flex-col gap-1">
        <label :for="`board-edit-title-${ticket.id}`" class="text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.titleLabel") }}</label>
        <input
          :id="`board-edit-title-${ticket.id}`"
          ref="editTitleInput"
          v-model="editTitle"
          type="text"
          class="ui-input text-xs"
          required
          @compositionstart="composing = true"
          @compositionend="composing = false"
          @keydown.enter="onEditEnter"
        >
      </div>
      <div class="flex flex-col gap-1">
        <label :for="`board-edit-scope-${ticket.id}`" class="text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.scopeLabel") }}</label>
        <textarea
          :id="`board-edit-scope-${ticket.id}`"
          v-model="editScope"
          rows="2"
          class="ui-input text-xs"
          @compositionstart="composing = true"
          @compositionend="composing = false"
        />
      </div>
      <div class="flex flex-col gap-1">
        <label :for="`board-edit-acceptance-${ticket.id}`" class="text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.acceptanceLabel") }}</label>
        <input
          :id="`board-edit-acceptance-${ticket.id}`"
          v-model="editAcceptance"
          type="text"
          class="ui-input text-xs"
          @compositionstart="composing = true"
          @compositionend="composing = false"
          @keydown.enter="onEditEnter"
        >
      </div>
      <div class="flex items-center justify-end gap-1.5">
        <button type="button" :class="[actionClass(), 'px-2']" @click="cancelEdit">
          {{ t("superAgent.board.cancel") }}
        </button>
        <button type="submit" :disabled="busy || !editTitle.trim()" class="inline-flex min-h-7 items-center gap-1 rounded-md bg-ui-action px-2.5 text-xs font-medium text-ui-action-text ui-motion hover:bg-ui-action-hover disabled:bg-ui-action-disabled disabled:text-ui-text-faint">
          {{ t("superAgent.board.saveChanges") }}
        </button>
      </div>
    </form>

    <!-- Per-column action bar (exact actions per specification, NO daily start button, NO drag) -->
    <footer v-if="!editing" class="flex flex-wrap items-center gap-x-1 gap-y-0.5 border-t border-ui-border/60 pt-1.5">
      <button
        v-for="action in actions"
        :key="action.key"
        type="button"
        :data-board-action="action.key"
        :aria-label="`${action.label} · ${ticket.title}`"
        :aria-expanded="action.key === 'view' ? Boolean(expanded) : undefined"
        :aria-busy="action.pending"
        :disabled="action.disabled"
        :class="actionClass(action.primary)"
        @click="action.run"
      >
        <LoaderCircle v-if="action.pending" :size="13" class="animate-spin motion-reduce:animate-none" aria-hidden="true" />
        <component :is="action.icon" v-else-if="action.icon && action.primary" :size="13" aria-hidden="true" />
        {{ action.label }}
      </button>

      <!-- Trailing archive / restore slot: Restore sits in the exact same position as Archive -->
      <div class="ml-auto flex shrink-0 items-center" data-board-archive-slot>
        <button
          v-if="trailingAction"
          type="button"
          :data-board-action="trailingAction.key"
          :aria-label="`${trailingAction.label} · ${ticket.title}`"
          :disabled="trailingAction.disabled"
          :class="actionClass(trailingAction.primary)"
          @click="trailingAction.run"
        >
          <component :is="trailingAction.icon" v-if="trailingAction.primary" :size="13" aria-hidden="true" />
          {{ trailingAction.label }}
        </button>
      </div>
    </footer>
  </article>
</template>
