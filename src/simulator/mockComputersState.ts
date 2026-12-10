/**
 * Stateful in-memory simulator backend for `/api/v5/computers*` and
 * `/api/v5/hosts/{id}` mutations (DITTO-3256). Enables interactive picker,
 * settings, and stop-all flows in the simulator and visual-review runs.
 */

import { SIMULATOR_LIVE_VIEW_WS_PREFIX } from "@/api/computers"
import { simulatorTimestamp } from "./mockChatState"

export interface SimComputerPermissions {
  screenRecording: boolean
  accessibility: boolean
  checkedAt?: string
}

export interface SimLocalHost {
  id: string
  name: string
  displayName: string
  platform: string
  version: string
  rawPresence: "online" | "idle" | "asleep" | "locked" | "offline"
  online: boolean
  enabled: boolean
  strictApprovalMode?: boolean
  auditScreenshotsEnabled?: boolean
  controlState?: "agent" | "human" | "paused"
  controlPausedReason?: string
  liveViewActive?: boolean
  revoked: boolean
  keyAlg: string
  keyFingerprint: string
  enrolledAt: string
  lastSeenAt: string
  lastActionAt?: string
  lastActionSummary?: string
  permissions: SimComputerPermissions
  apps: string[]
  harnesses: string[]
}

const DEFAULT_CLOUD_ID = "cloud:0f4d8c3a-51be-4a62-9a14-27c68b11e301"

function makeDefaultHosts(): SimLocalHost[] {
  return [
    {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Peyton's MacBook Pro",
      displayName: "MacBook Pro",
      platform: "darwin",
      version: "1.4.0",
      rawPresence: "online",
      online: true,
      enabled: true,
      revoked: false,
      keyAlg: "secure-enclave-p256",
      keyFingerprint:
        "sha256:9f24a10bc7e348d1f6a829e4c51073b8d9e2a41c7803f5d1a6b4e9c210f8a3c4",
      enrolledAt: "2026-04-20T14:30:00.000Z",
      lastSeenAt: simulatorTimestamp,
      lastActionSummary: "Chrome · Linear",
      permissions: {
        screenRecording: true,
        accessibility: true,
        checkedAt: simulatorTimestamp,
      },
      apps: ["Google Chrome", "Cursor", "Terminal"],
      harnesses: ["claude-code"],
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      name: "Studio Mac",
      displayName: "Studio Mac",
      platform: "darwin",
      version: "1.4.0",
      rawPresence: "asleep",
      online: false,
      enabled: true,
      revoked: false,
      keyAlg: "secure-enclave-p256",
      keyFingerprint:
        "sha256:4c8e12f9b3a70d52e91f6c4a82b73e0914d6a8c2f0e39b517a4d2c8f6e1b90a3",
      enrolledAt: "2026-04-12T09:15:00.000Z",
      lastSeenAt: "2026-04-30T08:10:00.000Z",
      permissions: {
        screenRecording: true,
        accessibility: true,
        checkedAt: "2026-04-30T08:10:00.000Z",
      },
      apps: ["Safari", "Xcode"],
      harnesses: [],
    },
    {
      id: "33333333-3333-4333-8333-333333333333",
      name: "Office iMac",
      displayName: "Office iMac",
      platform: "darwin",
      version: "1.4.0",
      rawPresence: "online",
      online: true,
      enabled: true,
      revoked: false,
      keyAlg: "p256",
      keyFingerprint:
        "sha256:7d15b4e2a9c830f612e4b7d9c0a385f1e6b294d8c3a71f0592e4b6d8a1c3f709",
      enrolledAt: "2026-04-28T17:45:00.000Z",
      lastSeenAt: simulatorTimestamp,
      permissions: {
        screenRecording: false,
        accessibility: true,
        checkedAt: simulatorTimestamp,
      },
      apps: ["Arc", "Slack"],
      harnesses: [],
    },
  ]
}

function makeDefaultCliHost() {
  return {
    id: "sim-host-laptop",
    name: "Peyton's MacBook Pro",
    displayName: "Peyton's MacBook Pro",
    kind: "cli" as const,
    platform: "darwin",
    online: true,
    presence: "online",
    enrolled: false,
    revoked: false,
    computerEnabled: false,
    lastSeenAt: simulatorTimestamp,
    sessions: [
      {
        threadId: "external:inference-sim-named",
        harness: "claude-code",
        cwd: "~/code/ditto/ditto-app",
        mode: "tui",
        status: "idle",
      },
    ],
  }
}

let simHosts: SimLocalHost[] = makeDefaultHosts()
let simCliHost = makeDefaultCliHost()
let simCloudRunning = true
let simPrimaryComputerId: string | null = null
const simSelections = new Map<string, string>()

export interface SimComputerGrant {
  id: string
  computerId: string
  maxActionClass: "observe" | "act"
  appName?: string
  appBundleId?: string
  origin?: string
  grantedByUid: string
  expiresAt: string
  useCount: number
  createdAt: string
}

export interface SimComputerAction {
  id: string
  computerId: string
  computerName?: string
  computerKind?: "cloud" | "local"
  chatId?: string
  toolName: string
  actionClass: "observe" | "act" | "sensitive" | "denied_locally" | "lifecycle"
  targetApp?: string
  targetOrigin?: string
  summary: string
  decision: string
  outcome: string
  startedAt: string
  createdAt: string
}

function makeDefaultGrants(): SimComputerGrant[] {
  return [
    {
      id: "grant-sim-1",
      computerId: "host:11111111-1111-4111-8111-111111111111",
      maxActionClass: "act",
      appName: "Notes",
      grantedByUid: "sim-user",
      expiresAt: new Date(Date.now() + 25 * 60_000).toISOString(),
      useCount: 3,
      createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    },
  ]
}

function makeDefaultActions(): SimComputerAction[] {
  return [
    {
      id: "action-sim-1",
      computerId: "host:11111111-1111-4111-8111-111111111111",
      computerName: "MacBook Pro",
      computerKind: "local",
      chatId: "main",
      toolName: "type_text",
      actionClass: "act",
      targetApp: "Notes",
      summary: "Type text in Notes on MacBook Pro",
      decision: "granted",
      outcome: "succeeded",
      startedAt: simulatorTimestamp,
      createdAt: simulatorTimestamp,
    },
    {
      id: "action-sim-2",
      computerId: DEFAULT_CLOUD_ID,
      computerName: "Cloud computer",
      computerKind: "cloud",
      chatId: "main",
      toolName: "computer_browser",
      actionClass: "observe",
      summary: "Read page in Cloud computer",
      decision: "granted",
      outcome: "succeeded",
      startedAt: simulatorTimestamp,
      createdAt: simulatorTimestamp,
    },
  ]
}

let simGrants: SimComputerGrant[] = makeDefaultGrants()
let simActions: SimComputerAction[] = makeDefaultActions()
let simActionSeq = 0
let simGrantSeq = 0

function nextSimulatorActionId(nowMs = Date.now()): string {
  simActionSeq += 1
  return `action-sim-${nowMs}-${simActionSeq}`
}

function nextSimulatorGrantId(nowMs = Date.now()): string {
  simGrantSeq += 1
  return `grant-sim-${nowMs}-${simGrantSeq}`
}

function paginateSimulatorActions(
  source: SimComputerAction[],
  options?: { before?: string; limit?: number }
): { actions: SimComputerAction[]; nextBefore?: string } {
  let items = source
  const cursor = options?.before?.trim()
  if (cursor) {
    const byId = items.findIndex((a) => a.id === cursor)
    if (byId >= 0) {
      items = items.slice(byId + 1)
    } else {
      const parsedTime = Date.parse(cursor)
      if (Number.isFinite(parsedTime)) {
        items = items.filter((a) => Date.parse(a.createdAt) < parsedTime)
      } else {
        items = []
      }
    }
  }
  const rawLimit = options?.limit
  const limit =
    typeof rawLimit === "number" && Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(200, Math.floor(rawLimit))
      : 50
  const page = items.slice(0, limit)
  const nextBefore =
    items.length > limit && page.length > 0
      ? page[page.length - 1]!.id
      : undefined
  return nextBefore ? { actions: page, nextBefore } : { actions: page }
}

function scopeKey(threadId: string, kgId: string): string {
  return `${kgId.trim()}::${threadId.trim() || "main"}`
}

function cloudIdForScope(threadId: string, kgId: string): string {
  const key = scopeKey(threadId, kgId)
  if (key === "::main") return DEFAULT_CLOUD_ID
  // Stable deterministic UUID shape per simulator thread.
  let hash = 0
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0
  }
  const hex = hash.toString(16).padStart(8, "0")
  return `cloud:${hex}-51be-4a62-9a14-27c68b11e301`
}

function effectiveLocalPresence(host: SimLocalHost): string {
  if (!host.enabled) return "disabled"
  if (!host.online) {
    if (host.rawPresence === "asleep" || host.rawPresence === "locked") {
      return host.rawPresence
    }
    return "offline"
  }
  if (!host.permissions.screenRecording || !host.permissions.accessibility) {
    return "permissions_needed"
  }
  return host.rawPresence || "online"
}

export function resetSimulatorComputers(): void {
  simHosts = makeDefaultHosts()
  simCliHost = makeDefaultCliHost()
  simGrants = makeDefaultGrants()
  simActions = makeDefaultActions()
  simActionSeq = 0
  simGrantSeq = 0
  simCloudRunning = true
  simPrimaryComputerId = null
  simSelections.clear()
}

export function getSimulatorComputersList(threadId: string, kgId: string) {
  const normThread = threadId.trim() || "main"
  const normKg = kgId.trim()
  const cloudId = cloudIdForScope(normThread, normKg)
  const key = scopeKey(normThread, normKg)
  const activeHosts = simHosts.filter((h) => !h.revoked)

  let primaryId = cloudId
  if (
    simPrimaryComputerId &&
    activeHosts.some((h) => `host:${h.id}` === simPrimaryComputerId)
  ) {
    primaryId = simPrimaryComputerId
  }

  let selectedId = simSelections.get(key) || primaryId
  if (selectedId !== cloudId) {
    const stillValid = activeHosts.some((h) => `host:${h.id}` === selectedId)
    if (!stillValid) {
      selectedId = primaryId
      simSelections.delete(key)
    }
  }

  const primaryDesktop = activeHosts.find((h) => h.online && h.enabled)

  const computers = [
    {
      id: cloudId,
      kind: "cloud" as const,
      name: "Cloud computer",
      displayName: "Cloud computer",
      platform: "linux",
      presence: simCloudRunning ? "running" : "idle",
      online: simCloudRunning,
      enabled: true,
      selected: selectedId === cloudId,
      isPrimary: primaryId === cloudId,
      capabilities: {
        screen: true,
        input: true,
        browserCdp: true,
        shell: true,
      },
      cloud: {
        available: true,
        running: simCloudRunning,
        provider: "sn94",
        egress: primaryDesktop
          ? {
              mode: "desktop" as const,
              hostId: primaryDesktop.id,
              hostName: primaryDesktop.displayName,
            }
          : { mode: "cloud" as const },
      },
    },
    ...activeHosts.map((host) => {
      const id = `host:${host.id}`
      return {
        id,
        hostId: host.id,
        kind: "local" as const,
        name: host.name,
        displayName: host.displayName || host.name,
        platform: host.platform,
        version: host.version,
        presence: effectiveLocalPresence(host),
        rawPresence: host.rawPresence,
        online: host.online,
        enabled: host.enabled,
        strictApprovalMode: Boolean(host.strictApprovalMode),
        auditScreenshotsEnabled: Boolean(host.auditScreenshotsEnabled),
        controlState: host.controlState ?? "agent",
        controlPausedReason: host.controlPausedReason ?? "",
        liveViewActive: Boolean(host.liveViewActive),
        activeGrantCount: simGrants.filter(
          (g) => g.computerId === id && Date.parse(g.expiresAt) > Date.now()
        ).length,
        selected: selectedId === id,
        isPrimary: primaryId === id,
        keyAlg: host.keyAlg,
        keyFingerprint: host.keyFingerprint,
        enrolledAt: host.enrolledAt,
        lastSeenAt: host.lastSeenAt,
        lastActionAt: host.lastActionAt ?? null,
        lastActionSummary: host.lastActionSummary,
        capabilitiesReportedAt: host.permissions.checkedAt ?? null,
        capabilities: {
          screen: host.permissions.screenRecording,
          input: host.permissions.accessibility,
          browserCdp: true,
          shell: false,
          permissions: host.permissions,
          apps: host.apps,
          harnesses: host.harnesses,
        },
      }
    }),
  ]

  return {
    threadId: normThread,
    kgId: normKg,
    selectedComputerId: selectedId,
    primaryComputerId: primaryId,
    defaultComputerId: cloudId,
    computers,
  }
}

export function setSimulatorPrimaryComputer(computerId: string): {
  status: number
  body: Record<string, unknown>
} {
  const trimmed = computerId.trim()
  if (
    !trimmed ||
    trimmed.toLowerCase() === "cloud" ||
    trimmed.startsWith("cloud:")
  ) {
    simPrimaryComputerId = null
    return {
      status: 200,
      body: {
        primaryComputerId: DEFAULT_CLOUD_ID,
        defaultComputerId: DEFAULT_CLOUD_ID,
      },
    }
  }
  const host = simHosts.find((h) => !h.revoked && `host:${h.id}` === trimmed)
  if (!host) {
    return {
      status: 404,
      body: {
        code: "computer_not_found",
        message: "That computer is not available on your account.",
      },
    }
  }
  simPrimaryComputerId = `host:${host.id}`
  return {
    status: 200,
    body: {
      primaryComputerId: simPrimaryComputerId,
      defaultComputerId: DEFAULT_CLOUD_ID,
    },
  }
}

export function selectSimulatorComputer(
  threadId: string,
  kgId: string,
  computerId: string
): { status: number; body: Record<string, unknown> } {
  const normThread = threadId.trim() || "main"
  const normKg = kgId.trim()
  const cloudId = cloudIdForScope(normThread, normKg)
  const key = scopeKey(normThread, normKg)

  if (computerId === cloudId) {
    simSelections.set(key, cloudId)
    return {
      status: 200,
      body: {
        threadId: normThread,
        kgId: normKg,
        selectedComputerId: cloudId,
        defaultComputerId: cloudId,
      },
    }
  }

  const host = simHosts.find((h) => !h.revoked && `host:${h.id}` === computerId)
  if (!host) {
    return {
      status: 404,
      body: {
        code: "computer_not_found",
        message: "That computer is not available on your account.",
      },
    }
  }

  simSelections.set(key, computerId)
  return {
    status: 200,
    body: {
      threadId: normThread,
      kgId: normKg,
      selectedComputerId: computerId,
      defaultComputerId: cloudId,
    },
  }
}

export function updateSimulatorLocalHost(
  hostId: string,
  patch: {
    displayName?: string
    computerEnabled?: boolean
    strictApprovalMode?: boolean
    auditScreenshotsEnabled?: boolean
  }
) {
  if (hostId === simCliHost.id) {
    if (typeof patch.displayName === "string" && patch.displayName.trim()) {
      simCliHost.displayName = patch.displayName.trim()
    }
    if (typeof patch.computerEnabled === "boolean") {
      simCliHost.computerEnabled = patch.computerEnabled
      if (!patch.computerEnabled) {
        revokeSimGrantsForComputer(`host:${simCliHost.id}`, "device_disabled")
      }
    }
    if (typeof patch.strictApprovalMode === "boolean") {
      ;(simCliHost as { strictApprovalMode?: boolean }).strictApprovalMode =
        patch.strictApprovalMode
      if (patch.strictApprovalMode) {
        revokeSimGrantsForComputer(
          `host:${simCliHost.id}`,
          "strict_approval_mode"
        )
      }
    }
    if (typeof patch.auditScreenshotsEnabled === "boolean") {
      ;(
        simCliHost as { auditScreenshotsEnabled?: boolean }
      ).auditScreenshotsEnabled = patch.auditScreenshotsEnabled
    }
    return {
      ...simCliHost,
      sessions: simCliHost.sessions.map((session) => ({ ...session })),
    }
  }
  const host = simHosts.find((h) => h.id === hostId && !h.revoked)
  if (!host) return null
  if (typeof patch.displayName === "string" && patch.displayName.trim()) {
    host.displayName = patch.displayName.trim()
  }
  if (typeof patch.computerEnabled === "boolean") {
    host.enabled = patch.computerEnabled
    if (!patch.computerEnabled) {
      revokeSimGrantsForComputer(`host:${host.id}`, "device_disabled")
    }
  }
  if (typeof patch.strictApprovalMode === "boolean") {
    host.strictApprovalMode = patch.strictApprovalMode
    if (patch.strictApprovalMode) {
      revokeSimGrantsForComputer(`host:${host.id}`, "strict_approval_mode")
    }
  }
  if (typeof patch.auditScreenshotsEnabled === "boolean") {
    host.auditScreenshotsEnabled = patch.auditScreenshotsEnabled
  }
  return {
    id: host.id,
    name: host.name,
    displayName: host.displayName,
    kind: "desktop",
    platform: host.platform,
    online: host.online,
    presence: effectiveLocalPresence(host),
    enrolled: true,
    revoked: false,
    computerEnabled: host.enabled,
    strictApprovalMode: Boolean(host.strictApprovalMode),
    auditScreenshotsEnabled: Boolean(host.auditScreenshotsEnabled),
  }
}

export function revokeSimulatorLocalHost(hostId: string) {
  const host = simHosts.find((h) => h.id === hostId)
  if (!host) return null
  host.revoked = true
  host.online = false
  host.enabled = false
  const compId = `host:${host.id}`
  revokeSimGrantsForComputer(compId, "host_revoked")
  for (const [k, v] of simSelections.entries()) {
    if (v === compId) simSelections.delete(k)
  }
  return {
    id: host.id,
    name: host.name,
    displayName: host.displayName,
    kind: "desktop",
    platform: host.platform,
    online: false,
    presence: "revoked",
    enrolled: true,
    revoked: true,
    computerEnabled: false,
  }
}

export function getSimulatorAllHosts() {
  return [
    {
      ...simCliHost,
      sessions: simCliHost.sessions.map((session) => ({ ...session })),
    },
    ...getSimulatorEnrolledHosts(),
  ]
}

export function getSimulatorEnrolledHosts() {
  return simHosts.map((host) => ({
    id: host.id,
    name: host.name,
    displayName: host.displayName || host.name,
    kind: "desktop" as const,
    platform: host.platform,
    version: host.version,
    online: host.online && !host.revoked,
    presence: host.revoked ? "revoked" : effectiveLocalPresence(host),
    enrolled: true,
    keyAlg: host.keyAlg,
    keyFingerprint: host.keyFingerprint,
    revoked: host.revoked,
    computerEnabled: host.enabled && !host.revoked,
    lastSeenAt: host.lastSeenAt,
    sessions: [],
  }))
}

function revokeSimGrantsForComputer(computerId: string, reason: string) {
  const now = Date.now()
  const removed = simGrants.filter(
    (g) => g.computerId === computerId && Date.parse(g.expiresAt) > now
  )
  simGrants = simGrants.filter((g) => g.computerId !== computerId)
  if (removed.length === 0) return 0
  const nowIso = new Date(now).toISOString()
  for (const grant of removed) {
    simActions.unshift({
      id: nextSimulatorActionId(now),
      computerId,
      toolName: "grant_revoked",
      actionClass: "lifecycle",
      targetApp: grant.appName,
      summary: `Revoked ${grant.maxActionClass} grant (${reason})`,
      decision: "lifecycle",
      outcome: "succeeded",
      startedAt: nowIso,
      createdAt: nowIso,
    })
  }
  return removed.length
}

export function stopAllSimulatorComputers() {
  const disabledHostIds: string[] = []
  for (const host of simHosts) {
    if (!host.revoked && host.enabled) {
      host.enabled = false
      disabledHostIds.push(host.id)
    }
  }
  const now = Date.now()
  const revokedGrants = simGrants.filter((g) => Date.parse(g.expiresAt) > now)
  const revokedGrantsCount = revokedGrants.length
  const nowIso = new Date(now).toISOString()
  for (const grant of revokedGrants) {
    simActions.unshift({
      id: nextSimulatorActionId(now),
      computerId: grant.computerId,
      toolName: "grant_revoked",
      actionClass: "lifecycle",
      targetApp: grant.appName,
      summary: `Revoked ${grant.maxActionClass} grant (stop_all)`,
      decision: "lifecycle",
      outcome: "succeeded",
      startedAt: nowIso,
      createdAt: nowIso,
    })
  }
  simGrants = []
  const cloudPaused = simCloudRunning
  simCloudRunning = false
  return {
    disabledHostIds,
    disabledCount: disabledHostIds.length,
    revokedGrantsCount,
    cancelledApprovalsCount: 0,
    cloudPaused,
  }
}

export function listSimulatorComputerGrants(computerId: string) {
  return {
    grants: simGrants.filter(
      (g) => g.computerId === computerId && Date.parse(g.expiresAt) > Date.now()
    ),
  }
}

export function createSimulatorComputerGrant(
  computerId: string,
  body: {
    maxActionClass?: "observe" | "act"
    appName?: string
    appBundleId?: string
    origin?: string
    durationMinutes?: number
  }
) {
  const mins = Math.max(1, Math.min(60, Number(body.durationMinutes) || 30))
  const nowMs = Date.now()
  const now = new Date(nowMs)
  const grant: SimComputerGrant = {
    id: nextSimulatorGrantId(nowMs),
    computerId,
    maxActionClass: body.maxActionClass === "observe" ? "observe" : "act",
    appName: body.appName,
    appBundleId: body.appBundleId,
    origin: body.origin,
    grantedByUid: "sim-user",
    expiresAt: new Date(nowMs + mins * 60_000).toISOString(),
    useCount: 0,
    createdAt: now.toISOString(),
  }
  simGrants = [grant, ...simGrants]
  simActions = [
    {
      id: nextSimulatorActionId(nowMs),
      computerId,
      toolName: "grant_created",
      actionClass: "lifecycle",
      targetApp: grant.appName,
      summary: `Granted ${grant.maxActionClass} access (${mins} min)`,
      decision: "lifecycle",
      outcome: "succeeded",
      startedAt: now.toISOString(),
      createdAt: now.toISOString(),
    },
    ...simActions,
  ]
  return { grant }
}

export function revokeSimulatorComputerGrant(grantId: string) {
  const existing = simGrants.find((g) => g.id === grantId)
  if (!existing) return null
  simGrants = simGrants.filter((g) => g.id !== grantId)
  const nowMs = Date.now()
  const nowIso = new Date(nowMs).toISOString()
  simActions.unshift({
    id: nextSimulatorActionId(nowMs),
    computerId: existing.computerId,
    toolName: "grant_revoked",
    actionClass: "lifecycle",
    targetApp: existing.appName,
    summary: `Revoked ${existing.maxActionClass} grant`,
    decision: "lifecycle",
    outcome: "succeeded",
    startedAt: nowIso,
    createdAt: nowIso,
  })
  return { grant: existing }
}

export function listSimulatorComputerActions(
  computerId: string,
  options?: { before?: string; limit?: number }
) {
  const actions = simActions.filter((a) => a.computerId === computerId)
  return paginateSimulatorActions(actions, options)
}

export function listSimulatorAllComputerActions(options?: {
  threadId?: string
  computerId?: string
  before?: string
  limit?: number
}) {
  let actions = [...simActions]
  if (options?.computerId?.trim()) {
    actions = actions.filter((a) => a.computerId === options.computerId?.trim())
  }
  if (options?.threadId?.trim()) {
    actions = actions.filter(
      (a) => !a.chatId || a.chatId === options.threadId?.trim()
    )
  }
  return paginateSimulatorActions(actions, {
    before: options?.before,
    limit: options?.limit,
  })
}

function findSimHostByComputerId(computerId: string): SimLocalHost | undefined {
  const hostId = computerId.startsWith("host:")
    ? computerId.slice("host:".length)
    : computerId
  return simHosts.find((h) => h.id === hostId && !h.revoked)
}

export function getSimulatorComputerControl(computerId: string) {
  const host = findSimHostByComputerId(computerId)
  if (!host) return null
  return {
    computerId: `host:${host.id}`,
    state: host.controlState ?? "agent",
    pausedReason: host.controlPausedReason ?? "",
    updatedAt: new Date().toISOString(),
    liveViewActive: Boolean(host.liveViewActive),
  }
}

export function takeOverSimulatorComputer(computerId: string) {
  const host = findSimHostByComputerId(computerId)
  if (!host) return null
  host.controlState = "human"
  host.controlPausedReason = ""
  const nowMs = Date.now()
  const nowIso = new Date(nowMs).toISOString()
  simActions.unshift({
    id: nextSimulatorActionId(nowMs),
    computerId: `host:${host.id}`,
    toolName: "take_over",
    actionClass: "lifecycle",
    summary: "User took over local computer control",
    decision: "lifecycle",
    outcome: "succeeded",
    startedAt: nowIso,
    createdAt: nowIso,
  })
  return {
    computerId: `host:${host.id}`,
    state: "human" as const,
    pausedReason: "",
    updatedAt: nowIso,
  }
}

export function handBackSimulatorComputer(computerId: string, note?: string) {
  const host = findSimHostByComputerId(computerId)
  if (!host) return null
  host.controlState = "agent"
  host.controlPausedReason = ""
  const nowMs = Date.now()
  const nowIso = new Date(nowMs).toISOString()
  simActions.unshift({
    id: nextSimulatorActionId(nowMs),
    computerId: `host:${host.id}`,
    toolName: "hand_back",
    actionClass: "lifecycle",
    summary: note?.trim()
      ? "User handed back local computer control with note"
      : "User handed back local computer control",
    decision: "lifecycle",
    outcome: "succeeded",
    startedAt: nowIso,
    createdAt: nowIso,
  })
  return {
    computerId: `host:${host.id}`,
    state: "agent" as const,
    pausedReason: "",
    handbackNote: note?.trim() || undefined,
    handbackAt: nowIso,
    updatedAt: nowIso,
    screenshotCaptured: true,
  }
}

export function resumeSimulatorComputerControl(computerId: string) {
  const host = findSimHostByComputerId(computerId)
  if (!host) return null
  const nowMs = Date.now()
  const nowIso = new Date(nowMs).toISOString()
  if (host.controlState === "human") {
    return {
      computerId: `host:${host.id}`,
      state: "human" as const,
      pausedReason: "",
      updatedAt: nowIso,
    }
  }
  const wasPaused = host.controlState === "paused"
  host.controlState = "agent"
  host.controlPausedReason = ""
  if (wasPaused) {
    simActions.unshift({
      id: nextSimulatorActionId(nowMs),
      computerId: `host:${host.id}`,
      toolName: "control_resumed",
      actionClass: "lifecycle",
      summary: "Resumed Ditto control",
      decision: "lifecycle",
      outcome: "succeeded",
      startedAt: nowIso,
      createdAt: nowIso,
    })
  }
  return {
    computerId: `host:${host.id}`,
    state: "agent" as const,
    pausedReason: "",
    updatedAt: nowIso,
  }
}

export function setSimulatorLocalHostPermissions(
  hostId: string,
  permissions: Partial<
    Pick<SimComputerPermissions, "screenRecording" | "accessibility">
  >
) {
  const host = findSimHostByComputerId(hostId)
  if (!host) return null
  if (typeof permissions.screenRecording === "boolean") {
    host.permissions.screenRecording = permissions.screenRecording
  }
  if (typeof permissions.accessibility === "boolean") {
    host.permissions.accessibility = permissions.accessibility
  }
  return { ...host.permissions }
}

export function mintSimulatorComputerLiveViewToken(
  computerId: string,
  viewerSessionId: string
) {
  const host = findSimHostByComputerId(computerId)
  if (!host) return null
  const nowMs = Date.now()
  const streamId = `sim-stream-${nowMs}`
  const encodedComputerId = encodeURIComponent(`host:${host.id}`)
  let statusQuery = ""
  if (host.online && host.enabled) {
    const missingScreen = !host.permissions.screenRecording
    const missingAccessibility = !host.permissions.accessibility
    if (missingScreen && missingAccessibility) {
      statusQuery = "?status=permissions_needed&code=permissions_missing"
    } else if (missingScreen) {
      statusQuery = "?status=permissions_needed&code=screen_recording_missing"
    } else if (missingAccessibility) {
      statusQuery = "?status=permissions_needed&code=accessibility_missing"
    }
  }
  return {
    token: `sim-live-token-${viewerSessionId}-${nowMs}`,
    streamId,
    viewerSessionId,
    computerId: `host:${host.id}`,
    source: "screen" as const,
    controlState: host.controlState ?? "agent",
    pausedReason: host.controlPausedReason ?? "",
    relayConnected: host.online && host.enabled,
    expiresAt: new Date(nowMs + 60_000).toISOString(),
    wsPath: `${SIMULATOR_LIVE_VIEW_WS_PREFIX}${encodedComputerId}${statusQuery}`,
  }
}

export function dispatchSimulatorComputerLiveInput(computerId: string) {
  const host = findSimHostByComputerId(computerId)
  if (!host) {
    return {
      status: 404,
      body: { code: "computer_not_found", message: "Computer not found." },
    }
  }
  if (host.controlState !== "human") {
    return {
      status: 409,
      body: {
        code: "takeover_required",
        message: "Tap Take over before sending input to this computer.",
      },
    }
  }
  return { status: 200, body: { ok: true } }
}
