import { usePreferredReducedMotion } from "@vueuse/core"
import { nextTick, onScopeDispose, shallowRef, watch, type Ref } from "vue"
import type { SuperTicket } from "@deskfleet/protocol/super-agent"

type Columns = Record<"backlog" | "inProgressActive" | "paused" | "completed" | "archived", SuperTicket[]>
type TransitionScope = HTMLElement & { startViewTransition?: Document["startViewTransition"] }

function movedTickets(previous: Columns, next: Columns) {
  const lanes = new Map<string, string>()
  for (const [lane, tickets] of Object.entries(previous)) {
    for (const ticket of tickets) lanes.set(ticket.id, lane)
  }
  const moved = new Set<string>()
  for (const [lane, tickets] of Object.entries(next)) {
    for (const ticket of tickets) if (lanes.has(ticket.id) && lanes.get(ticket.id) !== lane) moved.add(ticket.id)
  }
  return moved
}

function cardsIn(scope: HTMLElement, ids: Set<string>) {
  return Array.from(scope.querySelectorAll<HTMLElement>("[data-board-card]"))
    .filter(el => ids.has(el.dataset.boardCard!) && !el.closest(".pb-region-leave-active"))
}

// On clients without scoped transitions, animate above the independent scroll panes.
// Animating the destination element itself would clip its journey to the destination list.
function flyToCard(scope: HTMLElement, card: HTMLElement, from: DOMRect, signal: AbortSignal) {
  const to = card.getBoundingClientRect()
  if (!card.animate || !from.width || !from.height || !to.width || !to.height || signal.aborted) return
  const bounds = scope.getBoundingClientRect()
  const copy = card.cloneNode(true) as HTMLElement
  copy.removeAttribute("data-board-card")
  copy.querySelectorAll("[id]").forEach(el => el.removeAttribute("id"))
  copy.inert = true
  copy.setAttribute("aria-hidden", "true")
  Object.assign(copy.style, {
    position: "absolute", pointerEvents: "none", zIndex: "1", margin: "0",
    left: `${to.left - bounds.left}px`, top: `${to.top - bounds.top}px`, width: `${to.width}px`,
    height: `${to.height}px`, transformOrigin: "top left", viewTransitionName: "none",
  })
  scope.append(copy)
  const style = getComputedStyle(scope)
  const duration = style.getPropertyValue("--pb-move-duration").trim()
  const durationMs = Number.parseFloat(duration) * (duration.endsWith("ms") ? 1 : 1000)
  const animation = copy.animate([
    { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})` },
    { transform: "none" },
  ], { duration: durationMs, easing: style.getPropertyValue("--ui-ease-out").trim() || "ease-out" })
  card.classList.add("pb-moving-destination")
  const cancel = () => animation.cancel()
  signal.addEventListener("abort", cancel, { once: true })
  return animation.finished.catch(() => {}).finally(() => {
    signal.removeEventListener("abort", cancel)
    copy.remove()
    card.classList.remove("pb-moving-destination")
  })
}

export function useBoardMovement(board: Readonly<Ref<HTMLElement | null>>, columns: Readonly<Ref<Columns>>) {
  const displayed = shallowRef(columns.value)
  const moving = shallowRef(false)
  const motion = usePreferredReducedMotion()
  let disposed = false
  let controller: AbortController | undefined
  let transition: ViewTransition | undefined

  function cancel() {
    controller?.abort()
    transition?.skipTransition()
  }
  onScopeDispose(() => { disposed = true; cancel() })
  watch(motion, value => { if (value === "reduce") cancel() })

  async function sync() {
    // Polling and action receipts may repeat the same placement during capture.
    // Finish the current move and reconcile the latest snapshot once it lands.
    if (disposed || moving.value) return
    const next = columns.value
    const scope: TransitionScope | null = board.value
    const moved = movedTickets(displayed.value, next)
    if (!scope || !moved.size || motion.value === "reduce") {
      displayed.value = next
      return
    }
    moving.value = true
    controller = new AbortController()
    const { signal } = controller
    const source = cardsIn(scope, moved)
    const positions = new Map(source.map(el => [el.dataset.boardCard!, el.getBoundingClientRect()]))
    const focusId = source.find(el => el.contains(document.activeElement))?.dataset.boardCard
    const named = new Set<HTMLElement>()
    function name(el: HTMLElement) {
      el.style.viewTransitionName = CSS.escape("pb-" + el.dataset.boardCard)
      named.add(el)
    }
    async function apply() {
      if (disposed) return
      displayed.value = next
      await nextTick()
      if (disposed) return
      for (const el of cardsIn(scope!, moved)) {
        if (transition) name(el)
        if (focusId === el.dataset.boardCard && document.activeElement === document.body) el.focus({ preventScroll: true })
      }
    }
    async function fly() {
      if (disposed || signal.aborted || !scope) return
      await Promise.all(cardsIn(scope, moved).map(card => {
        const from = positions.get(card.dataset.boardCard!)
        return from && flyToCard(scope, card, from, signal)
      }))
    }
    try {
      if (scope.startViewTransition) {
        source.forEach(name)
        transition = scope.startViewTransition(apply)
        try {
          await transition.ready
        } catch {
          // An interrupted capture still runs its update callback. Use the same
          // measured travel as clients without capture once the destination exists.
          await transition.updateCallbackDone
          await fly()
        }
        await transition.finished
      } else {
        await apply()
        await fly()
      }
    } catch {
      // A closing window can also reject the scope or the update itself.
      if (!disposed) displayed.value = next
    } finally {
      for (const el of named) el.style.removeProperty("view-transition-name")
      moving.value = false
      transition = undefined
      controller = undefined
      if (!disposed && displayed.value !== columns.value) void sync()
    }
  }

  watch(columns, sync)
  return { displayed, moving }
}
