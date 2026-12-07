import type { ChatAgent } from "@/api/chatAgents"
import {
  ChatSidebarAgentSchema,
  type ChatSidebarCounts,
  ChatSidebarCountsSchema,
  type ChatSidebarList,
} from "@/api/chatSidebar"
import { getAPIBaseURL } from "@/firebaseConfig"

export interface AgentsHomeSnapshot {
  savedAt: number
  agentsSavedAt?: number
  countsSavedAt?: number
  agents?: ChatAgent[]
  firstPartyApps?: ChatAgent[]
  agentsTotal?: number
  agentNextCursor?: string
  counts?: ChatSidebarCounts
}

interface StoredAgentsHomeSnapshot {
  version: 1
  directoryExcludeConnectors?: boolean
  savedAt: number
  agentsSavedAt?: number
  countsSavedAt?: number
  agents?: unknown[]
  firstPartyApps?: unknown[]
  agentsTotal?: number
  agentNextCursor?: string
  counts?: unknown
}

const SNAPSHOT_KEY_PREFIX = "ditto:agents-home:v1:"
const MAX_SNAPSHOT_AGENTS = 50
const MAX_SNAPSHOT_BYTES = 128 * 1024
const MAX_LAST_MESSAGE_TEXT = 240
const SNAPSHOT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
const QUOTA_TRIM_RETRY_MS = 60 * 1000

interface ParsedCacheEntry {
  raw: string
  snapshot: AgentsHomeSnapshot | null
}

interface LastWrittenState {
  inputSignature: string
  writtenSignature: string
  quotaTrimmedAt: number | null
}

const parsedCache = new Map<string, ParsedCacheEntry>()
const lastWrittenStates = new Map<string, LastWrittenState>()

function storageKeyFor(uid: string, kgID = ""): string {
  const apiScope = encodeURIComponent(getAPIBaseURL())
  return `${SNAPSHOT_KEY_PREFIX}${apiScope}:${encodeURIComponent(uid)}:${encodeURIComponent(kgID)}`
}

function uidFromSnapshotKey(key: string): string | null {
  if (!key.startsWith(SNAPSHOT_KEY_PREFIX)) return null
  const rest = key.slice(SNAPSHOT_KEY_PREFIX.length)
  const firstSep = rest.indexOf(":")
  if (firstSep === -1) return null
  const afterScope = rest.slice(firstSep + 1)
  const secondSep = afterScope.indexOf(":")
  if (secondSep === -1) return null
  try {
    return decodeURIComponent(afterScope.slice(0, secondSep))
  } catch {
    return null
  }
}

function isMainAgentRow(agent: ChatAgent, kgID: string): boolean {
  if ((agent.kgId || "") !== kgID) return false
  return (
    agent.kind === "main" ||
    (kgID ? agent.id === `main:${kgID}` : agent.id === "main")
  )
}

function sanitizeAgent(agent: ChatAgent): ChatAgent {
  const connections = Array.isArray(agent.connections)
    ? agent.connections.map((conn) => {
        if (!conn || typeof conn !== "object" || !("key" in conn)) return conn
        const { key: _omitted, ...rest } = conn
        return rest
      })
    : []
  const lastMessage = agent.lastMessage
    ? {
        ...agent.lastMessage,
        text:
          agent.lastMessage.text.length > MAX_LAST_MESSAGE_TEXT
            ? agent.lastMessage.text.slice(0, MAX_LAST_MESSAGE_TEXT)
            : agent.lastMessage.text,
      }
    : undefined
  return {
    ...agent,
    connections,
    ...(lastMessage ? { lastMessage } : {}),
  }
}

function dedupeAgentsPreserveMain(
  agents: readonly ChatAgent[],
  kgID: string
): ChatAgent[] {
  const out: ChatAgent[] = []
  const seen = new Set<string>()
  for (const agent of agents) {
    if (!agent?.id || seen.has(agent.id)) continue
    seen.add(agent.id)
    out.push(sanitizeAgent(agent))
  }
  if (out.length <= MAX_SNAPSHOT_AGENTS) return out
  const trimmed = out.slice(0, MAX_SNAPSHOT_AGENTS)
  const mainIndex = out.findIndex((agent) => isMainAgentRow(agent, kgID))
  if (mainIndex >= MAX_SNAPSHOT_AGENTS) {
    trimmed[trimmed.length - 1] = out[mainIndex]!
  }
  return trimmed
}

function timestampValue(value: Date | string | null | undefined): number {
  if (!value) return 0
  const ms = value instanceof Date ? value.getTime() : Date.parse(String(value))
  return Number.isFinite(ms) ? ms : 0
}

function agentsSignature(
  agents: readonly ChatAgent[] | undefined,
  agentsTotal: number | undefined,
  agentNextCursor: string | undefined
): string {
  if (!agents) return "none"
  const rows = agents.map((agent) => {
    const avatar =
      agent.metadata && typeof agent.metadata.avatar === "object"
        ? JSON.stringify(agent.metadata.avatar)
        : ""
    return [
      agent.id,
      agent.kind,
      agent.name,
      agent.status,
      agent.pinned ? "1" : "0",
      agent.unreadChats ?? 0,
      agent.unreadMessages ?? 0,
      agent.pendingApprovals ?? 0,
      timestampValue(agent.lastActivityAt),
      timestampValue(agent.lastMessage?.at),
      agent.lastMessage?.text ?? "",
      agent.lastMessage?.fromSelf ? "1" : "0",
      avatar,
    ].join("\u001f")
  })
  return `${agents.length}|${agentsTotal ?? ""}|${agentNextCursor ?? ""}|${rows.join("\u001e")}`
}

function countsSignature(counts: ChatSidebarCounts | undefined): string {
  if (!counts) return "none"
  const providers = counts.providers
    .map(
      (p) =>
        `${p.provider}:${p.total}:${p.pinned}:${p.unread ?? 0}:${p.unreadMessages ?? 0}`
    )
    .join(",")
  return `${counts.total}|${counts.pinnedTotal}|${counts.unreadTotal}|${counts.unreadMessages}|${counts.agentsTotal ?? ""}|${providers}`
}

function snapshotSignature(snapshot: {
  agents?: readonly ChatAgent[]
  firstPartyApps?: readonly ChatAgent[]
  agentsTotal?: number
  agentNextCursor?: string
  counts?: ChatSidebarCounts
}): string {
  return `${agentsSignature(snapshot.agents, snapshot.agentsTotal, snapshot.agentNextCursor)}##${agentsSignature(snapshot.firstPartyApps, undefined, undefined)}##${countsSignature(snapshot.counts)}`
}

/**
 * Synchronously read the last persisted Agents home snapshot (directory first
 * page + Main Ditto identity + chat app counts) for `(uid, kgID)`.
 *
 * Uses a raw-string-keyed memo so multiple components reading on the same
 * render frame parse and validate once while immediately observing storage
 * clears or updates.
 */
export function readAgentsHomeSnapshot(
  uid: string,
  kgID = "",
  now = Date.now()
): AgentsHomeSnapshot | null {
  if (!uid || typeof localStorage === "undefined") return null
  const key = storageKeyFor(uid, kgID)
  let raw: string | null
  try {
    raw = localStorage.getItem(key)
  } catch {
    return null
  }
  if (!raw) {
    parsedCache.delete(key)
    return null
  }
  if (raw.length > MAX_SNAPSHOT_BYTES) {
    parsedCache.delete(key)
    lastWrittenStates.delete(key)
    try {
      localStorage.removeItem(key)
    } catch {
      // Ignore restricted storage cleanup failure.
    }
    return null
  }
  const cached = parsedCache.get(key)
  if (cached && cached.raw === raw) {
    if (
      cached.snapshot &&
      now - cached.snapshot.savedAt > SNAPSHOT_MAX_AGE_MS
    ) {
      parsedCache.delete(key)
      lastWrittenStates.delete(key)
      try {
        localStorage.removeItem(key)
      } catch {
        // Ignore restricted storage cleanup failure.
      }
      return null
    }
    return cached.snapshot
  }

  try {
    const parsed = JSON.parse(raw) as Partial<StoredAgentsHomeSnapshot>
    if (
      !parsed ||
      parsed.version !== 1 ||
      typeof parsed.savedAt !== "number" ||
      !Number.isFinite(parsed.savedAt)
    ) {
      parsedCache.delete(key)
      lastWrittenStates.delete(key)
      localStorage.removeItem(key)
      return null
    }
    if (now - parsed.savedAt > SNAPSHOT_MAX_AGE_MS) {
      parsedCache.delete(key)
      lastWrittenStates.delete(key)
      localStorage.removeItem(key)
      return null
    }

    // Legacy v1 snapshots written before the agent directory scoped with
    // `excludeConnectors=1` can hold connector-only pages and an unscoped
    // cursor that the backend rejects with 400. Drop stale directory fields
    // (agents, firstPartyApps, total, cursor) together while preserving
    // chat-app counts if present.
    const compatibleDirectory = parsed.directoryExcludeConnectors === true

    let agents: ChatAgent[] | undefined
    if (compatibleDirectory && Array.isArray(parsed.agents)) {
      const valid: ChatAgent[] = []
      for (const candidate of parsed.agents.slice(0, MAX_SNAPSHOT_AGENTS)) {
        const result = ChatSidebarAgentSchema.safeParse(candidate)
        if (result.success) valid.push(result.data)
      }
      // Preserve authoritative empty arrays; only drop if non-empty input had
      // zero valid rows (corrupted schema).
      if (parsed.agents.length === 0 || valid.length > 0) {
        agents = valid
      }
    }

    let firstPartyApps: ChatAgent[] | undefined
    if (compatibleDirectory && Array.isArray(parsed.firstPartyApps)) {
      const valid: ChatAgent[] = []
      for (const candidate of parsed.firstPartyApps.slice(
        0,
        MAX_SNAPSHOT_AGENTS
      )) {
        const result = ChatSidebarAgentSchema.safeParse(candidate)
        if (result.success) valid.push(result.data)
      }
      if (parsed.firstPartyApps.length === 0 || valid.length > 0) {
        firstPartyApps = valid
      }
    }

    let counts: ChatSidebarCounts | undefined
    if (parsed.counts !== undefined) {
      const parsedCounts = ChatSidebarCountsSchema.safeParse(parsed.counts)
      if (parsedCounts.success) counts = parsedCounts.data
    }

    if (agents === undefined && counts === undefined) {
      parsedCache.delete(key)
      localStorage.removeItem(key)
      return null
    }

    const completeAgents =
      agents !== undefined &&
      Array.isArray(parsed.agents) &&
      parsed.agents.length <= MAX_SNAPSHOT_AGENTS &&
      agents.length === parsed.agents.length

    const snapshot: AgentsHomeSnapshot = {
      savedAt: parsed.savedAt,
      ...(compatibleDirectory && typeof parsed.agentsSavedAt === "number"
        ? { agentsSavedAt: parsed.agentsSavedAt }
        : {}),
      ...(typeof parsed.countsSavedAt === "number"
        ? { countsSavedAt: parsed.countsSavedAt }
        : {}),
      ...(agents !== undefined ? { agents } : {}),
      ...(firstPartyApps !== undefined ? { firstPartyApps } : {}),
      ...(compatibleDirectory && typeof parsed.agentsTotal === "number"
        ? { agentsTotal: parsed.agentsTotal }
        : {}),
      ...(completeAgents && typeof parsed.agentNextCursor === "string"
        ? { agentNextCursor: parsed.agentNextCursor }
        : {}),
      ...(counts !== undefined ? { counts } : {}),
    }
    parsedCache.set(key, { raw, snapshot })
    return snapshot
  } catch {
    parsedCache.delete(key)
    try {
      localStorage.removeItem(key)
    } catch {
      // Ignore restricted storage cleanup failure.
    }
    return null
  }
}

function writeSnapshotRecord(
  uid: string,
  kgID: string,
  next: {
    savedAt: number
    agentsSavedAt?: number
    countsSavedAt?: number
    agents?: ChatAgent[]
    firstPartyApps?: ChatAgent[]
    agentsTotal?: number
    agentNextCursor?: string
    counts?: ChatSidebarCounts
  }
): void {
  if (!uid || typeof localStorage === "undefined") return
  const key = storageKeyFor(uid, kgID)
  const inputSignature = snapshotSignature(next)
  const prev = lastWrittenStates.get(key)
  if (prev && prev.inputSignature === inputSignature) {
    if (
      prev.quotaTrimmedAt === null ||
      next.savedAt - prev.quotaTrimmedAt < QUOTA_TRIM_RETRY_MS
    ) {
      try {
        const storedRaw = localStorage.getItem(key)
        if (storedRaw && storedRaw.length <= MAX_SNAPSHOT_BYTES) {
          let stored: Partial<StoredAgentsHomeSnapshot> | null = null
          try {
            stored = JSON.parse(storedRaw) as Partial<StoredAgentsHomeSnapshot>
          } catch {
            // Fall through and attempt to rewrite invalid stored data.
          }
          if (
            stored?.version === 1 &&
            (next.agents === undefined ||
              stored.directoryExcludeConnectors === true) &&
            typeof stored.savedAt === "number" &&
            Number.isFinite(stored.savedAt)
          ) {
            if (next.savedAt <= stored.savedAt) return
            try {
              const refreshed = JSON.stringify({
                ...stored,
                savedAt: next.savedAt,
                ...(next.agentsSavedAt !== undefined
                  ? { agentsSavedAt: next.agentsSavedAt }
                  : {}),
                ...(next.countsSavedAt !== undefined
                  ? { countsSavedAt: next.countsSavedAt }
                  : {}),
              })
              if (refreshed.length <= MAX_SNAPSHOT_BYTES) {
                localStorage.setItem(key, refreshed)
                parsedCache.delete(key)
                return
              }
            } catch {
              // Fall through and attempt to rewrite.
            }
          }
        }
      } catch {
        // Fall through and attempt to rewrite.
      }
    }
  }

  const allAgents = next.agents
  const mainIndex = allAgents
    ? allAgents.findIndex((agent) => isMainAgentRow(agent, kgID))
    : -1
  const mainAgent = mainIndex >= 0 ? allAgents![mainIndex] : undefined
  const nonMainAgents = allAgents
    ? allAgents.filter((_, idx) => idx !== mainIndex)
    : undefined

  // Build candidate agent lists from full down to just Main (or empty), so we
  // never exceed MAX_SNAPSHOT_BYTES or storage quota while always keeping Main.
  const candidates: Array<{ agents?: ChatAgent[]; truncated: boolean }> = []
  if (allAgents === undefined) {
    candidates.push({ agents: undefined, truncated: false })
  } else if (allAgents.length === 0) {
    candidates.push({ agents: [], truncated: false })
  } else {
    candidates.push({ agents: allAgents, truncated: false })
    let limit = Math.floor((nonMainAgents?.length ?? 0) / 2)
    while (limit >= 1) {
      const subset = mainAgent
        ? [mainAgent, ...nonMainAgents!.slice(0, limit)]
        : nonMainAgents!.slice(0, limit)
      candidates.push({ agents: subset, truncated: true })
      limit = limit > 4 ? Math.floor(limit / 2) : limit - 1
    }
    if (mainAgent) {
      candidates.push({ agents: [mainAgent], truncated: allAgents.length > 1 })
    }
  }

  let hitQuota = false
  for (const candidate of candidates) {
    const effectiveCursor = candidate.truncated ? "" : next.agentNextCursor
    const candidateSignature = snapshotSignature({
      agents: candidate.agents,
      firstPartyApps: next.firstPartyApps,
      agentsTotal: next.agentsTotal,
      agentNextCursor: effectiveCursor,
      counts: next.counts,
    })
    if (hitQuota && prev?.writtenSignature === candidateSignature) {
      lastWrittenStates.set(key, {
        inputSignature,
        writtenSignature: candidateSignature,
        quotaTrimmedAt: next.savedAt,
      })
      return
    }
    const payload: StoredAgentsHomeSnapshot = {
      version: 1,
      ...(candidate.agents !== undefined
        ? { directoryExcludeConnectors: true }
        : {}),
      savedAt: next.savedAt,
      ...(next.agentsSavedAt !== undefined
        ? { agentsSavedAt: next.agentsSavedAt }
        : {}),
      ...(next.countsSavedAt !== undefined
        ? { countsSavedAt: next.countsSavedAt }
        : {}),
      ...(candidate.agents !== undefined ? { agents: candidate.agents } : {}),
      ...(next.firstPartyApps !== undefined
        ? { firstPartyApps: next.firstPartyApps }
        : {}),
      ...(next.agentsTotal !== undefined
        ? { agentsTotal: next.agentsTotal }
        : {}),
      ...(effectiveCursor !== undefined
        ? { agentNextCursor: effectiveCursor }
        : {}),
      ...(next.counts !== undefined ? { counts: next.counts } : {}),
    }
    let serialized: string
    try {
      serialized = JSON.stringify(payload)
    } catch {
      return
    }
    if (serialized.length > MAX_SNAPSHOT_BYTES) continue
    try {
      localStorage.setItem(key, serialized)
      parsedCache.delete(key)
      lastWrittenStates.set(key, {
        inputSignature,
        writtenSignature: candidateSignature,
        quotaTrimmedAt: hitQuota ? next.savedAt : null,
      })
      return
    } catch {
      hitQuota = true
    }
  }
  if (hitQuota) {
    lastWrittenStates.set(key, {
      inputSignature,
      writtenSignature: prev?.writtenSignature ?? "",
      quotaTrimmedAt: next.savedAt,
    })
  }
}

/**
 * Persist the first page of the agent directory for `(uid, kgID)` so the next
 * cold launch paints Main Ditto and the agent list synchronously on frame 0.
 */
export function writeAgentsHomeDirectorySnapshot(
  uid: string,
  kgID: string,
  page: Pick<
    ChatSidebarList,
    "agents" | "firstPartyApps" | "agentsTotal" | "agentNextCursor"
  >,
  savedAt = Date.now()
): void {
  if (!uid || typeof localStorage === "undefined") return
  if (!Array.isArray(page.agents)) return
  const existing = readAgentsHomeSnapshot(uid, kgID, savedAt)
  const agents = dedupeAgentsPreserveMain(page.agents, kgID)
  const firstPartyApps = Array.isArray(page.firstPartyApps)
    ? dedupeAgentsPreserveMain(page.firstPartyApps, kgID)
    : existing?.firstPartyApps
  const uniqueIds = new Set<string>()
  for (const agent of page.agents) {
    if (agent && typeof agent.id === "string" && agent.id) {
      uniqueIds.add(agent.id)
    }
  }
  const truncatedByCap = uniqueIds.size > MAX_SNAPSHOT_AGENTS
  writeSnapshotRecord(uid, kgID, {
    savedAt,
    agentsSavedAt: savedAt,
    countsSavedAt: existing?.countsSavedAt,
    agents,
    ...(firstPartyApps !== undefined ? { firstPartyApps } : {}),
    agentsTotal: page.agentsTotal,
    agentNextCursor: truncatedByCap ? "" : (page.agentNextCursor ?? ""),
    counts: existing?.counts,
  })
}

/**
 * Persist sidebar provider counts (Chat apps + unread badges) for `(uid, kgID)`.
 */
export function writeAgentsHomeCountsSnapshot(
  uid: string,
  kgID: string,
  counts: ChatSidebarCounts,
  savedAt = Date.now()
): void {
  if (!uid || typeof localStorage === "undefined") return
  if (!counts || !Array.isArray(counts.providers)) return
  const existing = readAgentsHomeSnapshot(uid, kgID, savedAt)
  writeSnapshotRecord(uid, kgID, {
    savedAt,
    agentsSavedAt: existing?.agentsSavedAt,
    countsSavedAt: savedAt,
    agents: existing?.agents,
    firstPartyApps: existing?.firstPartyApps,
    agentsTotal: existing?.agentsTotal,
    agentNextCursor: existing?.agentNextCursor,
    counts,
  })
}

/**
 * Synchronously reflect an agent rename, customization (Pixel avatar), pin, or
 * archive in the local snapshot so the next launch matches the backend update
 * immediately without waiting on a directory refetch.
 */
export function patchAgentInHomeSnapshot(
  uid: string,
  updated: ChatAgent,
  savedAt = Date.now()
): void {
  if (!uid || !updated?.id || typeof localStorage === "undefined") return
  const kgID = updated.kgId || ""
  const isMain = isMainAgentRow(updated, kgID)
  const normalized: ChatAgent = sanitizeAgent(
    isMain && updated.kind !== "main" ? { ...updated, kind: "main" } : updated
  )
  const existing = readAgentsHomeSnapshot(uid, kgID, savedAt)
  const existingAgents = existing?.agents ?? []

  let found = false
  const applyPatch = (candidate: ChatAgent): ChatAgent => {
    const matches =
      candidate.id === normalized.id ||
      (isMain && isMainAgentRow(candidate, kgID))
    if (!matches) return candidate
    found = true
    return {
      ...candidate,
      id: isMain ? normalized.id : candidate.id,
      kind: isMain ? "main" : candidate.kind,
      name: normalized.name,
      status: normalized.status,
      pinned: normalized.pinned,
      metadata: normalized.metadata,
      updatedAt: normalized.updatedAt ?? candidate.updatedAt,
    }
  }
  const nextAgents = existingAgents.map(applyPatch)
  const nextFirstPartyApps = existing?.firstPartyApps?.map(applyPatch)

  bumpAgentsHomeAgentPatchEpoch(uid, kgID)
  if (!found) {
    if (!isMain && existing?.agents === undefined) {
      // No directory snapshot cached yet; avoid synthesizing a partial 1-agent
      // list for a non-Main agent that would hide the rest of the directory.
      return
    }
    if (isMain) {
      nextAgents.unshift(normalized)
    } else {
      return
    }
  }

  bumpAgentsHomeDirectoryEpoch(uid, kgID)
  writeSnapshotRecord(uid, kgID, {
    savedAt,
    agentsSavedAt: existing?.agentsSavedAt ?? savedAt,
    countsSavedAt: existing?.countsSavedAt,
    agents: dedupeAgentsPreserveMain(nextAgents, kgID),
    ...(nextFirstPartyApps !== undefined
      ? { firstPartyApps: dedupeAgentsPreserveMain(nextFirstPartyApps, kgID) }
      : {}),
    agentsTotal: existing?.agentsTotal,
    agentNextCursor: existing?.agentNextCursor,
    counts: existing?.counts,
  })
}

/**
 * Mirror a local mark-read on one agent into the cached snapshot so unread
 * badges do not bounce back on an immediate reload.
 */
export function patchAgentReadInHomeSnapshot(
  uid: string,
  kgID: string,
  agentId: string,
  unreadMessages: number,
  savedAt = Date.now()
): void {
  if (!uid || !agentId || unreadMessages <= 0) return
  const existing = readAgentsHomeSnapshot(uid, kgID, savedAt)
  if (!existing?.agents?.length && !existing?.firstPartyApps?.length) return
  let changed = false
  const applyRead = (agent: ChatAgent): ChatAgent => {
    if (agent.id !== agentId) return agent
    if ((agent.unreadChats ?? 0) <= 0 && (agent.unreadMessages ?? 0) <= 0)
      return agent
    changed = true
    return {
      ...agent,
      unreadChats: Math.max(0, (agent.unreadChats ?? 0) - 1),
      unreadMessages: Math.max(0, (agent.unreadMessages ?? 0) - unreadMessages),
    }
  }
  const nextAgents = existing.agents?.map(applyRead)
  const nextFirstPartyApps = existing.firstPartyApps?.map(applyRead)
  if (!changed) return
  bumpAgentsHomeDirectoryEpoch(uid, kgID)
  writeSnapshotRecord(uid, kgID, {
    savedAt,
    agentsSavedAt: existing.agentsSavedAt ?? savedAt,
    countsSavedAt: existing.countsSavedAt,
    agents: nextAgents,
    ...(nextFirstPartyApps !== undefined
      ? { firstPartyApps: nextFirstPartyApps }
      : {}),
    agentsTotal: existing.agentsTotal,
    agentNextCursor: existing.agentNextCursor,
    counts: existing.counts,
  })
}

/**
 * Mirror a bulk mark-all-read into the cached snapshot.
 */
export function clearAgentUnreadInHomeSnapshot(
  uid: string,
  kgID: string,
  options?: { agentId?: string },
  savedAt = Date.now()
): void {
  if (!uid) return
  const existing = readAgentsHomeSnapshot(uid, kgID, savedAt)
  if (!existing?.agents?.length && !existing?.firstPartyApps?.length) return
  const targetAgentId = options?.agentId?.trim() || ""
  let changed = false
  const applyClear = (agent: ChatAgent): ChatAgent => {
    if (
      targetAgentId &&
      agent.id !== targetAgentId &&
      !(targetAgentId === "main" && isMainAgentRow(agent, kgID))
    )
      return agent
    if (
      (agent.unreadChats ?? 0) <= 0 &&
      (agent.unreadMessages ?? 0) <= 0 &&
      (agent.pendingApprovals ?? 0) <= 0
    )
      return agent
    changed = true
    return {
      ...agent,
      unreadChats: 0,
      unreadMessages: 0,
      ...(agent.pendingApprovals !== undefined ? { pendingApprovals: 0 } : {}),
    }
  }
  const nextAgents = existing.agents?.map(applyClear)
  const nextFirstPartyApps = existing.firstPartyApps?.map(applyClear)
  if (!changed) return
  bumpAgentsHomeDirectoryEpoch(uid, kgID)
  writeSnapshotRecord(uid, kgID, {
    savedAt,
    agentsSavedAt: existing.agentsSavedAt ?? savedAt,
    countsSavedAt: existing.countsSavedAt,
    agents: nextAgents,
    ...(nextFirstPartyApps !== undefined
      ? { firstPartyApps: nextFirstPartyApps }
      : {}),
    agentsTotal: existing.agentsTotal,
    agentNextCursor: existing.agentNextCursor,
    counts: existing.counts,
  })
}

const clearGenerationsByUid = new Map<string, number>()
let clearAllGeneration = 0
const countsEpochsByScope = new Map<string, number>()
const directoryEpochsByScope = new Map<string, number>()
const agentPatchEpochsByScope = new Map<string, number>()

function epochScopeKey(uid: string, kgID: string): string {
  return `${uid}\u0000${kgID}`
}

/**
 * Monotonic generation bumped whenever snapshots for `uid` (or all accounts)
 * are cleared, so in-flight fetches or mutations started before sign-out do
 * not recreate a cleared snapshot when they resolve.
 */
export function agentsHomeSnapshotClearGeneration(uid: string): number {
  return clearAllGeneration + (clearGenerationsByUid.get(uid) ?? 0)
}

/**
 * Shared counts write epoch across `useThreads` and `prefetchQueries` so a
 * counts fetch started before a local mark-read never overwrites the snapshot.
 */
export function agentsHomeCountsEpoch(uid: string, kgID = ""): number {
  return countsEpochsByScope.get(epochScopeKey(uid, kgID)) ?? 0
}

export function bumpAgentsHomeCountsEpoch(uid: string, kgID = ""): number {
  const key = epochScopeKey(uid, kgID)
  const next = (countsEpochsByScope.get(key) ?? 0) + 1
  countsEpochsByScope.set(key, next)
  return next
}

/**
 * Shared directory write epoch across `useChatAgentDirectory` and
 * `prefetchQueries` so an older directory fetch never overwrites a newer head
 * refresh, local read patch, or agent rename.
 */
export function agentsHomeDirectoryEpoch(uid: string, kgID = ""): number {
  return directoryEpochsByScope.get(epochScopeKey(uid, kgID)) ?? 0
}

export function bumpAgentsHomeDirectoryEpoch(uid: string, kgID = ""): number {
  const key = epochScopeKey(uid, kgID)
  const next = (directoryEpochsByScope.get(key) ?? 0) + 1
  directoryEpochsByScope.set(key, next)
  return next
}

/**
 * Epoch bumped only on local agent identity/metadata mutations (renames,
 * avatar edits, pins, archives), separate from local mark-read updates which
 * `refreshDirectoryHead` reconciles via `keepLocalReads`.
 */
export function agentsHomeAgentPatchEpoch(uid: string, kgID = ""): number {
  return agentPatchEpochsByScope.get(epochScopeKey(uid, kgID)) ?? 0
}

export function bumpAgentsHomeAgentPatchEpoch(uid: string, kgID = ""): number {
  const key = epochScopeKey(uid, kgID)
  const next = (agentPatchEpochsByScope.get(key) ?? 0) + 1
  agentPatchEpochsByScope.set(key, next)
  return next
}

/**
 * Remove Agents home snapshots for `uid` across every API-base and Space scope
 * without touching other signed-in accounts.
 */
export function clearAgentsHomeSnapshot(uid: string): void {
  if (!uid) return
  clearGenerationsByUid.set(uid, (clearGenerationsByUid.get(uid) ?? 0) + 1)
  if (typeof localStorage === "undefined") return
  for (const key of [...parsedCache.keys()]) {
    if (uidFromSnapshotKey(key) === uid) parsedCache.delete(key)
  }
  for (const key of [...lastWrittenStates.keys()]) {
    if (uidFromSnapshotKey(key) === uid) lastWrittenStates.delete(key)
  }
  try {
    const keys: string[] = []
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (key && uidFromSnapshotKey(key) === uid) keys.push(key)
    }
    for (const key of keys) localStorage.removeItem(key)
  } catch {
    // Storage may be unavailable.
  }
}

export function clearAllAgentsHomeSnapshots(): void {
  clearAllGeneration += 1
  parsedCache.clear()
  lastWrittenStates.clear()
  if (typeof localStorage === "undefined") return
  try {
    const keys: string[] = []
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (key?.startsWith(SNAPSHOT_KEY_PREFIX)) keys.push(key)
    }
    for (const key of keys) localStorage.removeItem(key)
  } catch {
    // Storage may be unavailable.
  }
}

/**
 * Build the single-page InfiniteData shape expected by `useChatAgentDirectory`
 * when seeding TanStack Query synchronously from a stored snapshot.
 */
export function snapshotToAgentDirectoryData(snapshot: AgentsHomeSnapshot): {
  pages: [ChatSidebarList]
  pageParams: [string]
} | null {
  if (snapshot.agents === undefined) return null
  return {
    pages: [
      {
        items: [],
        nextCursor: "",
        agents: snapshot.agents,
        ...(snapshot.firstPartyApps !== undefined
          ? { firstPartyApps: snapshot.firstPartyApps }
          : {}),
        ...(snapshot.agentsTotal !== undefined
          ? { agentsTotal: snapshot.agentsTotal }
          : {}),
        agentNextCursor: snapshot.agentNextCursor ?? "",
        pinned: {
          items: [],
          nextCursor: "",
          total: 0,
          returned: 0,
          hasMore: false,
        },
        warnings: [],
      },
    ],
    pageParams: [""],
  }
}
