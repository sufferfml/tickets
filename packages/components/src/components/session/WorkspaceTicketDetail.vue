<script setup lang="ts">
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import { DialogTitle } from "reka-ui"
import { X } from "@lucide/vue"
import { resolveTicketBoardState, type SuperTicket } from "@deskfleet/protocol/super-agent"
import { deliveryText } from "../../services/workspace-delivery.ts"
import { workerSummary } from "../../services/workspace-message-timeline.ts"
import UiDialog from "../common/UiDialog.vue"
import AgentContent from "./AgentContent.vue"

const props = defineProps<{ ticket: SuperTicket }>()
defineEmits<{ close: [] }>()
const { t } = useI18n()
const state = computed(() => resolveTicketBoardState(props.ticket))
const columnLabel = computed(() => t(`superAgent.board.columns.${state.value.column === "in_progress" ? "inProgress" : state.value.column}`))
</script>

<template>
  <UiDialog v-slot="{ close }" data-board-card-details
    class="w-[min(40rem,calc(100vw-2rem))] overscroll-contain rounded-xl bg-ui-surface p-0 text-ui-text shadow-ui-raised"
    @close="$emit('close')">
    <div class="sticky top-0 z-10 flex items-center justify-between gap-3 bg-ui-surface px-5 py-2.5">
      <div class="flex flex-wrap items-center gap-x-2 text-xs font-medium text-ui-text-muted">
        <span class="sa-ticket-accent pb-detail-marker" :data-sa-accent-slot="ticket.accentSlot" aria-hidden="true" />
        <span>{{ columnLabel }}</span>
        <span v-if="state.column === 'in_progress'">{{ t(`superAgent.board.execState.${state.executionState}`) }}</span>
        <span v-if="ticket.round && state.column !== 'backlog'">{{ t("superAgent.board.roundBadge", { round: ticket.round }) }}</span>
      </div>
      <button type="button" data-board-detail-close class="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-ui-text-muted hover:bg-ui-hover focus-visible:outline-ui-focus"
        :aria-label="t('common.close')" :title="t('common.close')" @click="close"><X :size="18" aria-hidden="true" /></button>
    </div>
    <div class="flex select-text flex-col gap-5 px-5 pb-6 text-sm leading-relaxed [overflow-wrap:anywhere] sm:px-7">
      <DialogTitle as="h2" data-board-full-title class="m-0 whitespace-pre-wrap text-xl font-semibold leading-snug">{{ ticket.title }}</DialogTitle>
      <section v-if="ticket.scope && ticket.scope !== ticket.title">
        <h3 class="m-0 mb-1 text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.scopeLabel") }}</h3>
        <p class="m-0 whitespace-pre-wrap">{{ ticket.scope }}</p>
      </section>
      <section v-if="ticket.latestAcceptance">
        <h3 class="m-0 mb-1 text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.latestAcceptance") }}</h3>
        <p class="m-0 whitespace-pre-wrap">{{ ticket.latestAcceptance }}</p>
      </section>
      <p v-if="ticket.summary && ticket.summary !== ticket.scope && ticket.summary !== ticket.title" class="m-0 whitespace-pre-wrap">{{ workerSummary(ticket.summary, t("superAgent.actions.workerNotStarted")) }}</p>
      <p v-if="state.column === 'archived' && state.archivedFrom" data-board-card-archived-from class="m-0 text-ui-text-muted">{{ t(`superAgent.board.archivedFrom.${state.archivedFrom}`) }}</p>
      <p v-if="state.legacyOrigin === 'legacy_stopped_unclassified'" class="m-0 text-ui-text-muted">{{ t("superAgent.board.legacyStoppedHint") }}</p>
      <p v-if="state.isPausedZone && ticket.pauseState?.pendingDecision" class="m-0">{{ t("superAgent.board.pendingDecisionHint", { text: ticket.pauseState.pendingDecision }) }}</p>
      <p v-if="state.executionState === 'pause_unconfirmed' && ticket.pauseState?.unconfirmedReason" class="m-0">{{ t("superAgent.board.unconfirmedPauseHint", { reason: ticket.pauseState.unconfirmedReason }) }}</p>
      <p v-if="(state.executionState === 'dispatch_failed' || state.isPausedZone) && ticket.dispatchError" class="m-0 text-ui-danger">{{ ticket.dispatchError }}</p>
      <details v-if="ticket.deliveries?.length">
        <summary class="cursor-pointer font-medium">{{ t("superAgent.delivery.history", { count: ticket.deliveries.length }) }}</summary>
        <section v-for="record in ticket.deliveries" :key="record.round" class="mt-4">
          <h3 class="m-0 mb-1 text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.roundBadge", { round: record.round }) }}</h3>
          <AgentContent :content="[{ type: 'text', text: deliveryText('', record, t('superAgent.delivery.evidence'), t('superAgent.delivery.checks')) }]" markdown final />
        </section>
      </details>
    </div>
  </UiDialog>
</template>
