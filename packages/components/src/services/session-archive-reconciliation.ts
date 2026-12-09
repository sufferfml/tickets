import type { AgentSignalingApi } from "@deskfleet/client/agent"
import type { CatalogApi } from "@deskfleet/client/catalog"
import type { SuperSnapshot } from "@deskfleet/protocol/super-agent"
import type { useAgentSessionsStore } from "../stores/agent-sessions.ts"
import type { AgentSessionRecord } from "@deskfleet/protocol/agent"
import type { SessionActivity } from "./agent-conversation.ts"
import { AgentClient } from "./agent-client.ts"

export type SessionArchiveActivity = SessionActivity | false

export type SessionArchiveStateEntry = {
  archiveState: AgentSessionRecord["archiveState"]
  lastEventSeq: string
  working?: SessionArchiveActivity
}

export function isValidSessionArchiveActivity(value: unknown): value is SessionArchiveActivity {
  return value === false || value === "working" || value === "permission" || value === "question"
}

export function shouldApplyCentralActivity(
  previous: { seq: string; authoritative?: boolean } | undefined,
  incomingSeq: string,
): boolean {
  if (!previous) return true
  const diff = BigInt(incomingSeq) - BigInt(previous.seq)
  return previous.authoritative ? diff > 0n : diff >= 0n
}

export function mergeAuthoritativeSessionStates(
  base: Readonly<Record<string, SessionArchiveStateEntry>>,
  incoming: Readonly<Record<string, SessionArchiveStateEntry>>,
): Record<string, SessionArchiveStateEntry> {
  const merged: Record<string, SessionArchiveStateEntry> = {}
  for (const [id, entry] of Object.entries(base)) merged[id] = { ...entry }
  for (const [id, next] of Object.entries(incoming)) {
    if (!next || (next.archiveState !== "active" && next.archiveState !== "archiving" && next.archiveState !== "archived")) continue
    if (typeof next.lastEventSeq !== "string" || !/^\d+$/u.test(next.lastEventSeq)) continue
    const working = next.archiveState === "archived"
      ? false
      : isValidSessionArchiveActivity(next.working) ? next.working : undefined
    const prior = merged[id]
    if (!prior) {
      merged[id] = { archiveState: next.archiveState, lastEventSeq: next.lastEventSeq, ...(working !== undefined ? { working } : {}) }
      continue
    }
    const diff = BigInt(next.lastEventSeq) - BigInt(prior.lastEventSeq)
    if (diff < 0n) continue
    if (diff === 0n) {
      merged[id] = {
        archiveState: next.archiveState,
        lastEventSeq: next.lastEventSeq,
        ...(working !== undefined ? { working } : prior.working !== undefined ? { working: prior.working } : {}),
      }
      continue
    }
    merged[id] = { archiveState: next.archiveState, lastEventSeq: next.lastEventSeq, ...(working !== undefined ? { working } : {}) }
  }
  return merged
}

export function archiveStatesFromRecords(records: readonly AgentSessionRecord[]): Record<string, SessionArchiveStateEntry> {
  const states: Record<string, SessionArchiveStateEntry> = {}
  for (const record of records) {
    if (!record || typeof record.id !== "string" || record.lifecycle === "deleting") continue
    if (record.archiveState !== "active" && record.archiveState !== "archiving" && record.archiveState !== "archived") continue
    if (typeof record.lastEventSeq !== "string" || !/^\d+$/u.test(record.lastEventSeq)) continue
    const working = record.archiveState === "archived"
      ? false
      : "working" in record && isValidSessionArchiveActivity((record as { working?: unknown }).working)
        ? (record as { working: SessionArchiveActivity }).working
        : undefined
    states[record.id] = {
      archiveState: record.archiveState,
      lastEventSeq: record.lastEventSeq,
      ...(working !== undefined ? { working } : {}),
    }
  }
  return states
}

export interface AuthoritativeArchiveFetchOptions {
  api: AgentSignalingApi
  catalog?: CatalogApi
  connected?: () => boolean
  listOverConnectedClient?: () => Promise<AgentSessionRecord[]>
  isDisposed: () => boolean
  controlUnsupported?: { value: boolean }
}

/**
 * Fetches authoritative daemon archive and activity states for an online history-backed machine
 * without opening any Worker session detail. Falls back across:
 * 1. Central management RPC `_deskfleet/session/list` (enriched with live `catalogList` activity when records omit `working`),
 * 2. Live daemon `catalogList` RPC (already allowlisted on deployed Central servers),
 * 3. Direct daemon AgentChannel `_deskfleet/session/list` when `connectChannel` is available.
 */
export async function fetchAuthoritativeSessionArchiveStates(
  options: AuthoritativeArchiveFetchOptions,
): Promise<Record<string, SessionArchiveStateEntry> | undefined> {
  const { api, catalog, connected, listOverConnectedClient, isDisposed } = options
  const controlUnsupported = options.controlUnsupported ?? { value: false }
  const isLiveReady = () => !!api.history?.available() && (!api.history.liveReady || api.history.liveReady())
  if (!isLiveReady()) return undefined

  let listStates: Record<string, SessionArchiveStateEntry> | undefined
  let shouldFallback = !api.control || controlUnsupported.value
  if (api.control && !controlUnsupported.value) {
    const pending = api.control("_deskfleet/session/list", {})
    if (!pending) return undefined
    try {
      const records = await pending
      if (isDisposed()) return undefined
      if (Array.isArray(records)) {
        listStates = archiveStatesFromRecords(records)
        const needsActivity = Object.values(listStates).some(entry => entry.archiveState !== "archived" && entry.working === undefined)
        if (!needsActivity || !catalog) return listStates
      }
    } catch (reason) {
      if (isDisposed()) return undefined
      shouldFallback = true
      const message = reason instanceof Error ? reason.message : String(reason)
      if (/unsupported management method/iu.test(message)) controlUnsupported.value = true
    }
  }
  if (!shouldFallback && !listStates) return undefined
  if (!isLiveReady()) return listStates

  if (api.control && catalog) {
    try {
      const liveCatalog = await catalog.list({ live: true, background: true })
      if (isDisposed()) return undefined
      if (liveCatalog.sessionArchiveStates) {
        return listStates
          ? mergeAuthoritativeSessionStates(listStates, liveCatalog.sessionArchiveStates)
          : liveCatalog.sessionArchiveStates
      }
    } catch { /* Fall through to direct agent channel or return listStates if available. */ }
  }
  if (listStates) return listStates

  if (!isLiveReady()) return undefined

  if (api.connectChannel) {
    if (connected?.() && listOverConnectedClient) {
      try {
        const records = await listOverConnectedClient()
        if (isDisposed()) return undefined
        if (Array.isArray(records)) return archiveStatesFromRecords(records)
      } catch { /* Non-fatal fallback failure. */ }
      return undefined
    }
    const probe = new AgentClient(api, () => {}, () => {})
    try {
      await probe.connect()
      if (isDisposed()) return undefined
      await probe.call("initialize", {
        protocolVersion: 1,
        clientInfo: { name: "deskfleet", title: "DeskFleet", version: "0.24.0" },
        clientCapabilities: {},
      })
      if (isDisposed()) return undefined
      const records = await probe.call<AgentSessionRecord[]>("_deskfleet/session/list", {})
      if (isDisposed()) return undefined
      if (Array.isArray(records)) return archiveStatesFromRecords(records)
    } catch {
      // Non-fatal: keep Central records and allow SA summary / subsequent refreshes to reconcile.
    } finally {
      probe.close()
    }
  }

  return undefined
}

export function reconcileSnapshotArchives(
  value: SuperSnapshot,
  authoritative: SuperSnapshot["sessionArchiveStates"],
  agents: Pick<ReturnType<typeof useAgentSessionsStore>, "sessions" | "applyArchiveState" | "reconcileArchiveStates" | "reconcileSessionList">,
) {
  if (value.sessionArchiveStates) { agents.reconcileArchiveStates(value.sessionArchiveStates); return }
  let needsReconcile = false
  for (const ticket of value.tickets) {
    if (!ticket.sessionId || !ticket.archiveState) continue
    const known = authoritative?.[ticket.sessionId]
    if (known) {
      agents.applyArchiveState(ticket.sessionId, known.archiveState, known.lastEventSeq, known.working)
    } else if (agents.sessions[ticket.sessionId]?.archiveState !== ticket.archiveState) {
      needsReconcile = true
    }
  }
  if (needsReconcile) void agents.reconcileSessionList()
}
