<script lang="ts">
export type BacklogEdit = { ticketId: string; title: string; scope: string; acceptance: string; expectedVersion?: number }
</script>

<script setup lang="ts">
import { onMounted, ref, useId, useTemplateRef } from "vue"
import { useI18n } from "vue-i18n"
import type { SuperTicket } from "@deskfleet/protocol/super-agent"

const props = defineProps<{ ticket: SuperTicket; busy?: boolean; touch?: boolean; submit?: (edit: BacklogEdit) => Promise<boolean> }>()
const emit = defineEmits<{ close: []; edit: [edit: BacklogEdit] }>()
const { t } = useI18n()
const id = useId()
const nameInput = useTemplateRef<HTMLInputElement>("nameInput")
const editTitle = ref(props.ticket.title)
const editScope = ref(props.ticket.scope === props.ticket.title ? "" : props.ticket.scope)
const editAcceptance = ref(props.ticket.latestAcceptance ?? "")
// Submit against the version the user actually edited, even after a background refresh.
const expectedVersion = props.ticket.stateVersion
const saving = ref(false)
const composing = ref(false)
onMounted(() => nameInput.value?.focus())

function cancel(event: KeyboardEvent) {
  if (!event.isComposing && !composing.value && event.keyCode !== 229) emit("close")
}
function onEnter(event: KeyboardEvent) {
  event.preventDefault()
  if (!event.isComposing && !composing.value && event.keyCode !== 229) void save()
}
async function save() {
  const title = editTitle.value.trim()
  if (!title || composing.value || saving.value || props.busy) return
  const edit = { ticketId: props.ticket.id, title, scope: editScope.value.trim() || title, acceptance: editAcceptance.value.trim(), expectedVersion }
  saving.value = true
  try {
    if (props.submit) {
      if (!await props.submit(edit)) return
    } else {
      emit("edit", edit)
    }
    emit("close")
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <form data-board-edit-form class="flex flex-col gap-2" @submit.prevent="save" @keydown.escape.stop="cancel">
    <div class="flex flex-col gap-1">
      <label :for="`${id}-title`" class="text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.titleLabel") }}</label>
      <input
        :id="`${id}-title`"
        ref="nameInput"
        v-model="editTitle"
        maxlength="200"
        type="text"
        class="ui-input text-xs"
        required
        @compositionstart="composing = true"
        @compositionend="composing = false"
        @keydown.enter="onEnter"
      >
    </div>
    <div class="flex flex-col gap-1">
      <label :for="`${id}-scope`" class="text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.scopeLabel") }}</label>
      <textarea
        :id="`${id}-scope`"
        v-model="editScope"
        rows="2"
        class="ui-input text-xs"
        @compositionstart="composing = true"
        @compositionend="composing = false"
      />
    </div>
    <div class="flex flex-col gap-1">
      <label :for="`${id}-acceptance`" class="text-xs font-medium text-ui-text-muted">{{ t("superAgent.board.acceptanceLabel") }}</label>
      <input
        :id="`${id}-acceptance`"
        v-model="editAcceptance"
        type="text"
        class="ui-input text-xs"
        @compositionstart="composing = true"
        @compositionend="composing = false"
        @keydown.enter="onEnter"
      >
    </div>
    <div class="flex items-center justify-end gap-1.5">
      <button type="button" class="rounded px-2 text-xs text-ui-text-muted hover:bg-ui-hover" :class="touch ? 'min-h-11' : 'min-h-7'" @click="emit('close')">
        {{ t("superAgent.board.cancel") }}
      </button>
      <button type="submit" :disabled="busy || saving || !editTitle.trim()" :class="touch && 'min-h-11'" class="inline-flex min-h-7 items-center gap-1 rounded-md bg-ui-action px-2.5 text-xs font-medium text-ui-action-text ui-motion hover:bg-ui-action-hover disabled:bg-ui-action-disabled disabled:text-ui-text-faint">
        {{ t("superAgent.board.saveCard") }}
      </button>
    </div>
  </form>
</template>
