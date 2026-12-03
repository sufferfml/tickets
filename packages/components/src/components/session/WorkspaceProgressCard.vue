<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from "vue"
import { useI18n } from "vue-i18n"
import { resolveTicketBoardState, type SuperTicket } from "@deskfleet/protocol/super-agent"

const props = defineProps<{
  ticket: SuperTicket
  busy?: boolean
  canArchive: boolean
  canRestore: boolean
  touch?: boolean
  expanded?: boolean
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

const execBadgeLabel = computed(() => t(`superAgent.board.execState.${boardState.value.executionState}`))
const execBadgeTone = computed(() => {
  switch (boardState.value.executionState) {
    case "dispatch_failed":
    case "pause_unconfirmed":
      return "border-ui-danger/40 bg-ui-danger/10 text-ui-danger"
    case "waiting_input":
    case "pausing":
      return "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
    case "running":
      return "border-ui-accent/40 bg-ui-accent/10 text-ui-accent"
    default:
      return "border-ui-border bg-ui-hover/60 text-ui-text-muted"
  }
})

const actionBtnClass = computed(() => [
  "inline-flex items-center rounded px-2 py-0.5 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent disabled:opacity-50",
  props.touch ? "min-h-11" : "min-h-6",
])
</script>

<template>
  <article
    :data-board-card="ticket.id"
    :data-board-card-column="boardState.column"
    :data-board-card-exec="boardState.executionState"
    class="flex min-w-0 flex-col gap-1.5 rounded-md border border-ui-border bg-ui-surface p-2.5 text-xs shadow-xs"
  >
    <div class="flex min-w-0 items-start justify-between gap-2">
      <h4 class="m-0 min-w-0 flex-1 break-words text-sm font-medium leading-snug text-ui-text">
        {{ ticket.title }}
      </h4>
      <span
        v-if="boardState.column === 'in_progress'"
        data-board-card-badge
        class="shrink-0 rounded-full border px-1.5 py-0.5 text-[11px] leading-none"
        :class="execBadgeTone"
      >
        {{ execBadgeLabel }}
      </span>
      <span
        v-else-if="boardState.column === 'completed' && (ticket.round ?? 0) > 0"
        data-board-card-round
        class="shrink-0 rounded-full border border-ui-border bg-ui-hover/60 px-1.5 py-0.5 text-[11px] leading-none text-ui-text-muted"
      >
        {{ t("superAgent.board.roundBadge", { round: ticket.round }) }}
      </span>
    </div>

    <p v-if="!editing && ticket.scope && ticket.scope !== ticket.title" class="m-0 line-clamp-2 break-words text-xs text-ui-text-muted">
      {{ ticket.scope }}
    </p>

    <p v-if="boardState.executionState === 'dispatch_failed' && ticket.dispatchError" data-board-card-error class="m-0 break-words text-[11px] text-ui-danger">
      {{ ticket.dispatchError }}
    </p>
    <p v-else-if="boardState.isPausedZone && ticket.dispatchError" data-board-card-error class="m-0 break-words text-[11px] text-ui-danger">
      {{ ticket.dispatchError }}
    </p>
    <p v-else-if="boardState.executionState === 'pause_unconfirmed'" data-board-card-unconfirmed class="m-0 break-words text-[11px] text-ui-danger">
      {{ t("superAgent.board.unconfirmedPauseHint", { reason: ticket.pauseState?.unconfirmedReason || execBadgeLabel }) }}
    </p>
    <p v-if="boardState.isPausedZone && ticket.pauseState?.pendingDecision" data-board-card-pending-decision class="m-0 break-words text-[11px] text-ui-text-muted">
      {{ t("superAgent.board.pendingDecisionHint", { text: ticket.pauseState.pendingDecision }) }}
    </p>
    <p v-if="boardState.isPausedZone && ticket.pauseState?.sessionResumable === false" data-board-card-non-resumable class="m-0 break-words text-[11px] text-ui-text-muted">
      {{ t("superAgent.board.nonResumableHint") }}
    </p>
    <p v-if="boardState.legacyOrigin === 'legacy_stopped_unclassified'" data-board-card-legacy-stopped class="m-0 break-words text-[11px] text-ui-text-muted">
      {{ t("superAgent.board.legacyStoppedHint") }}
    </p>

    <p v-if="boardState.column === 'completed' && latestDelivery" data-board-card-delivery-summary class="m-0 line-clamp-2 break-words text-xs text-ui-text">
      {{ latestDelivery.summary }}
    </p>

    <p v-if="boardState.column === 'archived' && boardState.archivedFrom" data-board-card-archived-from class="m-0 text-[11px] text-ui-text-muted">
      {{ t(`superAgent.board.archivedFrom.${boardState.archivedFrom}`) }}
    </p>

    <!-- Expanded read-only details / delivery evidence -->
    <div v-if="expanded && !editing" data-board-card-details class="mt-1 flex flex-col gap-1.5 border-t border-ui-border pt-1.5 text-[11px] text-ui-text-muted">
      <p v-if="ticket.scope" class="m-0 whitespace-pre-wrap break-words text-ui-text">{{ ticket.scope }}</p>
      <p v-if="ticket.latestAcceptance" class="m-0 whitespace-pre-wrap break-words">
        {{ t("superAgent.acceptance", { text: ticket.latestAcceptance }) }}
      </p>
      <template v-if="latestDelivery">
        <div class="flex flex-col gap-1">
          <span class="font-medium text-ui-text">{{ t("superAgent.board.deliverySummary") }}</span>
          <p class="m-0 whitespace-pre-wrap break-words text-ui-text">{{ latestDelivery.summary }}</p>
        </div>
        <div v-if="latestDelivery.evidence.length" class="flex flex-col gap-0.5">
          <span class="font-medium text-ui-text">{{ t("superAgent.board.deliveryEvidence") }}</span>
          <ul class="m-0 list-disc pl-4">
            <li v-for="(item, idx) in latestDelivery.evidence" :key="idx" class="break-words">{{ item }}</li>
          </ul>
        </div>
        <div v-if="latestDelivery.humanChecks.length" class="flex flex-col gap-0.5">
          <span class="font-medium text-ui-text">{{ t("superAgent.board.deliveryChecks") }}</span>
          <ul class="m-0 list-disc pl-4">
            <li v-for="(item, idx) in latestDelivery.humanChecks" :key="idx" class="break-words">{{ item }}</li>
          </ul>
        </div>
        <details v-if="(ticket.deliveries?.length ?? 0) > 1" class="mt-0.5">
          <summary class="cursor-pointer font-medium text-ui-text">
            {{ t("superAgent.board.deliveryHistory", { count: ticket.deliveries!.length }) }}
          </summary>
          <ul class="mt-1 list-disc pl-4">
            <li v-for="entry in ticket.deliveries" :key="`${entry.round}-${entry.deliveredAt}`" class="break-words">
              {{ t("superAgent.board.roundBadge", { round: entry.round }) }}: {{ entry.summary }}
            </li>
          </ul>
        </details>
      </template>
    </div>

    <!-- Inline Backlog supplement form -->
    <form v-if="editing && boardState.column === 'backlog'" data-board-supplement-form class="mt-1 flex flex-col gap-1.5 border-t border-ui-border pt-1.5" @submit.prevent="submitEdit" @keydown.escape="onEditEscape">
      <div class="flex flex-col gap-0.5">
        <label :for="`board-edit-title-${ticket.id}`" class="text-[11px] font-medium text-ui-text-muted">{{ t("superAgent.board.titleLabel") }}</label>
        <input
          :id="`board-edit-title-${ticket.id}`"
          ref="editTitleInput"
          v-model="editTitle"
          type="text"
          class="ui-input min-h-7 w-full text-xs"
          required
          @compositionstart="composing = true"
          @compositionend="composing = false"
          @keydown.enter="onEditEnter"
        >
      </div>
      <div class="flex flex-col gap-0.5">
        <label :for="`board-edit-scope-${ticket.id}`" class="text-[11px] font-medium text-ui-text-muted">{{ t("superAgent.board.scopeLabel") }}</label>
        <textarea
          :id="`board-edit-scope-${ticket.id}`"
          v-model="editScope"
          rows="2"
          class="ui-input w-full text-xs"
          @compositionstart="composing = true"
          @compositionend="composing = false"
        />
      </div>
      <div class="flex flex-col gap-0.5">
        <label :for="`board-edit-acceptance-${ticket.id}`" class="text-[11px] font-medium text-ui-text-muted">{{ t("superAgent.board.acceptanceLabel") }}</label>
        <input
          :id="`board-edit-acceptance-${ticket.id}`"
          v-model="editAcceptance"
          type="text"
          class="ui-input min-h-7 w-full text-xs"
          @compositionstart="composing = true"
          @compositionend="composing = false"
          @keydown.enter="onEditEnter"
        >
      </div>
      <div class="flex items-center justify-end gap-1.5 pt-0.5">
        <button type="button" :class="[actionBtnClass, 'text-ui-text-muted hover:bg-ui-hover']" @click="cancelEdit">
          {{ t("superAgent.board.cancel") }}
        </button>
        <button type="submit" :disabled="busy || !editTitle.trim()" :class="[actionBtnClass, 'bg-ui-accent text-white hover:opacity-90']">
          {{ t("superAgent.board.saveChanges") }}
        </button>
      </div>
    </form>

    <!-- Per-column action bar (exact actions per specification, NO daily start button, NO drag) -->
    <div v-if="!editing" class="mt-0.5 flex flex-wrap items-center justify-between gap-1 border-t border-ui-border/60 pt-1.5">
      <div class="flex flex-wrap items-center gap-1">
        <template v-if="boardState.column === 'backlog'">
          <button
            type="button"
            data-board-action="supplement"
            :aria-label="`${t('superAgent.board.actions.supplement')} · ${ticket.title}`"
            :disabled="busy"
            :class="[actionBtnClass, 'text-ui-text hover:bg-ui-hover']"
            @click="openEdit"
          >
            {{ t("superAgent.board.actions.supplement") }}
          </button>
          <button
            type="button"
            data-board-action="quote"
            :aria-label="`${t('superAgent.board.actions.quote')} · ${ticket.title}`"
            :class="[actionBtnClass, 'text-ui-accent hover:bg-ui-hover']"
            @click="emit('quote', ticket)"
          >
            {{ t("superAgent.board.actions.quote") }}
          </button>
        </template>

        <template v-else-if="boardState.column === 'in_progress' && !boardState.isPausedZone">
          <button
            type="button"
            data-board-action="view"
            :aria-expanded="Boolean(expanded)"
            :aria-label="`${t('superAgent.board.actions.view')} · ${ticket.title}`"
            :class="[actionBtnClass, 'text-ui-text hover:bg-ui-hover']"
            @click="emit('toggleView', ticket)"
          >
            {{ t("superAgent.board.actions.view") }}
          </button>
          <button
            type="button"
            data-board-action="quote"
            :aria-label="`${t('superAgent.board.actions.quote')} · ${ticket.title}`"
            :class="[actionBtnClass, 'text-ui-accent hover:bg-ui-hover']"
            @click="emit('quote', ticket)"
          >
            {{ t("superAgent.board.actions.quote") }}
          </button>
          <button
            v-if="boardState.executionState === 'dispatch_failed' && ticket.canRetryDispatch"
            type="button"
            data-board-action="retry-dispatch"
            :aria-label="`${t('superAgent.board.actions.retryDispatch')} · ${ticket.title}`"
            :disabled="busy"
            :class="[actionBtnClass, 'text-ui-accent hover:bg-ui-hover']"
            @click="emit('retryDispatch', ticket)"
          >
            {{ t("superAgent.board.actions.retryDispatch") }}
          </button>
          <button
            type="button"
            data-board-action="pause"
            :aria-label="`${t(boardState.executionState === 'pause_unconfirmed' ? 'superAgent.board.actions.retryPause' : 'superAgent.board.actions.pauseTicket')} · ${ticket.title}`"
            :disabled="busy || boardState.executionState === 'pausing'"
            :class="[actionBtnClass, 'text-ui-text hover:bg-ui-hover']"
            @click="emit('pause', ticket)"
          >
            {{ t(boardState.executionState === "pause_unconfirmed" ? "superAgent.board.actions.retryPause" : "superAgent.board.actions.pauseTicket") }}
          </button>
        </template>

        <template v-else-if="boardState.isPausedZone">
          <button
            type="button"
            data-board-action="view"
            :aria-expanded="Boolean(expanded)"
            :aria-label="`${t('superAgent.board.actions.view')} · ${ticket.title}`"
            :class="[actionBtnClass, 'text-ui-text hover:bg-ui-hover']"
            @click="emit('toggleView', ticket)"
          >
            {{ t("superAgent.board.actions.view") }}
          </button>
          <button
            type="button"
            data-board-action="quote"
            :aria-label="`${t('superAgent.board.actions.quote')} · ${ticket.title}`"
            :class="[actionBtnClass, 'text-ui-accent hover:bg-ui-hover']"
            @click="emit('quote', ticket)"
          >
            {{ t("superAgent.board.actions.quote") }}
          </button>
          <button
            type="button"
            data-board-action="resume"
            :aria-label="`${t('superAgent.board.actions.resumeTicket')} · ${ticket.title}`"
            :disabled="busy"
            :class="[actionBtnClass, 'text-ui-accent hover:bg-ui-hover']"
            @click="emit('resume', ticket)"
          >
            {{ t("superAgent.board.actions.resumeTicket") }}
          </button>
        </template>

        <template v-else-if="boardState.column === 'completed'">
          <button
            type="button"
            data-board-action="view"
            :aria-expanded="Boolean(expanded)"
            :aria-label="`${t('superAgent.board.actions.viewDelivery')} · ${ticket.title}`"
            :class="[actionBtnClass, 'text-ui-text hover:bg-ui-hover']"
            @click="emit('toggleView', ticket)"
          >
            {{ t("superAgent.board.actions.viewDelivery") }}
          </button>
          <button
            type="button"
            data-board-action="quote"
            :aria-label="`${t('superAgent.board.actions.feedbackInOa')} · ${ticket.title}`"
            :class="[actionBtnClass, 'text-ui-accent hover:bg-ui-hover']"
            @click="emit('quote', ticket)"
          >
            {{ t("superAgent.board.actions.feedbackInOa") }}
          </button>
        </template>

        <template v-else-if="boardState.column === 'archived'">
          <button
            type="button"
            data-board-action="view"
            :aria-expanded="Boolean(expanded)"
            :aria-label="`${t('superAgent.board.actions.view')} · ${ticket.title}`"
            :class="[actionBtnClass, 'text-ui-text hover:bg-ui-hover']"
            @click="emit('toggleView', ticket)"
          >
            {{ t("superAgent.board.actions.view") }}
          </button>
        </template>
      </div>

      <!-- Trailing archive / restore slot: Restore sits in the exact same position as Archive -->
      <div class="flex shrink-0 items-center" data-board-archive-slot>
        <button
          v-if="boardState.column !== 'archived' && boardState.canHumanArchive && canArchive"
          type="button"
          data-board-action="archive"
          :aria-label="`${t('superAgent.board.actions.archive')} · ${ticket.title}`"
          :disabled="busy"
          :class="[actionBtnClass, 'text-ui-text-muted hover:bg-ui-hover hover:text-ui-text']"
          @click="emit('archive', ticket)"
        >
          {{ t("superAgent.board.actions.archive") }}
        </button>
        <button
          v-else-if="boardState.column === 'archived' && boardState.canHumanRestore && canRestore"
          type="button"
          data-board-action="restore"
          :aria-label="`${t('superAgent.board.actions.restore')} · ${ticket.title}`"
          :disabled="busy"
          :class="[actionBtnClass, 'text-ui-accent hover:bg-ui-hover']"
          @click="emit('restore', ticket)"
        >
          {{ t("superAgent.board.actions.restore") }}
        </button>
      </div>
    </div>
  </article>
</template>
