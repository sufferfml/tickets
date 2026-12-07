<script setup lang="ts">
import { shallowRef } from "vue"

const props = defineProps<{ label: string; controls: string; value: number; min: number; max: number; bottomPane?: boolean }>()
const emit = defineEmits<{ preview: [height: number | undefined]; commit: [height: number] }>()
const drag = shallowRef<{ pointerId: number; y: number; height: number }>()
const bound = (height: number) => Math.round(Math.min(props.max, Math.max(props.min, height)))
const direction = () => props.bottomPane ? -1 : 1

function start(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || drag.value || props.min === props.max) return
  const el = event.currentTarget as HTMLElement
  el.setPointerCapture(event.pointerId)
  el.focus({ preventScroll: true })
  drag.value = { pointerId: event.pointerId, y: event.clientY, height: props.value }
  event.preventDefault()
}
function move(event: PointerEvent, finish = false) {
  const origin = drag.value
  if (!origin || origin.pointerId !== event.pointerId) return
  const value = bound(origin.height + direction() * (event.clientY - origin.y))
  if (finish) {
    if (value !== origin.height) emit("commit", value)
    cancel()
  } else {
    emit("preview", value)
  }
}
function cancel() {
  if (!drag.value) return
  drag.value = undefined
  emit("preview", undefined)
}
function key(event: KeyboardEvent) {
  const step = (event.shiftKey ? 64 : 16) * direction()
  let value = props.value
  switch (event.key) {
    case "ArrowUp": value -= step; break
    case "ArrowDown": value += step; break
    case "Home": value = props.min; break
    case "End": value = props.max; break
    case "Escape":
      if (!drag.value) return
      cancel()
      break
    default: return
  }
  event.preventDefault()
  event.stopPropagation()
  const next = bound(value)
  if (event.key !== "Escape" && next !== props.value) emit("commit", next)
}
</script>

<template>
  <div role="separator" tabindex="0" aria-orientation="horizontal"
    :aria-label="label" :title="label" :aria-controls="controls" :aria-disabled="min === max"
    :aria-valuemin="min" :aria-valuemax="max" :aria-valuenow="value" :aria-valuetext="value + ' px'"
    class="pb-resize-handle" :data-dragging="drag ? '' : undefined"
    @pointerdown="start" @pointermove="move($event)" @pointerup="move($event, true)"
    @lostpointercapture="cancel" @pointercancel="cancel" @keydown="key" />
</template>
