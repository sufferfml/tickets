<script setup lang="ts">
import { LoaderCircle } from "@lucide/vue"
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import { isValidAccentSlot } from "@deskfleet/protocol/super-agent"
import "../../styles/sa-ticket-accents.css"

const props = defineProps<{
  state: "working" | "unread"
  accentSlot?: number
}>()

const { t } = useI18n()
const slot = computed(() => isValidAccentSlot(props.accentSlot) ? props.accentSlot : undefined)
const label = computed(() =>
  props.state === "working"
    ? t("superAgent.status.working")
    : t("superAgent.unreadUpdate"),
)
</script>

<template>
  <span
    :data-ticket-indicator="state"
    :data-sa-accent-slot="slot"
    :class="slot !== undefined ? 'sa-ticket-accent sa-ticket-indicator' : 'sa-ticket-indicator'"
    class="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center align-middle"
    :title="label"
  >
    <LoaderCircle
      v-if="state === 'working'"
      :size="13"
      :stroke-width="2.25"
      class="sa-ticket-spinner"
      aria-hidden="true"
    />
    <span
      v-else
      data-ticket-unread-dot
      class="ui-status-dot ui-pop-in"
      aria-hidden="true"
    />
    <span class="sr-only">{{ label }}</span>
  </span>
</template>
