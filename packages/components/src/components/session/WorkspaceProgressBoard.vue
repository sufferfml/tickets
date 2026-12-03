<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from "vue"
import { useI18n } from "vue-i18n"
import { Plus, X } from "@lucide/vue"
import { resolveTicketBoardState, type SuperTicket } from "@deskfleet/protocol/super-agent"
import WorkspaceProgressCard from "./WorkspaceProgressCard.vue"

const props = defineProps<{
  tickets: readonly SuperTicket[]
  busy?: boolean
  touch?: boolean
  canArchiveTicket: (ticket: SuperTicket) => boolean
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

function toggleCardDetails(ticket: SuperTicket) {
  expandedCardId.value = expandedCardId.value === ticket.id ? undefined : ticket.id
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
</script>

<template>
  <div data-progress-board-backdrop class="absolute inset-0 z-30 flex min-h-0 flex-col">
    <section
      id="workspace-progress-board"
      data-progress-board
      role="dialog"
      aria-modal="false"
      aria-labelledby="progress-board-title"
      class="flex h-[min(66.6667dvh,calc(100%-2rem))] max-h-[66.6667dvh] min-h-56 w-full shrink-0 flex-col border-b border-ui-border bg-ui-surface shadow-ui-popover"
    >
      <header class="flex shrink-0 items-center justify-between gap-2 border-b border-ui-border px-4 py-2">
        <div class="flex min-w-0 items-center gap-2">
          <h2 id="progress-board-title" class="m-0 truncate text-sm font-semibold text-ui-text">
            {{ t("superAgent.board.title") }}
          </h2>
          <span class="hidden truncate text-xs text-ui-text-muted md:inline">
            {{ t("superAgent.board.noActionHint") }}
          </span>
        </div>
        <button
          type="button"
          data-progress-board-close
          :aria-label="t('superAgent.board.close')"
          :class="touch ? 'min-h-11 min-w-11' : 'min-h-7 min-w-7'"
          class="inline-flex shrink-0 items-center justify-center rounded text-ui-text-muted hover:bg-ui-hover hover:text-ui-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent"
          @click="emit('close')"
        >
          <X :size="15" aria-hidden="true" />
        </button>
      </header>

      <!-- Fixed 4-column horizontal layout; independent vertical scroll per column, horizontal scroll on narrow windows -->
      <div class="min-h-0 min-w-0 flex-1 overflow-x-auto overflow-y-hidden">
        <div class="flex h-full min-h-0 min-w-full gap-3 px-4 py-3">
          <!-- Column 1: Backlog -->
          <section
            data-board-column="backlog"
            aria-labelledby="board-col-backlog"
            class="flex min-h-0 min-w-[16rem] flex-1 flex-col rounded-lg border border-ui-border bg-ui-canvas/60"
          >
            <div class="flex shrink-0 items-center justify-between gap-2 border-b border-ui-border/80 px-3 py-2">
              <div class="flex min-w-0 items-center gap-1.5">
                <h3 id="board-col-backlog" class="m-0 text-xs font-semibold text-ui-text">{{ t("superAgent.board.columns.backlog") }}</h3>
                <span class="rounded-full bg-ui-hover px-1.5 py-0.5 text-[11px] leading-none text-ui-text-muted">{{ grouped.backlog.length }}</span>
              </div>
              <button
                type="button"
                data-board-backlog-new
                :aria-expanded="creatingBacklog"
                :class="touch ? 'min-h-11 px-2.5' : 'min-h-6 px-2'"
                class="inline-flex items-center gap-1 rounded text-xs font-medium text-ui-accent hover:bg-ui-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent"
                @click="creatingBacklog = !creatingBacklog"
              >
                <Plus :size="13" aria-hidden="true" />{{ t("superAgent.board.newCard") }}
              </button>
            </div>

            <form
              v-if="creatingBacklog"
              data-board-backlog-form
              class="flex shrink-0 flex-col gap-1.5 border-b border-ui-border bg-ui-surface p-2.5"
              @submit.prevent="submitNewBacklog"
              @keydown.escape="onNewEscape"
            >
              <span class="text-xs font-medium text-ui-text">{{ t("superAgent.board.newCardHeading") }}</span>
              <div class="flex flex-col gap-0.5">
                <label for="board-new-title" class="text-[11px] text-ui-text-muted">{{ t("superAgent.board.titleLabel") }}</label>
                <input
                  id="board-new-title"
                  ref="newTitleInput"
                  v-model="newTitle"
                  type="text"
                  class="ui-input min-h-7 w-full text-xs"
                  required
                  @compositionstart="composing = true"
                  @compositionend="composing = false"
                  @keydown.enter="onNewEnter"
                >
              </div>
              <div class="flex flex-col gap-0.5">
                <label for="board-new-scope" class="text-[11px] text-ui-text-muted">{{ t("superAgent.board.scopeLabel") }}</label>
                <textarea
                  id="board-new-scope"
                  v-model="newScope"
                  rows="2"
                  class="ui-input w-full text-xs"
                  @compositionstart="composing = true"
                  @compositionend="composing = false"
                />
              </div>
              <div class="flex flex-col gap-0.5">
                <label for="board-new-acceptance" class="text-[11px] text-ui-text-muted">{{ t("superAgent.board.acceptanceLabel") }}</label>
                <input
                  id="board-new-acceptance"
                  v-model="newAcceptance"
                  type="text"
                  class="ui-input min-h-7 w-full text-xs"
                  @compositionstart="composing = true"
                  @compositionend="composing = false"
                  @keydown.enter="onNewEnter"
                >
              </div>
              <div class="flex items-center justify-end gap-1.5 pt-0.5">
                <button type="button" class="inline-flex min-h-6 items-center rounded px-2 py-0.5 text-xs text-ui-text-muted hover:bg-ui-hover" @click="cancelNewBacklog">
                  {{ t("superAgent.board.cancel") }}
                </button>
                <button type="submit" :disabled="busy || !newTitle.trim()" class="inline-flex min-h-6 items-center rounded bg-ui-accent px-2.5 py-0.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50">
                  {{ t("superAgent.board.saveCard") }}
                </button>
              </div>
            </form>

            <div class="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain p-2 [scrollbar-gutter:stable]">
              <p v-if="!grouped.backlog.length" class="m-auto text-xs text-ui-text-muted">{{ t("superAgent.board.emptyColumn") }}</p>
              <WorkspaceProgressCard
                v-for="ticket in grouped.backlog"
                :key="ticket.id"
                :ticket="ticket"
                :busy="busy"
                :touch="touch"
                :expanded="expandedCardId === ticket.id"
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
            class="flex min-h-0 min-w-[16rem] flex-1 flex-col rounded-lg border border-ui-border bg-ui-canvas/60"
          >
            <div class="flex shrink-0 items-center justify-between gap-2 border-b border-ui-border/80 px-3 py-2">
              <div class="flex min-w-0 items-center gap-1.5">
                <h3 id="board-col-in-progress" class="m-0 text-xs font-semibold text-ui-text">{{ t("superAgent.board.columns.inProgress") }}</h3>
                <span class="rounded-full bg-ui-hover px-1.5 py-0.5 text-[11px] leading-none text-ui-text-muted">{{ grouped.inProgressActive.length + grouped.paused.length }}</span>
              </div>
            </div>

            <div class="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain p-2 [scrollbar-gutter:stable]">
              <p v-if="!grouped.inProgressActive.length && !grouped.paused.length" class="m-auto text-xs text-ui-text-muted">{{ t("superAgent.board.emptyColumn") }}</p>
              <WorkspaceProgressCard
                v-for="ticket in grouped.inProgressActive"
                :key="ticket.id"
                :ticket="ticket"
                :busy="busy"
                :touch="touch"
                :expanded="expandedCardId === ticket.id"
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
              :aria-label="t('superAgent.board.pausedZone')"
              class="flex h-1/4 min-h-28 shrink-0 flex-col border-t border-ui-border bg-ui-surface/90"
            >
              <div class="flex shrink-0 items-center justify-between gap-1.5 border-b border-ui-border/60 px-3 py-1">
                <span class="text-[11px] font-semibold text-ui-text-muted">{{ t("superAgent.board.pausedZone") }}</span>
                <span class="rounded-full bg-ui-hover px-1.5 py-0.5 text-[10px] leading-none text-ui-text-muted">{{ grouped.paused.length }}</span>
              </div>
              <div class="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain p-2 [scrollbar-gutter:stable]">
                <WorkspaceProgressCard
                  v-for="ticket in grouped.paused"
                  :key="ticket.id"
                  :ticket="ticket"
                  :busy="busy"
                  :touch="touch"
                  :expanded="expandedCardId === ticket.id"
                  :can-archive="canArchiveTicket(ticket)"
                  :can-restore="false"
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
            class="flex min-h-0 min-w-[16rem] flex-1 flex-col rounded-lg border border-ui-border bg-ui-canvas/60"
          >
            <div class="flex shrink-0 items-center justify-between gap-2 border-b border-ui-border/80 px-3 py-2">
              <div class="flex min-w-0 items-center gap-1.5">
                <h3 id="board-col-completed" class="m-0 text-xs font-semibold text-ui-text">{{ t("superAgent.board.columns.completed") }}</h3>
                <span class="rounded-full bg-ui-hover px-1.5 py-0.5 text-[11px] leading-none text-ui-text-muted">{{ grouped.completed.length }}</span>
              </div>
            </div>
            <div class="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain p-2 [scrollbar-gutter:stable]">
              <p v-if="!grouped.completed.length" class="m-auto text-xs text-ui-text-muted">{{ t("superAgent.board.emptyColumn") }}</p>
              <WorkspaceProgressCard
                v-for="ticket in grouped.completed"
                :key="ticket.id"
                :ticket="ticket"
                :busy="busy"
                :touch="touch"
                :expanded="expandedCardId === ticket.id"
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
            class="flex min-h-0 min-w-[16rem] flex-1 flex-col rounded-lg border border-ui-border bg-ui-canvas/60"
          >
            <div class="flex shrink-0 items-center justify-between gap-2 border-b border-ui-border/80 px-3 py-2">
              <div class="flex min-w-0 items-center gap-1.5">
                <h3 id="board-col-archived" class="m-0 text-xs font-semibold text-ui-text">{{ t("superAgent.board.columns.archived") }}</h3>
                <span class="rounded-full bg-ui-hover px-1.5 py-0.5 text-[11px] leading-none text-ui-text-muted">{{ grouped.archived.length }}</span>
              </div>
            </div>
            <div class="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain p-2 [scrollbar-gutter:stable]">
              <p v-if="!grouped.archived.length" class="m-auto text-xs text-ui-text-muted">{{ t("superAgent.board.emptyColumn") }}</p>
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
      class="min-h-8 flex-1 cursor-default bg-black/10"
      aria-hidden="true"
      @click="emit('close')"
    />
  </div>
</template>
