<script setup lang="ts">
import { CircleQuestionMark } from "@lucide/vue"
import { useI18n } from "vue-i18n"

const { t } = useI18n()
</script>

<template>
  <span data-pending-reply role="img" :aria-label="t('superAgent.board.execState.waiting_input')"
    :title="t('superAgent.board.execState.waiting_input')" class="inline-flex shrink-0 items-center text-ui-warning">
    <CircleQuestionMark :size="14" :stroke-width="2" aria-hidden="true" />
  </span>
</template>
