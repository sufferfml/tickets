<script setup lang="ts">
import { useId } from "vue"
import { useI18n } from "vue-i18n"
import { isValidAccentSlot, type SuperTicket } from "@deskfleet/protocol/super-agent"
import "../../styles/sa-ticket-accents.css"

const props = defineProps<{
  tickets: readonly SuperTicket[]
  modelValue: readonly string[]
  mode: "single" | "multiple"
  label?: string
  emptyText?: string
  disabled?: boolean
  touch?: boolean
}>()

const emit = defineEmits<{ "update:modelValue": [ids: string[]] }>()
const { t } = useI18n()
const pickerId = useId()
const radioGroupName = `${pickerId}-radio`

function optionId(index: number): string {
  return `${pickerId}-option-${index}`
}

function accentSlotOf(ticket: SuperTicket): number | undefined {
  return isValidAccentSlot(ticket.accentSlot) ? ticket.accentSlot : undefined
}

function isSelected(ticketId: string): boolean {
  return props.modelValue.includes(ticketId)
}

function onOptionChange(ticketId: string): void {
  if (props.disabled) return
  if (props.mode === "single") {
    emit("update:modelValue", [ticketId])
    return
  }
  if (props.modelValue.includes(ticketId)) {
    emit("update:modelValue", props.modelValue.filter(id => id !== ticketId))
  } else {
    emit("update:modelValue", [...props.modelValue, ticketId])
  }
}
</script>

<template>
  <fieldset
    v-if="tickets.length"
    data-ticket-picker
    :data-ticket-picker-mode="mode"
    class="m-0 flex min-w-0 flex-col gap-0.5 border-0 p-0"
  >
    <legend v-if="label" class="sr-only">{{ label }}</legend>
    <label
      v-for="(item, index) in tickets"
      :key="item.id"
      :for="optionId(index)"
      data-ticket-picker-row
      :class="[
        'ticket-picker-option',
        touch && 'ticket-picker-option-touch',
        disabled && 'ticket-picker-option-disabled',
      ]"
    >
      <input
        :id="optionId(index)"
        :type="mode === 'single' ? 'radio' : 'checkbox'"
        :name="mode === 'single' ? radioGroupName : undefined"
        :value="item.id"
        :checked="isSelected(item.id)"
        :disabled="disabled"
        :data-ticket-picker-option="item.id"
        :data-link-ticket-option="mode === 'multiple' ? item.id : undefined"
        class="ticket-picker-input"
        @change="onOptionChange(item.id)"
      />
      <span
        data-ticket-picker-title
        :data-sa-accent-slot="accentSlotOf(item)"
        class="ticket-picker-title"
        :class="accentSlotOf(item) !== undefined ? 'sa-ticket-accent sa-ticket-label' : 'text-ui-text'"
      >{{ item.title || t('superAgent.ticketDetails') }}</span>
    </label>
  </fieldset>
  <p v-else-if="emptyText" data-ticket-picker-empty class="m-0 text-ui-text-muted">{{ emptyText }}</p>
</template>

<style scoped>
.ticket-picker-option {
  display: flex;
  min-inline-size: 0;
  max-inline-size: 100%;
  min-block-size: 1.5rem;
  align-items: flex-start;
  gap: 0.5rem;
  border-radius: 0.375rem;
  padding: 0.25rem 0.375rem;
  font-size: calc(0.75rem * var(--ui-text-scale, 1));
  line-height: 1.4;
  color: var(--ui-color-text);
  cursor: pointer;
}

.ticket-picker-option-touch {
  min-block-size: 2.75rem;
  align-items: center;
  padding-block: 0.5rem;
}

.ticket-picker-option-disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

.ticket-picker-input {
  inline-size: 1.25em;
  aspect-ratio: 1;
  flex-shrink: 0;
  margin: 0.125rem 0 0;
  accent-color: var(--ui-color-accent);
  cursor: pointer;
}

.ticket-picker-option-touch .ticket-picker-input {
  margin-top: 0;
}

.ticket-picker-input:focus-visible {
  outline: 2px solid var(--ui-color-focus);
  outline-offset: 2px;
}

.ticket-picker-input:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.ticket-picker-title {
  min-inline-size: 0;
  flex: 1;
  overflow-wrap: break-word;
}

@media (hover: hover) {
  .ticket-picker-option:not(.ticket-picker-option-disabled):hover {
    background-color: var(--ui-color-hover);
  }
}

@media (pointer: coarse) {
  .ticket-picker-option {
    min-block-size: 2.75rem;
    align-items: center;
    padding-block: 0.5rem;
  }

  .ticket-picker-input {
    margin-top: 0;
  }
}
</style>
