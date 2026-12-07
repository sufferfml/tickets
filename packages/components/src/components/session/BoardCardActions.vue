<script setup lang="ts">
import { Ellipsis } from "@lucide/vue"
import { useEventListener, useTimeoutFn } from "@vueuse/core"
import { computed, nextTick, ref, useId, useTemplateRef } from "vue"

defineProps<{ label: string }>()
const id = useId()
const trigger = useTemplateRef<HTMLButtonElement>("trigger")
const panel = useTemplateRef<HTMLElement>("panel")
const open = ref(false)
const anchor = `--pb-tools-${id}`
const nativePopover = typeof HTMLElement !== "undefined" && "showPopover" in HTMLElement.prototype
const supportsAnchors = nativePopover && typeof CSS !== "undefined" && CSS.supports("position-area", "block-end")
const { start: deferClose, stop: keepOpen } = useTimeoutFn(close, 120, { immediate: false })

function close() {
  keepOpen()
  if (nativePopover) {
    if (open.value) panel.value?.hidePopover()
  } else {
    if (panel.value?.contains(document.activeElement)) trigger.value?.focus({ preventScroll: true })
    open.value = false
  }
}

function show() {
  keepOpen()
  if (open.value) return
  if (nativePopover) panel.value?.showPopover()
  else {
    open.value = true
    void nextTick(positionFallback)
  }
}

function focusFirst() {
  show()
  void nextTick(() => panel.value?.querySelector<HTMLButtonElement>("button:enabled")?.focus({ preventScroll: true }))
}

function activate(event: MouseEvent) {
  if (!event.detail) focusFirst()
  else if (!nativePopover) show()
}

function leave(event: PointerEvent) {
  if (event.pointerType !== "touch") deferClose()
}

function dismissWithEscape(event: KeyboardEvent) {
  if (!open.value) return
  event.stopPropagation()
  event.preventDefault()
  trigger.value?.focus({ preventScroll: true })
  close()
}

// Older WebKit uses the same alignment and viewport flip with fixed coordinates.
function positionFallback() {
  const button = trigger.value
  const menu = panel.value
  if (!button || !menu) return
  const rect = button.getBoundingClientRect()
  const left = Math.max(0, Math.min(innerWidth - menu.offsetWidth, rect.right - menu.offsetWidth))
  const top = rect.bottom + menu.offsetHeight <= innerHeight ? rect.bottom : Math.max(0, rect.top - menu.offsetHeight)
  Object.assign(menu.style, { left: left + "px", top: top + "px" })
}
const fallbackWindow = computed(() => open.value && !supportsAnchors ? window : undefined)
useEventListener(fallbackWindow, ["scroll", "resize"], positionFallback, { capture: true, passive: true })

function withinTools(target: EventTarget | null) {
  return target instanceof Node && (trigger.value?.contains(target) || panel.value?.contains(target))
}

const fallbackDocument = computed(() => !nativePopover && open.value ? document : undefined)
useEventListener(fallbackDocument, ["pointerdown", "focusin"], event => {
  if (!withinTools(event.target)) close()
}, { capture: true })

useEventListener<KeyboardEvent>(fallbackDocument, "keydown", event => {
  if (event.key === "Escape") dismissWithEscape(event)
})

function onFocusOut(event: FocusEvent) {
  if (!withinTools(event.relatedTarget)) close()
}
</script>

<template>
  <div class="pb-card-tools" :data-expanded="open || undefined" :style="{ '--pb-tools-anchor': anchor }"
    @click.stop @focusout="onFocusOut" @keydown.esc="dismissWithEscape">
    <button ref="trigger" type="button" data-board-actions-trigger class="pb-icon-action pb-tools-trigger"
      :aria-label="label" :title="label" :aria-expanded="open" :aria-controls="id"
      :popovertarget="nativePopover ? id : undefined" popovertargetaction="show"
      @pointerenter="$event.pointerType === 'mouse' && show()" @pointerleave="leave"
      @click="activate" @keydown.down.prevent="focusFirst">
      <Ellipsis :size="16" aria-hidden="true" />
    </button>
    <Teleport to="body" :disabled="nativePopover || !open">
      <div :id="id" ref="panel" :popover="nativePopover ? 'auto' : undefined" role="group" :aria-label="label" data-board-card-actions
        class="pb-card-actions" :data-fallback-open="!nativePopover && open || undefined"
        @beforetoggle="open = $event.newState === 'open'" @toggle="open && !supportsAnchors && positionFallback()"
        @click.stop @keydown.esc="dismissWithEscape" @focusout="onFocusOut" @pointerenter="keepOpen" @pointerleave="leave">
        <slot :close="close" />
      </div>
    </Teleport>
  </div>
</template>
