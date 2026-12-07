<script setup lang="ts">
import { Check, ChevronDown, MessageCircle } from "@lucide/vue"
import {
  DropdownMenuContent,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "reka-ui"
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import { isValidAccentSlot, type SuperTicket } from "@deskfleet/protocol/super-agent"
import SpringSurface from "../common/SpringSurface.ts"
import UiScrollArea from "../common/UiScrollArea.vue"
import "../../styles/sa-ticket-accents.css"

const OA_ONLY_VALUE = "__oa_main_only__"

const props = defineProps<{
  focusedTicket: SuperTicket
  activeTickets: readonly SuperTicket[]
  quotedTickets?: readonly SuperTicket[]
  override: string | null | undefined
  disabled?: boolean
  touch?: boolean
}>()

const emit = defineEmits<{ "update:override": [value: string | null | undefined] }>()
const { t } = useI18n()

function accentSlotOf(ticket?: SuperTicket): number | undefined {
  return ticket && isValidAccentSlot(ticket.accentSlot) ? ticket.accentSlot : undefined
}

const isOaOnly = computed(() => props.override === null)

const selectedTicket = computed<SuperTicket | undefined>(() => {
  if (isOaOnly.value) return undefined
  if (typeof props.override === "string") {
    return props.activeTickets.find(ticket => ticket.id === props.override) ?? props.focusedTicket
  }
  return props.focusedTicket
})

const selectedValue = computed(() => isOaOnly.value ? OA_ONLY_VALUE : selectedTicket.value?.id ?? props.focusedTicket.id)
const selectedLabel = computed(() => isOaOnly.value ? t("superAgent.composerAttribution.oaMainOnly") : (selectedTicket.value?.title ?? props.focusedTicket.title))
const selectedAccentSlot = computed(() => accentSlotOf(selectedTicket.value))

const activeQuotedTickets = computed(() => {
  const seen = new Set<string>([props.focusedTicket.id])
  const list: SuperTicket[] = []
  for (const ticket of props.quotedTickets ?? []) {
    if (ticket.archiveState || seen.has(ticket.id)) continue
    seen.add(ticket.id)
    list.push(ticket)
  }
  return list
})

const otherActiveTickets = computed(() => {
  const listed = new Set<string>([props.focusedTicket.id, ...activeQuotedTickets.value.map(ticket => ticket.id)])
  return props.activeTickets.filter(ticket => !ticket.archiveState && !listed.has(ticket.id))
})

function selectValue(value: unknown): void {
  if (typeof value !== "string" || !value) return
  if (value === OA_ONLY_VALUE) {
    emit("update:override", null)
    return
  }
  if (value === props.focusedTicket.id) {
    emit("update:override", undefined)
    return
  }
  emit("update:override", value)
}
</script>

<template>
  <div data-composer-attribution class="mx-3 mt-2.5 flex min-w-0 items-center gap-2 text-xs">
    <DropdownMenuRoot :modal="false">
      <DropdownMenuTrigger
        type="button"
        data-composer-attribution-trigger
        :data-attribution-mode="isOaOnly ? 'oa-only' : 'ticket'"
        :data-attribution-ticket-id="selectedTicket?.id"
        :disabled="disabled"
        :aria-label="t('superAgent.composerAttribution.chooseAria', { target: selectedLabel })"
        :class="touch ? 'min-h-11 px-2.5 py-1.5' : 'min-h-7 px-2 py-0.5'"
        class="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-md border border-ui-border bg-ui-canvas text-xs text-ui-text ui-motion hover:bg-ui-hover data-[state=open]:bg-ui-hover disabled:cursor-default disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
      >
        <span class="shrink-0 text-ui-text-muted">{{ t("superAgent.composerAttribution.prefix") }}</span>
        <span
          data-composer-attribution-target
          :data-sa-accent-slot="selectedAccentSlot"
          :title="selectedLabel"
          class="min-w-0 truncate"
          :class="selectedAccentSlot !== undefined ? 'sa-ticket-accent sa-ticket-label' : 'font-medium text-ui-text'"
        >{{ selectedLabel }}</span>
        <ChevronDown :size="13" :stroke-width="2" class="shrink-0 text-ui-text-muted" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuPortal>
        <DropdownMenuContent
          :as="SpringSurface"
          side="top"
          align="start"
          :side-offset="6"
          :collision-padding="8"
          :aria-label="t('superAgent.composerAttribution.menuLabel')"
          data-composer-attribution-menu
          class="ui-menu z-50 flex max-h-64 w-72 max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden p-0"
          loop
        >
          <UiScrollArea :focusable="false" fade-size="sm" class="min-h-0 flex-auto" content-class="p-1">
            <DropdownMenuRadioGroup :model-value="selectedValue" @update:model-value="selectValue">
              <DropdownMenuRadioItem
                as="button"
                type="button"
                :value="focusedTicket.id"
                data-attribution-option="ticket"
                :data-attribution-option-id="focusedTicket.id"
                :class="touch && 'min-h-11 py-2'"
                class="ui-menu-item [@media(pointer:coarse)]:min-h-11"
              >
                <span
                  :data-sa-accent-slot="accentSlotOf(focusedTicket)"
                  :title="focusedTicket.title"
                  class="min-w-0 flex-1 truncate text-left text-[13px]"
                  :class="accentSlotOf(focusedTicket) !== undefined ? 'sa-ticket-accent sa-ticket-label' : 'text-ui-text'"
                >{{ focusedTicket.title }}</span>
                <span class="shrink-0 text-[11px] text-ui-text-muted">{{ t("superAgent.composerAttribution.currentFocusHint") }}</span>
                <Check v-if="selectedValue === focusedTicket.id" :size="15" :stroke-width="2" class="shrink-0" aria-hidden="true" />
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem
                v-for="ticket in activeQuotedTickets"
                :key="ticket.id"
                as="button"
                type="button"
                :value="ticket.id"
                data-attribution-option="ticket"
                :data-attribution-option-id="ticket.id"
                :class="touch && 'min-h-11 py-2'"
                class="ui-menu-item [@media(pointer:coarse)]:min-h-11"
              >
                <span
                  :data-sa-accent-slot="accentSlotOf(ticket)"
                  :title="ticket.title"
                  class="min-w-0 flex-1 truncate text-left text-[13px]"
                  :class="accentSlotOf(ticket) !== undefined ? 'sa-ticket-accent sa-ticket-label' : 'text-ui-text'"
                >{{ ticket.title }}</span>
                <span class="shrink-0 text-[11px] text-ui-text-muted">{{ t("superAgent.composerAttribution.quotedTicketHint") }}</span>
                <Check v-if="selectedValue === ticket.id" :size="15" :stroke-width="2" class="shrink-0" aria-hidden="true" />
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem
                as="button"
                type="button"
                :value="OA_ONLY_VALUE"
                data-attribution-option="oa-only"
                :class="touch && 'min-h-11 py-2'"
                class="ui-menu-item [@media(pointer:coarse)]:min-h-11"
              >
                <MessageCircle :size="14" :stroke-width="1.75" class="shrink-0 text-ui-text-muted" aria-hidden="true" />
                <span class="flex min-w-0 flex-1 flex-col text-left">
                  <span class="truncate text-[13px] text-ui-text">{{ t("superAgent.composerAttribution.oaMainOnly") }}</span>
                  <span class="truncate text-[11px] text-ui-text-muted">{{ t("superAgent.composerAttribution.oaMainOnlyHint") }}</span>
                </span>
                <Check v-if="isOaOnly" :size="15" :stroke-width="2" class="shrink-0" aria-hidden="true" />
              </DropdownMenuRadioItem>
              <template v-if="otherActiveTickets.length">
                <DropdownMenuSeparator class="my-1 h-px bg-ui-border" />
                <DropdownMenuRadioItem
                  v-for="ticket in otherActiveTickets"
                  :key="ticket.id"
                  as="button"
                  type="button"
                  :value="ticket.id"
                  data-attribution-option="ticket"
                  :data-attribution-option-id="ticket.id"
                  :class="touch && 'min-h-11 py-2'"
                  class="ui-menu-item [@media(pointer:coarse)]:min-h-11"
                >
                  <span
                    :data-sa-accent-slot="accentSlotOf(ticket)"
                    :title="ticket.title"
                    class="min-w-0 flex-1 truncate text-left text-[13px]"
                    :class="accentSlotOf(ticket) !== undefined ? 'sa-ticket-accent sa-ticket-label' : 'text-ui-text'"
                  >{{ ticket.title }}</span>
                  <Check v-if="selectedValue === ticket.id" :size="15" :stroke-width="2" class="shrink-0" aria-hidden="true" />
                </DropdownMenuRadioItem>
              </template>
            </DropdownMenuRadioGroup>
          </UiScrollArea>
        </DropdownMenuContent>
      </DropdownMenuPortal>
    </DropdownMenuRoot>
  </div>
</template>
