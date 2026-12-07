import { useDocumentVisibility, useResizeObserver } from "@vueuse/core"
import { computed, type ComputedRef, type Ref, type WritableComputedRef } from "vue"
import { useRoute } from "vue-router"
import type { DeskfleetDesktopApi } from "@deskfleet/client/desktop-api"
import type { SuperSnapshot, SuperWorkspaceId } from "@deskfleet/protocol/super-agent"
import { useLayoutStore } from "../stores/layout.ts"
import type { useWorkspaceAgentSummary } from "./useWorkspaceAgentSummary.ts"
import { useWorkspaceReadSync } from "./useWorkspaceReadSync.ts"

export interface WorkspaceReadTrackingOptions {
  api: () => NonNullable<DeskfleetDesktopApi["superAgent"]>
  workspaceId: () => SuperWorkspaceId
  snapshot: Ref<SuperSnapshot | undefined>
  viewport: ComputedRef<HTMLElement | null | undefined>
  transcript: ComputedRef<HTMLElement | undefined>
  focusedTicketId: Ref<string | undefined>
  focusedStickToBottom: Ref<boolean>
  scopeKey: ComputedRef<string>
  followNewContent: () => void
  onSnapshotSettled: (value: SuperSnapshot) => void
  stickToBottom: WritableComputedRef<boolean>
  targetMachineId: () => string
  accountMachineId: () => string | undefined
  saSummaryStore: ReturnType<typeof useWorkspaceAgentSummary>
}

export function useWorkspaceReadTracking(options: WorkspaceReadTrackingOptions) {
  const route = useRoute()
  const layout = useLayoutStore()
  const docVisibility = useDocumentVisibility()

  const pageActiveAndVisible = computed(() => {
    if (docVisibility.value === "hidden") return false
    if (layout.compact && layout.sidebarOpen) return false
    const accountMachineId = options.accountMachineId()
    if (accountMachineId && accountMachineId !== options.targetMachineId()) return false
    if (route.name === "session") return false
    const wsId = options.workspaceId()
    if (wsId !== null && route.name === "workspace-agent" && typeof route.params.workspaceId === "string" && route.params.workspaceId !== wsId) {
      return false
    }
    return true
  })

  const sync = useWorkspaceReadSync({
    snapshot: options.snapshot,
    machineId: options.targetMachineId,
    workspaceId: options.workspaceId,
    api: options.api,
    summaryStore: options.saSummaryStore,
    pageActiveAndVisible,
    viewport: options.viewport,
    transcript: options.transcript,
    focusedTicketId: options.focusedTicketId,
    stickToBottom: options.stickToBottom,
    focusedStickToBottom: options.focusedStickToBottom,
    scopeKey: options.scopeKey,
    followNewContent: options.followNewContent,
    onSnapshotSettled: options.onSnapshotSettled,
  })
  useResizeObserver(options.transcript, sync.scanViewportRead)
  return sync
}
