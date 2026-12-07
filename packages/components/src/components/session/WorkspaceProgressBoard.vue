<script setup lang="ts">
import type { BacklogEdit } from "./WorkspaceBacklogEditor.vue"
import { computed, nextTick, ref, useTemplateRef, watch } from "vue"
import { useElementSize, useStorage, useWindowSize } from "@vueuse/core"
import UiScrollArea from "../common/UiScrollArea.vue"
import BoardHeightHandle from "./BoardHeightHandle.vue"
import { useI18n } from "vue-i18n"
import { Archive, CircleAlert, CircleCheck, CirclePause, CirclePlay, Inbox, Plus } from "@lucide/vue"
import { resolveTicketBoardState, type SuperTicket } from "@deskfleet/protocol/super-agent"
import { useBoardMovement } from "../../composables/useBoardMovement.ts"
import "../../styles/progress-board.css"
import WorkspaceTicketDetail from "./WorkspaceTicketDetail.vue"
import WorkspaceProgressCard from "./WorkspaceProgressCard.vue"

const props = defineProps<{
  ticketInputs?: { replies: ReadonlySet<string>; permissions: ReadonlySet<string> }
  tickets: readonly SuperTicket[]
  busy?: boolean
  touch?: boolean
  canArchiveTicket: (ticket: SuperTicket) => boolean
  /** Ticket the composer currently quotes, so its card can show it. */
  quotedTicketId?: string
  focusedTicketId?: string
  lastMessageByTicket: ReadonlyMap<string, string>
  /** Pause / resume / retry request still in flight, shown on the card that owns it. */
  pendingAction?: { ticketId: string; action: "pause" | "resume" | "retry" }
  /** Last failed board operation, surfaced next to the board instead of only under it. */
  actionError?: string
  submitCreateBacklog?: (payload: { title: string; scope?: string; acceptance?: string }) => Promise<boolean>
  submitEditBacklog?: (payload: BacklogEdit) => Promise<boolean>
}>()

const emit = defineEmits<{
  close: []
  createBacklog: [payload: { title: string; scope?: string; acceptance?: string }]
  editBacklog: [payload: BacklogEdit]
  quoteTicket: [ticket: SuperTicket]
  navigateTicket: [id: string, action: "focus" | "locate"]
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
const newTitleInput = useTemplateRef<HTMLInputElement>("newTitleInput")
const detailId = ref<string>()
const detailTicket = computed(() => detailId.value ? props.tickets.find(ticket => ticket.id === detailId.value) : undefined)
watch(detailTicket, ticket => { if (!ticket) detailId.value = undefined })
let composing = false

watch(creatingBacklog, open => {
  if (open) void nextTick(() => newTitleInput.value?.focus())
})

const columns = computed(() => {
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

const { displayed: grouped, moving } = useBoardMovement(board, columns)

// Persist user choices only when a resize finishes. A short window clamps the view, not the preference.
const backdrop = useTemplateRef<HTMLElement>("backdrop")
const splitArea = useTemplateRef<HTMLElement>("splitArea")
const { height: availableHeight } = useElementSize(backdrop)
const { height: splitHeight } = useElementSize(splitArea)
const { height: windowHeight } = useWindowSize()
const storage = { writeDefaults: false, flush: "sync" as const }
const savedHeight = useStorage("deskfleet.workspace-agent.progress-board.height", 0, undefined, storage)
const savedPausedRatio = useStorage("deskfleet.workspace-agent.progress-board.paused-ratio", 1 / 3, undefined, storage)
const dragHeight = ref<number>()
const dragPaused = ref<number>()
const clampHeight = (value: number, min: number, max: number) => Math.round(Math.max(min, Math.min(value, max)))
const panelMax = computed(() => Math.max(0, Math.floor(availableHeight.value) - 32))
const panelMin = computed(() => Math.min(panelMax.value, props.touch ? 336 : 272))
const panelHeight = computed(() => {
  const preferred = Number.isFinite(savedHeight.value) && savedHeight.value > 0 ? savedHeight.value : windowHeight.value * 2 / 3
  return clampHeight(dragHeight.value ?? preferred, panelMin.value, panelMax.value)
})
// Include the paused heading and grip in the lower pane. At tiny heights the pair can scroll as a unit.
const compactActiveMin = computed(() => props.touch ? 56 : 48)
const compactPausedMin = computed(() => props.touch ? 96 : 72)
const tightSplit = computed(() => splitHeight.value < (props.touch ? 272 : 200))
const activeMin = computed(() => tightSplit.value ? compactActiveMin.value : (props.touch ? 120 : 88))
const pausedMin = computed(() => tightSplit.value ? compactPausedMin.value : (props.touch ? 152 : 112))
const pausedMax = computed(() => Math.max(pausedMin.value, Math.floor(splitHeight.value) - activeMin.value))
const pausedHeight = computed(() => {
  const ratio = savedPausedRatio.value > 0 && savedPausedRatio.value < 1 ? savedPausedRatio.value : 1 / 3
  return clampHeight(dragPaused.value ?? splitHeight.value * ratio, pausedMin.value, pausedMax.value)
})
function savePausedHeight(value: number) {
  if (splitHeight.value > 0) savedPausedRatio.value = value / splitHeight.value
}
watch(() => grouped.value.paused.length > 0, present => { if (!present) dragPaused.value = undefined })

async function submitNewBacklog() {
  if (props.busy) return
  const title = newTitle.value.trim()
  if (!title) return
  const payload = { title }
  if (props.submitCreateBacklog) {
    const ok = await props.submitCreateBacklog(payload)
    if (!ok) return
  } else {
    emit("createBacklog", payload)
  }
  newTitle.value = ""
  cancelNewBacklog()
}

function cancelNewBacklog() {
  const returnFocus = board.value?.querySelector("[data-board-backlog-form]")?.contains(document.activeElement)
  creatingBacklog.value = false
  composing = false
  if (returnFocus) void nextTick(() => board.value?.querySelector<HTMLButtonElement>("[data-board-backlog-new]")?.focus())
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

function inputIndicators(ticket: SuperTicket) {
  return {
    waitingReply: props.ticketInputs?.replies.has(ticket.id),
    waitingPermission: props.ticketInputs?.permissions.has(ticket.id),
  }
}

const pendingFor = (ticket: SuperTicket) => props.pendingAction?.ticketId === ticket.id ? props.pendingAction.action : undefined

</script>

<template>
  <div ref="backdrop" data-progress-board-backdrop class="absolute inset-0 z-30 flex min-h-0 flex-col">
    <section
      id="workspace-progress-board"
      ref="board"
      data-progress-board
      role="dialog"
      aria-modal="false"
      :aria-label="t('superAgent.board.title')"
      class="pb-board flex min-h-0 w-full shrink-0 flex-col shadow-ui-raised"
      :style="availableHeight ? { height: panelHeight + 'px' } : undefined"
    >
      <p v-if="actionError" role="alert" class="m-0 flex shrink-0 items-start gap-1.5 bg-ui-danger/8 px-4 py-1.5 text-xs leading-snug text-ui-danger">
        <CircleAlert :size="14" class="mt-px shrink-0" aria-hidden="true" />
        <span class="min-w-0 break-words">{{ actionError }}</span>
      </p>

      <!-- Fixed 4-column horizontal layout; independent vertical scroll per column, horizontal scroll on narrow windows -->
      <div data-board-columns class="pb-columns-scroll min-h-0 min-w-0 flex-1 overflow-x-auto overflow-y-hidden">
        <div class="pb-columns h-full min-h-0 px-4 pb-1 pt-3">
          <!-- Column 1: Backlog -->
          <section
            data-board-column="backlog"
            aria-labelledby="board-col-backlog"
            tabindex="-1"
            class="pb-column flex min-h-0 min-w-0 flex-col"
          >
            <div class="flex shrink-0 items-center min-h-8 justify-between gap-2 px-1.5 pb-2">
              <div class="flex min-w-0 items-center gap-1.5">
                <Inbox :size="14" class="shrink-0 text-ui-text-muted" aria-hidden="true" />
                <h3 id="board-col-backlog" class="m-0 truncate text-sm font-semibold text-ui-text">{{ t("superAgent.board.columns.backlog") }}</h3>
                <span class="text-[13px] leading-5 text-ui-text-muted tabular-nums">{{ grouped.backlog.length }}</span>
              </div>
              <button
                type="button"
                data-board-backlog-new
                :aria-label="t('superAgent.board.newCard')"
                :title="t('superAgent.board.newCard')"
                :aria-expanded="creatingBacklog"
                :class="[touch ? 'min-h-11 min-w-11' : 'min-h-6 min-w-6', creatingBacklog && 'bg-ui-accent/10 text-ui-accent']"
                class="inline-flex items-center justify-center rounded text-ui-text-muted ui-motion hover:bg-ui-hover hover:text-ui-text"
                @click="creatingBacklog = !creatingBacklog"
              >
                <Plus :size="14" aria-hidden="true" />
              </button>
            </div>

            <UiScrollArea class="pb-card-scroll min-h-0 min-w-0 flex-1" viewport-class="pb-column-body" content-class="pb-card-list" :fade="false">
              <Transition name="pb-region">
                <form
                  v-if="creatingBacklog"
                  data-board-backlog-form
                  class="flex shrink-0 flex-col gap-2 rounded-lg bg-ui-surface p-3"
                  @submit.prevent="submitNewBacklog"
                  @keydown.escape="onNewEscape"
                >
                  <div class="flex flex-col gap-1">
                    <label for="board-new-title" class="text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.titleLabel") }}</label>
                    <input
                      id="board-new-title"
                      maxlength="200"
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
                  <div class="flex items-center justify-end gap-1.5">
                    <button type="button" :class="touch ? 'min-h-11 px-2.5' : 'min-h-7 px-2'" class="inline-flex items-center rounded text-xs text-ui-text-muted ui-motion hover:bg-ui-hover hover:text-ui-text" @click="cancelNewBacklog">
                      {{ t("superAgent.board.cancel") }}
                    </button>
                    <button type="submit" :disabled="busy || !newTitle.trim()" :class="touch ? 'min-h-11 px-3' : 'min-h-7 px-2.5'" class="inline-flex items-center rounded-md bg-ui-action text-xs font-medium text-ui-action-text ui-motion hover:bg-ui-action-hover disabled:bg-ui-action-disabled disabled:text-ui-text-faint">
                      {{ t("superAgent.board.saveCard") }}
                    </button>
                  </div>
                </form>
              </Transition>

              <div v-if="!grouped.backlog.length && !creatingBacklog" class="pb-empty flex flex-col gap-1 px-2 pt-4">
                <p class="m-0 text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.empty.backlog") }}</p>
              </div>
              <WorkspaceProgressCard
                v-for="ticket in grouped.backlog"
                v-bind="inputIndicators(ticket)"
                :key="ticket.id"
                :ticket="ticket"
                :busy="busy"
                :touch="touch"
                :quoted="quotedTicketId === ticket.id"
                :can-archive="canArchiveTicket(ticket)"
                :can-restore="false"
                :submit-edit="props.submitEditBacklog"
                @view="detailId = $event.id"
                @quote="emit('quoteTicket', $event)"
                @archive="emit('archiveTicket', $event)"
                @edit="emit('editBacklog', $event)"
              />
            </UiScrollArea>
          </section>

          <!-- Column 2: in Progress and its resizable Paused section -->
          <section
            data-board-column="in_progress"
            aria-labelledby="board-col-in-progress"
            tabindex="-1"
            class="pb-column flex min-h-0 min-w-0 flex-col"
          >
            <div class="flex shrink-0 items-center min-h-8 justify-between gap-2 px-1.5 pb-2">
              <div class="flex min-w-0 items-center gap-1.5">
                <CirclePlay :size="14" class="shrink-0 text-ui-accent" aria-hidden="true" />
                <h3 id="board-col-in-progress" class="m-0 truncate text-sm font-semibold text-ui-text">{{ t("superAgent.board.columns.inProgress") }}</h3>
                <span class="text-[13px] leading-5 text-ui-text-muted tabular-nums">{{ grouped.inProgressActive.length }}</span>
              </div>
            </div>

            <UiScrollArea
              class="pb-split-scroll min-h-0 flex-1"
              content-class="flex h-full min-h-[var(--pb-split-min)] flex-col"
              :style="{ '--pb-split-min': grouped.paused.length ? (compactActiveMin + compactPausedMin) + 'px' : '0px' }"
              :fade="false"
            >
              <div ref="splitArea" data-board-split-area class="flex min-h-0 flex-1 flex-col">
                <UiScrollArea class="pb-card-scroll min-h-0 min-w-0 flex-1" viewport-class="pb-column-body" content-class="pb-card-list" :fade="false">
                  <div v-if="!grouped.inProgressActive.length && !grouped.paused.length" class="pb-empty flex flex-col gap-1 px-2 pt-4">
                    <p class="m-0 text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.empty.inProgress") }}</p>
                  </div>
                  <WorkspaceProgressCard
                    v-for="ticket in grouped.inProgressActive"
                    v-bind="inputIndicators(ticket)"
                    :key="ticket.id"
                    :ticket="ticket"
                    :busy="busy"
                    :touch="touch"
                    :quoted="quotedTicketId === ticket.id"
                    :pending="pendingFor(ticket)"
                    :can-archive="false"
                    :can-restore="false"
                    @view="detailId = $event.id"
                    @quote="emit('quoteTicket', $event)"
                    @pause="emit('pauseTicket', $event)"
                    @retry-dispatch="emit('retryDispatch', $event)"
                  />
                </UiScrollArea>

                <Transition name="pb-region" :css="!moving">
                  <div
                    v-if="grouped.paused.length > 0"
                    id="board-paused-zone"
                    data-board-paused-zone
                    role="region"
                    tabindex="-1"
                    :aria-label="t('superAgent.board.pausedZone')"
                    :style="{ '--pb-paused-height': pausedHeight + 'px' }"
                    class="pb-paused-zone flex min-h-0 shrink-0 flex-col"
                  >
                    <BoardHeightHandle data-resize-paused controls="board-paused-zone" bottom-pane :label="t('superAgent.board.resizePaused')"
                      :value="pausedHeight" :min="pausedMin" :max="pausedMax"
                      @preview="dragPaused = $event" @commit="savePausedHeight" />
                    <div class="flex shrink-0 items-center gap-1.5 px-1.5 pb-1">
                      <CirclePause :size="13" class="shrink-0 text-ui-text-muted" aria-hidden="true" />
                      <span class="text-[13px] font-medium text-ui-text-muted">{{ t("superAgent.board.pausedZone") }}</span>
                      <span class="text-[13px] leading-5 text-ui-text-muted tabular-nums">{{ grouped.paused.length }}</span>
                    </div>
                    <UiScrollArea class="pb-card-scroll min-h-0 min-w-0 flex-1" viewport-class="pb-column-body pb-paused-zone-body" content-class="pb-card-list" :fade="false">
                      <WorkspaceProgressCard
                        v-for="ticket in grouped.paused"
                        v-bind="inputIndicators(ticket)"
                        :key="ticket.id"
                        :ticket="ticket"
                        :busy="busy"
                        :touch="touch"
                        :quoted="quotedTicketId === ticket.id"
                        :pending="pendingFor(ticket)"
                        :can-archive="canArchiveTicket(ticket)"
                        :can-restore="false"
                        compact
                        @view="detailId = $event.id"
                        @quote="emit('quoteTicket', $event)"
                        @resume="emit('resumeTicket', $event)"
                        @archive="emit('archiveTicket', $event)"
                      />
                    </UiScrollArea>
                  </div>
                </Transition>
              </div>
            </UiScrollArea>
          </section>

          <!-- Column 3: Completed -->
          <section
            data-board-column="completed"
            aria-labelledby="board-col-completed"
            tabindex="-1"
            class="pb-column flex min-h-0 min-w-0 flex-col"
          >
            <div class="flex shrink-0 items-center min-h-8 justify-between gap-2 px-1.5 pb-2">
              <div class="flex min-w-0 items-center gap-1.5">
                <CircleCheck :size="14" class="shrink-0 text-ui-text-muted" aria-hidden="true" />
                <h3 id="board-col-completed" class="m-0 truncate text-sm font-semibold text-ui-text">{{ t("superAgent.board.columns.completed") }}</h3>
                <span class="text-[13px] leading-5 text-ui-text-muted tabular-nums">{{ grouped.completed.length }}</span>
              </div>
            </div>
            <UiScrollArea class="pb-card-scroll min-h-0 min-w-0 flex-1" viewport-class="pb-column-body" content-class="pb-card-list" :fade="false">
              <div v-if="!grouped.completed.length" class="pb-empty flex flex-col gap-1 px-2 pt-4">
                <p class="m-0 text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.empty.completed") }}</p>
              </div>
              <WorkspaceProgressCard
                v-for="ticket in grouped.completed"
                v-bind="inputIndicators(ticket)"
                :key="ticket.id"
                :ticket="ticket"
                :busy="busy"
                :touch="touch"
                :quoted="quotedTicketId === ticket.id"
                :focused="focusedTicketId === ticket.id"
                :can-locate="lastMessageByTicket.has(ticket.id)"
                :can-archive="canArchiveTicket(ticket)"
                :can-restore="false"
                @view="detailId = $event.id"
                @quote="emit('quoteTicket', $event)"
                @focus-ticket="emit('navigateTicket', $event.id, 'focus')"
                @locate-ticket="emit('navigateTicket', $event.id, 'locate')"
                @archive="emit('archiveTicket', $event)"
              />
            </UiScrollArea>
          </section>

          <!-- Column 4: Archived -->
          <section
            data-board-column="archived"
            aria-labelledby="board-col-archived"
            tabindex="-1"
            class="pb-column flex min-h-0 min-w-0 flex-col"
          >
            <div class="flex shrink-0 items-center min-h-8 justify-between gap-2 px-1.5 pb-2">
              <div class="flex min-w-0 items-center gap-1.5">
                <Archive :size="14" class="shrink-0 text-ui-text-muted" aria-hidden="true" />
                <h3 id="board-col-archived" class="m-0 truncate text-sm font-semibold text-ui-text">{{ t("superAgent.board.columns.archived") }}</h3>
                <span class="text-[13px] leading-5 text-ui-text-muted tabular-nums">{{ grouped.archived.length }}</span>
              </div>
            </div>
            <UiScrollArea class="pb-card-scroll min-h-0 min-w-0 flex-1" viewport-class="pb-column-body" content-class="pb-card-list" :fade="false">
              <div v-if="!grouped.archived.length" class="pb-empty flex flex-col gap-1 px-2 pt-4">
                <p class="m-0 text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.empty.archived") }}</p>
              </div>
              <WorkspaceProgressCard
                v-for="ticket in grouped.archived"
                :key="ticket.id"
                :ticket="ticket"
                :busy="busy"
                :touch="touch"
                :can-archive="false"
                :can-restore="canArchiveTicket(ticket)"
                @view="detailId = $event.id"
                @restore="emit('restoreTicket', $event)"
              />
            </UiScrollArea>
          </section>
        </div>
      </div>
      <BoardHeightHandle data-resize-board controls="workspace-progress-board" :label="t('superAgent.board.resizePanel')"
        :value="panelHeight" :min="panelMin" :max="panelMax" @preview="dragHeight = $event" @commit="savedHeight = $event" />
    </section>

    <WorkspaceTicketDetail v-if="detailTicket" :ticket="detailTicket" @close="detailId = undefined" />

    <!-- Non-board area below: clicking collapses the board without altering scroll/draft -->
    <div
      data-progress-board-outside
      class="min-h-8 flex-1 cursor-default bg-ui-scrim/50"
      aria-hidden="true"
      @click="emit('close')"
    />
  </div>
</template>
