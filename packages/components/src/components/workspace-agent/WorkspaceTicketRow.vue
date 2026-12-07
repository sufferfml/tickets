<script setup lang="ts">
import { Archive, ChevronRight, Focus, MapPin, Pencil } from "@lucide/vue"
import { computed, nextTick, ref, useTemplateRef } from "vue"
import { useI18n } from "vue-i18n"
import { RouterLink, type RouteLocationRaw } from "vue-router"
import { hasTicketStatus } from "../../services/workspace-message-timeline.ts"
import WorkspaceBacklogEditor, { type BacklogEdit } from "../session/WorkspaceBacklogEditor.vue"
import AgentContent from "../session/AgentContent.vue"
import { deliveryText } from "../../services/workspace-delivery.ts"
import { resolveTicketBoardState, isValidAccentSlot, type FollowUpRunRecord, type SuperTicket } from "@deskfleet/protocol/super-agent"
import UiButton from "../common/UiButton.vue"
import WorkspaceTicketIndicator from "../session/WorkspaceTicketIndicator.vue"
import WorkspaceTicketStatus from "./WorkspaceTicketStatus.vue"
import "../../styles/sa-ticket-accents.css"
import "../../styles/workspace-ticket-row.css"

/**
 * One ticket in the orchestrator's work list.
 *
 * The row leads with the accent-coloured title and its status so a column of tickets can
 * be read top-to-bottom at a glance; everything else (scope, acceptance, progress, linked
 * runs) stays folded inside the `details` until asked for. Row actions are always present
 * rather than hover-revealed, kept quiet with muted colour, so they are never invisible
 * click targets for pointer or assistive-technology users.
 */
const props = defineProps<{
  resumeAutomation?: (params: { runId: string; ticketId: string }) => Promise<boolean>
  supportsBoard?: boolean
  updateBacklog?: (edit: BacklogEdit) => Promise<boolean>
  error?: string
  ticket: SuperTicket
  archived?: boolean
  indicator?: "working" | "unread"
  hasUnread?: boolean
  fullWidthDetails?: boolean
  touch?: boolean
  busy?: boolean
  focused?: boolean
  canArchive?: boolean
  canLocate?: boolean
  /** Linked follow-up runs rendered under the ticket body. */
  runs?: readonly FollowUpRunRecord[]
  sessionRoute: (sessionId: string) => RouteLocationRaw
  sessionTo?: RouteLocationRaw
  /** Pre-resolved reference ticket title, when this ticket builds on another. */
  referenceTitle?: string
  progressText: (summary: string) => string
}>()

const emit = defineEmits<{ focus: []; locate: []; archive: [] }>()
const { t } = useI18n()

const accentSlot = computed(() => isValidAccentSlot(props.ticket.accentSlot) ? props.ticket.accentSlot : undefined)
const boardState = computed(() => props.supportsBoard && !props.ticket.archiveState ? resolveTicketBoardState(props.ticket) : undefined)
const editing = ref(false)
const editButton = useTemplateRef<HTMLButtonElement>("editButton")
function closeEditor() {
  editing.value = false
  void nextTick(() => editButton.value?.focus())
}
const archiving = computed(() => props.ticket.archiveState === "archiving")
const showStatus = computed(() => !props.ticket.archiveState && hasTicketStatus(props.ticket.status))
const progress = computed(() => {
  const summary = props.ticket.summary
  return summary && summary !== props.ticket.scope ? props.progressText(summary) : undefined
})
</script>

<template>
  <div
    :data-archived-item="archived ? 'ticket' : undefined"
    :data-archived-ticket="archived ? ticket.id : undefined"
    class="group/ticket squircle-lg -mx-1 px-1 ui-motion hover:bg-ui-hover/50"
    :class="[focused && 'bg-ui-accent/8 hover:bg-ui-accent/12', fullWidthDetails ? ['workspace-ticket-row relative', touch && 'workspace-ticket-row-touch'] : 'flex items-start gap-1']"
    :style="fullWidthDetails ? { '--ticket-action-count': !archived && canArchive ? 3 : 2 } : undefined"
  >
    <details class="min-w-0 break-words py-1.5" :class="fullWidthDetails ? 'w-full' : 'flex-1'">
      <summary
        class="flex cursor-pointer list-none items-start gap-1.5 [&::-webkit-details-marker]:hidden"
        :class="[fullWidthDetails && 'workspace-ticket-summary', touch && 'min-h-11 py-1']"
      >
        <ChevronRight
          :size="13"
          :stroke-width="2"
          aria-hidden="true"
          class="ticket-chevron mt-[3px] shrink-0 text-ui-text-faint ui-motion"
        />
        <span class="min-w-0 flex-1">
          <span
            data-sa-ticket-menu-title
            :data-sa-ticket-id="ticket.id"
            :data-sa-accent-slot="accentSlot"
            class="text-sm"
            :class="accentSlot !== undefined ? 'sa-ticket-accent sa-ticket-label' : 'font-medium text-ui-text'"
          >{{ ticket.title }}</span>
        </span>
        <WorkspaceTicketIndicator v-if="indicator" :state="indicator" :accent-slot="accentSlot" />
        <small v-if="boardState" class="text-ui-text-muted">{{ boardState.column === 'backlog' || boardState.column === 'completed' ? t(`superAgent.board.columns.${boardState.column}`) : t(`superAgent.board.execState.${boardState.executionState}`) }}</small>
        <WorkspaceTicketStatus
          v-else-if="showStatus || archiving"
          :status="ticket.status"
          :archiving="archiving"
          class="mt-px"
        />
      </summary>

      <div class="mt-1 flex flex-col gap-1.5 pl-[18px]">
        <p v-if="ticket.scope && ticket.scope !== ticket.title" class="m-0 select-text whitespace-pre-wrap text-[13px] leading-relaxed text-ui-text">{{ ticket.scope }}</p>
        <p v-if="ticket.latestAcceptance" class="m-0 select-text whitespace-pre-wrap text-[13px] leading-relaxed text-ui-text-muted">{{ t("superAgent.acceptance", { text: ticket.latestAcceptance }) }}</p>
        <p v-if="progress" class="m-0 select-text whitespace-pre-wrap text-[13px] leading-relaxed text-ui-text-muted">{{ progress }}</p>
        <details v-if="ticket.deliveries?.length" class="my-1 text-sm">
          <summary class="cursor-pointer text-ui-text-muted">{{ t("superAgent.delivery.history", { count: ticket.deliveries.length }) }}</summary>
          <section v-for="record in ticket.deliveries" :key="record.round" class="my-2">
            <h4 class="my-1 font-medium">{{ t("superAgent.board.roundBadge", { round: record.round }) }}</h4>
            <AgentContent :content="[{ type: 'text', text: deliveryText('', record, t('superAgent.delivery.evidence'), t('superAgent.delivery.checks')) }]" markdown final />
          </section>
        </details>
        <ul v-if="ticket.objective" class="m-0 list-disc space-y-1 pl-4 text-[13px] leading-relaxed" :class="touch && 'workspace-touch-actions'">
          <li v-for="assignment in ticket.objective.assignments" :key="assignment.key" class="break-words">
            <RouterLink v-if="assignment.sessionId" :to="sessionRoute(assignment.sessionId)" class="inline-flex items-center text-ui-accent hover:underline">{{ assignment.title }}</RouterLink>
            <span v-else>{{ assignment.title }}</span>
            <span class="text-ui-text-muted"> · {{ t(`superAgent.assignmentStatus.${assignment.state}`) }}</span>
            <p v-if="assignment.evidence" class="my-0.5 select-text">{{ assignment.evidence.artifact }} · {{ assignment.evidence.conclusion }}</p>
            <p v-else-if="assignment.reason" class="my-0.5 select-text">{{ assignment.reason }}</p>
          </li>
        </ul>
        <p v-if="referenceTitle" class="m-0 text-xs text-ui-text-faint">{{ t("superAgent.reference", { name: referenceTitle }) }}</p>

        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ui-accent" :class="touch && 'workspace-touch-actions'">
          <button v-if="updateBacklog && boardState?.column === 'backlog'" ref="editButton" type="button" :data-ticket-menu-edit="ticket.id" :disabled="busy" :aria-expanded="editing"
            :aria-label="t('superAgent.board.actions.edit')" :title="t('superAgent.board.actions.edit')" class="inline-flex min-h-7 min-w-7 items-center justify-center rounded hover:bg-ui-hover" @click="editing = !editing">
            <Pencil :size="15" aria-hidden="true" />
          </button>
          <button v-if="hasUnread" type="button" data-ticket-locate-unread @click="emit('locate')">{{ t("superAgent.locateFirstUnread") }}</button>
          <RouterLink v-if="sessionTo" :to="sessionTo" class="inline-flex items-center no-underline hover:underline">{{ t("superAgent.openSession") }}</RouterLink>
          <button v-if="canArchive" type="button" :disabled="busy" class="hover:underline disabled:op-50" @click="emit('archive')">{{ t(ticket.archiveState === "archived" ? "superAgent.restoreTicket" : "superAgent.archiveTicket") }}</button>
          <span v-else-if="ticket.archiveState && ticket.sessionId && !ticket.workerContext" class="text-ui-text-muted">{{ t("superAgent.workerUnavailable") }}</span>
        </div>

        <WorkspaceBacklogEditor v-if="editing && updateBacklog && boardState?.column === 'backlog'" class="py-2" :ticket="ticket" :busy="busy" :touch="touch" :submit="updateBacklog" @close="closeEditor" />
        <p v-if="editing && error" role="alert" class="my-1 text-xs text-ui-danger">{{ error }}</p>
        <div v-if="ticket.automation" data-ticket-automation class="mt-2 flex flex-col gap-1 rounded-md border border-ui-border px-2 py-1.5 text-xs">
          <div class="flex flex-wrap items-center justify-between gap-1 text-[11px] font-medium">
            <span data-ticket-automation-phase>automation · {{ ticket.automation.phase }}</span>
            <span data-ticket-automation-rounds class="text-ui-text-muted">fix {{ ticket.automation.fixRoundsUsed }}/{{ ticket.automation.maxFixRounds }}</span>
          </div>
          <p v-if="ticket.automation.candidateSnapshot" data-ticket-automation-snapshot class="m-0 select-text break-words font-mono text-[11px] text-ui-text-muted">
            {{ ticket.automation.candidateSnapshot.snapshotId }} ({{ ticket.automation.candidateSnapshot.mode }} · tree {{ ticket.automation.candidateSnapshot.treeId.slice(0, 12) }})
          </p>
          <p v-if="ticket.automation.tracks" data-ticket-automation-tracks class="m-0 break-words text-[11px] text-ui-text-muted">
            build={{ ticket.automation.tracks.build }} · install={{ ticket.automation.tracks.install }} · launch={{ ticket.automation.tracks.launch }} · functional={{ ticket.automation.tracks.functional }}
          </p>
          <ul v-if="ticket.automation.remainingBlockers?.length" data-ticket-automation-blockers class="m-0 list-disc pl-4 text-[11px] text-ui-danger">
            <li v-for="blocker in ticket.automation.remainingBlockers" :key="blocker.id">[{{ blocker.source }}] {{ blocker.title }}</li>
          </ul>
          <ul v-if="ticket.automation.pendingItems?.length" data-ticket-automation-pending class="m-0 list-disc pl-4 text-[11px] text-ui-text-muted">
            <li v-for="pending in ticket.automation.pendingItems" :key="pending.id">[{{ pending.category }}] {{ pending.reason }}</li>
          </ul>
          <p v-if="ticket.automation.evidenceDir" data-ticket-automation-evidence class="m-0 select-text break-all font-mono text-[11px] text-ui-text-muted">{{ ticket.automation.evidenceDir }}</p>
          <UiButton v-if="ticket.automation.phase === 'timed_out' && resumeAutomation" type="button" size="sm" data-ticket-automation-resume :class="touch && 'min-h-11'" :disabled="busy" @click="resumeAutomation({ runId: ticket.automation.runId, ticketId: ticket.id })">{{ t("superAgent.automation.resume") }}</UiButton>
        </div>
        <div v-if="runs?.length" data-ticket-linked-runs class="mt-0.5 flex flex-col gap-1 border-t border-ui-border pt-2">
          <span class="text-[11px] font-medium text-ui-text-faint">{{ t("superAgent.followUp.linkedRuns") }}</span>
          <slot name="runs" />
        </div>
      </div>
    </details>

    <div class="flex shrink-0 items-center text-ui-text-faint" :class="fullWidthDetails ? 'workspace-ticket-actions absolute top-1' : 'mt-1'">
      <UiButton
        variant="ghost"
        size="icon"
        data-ticket-focus
        :data-ticket-focus-id="ticket.id"
        :aria-pressed="focused"
        :class="[touch && (fullWidthDetails ? 'min-h-11' : 'min-h-11 min-w-11'), focused ? 'text-ui-accent' : 'group-hover/ticket:text-ui-text-muted']"
        :label="focused ? t('superAgent.exitFocusTicket', { name: ticket.title }) : t('superAgent.focusTicket', { name: ticket.title })"
        @click="emit('focus')"
      >
        <Focus :size="15" :stroke-width="1.75" aria-hidden="true" />
      </UiButton>
      <UiButton
        variant="ghost"
        size="icon"
        :class="[touch && (fullWidthDetails ? 'min-h-11' : 'min-h-11 min-w-11'), 'group-hover/ticket:text-ui-text-muted']"
        data-ticket-locate
        :data-ticket-locate-id="ticket.id"
        :label="t('superAgent.locateTicketMessage', { name: ticket.title })"
        :disabled="!canLocate"
        @click="emit('locate')"
      >
        <MapPin :size="15" :stroke-width="1.75" aria-hidden="true" />
      </UiButton>
      <UiButton
        v-if="!archived && canArchive"
        variant="ghost"
        size="icon"
        :class="[touch && (fullWidthDetails ? 'min-h-11' : 'min-h-11 min-w-11'), 'group-hover/ticket:text-ui-text-muted']"
        :label="`${t('superAgent.archiveTicket')} · ${ticket.title}`"
        :disabled="busy"
        @click="emit('archive')"
      >
        <Archive :size="15" :stroke-width="1.75" aria-hidden="true" />
      </UiButton>
    </div>
  </div>
</template>

<style scoped>
/* Rotate the disclosure chevron from the native `open` state, so no JS mirrors it. */
details[open] > summary .ticket-chevron {
  rotate: 90deg;
}
</style>
