<script setup lang="ts">
import { X } from "@lucide/vue"
import { useI18n } from "vue-i18n"
import type { SuperTicket } from "@deskfleet/protocol/super-agent"
import { accentSlotOfTicket } from "../../services/workspace-agent-helpers.ts"
import WorkspaceComposerAttribution from "./WorkspaceComposerAttribution.vue"

defineProps<{
  activeFocusedTicket?: SuperTicket
  activeTickets: readonly SuperTicket[]
  quotedTicket?: SuperTicket
  quotedTickets: readonly SuperTicket[]
  quotedAccentSlot?: number
  normalizedAttributionOverride?: string | null
  messageText?: string
  hasQuote: boolean
  disabled: boolean
  touchWorkspace: boolean
}>()
const emit = defineEmits<{ override: [value: string | null | undefined]; clearTicket: []; clearMessage: [] }>()
const { t } = useI18n()
</script>

<template>
  <WorkspaceComposerAttribution
    v-if="activeFocusedTicket"
    :focused-ticket="activeFocusedTicket"
    :active-tickets="activeTickets"
    :quoted-tickets="quotedTickets"
    :override="normalizedAttributionOverride"
    :disabled="disabled"
    :touch="touchWorkspace"
    @update:override="emit('override', $event)"
  />
  <div
    v-if="quotedTicket"
    data-composer-ticket-quote
    :data-quoted-ticket-id="quotedTicket.id"
    class="mx-3 mt-3 flex items-center gap-2 border-l-2 border-ui-accent pl-2 text-xs text-ui-text-muted"
  >
    <span class="min-w-0 flex-1 truncate">{{ t("superAgent.board.quotedTicketChip", { title: quotedTicket.title }) }}</span>
    <button type="button" data-clear-quoted-ticket :aria-label="t('superAgent.board.clearQuotedTicket')" :class="touchWorkspace && 'inline-flex min-h-11 min-w-11 items-center justify-center -my-2 -mr-2'" @click="emit('clearTicket')"><X :size="14" aria-hidden="true" /></button>
  </div>
  <div v-if="hasQuote" data-composer-quote :data-sa-quote-rail="quotedAccentSlot !== undefined ? 'true' : undefined" :data-sa-accent-slot="quotedAccentSlot" class="mx-3 mt-3 flex items-center gap-2 border-l-2 pl-2 text-xs text-ui-text-muted" :class="quotedAccentSlot !== undefined ? 'sa-ticket-accent sa-ticket-rail' : 'border-ui-accent'">
    <div class="flex min-w-0 flex-1 flex-col gap-0.5">
      <div v-if="quotedTickets.length" data-composer-quote-source class="flex min-w-0 items-center gap-1 text-[11px] leading-4">
        <span class="shrink-0 text-ui-text-muted">{{ t('superAgent.composerAttribution.quotedFromPrefix') }}</span>
        <span
          v-for="(qt, idx) in quotedTickets"
          :key="qt.id"
          :data-composer-quote-ticket-id="qt.id"
          :data-sa-accent-slot="accentSlotOfTicket(qt)"
          :title="qt.title"
          class="min-w-0 truncate"
          :class="accentSlotOfTicket(qt) !== undefined ? 'sa-ticket-accent sa-ticket-label' : 'font-medium text-ui-text'"
        ><template v-if="idx > 0"> / </template>{{ qt.title }}</span>
      </div>
      <span class="min-w-0 truncate">{{ messageText }}</span>
    </div>
    <button type="button" :aria-label="t('superAgent.clearQuote')" :class="touchWorkspace && 'inline-flex min-h-11 min-w-11 items-center justify-center -my-2 -mr-2'" @click="emit('clearMessage')"><X :size="14" aria-hidden="true" /></button>
  </div>
</template>
