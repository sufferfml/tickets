<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from "vue"
import { useI18n } from "vue-i18n"
import { Archive, CircleAlert, CircleCheck, CirclePause, CirclePlay, Inbox, Info, Kanban, ListChecks, MessageCircleQuestion, Plus, X } from "@lucide/vue"
import { resolveTicketBoardState, type SuperTicket } from "@deskfleet/protocol/super-agent"
import { ticketAwaitsAcceptance, ticketNeedsHuman } from "../../services/progress-board-attention.ts"
import "../../styles/progress-board.css"
import WorkspaceProgressCard from "./WorkspaceProgressCard.vue"

const props = defineProps<{
  tickets: readonly SuperTicket[]
  busy?: boolean
  touch?: boolean
  canArchiveTicket: (ticket: SuperTicket) => boolean
  /** Ticket the composer currently quotes, so its card can show it. */
  quotedTicketId?: string
  /** Pause / resume / retry request still in flight, shown on the card that owns it. */
  pendingAction?: { ticketId: string; action: "pause" | "resume" | "retry" }
  /** Last failed board operation, surfaced next to the board instead of only under it. */
  actionError?: string
  submitCreateBacklog?: (payload: { title: string; scope?: string; acceptance?: string }) => Promise<boolean>
  submitSupplementBacklog?: (payload: { ticketId: string; title: string; scope: string; acceptance: string; expectedVersion?: number }) => Promise<boolean>
}>()

const emit = defineEmits<{
  close: []
  createBacklog: [payload: { title: string; scope?: string; acceptance?: string }]
  supplementBacklog: [payload: { ticketId: string; title: string; scope: string; acceptance: string; expectedVersion?: number }]
  quoteTicket: [ticket: SuperTicket]
  archiveTicket: [ticket: SuperTicket]
  restoreTicket: [ticket: SuperTicket]
  pauseTicket: [ticket: SuperTicket]
  resumeTicket: [ticket: SuperTicket]
  retryDispatch: [ticket: SuperTicket]
}>()

const { t } = useI18n()

const board = useTemplateRef<HTMLElement>("board")
const creatingBacklog = ref(false)
const newTitle = ref("")
const newScope = ref("")
const newAcceptance = ref("")
const newTitleInput = useTemplateRef<HTMLInputElement>("newTitleInput")
const expandedCardId = ref<string>()
let composing = false

watch(creatingBacklog, open => {
  if (open) void nextTick(() => newTitleInput.value?.focus())
})

const grouped = computed(() => {
  const backlog: SuperTicket[] = []
  const inProgressActive: SuperTicket[] = []
  const paused: SuperTicket[] = []
  const completed: SuperTicket[] = []
  const archived: SuperTicket[] = []
  for (const ticket of props.tickets) {
    const resolved = resolveTicketBoardState(ticket)
    if (resolved.column === "backlog") backlog.push(ticket)
    else if (resolved.column === "completed") completed.push(ticket)
    else if (resolved.column === "archived") archived.push(ticket)
    else if (resolved.isPausedZone) paused.push(ticket)
    else inProgressActive.push(ticket)
  }
  return { backlog, inProgressActive, paused, completed, archived }
})

/**
 * What the board is for, in one line: what is running, what is waiting on the
 * human, and what was delivered but still needs a human check. Each count jumps
 * to its first card, which matters when a column scrolls or the window is narrow.
 */
const summary = computed(() => {
  let running = 0
  let needsYou = 0
  let awaiting = 0
  let needsYouId: string | undefined
  let awaitingId: string | undefined
  for (const ticket of props.tickets) {
    const resolved = resolveTicketBoardState(ticket)
    if (resolved.column === "in_progress" && !resolved.isPausedZone && resolved.executionState === "running") running++
    if (ticketNeedsHuman(ticket)) {
      needsYou++
      needsYouId ??= ticket.id
    }
    if (ticketAwaitsAcceptance(ticket)) {
      awaiting++
      awaitingId ??= ticket.id
    }
  }
  return { running, needsYou, awaiting, paused: grouped.value.paused.length, needsYouId, awaitingId }
})

function jump(selector: string) {
  const target = board.value?.querySelector<HTMLElement>(selector)
  if (!target) return
  const reduced = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  target.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: reduced ? "auto" : "smooth" })
  target.focus({ preventScroll: true })
}

function jumpToCard(ticketId: string | undefined) {
  if (ticketId) jump(`[data-board-card="${CSS.escape(ticketId)}"]`)
}

function toggleCardDetails(ticket: SuperTicket) {
  const opening = expandedCardId.value !== ticket.id
  expandedCardId.value = opening ? ticket.id : undefined
  if (!opening) return
  void nextTick(() => {
    const card = board.value?.querySelector<HTMLElement>(`[data-board-card="${CSS.escape(ticket.id)}"]`)
    const body = card?.parentElement
    if (!card || !body || card.getBoundingClientRect().top >= body.getBoundingClientRect().top) return
    const reduced = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
    card.scrollIntoView?.({ block: "start", behavior: reduced ? "auto" : "smooth" })
  })
}

async function submitNewBacklog() {
  if (props.busy) return
  const title = newTitle.value.trim()
  if (!title) return
  const payload = {
    title,
    scope: newScope.value.trim() || undefined,
    acceptance: newAcceptance.value.trim() || undefined,
  }
  if (props.submitCreateBacklog) {
    const ok = await props.submitCreateBacklog(payload)
    if (!ok) return
  } else {
    emit("createBacklog", payload)
  }
  newTitle.value = ""
  newScope.value = ""
  newAcceptance.value = ""
  creatingBacklog.value = false
  composing = false
}

function cancelNewBacklog() {
  creatingBacklog.value = false
  composing = false
}

function onNewEscape(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.isComposing || composing || event.keyCode === 229) return
  cancelNewBacklog()
}

function onNewEnter(event: KeyboardEvent) {
  if (props.busy || event.isComposing || composing || event.keyCode === 229) return
  event.preventDefault()
  void submitNewBacklog()
}

const pendingFor = (ticket: SuperTicket) => props.pendingAction?.ticketId === ticket.id ? props.pendingAction.action : undefined

const IN_PROGRESS_COLUMN = '[data-board-column="in_progress"]'
const PAUSED_ZONE = '[data-board-paused-zone]'
</script>

<template>
  <div data-progress-board-backdrop class="absolute inset-0 z-30 flex min-h-0 flex-col">
    <section
      id="workspace-progress-board"
      ref="board"
      data-progress-board
      role="dialog"
      aria-modal="false"
      aria-labelledby="progress-board-title"
      class="pb-board flex h-[min(66.6667dvh,calc(100%-2rem))] max-h-[66.6667dvh] min-h-56 w-full shrink-0 flex-col border-b border-ui-border bg-ui-surface shadow-ui-popover"
    >
      <header class="flex shrink-0 items-center gap-3 border-b border-ui-border px-4 py-2">
        <div class="flex min-w-0 items-center gap-2">
          <span class="inline-flex shrink-0 items-center justify-center rounded-lg bg-ui-accent/10 p-1.5 text-ui-accent" aria-hidden="true">
            <Kanban :size="15" />
          </span>
          <h2 id="progress-board-title" class="m-0 truncate text-[15px] font-semibold text-ui-text">
            {{ t("superAgent.board.title") }}
          </h2>
        </div>

        <div class="flex min-w-0 flex-1 flex-wrap items-center gap-1" role="group" :aria-label="t('superAgent.board.summaryLabel')">
          <button
            v-if="summary.running"
            type="button"
            data-board-jump="running"
            :title="t('superAgent.board.jumpHint')"
            :class="touch ? 'min-h-11' : 'min-h-6'"
            class="inline-flex items-center gap-1.5 rounded-full bg-ui-hover px-2 text-xs text-ui-text-muted ui-motion hover:bg-ui-active hover:text-ui-text"
            @click="jump(IN_PROGRESS_COLUMN)"
          >
            <span class="ui-status-dot ui-status-live text-ui-accent" aria-hidden="true" />
            {{ t("superAgent.board.summary.running") }}
            <span class="font-semibold text-ui-text tabular-nums">{{ summary.running }}</span>
          </button>
          <button
            v-if="summary.needsYou"
            type="button"
            data-board-jump="needs-you"
            data-pb-tone="warning"
            :title="t('superAgent.board.jumpHint')"
            :class="touch ? 'min-h-11' : 'min-h-6'"
            class="inline-flex items-center gap-1.5 rounded-full bg-ui-hover px-2 text-xs text-ui-text-muted ui-motion hover:bg-ui-active hover:text-ui-text"
            @click="jumpToCard(summary.needsYouId)"
          >
            <MessageCircleQuestion :size="13" class="shrink-0 text-[var(--pb-tone)]" aria-hidden="true" />
            {{ t("superAgent.board.summary.needsYou") }}
            <span class="font-semibold text-ui-text tabular-nums">{{ summary.needsYou }}</span>
          </button>
          <button
            v-if="summary.awaiting"
            type="button"
            data-board-jump="awaiting-acceptance"
            data-pb-tone="warning"
            :title="t('superAgent.board.jumpHint')"
            :class="touch ? 'min-h-11' : 'min-h-6'"
            class="inline-flex items-center gap-1.5 rounded-full bg-ui-hover px-2 text-xs text-ui-text-muted ui-motion hover:bg-ui-active hover:text-ui-text"
            @click="jumpToCard(summary.awaitingId)"
          >
            <ListChecks :size="13" class="shrink-0 text-[var(--pb-tone)]" aria-hidden="true" />
            {{ t("superAgent.board.summary.awaitingAcceptance") }}
            <span class="font-semibold text-ui-text tabular-nums">{{ summary.awaiting }}</span>
          </button>
          <button
            v-if="summary.paused"
            type="button"
            data-board-jump="paused"
            :title="t('superAgent.board.jumpHint')"
            :class="touch ? 'min-h-11' : 'min-h-6'"
            class="inline-flex items-center gap-1.5 rounded-full bg-ui-hover px-2 text-xs text-ui-text-muted ui-motion hover:bg-ui-active hover:text-ui-text"
            @click="jump(PAUSED_ZONE)"
          >
            <CirclePause :size="13" class="shrink-0" aria-hidden="true" />
            {{ t("superAgent.board.summary.paused") }}
            <span class="font-semibold text-ui-text tabular-nums">{{ summary.paused }}</span>
          </button>
        </div>

        <p class="pb-hint m-0 flex min-w-0 shrink items-center gap-1.5 truncate text-xs text-ui-text-muted">
          <Info :size="13" class="shrink-0" aria-hidden="true" />
          <span class="truncate">{{ t("superAgent.board.noActionHint") }}</span>
        </p>
        <button
          type="button"
          data-progress-board-close
          :aria-label="t('superAgent.board.close')"
          :class="touch ? 'min-h-11 min-w-11' : 'min-h-7 min-w-7'"
          class="inline-flex shrink-0 items-center justify-center rounded-md text-ui-text-muted ui-motion hover:bg-ui-hover hover:text-ui-text"
          @click="emit('close')"
        >
          <X :size="15" aria-hidden="true" />
        </button>
      </header>

      <p v-if="actionError" role="alert" class="m-0 flex shrink-0 items-start gap-1.5 border-b border-ui-danger/20 bg-ui-danger/8 px-4 py-1.5 text-xs leading-snug text-ui-danger">
        <CircleAlert :size="14" class="mt-px shrink-0" aria-hidden="true" />
        <span class="min-w-0 break-words">{{ actionError }}</span>
      </p>

      <!-- Fixed 4-column horizontal layout; independent vertical scroll per column, horizontal scroll on narrow windows -->
      <div data-board-columns class="pb-columns-scroll min-h-0 min-w-0 flex-1 overflow-x-auto overflow-y-hidden">
        <div class="pb-columns h-full min-h-0 px-4 py-3">
          <!-- Column 1: Backlog -->
          <section
            data-board-column="backlog"
            aria-labelledby="board-col-backlog"
            tabindex="-1"
            class="pb-column flex min-h-0 min-w-0 flex-col squircle-xl border border-ui-border bg-ui-canvas"
          >
            <div class="flex shrink-0 items-center justify-between gap-2 px-3 py-2">
              <div class="flex min-w-0 items-center gap-1.5">
                <Inbox :size="14" class="shrink-0 text-ui-text-muted" aria-hidden="true" />
                <h3 id="board-col-backlog" class="m-0 truncate text-[13px] font-semibold text-ui-text">{{ t("superAgent.board.columns.backlog") }}</h3>
                <span class="inline-flex min-w-5 items-center justify-center rounded-full bg-ui-badge px-1.5 text-[11px] leading-5 text-ui-text-muted tabular-nums">{{ grouped.backlog.length }}</span>
              </div>
              <button
                type="button"
                data-board-backlog-new
                :aria-expanded="creatingBacklog"
                :class="[touch ? 'min-h-11 px-2.5' : 'min-h-6 px-1.5', creatingBacklog && 'bg-ui-accent/10']"
                class="inline-flex items-center gap-1 rounded-md text-xs font-medium text-ui-accent ui-motion hover:bg-ui-accent/10"
                @click="creatingBacklog = !creatingBacklog"
              >
                <Plus :size="13" aria-hidden="true" />{{ t("superAgent.board.newCard") }}
              </button>
            </div>

            <div class="pb-column-body flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain p-2 [scrollbar-gutter:stable]">
              <form
                v-if="creatingBacklog"
                data-board-backlog-form
                class="flex shrink-0 flex-col gap-2 squircle-lg border border-ui-accent/40 bg-ui-surface p-2.5 shadow-ui-card"
                @submit.prevent="submitNewBacklog"
                @keydown.escape="onNewEscape"
              >
                <span class="text-[13px] font-semibold text-ui-text">{{ t("superAgent.board.newCardHeading") }}</span>
                <div class="flex flex-col gap-1">
                  <label for="board-new-title" class="text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.titleLabel") }}</label>
                  <input
                    id="board-new-title"
                    ref="newTitleInput"
                    v-model="newTitle"
                    type="text"
                    class="ui-input text-xs"
                    required
                    @compositionstart="composing = true"
                    @compositionend="composing = false"
                    @keydown.enter="onNewEnter"
                  >
                </div>
                <div class="flex flex-col gap-1">
                  <label for="board-new-scope" class="text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.scopeLabel") }}</label>
                  <textarea
                    id="board-new-scope"
                    v-model="newScope"
                    rows="2"
                    class="ui-input text-xs"
                    @compositionstart="composing = true"
                    @compositionend="composing = false"
                  />
                </div>
                <div class="flex flex-col gap-1">
                  <label for="board-new-acceptance" class="text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.acceptanceLabel") }}</label>
                  <input
                    id="board-new-acceptance"
                    v-model="newAcceptance"
                    type="text"
                    class="ui-input text-xs"
                    @compositionstart="composing = true"
                    @compositionend="composing = false"
                    @keydown.enter="onNewEnter"
                  >
                </div>
                <div class="flex items-center justify-end gap-1.5">
                  <button type="button" :class="touch ? 'min-h-11 px-2.5' : 'min-h-7 px-2'" class="inline-flex items-center rounded-md text-xs font-medium text-ui-text-muted ui-motion hover:bg-ui-hover hover:text-ui-text" @click="cancelNewBacklog">
                    {{ t("superAgent.board.cancel") }}
                  </button>
                  <button type="submit" :disabled="busy || !newTitle.trim()" :class="touch ? 'min-h-11 px-3' : 'min-h-7 px-2.5'" class="inline-flex items-center rounded-md bg-ui-action text-xs font-medium text-ui-action-text ui-motion hover:bg-ui-action-hover disabled:bg-ui-action-disabled disabled:text-ui-text-faint">
                    {{ t("superAgent.board.saveCard") }}
                  </button>
                </div>
              </form>

              <div v-if="!grouped.backlog.length && !creatingBacklog" class="pb-empty m-auto flex flex-col items-center gap-1 px-3 py-6 text-center">
                <Inbox :size="20" class="text-ui-text-faint" aria-hidden="true" />
                <p class="m-0 text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.empty.backlog") }}</p>
                <p class="m-0 text-xs leading-relaxed text-ui-text-muted">{{ t("superAgent.board.empty.backlogHint") }}</p>
              </div>
              <WorkspaceProgressCard
                v-for="ticket in grouped.backlog"
                :key="ticket.id"
                :ticket="ticket"
                :busy="busy"
                :touch="touch"
                :expanded="expandedCardId === ticket.id"
                :quoted="quotedTicketId === ticket.id"
                :can-archive="canArchiveTicket(ticket)"
                :can-restore="false"
                :submit-supplement="props.submitSupplementBacklog"
                @toggle-view="toggleCardDetails"
                @quote="emit('quoteTicket', $event)"
                @archive="emit('archiveTicket', $event)"
                @supplement="emit('supplementBacklog', $event)"
              />
            </div>
          </section>

          <!-- Column 2: in Progress (+ conditional bottom 1/4 Paused zone) -->
          <section
            data-board-column="in_progress"
            aria-labelledby="board-col-in-progress"
            tabindex="-1"
            class="pb-column flex min-h-0 min-w-0 flex-col squircle-xl border border-ui-border bg-ui-canvas"
          >
            <div class="flex shrink-0 items-center justify-between gap-2 px-3 py-2">
              <div class="flex min-w-0 items-center gap-1.5">
                <CirclePlay :size="14" class="shrink-0 text-ui-accent" aria-hidden="true" />
                <h3 id="board-col-in-progress" class="m-0 truncate text-[13px] font-semibold text-ui-text">{{ t("superAgent.board.columns.inProgress") }}</h3>
                <span class="inline-flex min-w-5 items-center justify-center rounded-full bg-ui-badge px-1.5 text-[11px] leading-5 text-ui-text-muted tabular-nums">{{ grouped.inProgressActive.length }}</span>
              </div>
            </div>

            <div class="pb-column-body flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain p-2 [scrollbar-gutter:stable]">
              <div v-if="!grouped.inProgressActive.length && !grouped.paused.length" class="pb-empty m-auto flex flex-col items-center gap-1 px-3 py-6 text-center">
                <CirclePlay :size="20" class="text-ui-text-faint" aria-hidden="true" />
                <p class="m-0 text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.empty.inProgress") }}</p>
                <p class="m-0 text-xs leading-relaxed text-ui-text-muted">{{ t("superAgent.board.empty.inProgressHint") }}</p>
              </div>
              <WorkspaceProgressCard
                v-for="ticket in grouped.inProgressActive"
                :key="ticket.id"
                :ticket="ticket"
                :busy="busy"
                :touch="touch"
                :expanded="expandedCardId === ticket.id"
                :quoted="quotedTicketId === ticket.id"
                :pending="pendingFor(ticket)"
                :can-archive="false"
                :can-restore="false"
                @toggle-view="toggleCardDetails"
                @quote="emit('quoteTicket', $event)"
                @pause="emit('pauseTicket', $event)"
                @retry-dispatch="emit('retryDispatch', $event)"
              />
            </div>

            <!-- Paused zone: occupies bottom 1/4 of in Progress ONLY when paused cards exist (not a 5th column) -->
            <div
              v-if="grouped.paused.length > 0"
              data-board-paused-zone
              role="region"
              tabindex="-1"
              :aria-label="t('superAgent.board.pausedZone')"
              :class="touch ? 'min-h-36' : 'min-h-28'"
              class="flex h-1/4 shrink-0 flex-col border-t border-ui-border bg-ui-hover"
            >
              <div class="flex shrink-0 items-center gap-1.5 px-3 py-1.5">
                <CirclePause :size="13" class="shrink-0 text-ui-text-muted" aria-hidden="true" />
                <span class="text-xs font-semibold text-ui-text-muted">{{ t("superAgent.board.pausedZone") }}</span>
                <span class="inline-flex min-w-5 items-center justify-center rounded-full bg-ui-badge px-1.5 text-[11px] leading-5 text-ui-text-muted tabular-nums">{{ grouped.paused.length }}</span>
              </div>
              <div class="pb-column-body pb-paused-zone-body flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain px-2 pb-2 [scrollbar-gutter:stable]">
                <WorkspaceProgressCard
                  v-for="ticket in grouped.paused"
                  :key="ticket.id"
                  :ticket="ticket"
                  :busy="busy"
                  :touch="touch"
                  :expanded="expandedCardId === ticket.id"
                  :quoted="quotedTicketId === ticket.id"
                  :pending="pendingFor(ticket)"
                  :can-archive="canArchiveTicket(ticket)"
                  :can-restore="false"
                  compact
                  @toggle-view="toggleCardDetails"
                  @quote="emit('quoteTicket', $event)"
                  @resume="emit('resumeTicket', $event)"
                  @archive="emit('archiveTicket', $event)"
                />
              </div>
            </div>
          </section>

          <!-- Column 3: Completed -->
          <section
            data-board-column="completed"
            aria-labelledby="board-col-completed"
            tabindex="-1"
            class="pb-column flex min-h-0 min-w-0 flex-col squircle-xl border border-ui-border bg-ui-canvas"
          >
            <div class="flex shrink-0 items-center justify-between gap-2 px-3 py-2">
              <div class="flex min-w-0 items-center gap-1.5">
                <CircleCheck :size="14" class="shrink-0 text-ui-text-muted" aria-hidden="true" />
                <h3 id="board-col-completed" class="m-0 truncate text-[13px] font-semibold text-ui-text">{{ t("superAgent.board.columns.completed") }}</h3>
                <span class="inline-flex min-w-5 items-center justify-center rounded-full bg-ui-badge px-1.5 text-[11px] leading-5 text-ui-text-muted tabular-nums">{{ grouped.completed.length }}</span>
              </div>
            </div>
            <div class="pb-column-body flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain p-2 [scrollbar-gutter:stable]">
              <div v-if="!grouped.completed.length" class="pb-empty m-auto flex flex-col items-center gap-1 px-3 py-6 text-center">
                <CircleCheck :size="20" class="text-ui-text-faint" aria-hidden="true" />
                <p class="m-0 text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.empty.completed") }}</p>
                <p class="m-0 text-xs leading-relaxed text-ui-text-muted">{{ t("superAgent.board.empty.completedHint") }}</p>
              </div>
              <WorkspaceProgressCard
                v-for="ticket in grouped.completed"
                :key="ticket.id"
                :ticket="ticket"
                :busy="busy"
                :touch="touch"
                :expanded="expandedCardId === ticket.id"
                :quoted="quotedTicketId === ticket.id"
                :can-archive="canArchiveTicket(ticket)"
                :can-restore="false"
                :submit-supplement="props.submitSupplementBacklog"
                @toggle-view="toggleCardDetails"
                @quote="emit('quoteTicket', $event)"
                @archive="emit('archiveTicket', $event)"
              />
            </div>
          </section>

          <!-- Column 4: Archived -->
          <section
            data-board-column="archived"
            aria-labelledby="board-col-archived"
            tabindex="-1"
            class="pb-column flex min-h-0 min-w-0 flex-col squircle-xl border border-ui-border bg-ui-canvas"
          >
            <div class="flex shrink-0 items-center justify-between gap-2 px-3 py-2">
              <div class="flex min-w-0 items-center gap-1.5">
                <Archive :size="14" class="shrink-0 text-ui-text-muted" aria-hidden="true" />
                <h3 id="board-col-archived" class="m-0 truncate text-[13px] font-semibold text-ui-text">{{ t("superAgent.board.columns.archived") }}</h3>
                <span class="inline-flex min-w-5 items-center justify-center rounded-full bg-ui-badge px-1.5 text-[11px] leading-5 text-ui-text-muted tabular-nums">{{ grouped.archived.length }}</span>
              </div>
            </div>
            <div class="pb-column-body flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain p-2 [scrollbar-gutter:stable]">
              <div v-if="!grouped.archived.length" class="pb-empty m-auto flex flex-col items-center gap-1 px-3 py-6 text-center">
                <Archive :size="20" class="text-ui-text-faint" aria-hidden="true" />
                <p class="m-0 text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.empty.archived") }}</p>
                <p class="m-0 text-xs leading-relaxed text-ui-text-muted">{{ t("superAgent.board.empty.archivedHint") }}</p>
              </div>
              <WorkspaceProgressCard
                v-for="ticket in grouped.archived"
                :key="ticket.id"
                :ticket="ticket"
                :busy="busy"
                :touch="touch"
                :expanded="expandedCardId === ticket.id"
                :can-archive="false"
                :can-restore="canArchiveTicket(ticket)"
                @toggle-view="toggleCardDetails"
                @restore="emit('restoreTicket', $event)"
              />
            </div>
          </section>
        </div>
      </div>
    </section>

    <!-- Non-board area below: clicking collapses the board without altering scroll/draft -->
    <div
      data-progress-board-outside
      class="min-h-8 flex-1 cursor-default bg-ui-scrim/50"
      aria-hidden="true"
      @click="emit('close')"
    />
  </div>
</template>
