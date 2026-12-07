import { APP_FOREGROUND_EVENT } from "@deskfleet/client/app-foreground"
import type { SuperAgentApi } from "@deskfleet/client/desktop-api"
import {
  applySaReadMarkers,
  extractSaVisibleMarkers,
  extractTicketUnreadMarkers,
  extractUnreadSaMarkers,
  isSaMarkerRead,
  mergeSaReadState,
  type SaReadState,
  type SaVisibleMarker,
  type SuperSnapshot,
  type SuperTicket,
  type SuperWorkspaceId,
} from "@deskfleet/protocol/super-agent"
import { useEventListener } from "@vueuse/core"
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch, type ComputedRef, type Ref } from "vue"
import { workspaceSummaryKey } from "../services/workspace-agent-sidebar.ts"
import type { WorkspaceAgentSummaryStore } from "./useWorkspaceAgentSummary.ts"

export interface UseWorkspaceReadSyncOptions {
  snapshot: Ref<SuperSnapshot | undefined>
  machineId: () => string
  workspaceId: () => SuperWorkspaceId
  api: () => SuperAgentApi
  summaryStore: WorkspaceAgentSummaryStore
  pageActiveAndVisible: ComputedRef<boolean>
  viewport: ComputedRef<HTMLElement | null | undefined>
  transcript: Ref<HTMLElement | null | undefined>
  focusedTicketId: Ref<string | undefined>
  stickToBottom: Ref<boolean>
  focusedStickToBottom: Ref<boolean>
  scopeKey: ComputedRef<string>
  followNewContent: () => void
  onSnapshotSettled?: (value: SuperSnapshot) => void
}

function isElementHiddenByCss(el: HTMLElement): boolean {
  if (el.closest("[hidden]")) return true
  if (typeof window === "undefined" || typeof window.getComputedStyle !== "function") return false
  const style = window.getComputedStyle(el)
  return style.display === "none" || style.visibility === "hidden"
}

function readTargetElementForMessage(root: HTMLElement, messageId: string): HTMLElement | null {
  const rowEl = root.querySelector<HTMLElement>(`[data-super-message="${CSS.escape(messageId)}"]`)
  if (!rowEl) return null
  const bodyEl = rowEl.querySelector<HTMLElement>("[data-super-message-body]")
  if (!bodyEl) return rowEl
  const bodyRect = bodyEl.getBoundingClientRect()
  if (bodyRect.height > 0 || bodyRect.width > 0) return bodyEl
  // Compatibility fallback for jsdom tests that mock geometry only on [data-super-message].
  const rowRect = rowEl.getBoundingClientRect()
  if (rowRect.height > 0 || rowRect.width > 0) return rowEl
  return bodyEl
}

function snapshotReadState(value: SuperSnapshot | undefined): SaReadState | undefined {
  if (!value) return undefined
  return {
    ...(value.lastRead ? { lastRead: value.lastRead } : {}),
    ...(value.readFloorOrder !== undefined ? { readFloorOrder: value.readFloorOrder } : {}),
    ...(value.readMarkerKeys !== undefined ? { readMarkerKeys: value.readMarkerKeys } : {}),
    ...(value.readErrorKeys?.length ? { readErrorKeys: value.readErrorKeys } : {}),
  }
}

export function useWorkspaceReadSync(options: UseWorkspaceReadSyncOptions) {
  let readObserver: IntersectionObserver | undefined
  let observedTargets = new WeakMap<Element, string>()
  let hasReceivedInitialSnapshot = false
  let knownMarkerKeys = new Set<string>()
  let liveSettleToken = 0
  let disposed = false
  const settlingLiveMarkerKeys = reactive(new Set<string>())
  const localReadState = ref<SaReadState | undefined>(undefined)

  const saVisibleMarkers = computed<SaVisibleMarker[]>(() =>
    options.snapshot.value
      ? extractSaVisibleMarkers(
          options.snapshot.value.messages,
          options.snapshot.value.tickets,
          options.snapshot.value.messageTicketLinks,
        )
      : [],
  )

  const summaryReadState = computed<SaReadState | undefined>(() => {
    const ws = options.summaryStore.machineState(options.machineId())?.workspaces[workspaceSummaryKey(options.workspaceId())]
    if (!ws) return undefined
    return {
      ...(ws.lastRead ? { lastRead: ws.lastRead } : {}),
      ...(ws.readFloorOrder !== undefined ? { readFloorOrder: ws.readFloorOrder } : {}),
      ...(ws.readMarkerKeys !== undefined ? { readMarkerKeys: ws.readMarkerKeys } : {}),
    }
  })

  const effectiveReadState = computed<SaReadState>(() =>
    mergeSaReadState(
      mergeSaReadState(snapshotReadState(options.snapshot.value), summaryReadState.value),
      localReadState.value,
    ),
  )

  const allUnreadMarkers = computed<SaVisibleMarker[]>(() =>
    extractUnreadSaMarkers(saVisibleMarkers.value, effectiveReadState.value),
  )

  const unreadMarkers = computed<SaVisibleMarker[]>(() =>
    allUnreadMarkers.value.filter(marker => !settlingLiveMarkerKeys.has(marker.key)),
  )

  const unreadMarkersByTicket = computed<Map<string, SaVisibleMarker[]>>(() => {
    const raw = extractTicketUnreadMarkers(
      saVisibleMarkers.value,
      options.snapshot.value?.tickets ?? [],
      effectiveReadState.value,
    )
    if (!settlingLiveMarkerKeys.size) return raw
    const filtered = new Map<string, SaVisibleMarker[]>()
    for (const [ticketId, list] of raw) {
      const remaining = list.filter(marker => !settlingLiveMarkerKeys.has(marker.key))
      if (remaining.length) filtered.set(ticketId, remaining)
    }
    return filtered
  })

  const firstUnreadMessageByTicket = computed<Map<string, string>>(() => {
    const first = new Map<string, string>()
    for (const [ticketId, list] of unreadMarkersByTicket.value) {
      if (list[0]) first.set(ticketId, list[0].messageId)
    }
    return first
  })

  function ticketIndicatorState(
    ticket: Pick<SuperTicket, "id" | "status" | "archiveState">,
  ): "working" | "unread" | undefined {
    if (ticket.archiveState) return undefined
    if (ticket.status === "working") return "working"
    if ((unreadMarkersByTicket.value.get(ticket.id)?.length ?? 0) > 0) return "unread"
    return undefined
  }

  function markKeysRead(keys: readonly string[]): void {
    if (!keys.length || !options.pageActiveAndVisible.value || !options.snapshot.value) return
    const unique = [...new Set(keys)]
    const applied = applySaReadMarkers(saVisibleMarkers.value, effectiveReadState.value, unique)
    if (applied.changed) {
      localReadState.value = {
        ...(applied.lastRead ? { lastRead: applied.lastRead } : {}),
        readFloorOrder: applied.readFloorOrder,
        readMarkerKeys: applied.readMarkerKeys,
        ...(applied.readErrorKeys?.length ? { readErrorKeys: applied.readErrorKeys } : {}),
      }
    }
    void options.summaryStore.markMarkersSeen(
      options.machineId(),
      options.workspaceId(),
      saVisibleMarkers.value,
      unique,
      options.api(),
    )
  }

  function scanViewportRead(): void {
    if (disposed || !options.pageActiveAndVisible.value || !options.snapshot.value) return
    const unread = allUnreadMarkers.value
    if (!unread.length) return
    const vp = options.viewport.value
    const root = options.transcript.value
    if (!vp || !root || isElementHiddenByCss(vp)) return
    const vpRect = vp.getBoundingClientRect()
    const hasRealViewport = vpRect.height > 0 || vp.clientHeight > 0
    const seenKeys: string[] = []
    for (const marker of unread) {
      const el = readTargetElementForMessage(root, marker.messageId)
      if (!el || isElementHiddenByCss(el)) continue
      if (hasRealViewport) {
        const rect = el.getBoundingClientRect()
        const vpTop = vpRect.height > 0 ? vpRect.top : 0
        const vpBottom = vpRect.height > 0 ? vpRect.bottom : vp.clientHeight
        const intersects = rect.height > 0 && rect.bottom > vpTop && rect.top < vpBottom
        if (intersects) seenKeys.push(marker.key)
      } else if (!options.focusedTicketId.value && options.stickToBottom.value) {
        // Zero-layout DOM (unmocked jsdom only): advance only while anchored at bottom of full OA.
        seenKeys.push(marker.key)
      }
    }
    if (seenKeys.length) markKeysRead(seenKeys)
  }

  function rebindReadObserver(): void {
    readObserver?.disconnect()
    readObserver = undefined
    observedTargets = new WeakMap<Element, string>()
    if (disposed || !options.pageActiveAndVisible.value || typeof IntersectionObserver === "undefined") return
    const vp = options.viewport.value
    const root = options.transcript.value
    const unread = allUnreadMarkers.value
    if (!vp || !root || !unread.length) return
    readObserver = new IntersectionObserver(entries => {
      if (disposed || !options.pageActiveAndVisible.value) return
      const seenKeys: string[] = []
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        const key = observedTargets.get(entry.target)
        if (key) seenKeys.push(key)
      }
      if (seenKeys.length) markKeysRead(seenKeys)
    }, { root: vp, threshold: 0.01 })
    for (const marker of unread) {
      const el = readTargetElementForMessage(root, marker.messageId)
      if (!el) continue
      observedTargets.set(el, marker.key)
      readObserver.observe(el)
    }
  }

  async function settleLiveSnapshot(value: SuperSnapshot, candidateKeys: readonly string[]): Promise<void> {
    const token = ++liveSettleToken
    try {
      await nextTick()
      if (disposed || token !== liveSettleToken) return
      options.followNewContent()
      scanViewportRead()
      for (const key of candidateKeys) settlingLiveMarkerKeys.delete(key)
      options.summaryStore.observeSnapshot(options.machineId(), value)
      options.onSnapshotSettled?.(value)
    } finally {
      for (const key of candidateKeys) settlingLiveMarkerKeys.delete(key)
    }
  }

  function handleSnapshotArrival(value: SuperSnapshot): void {
    const incomingMarkers = extractSaVisibleMarkers(value.messages, value.tickets, value.messageTicketLinks)
    const currentRead = mergeSaReadState(snapshotReadState(value), summaryReadState.value)
    const newlyArrived = incomingMarkers.filter(
      marker => !knownMarkerKeys.has(marker.key) && !isSaMarkerRead(marker, currentRead),
    )
    knownMarkerKeys = new Set(incomingMarkers.map(marker => marker.key))

    const wasInitialized = hasReceivedInitialSnapshot
    hasReceivedInitialSnapshot = true

    const focusedId = options.focusedTicketId.value
    const anchoredAtBottom = focusedId ? options.focusedStickToBottom.value : options.stickToBottom.value
    const eligibleForAutoSettle = wasInitialized && options.pageActiveAndVisible.value && anchoredAtBottom
      ? newlyArrived.filter(marker => !focusedId || marker.ticketIds.includes(focusedId))
      : []

    if (eligibleForAutoSettle.length > 0) {
      const candidateKeys = eligibleForAutoSettle.map(marker => marker.key)
      for (const key of candidateKeys) settlingLiveMarkerKeys.add(key)
      void settleLiveSnapshot(value, candidateKeys)
      return
    }

    liveSettleToken++
    settlingLiveMarkerKeys.clear()
    options.summaryStore.observeSnapshot(options.machineId(), value)
    options.onSnapshotSettled?.(value)
  }

  watch(options.scopeKey, () => {
    hasReceivedInitialSnapshot = false
    knownMarkerKeys = new Set<string>()
    liveSettleToken++
    settlingLiveMarkerKeys.clear()
    localReadState.value = undefined
    readObserver?.disconnect()
    readObserver = undefined
    observedTargets = new WeakMap<Element, string>()
  }, { flush: "sync" })

  watch(
    [
      () => allUnreadMarkers.value.map(marker => `${marker.key}:${marker.order}`).join(","),
      options.pageActiveAndVisible,
      options.viewport,
      options.focusedTicketId,
    ],
    async () => {
      await nextTick()
      rebindReadObserver()
      scanViewportRead()
    },
    { flush: "post", immediate: true },
  )

  if (typeof window !== "undefined") {
    useEventListener(window, APP_FOREGROUND_EVENT, () => {
      scanViewportRead()
    })
    useEventListener(window, "focus", () => {
      scanViewportRead()
    })
  }

  onBeforeUnmount(() => {
    disposed = true
    liveSettleToken++
    settlingLiveMarkerKeys.clear()
    readObserver?.disconnect()
    readObserver = undefined
  })

  return {
    saVisibleMarkers,
    effectiveReadState,
    unreadMarkers,
    unreadMarkersByTicket,
    firstUnreadMessageByTicket,
    ticketIndicatorState,
    handleSnapshotArrival,
    scanViewportRead,
    rebindReadObserver,
  }
}
