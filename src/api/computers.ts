import { z } from "zod"
import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * Unified computers list and per-chat computer selection API (DITTO-3256).
 *
 * Returns ONE list combining the chat's cloud computer (`cloud:<uuid>`) with
 * every enrolled, non-revoked local Mac (`host:<uuid>`). Phase 1 is read-only
 * with respect to remote control: selecting a Mac persists the per-chat choice
 * server-side without dispatching actions to it yet.
 */

export const ComputerKindSchema = z.enum(["cloud", "local"])
export type ComputerKind = z.infer<typeof ComputerKindSchema>

export const ComputerPresenceSchema = z.enum([
  "running",
  "online",
  "idle",
  "recovering",
  "asleep",
  "locked",
  "permissions_needed",
  "disabled",
  "offline",
  "unavailable",
])
export type ComputerPresence = z.infer<typeof ComputerPresenceSchema>

export const ComputerPermissionsSchema = z.object({
  screenRecording: z.boolean(),
  accessibility: z.boolean(),
  checkedAt: z.string().optional(),
})
export type ComputerPermissions = z.infer<typeof ComputerPermissionsSchema>

export const ComputerCapabilitiesSchema = z.object({
  screen: z.boolean().default(false),
  input: z.boolean().default(false),
  browserCdp: z.boolean().default(false),
  shell: z.boolean().default(false),
  permissions: ComputerPermissionsSchema.optional(),
  apps: z.array(z.string()).optional(),
  harnesses: z.array(z.string()).optional(),
})
export type ComputerCapabilities = z.infer<typeof ComputerCapabilitiesSchema>

export const ComputerEgressSchema = z.object({
  mode: z.enum(["desktop", "cloud"]).catch("cloud"),
  provider: z.string().optional(),
  hostId: z.string().optional(),
  hostName: z.string().optional(),
  fallback: z.boolean().optional(),
  reason: z.string().optional(),
  timezone: z.string().optional(),
  locale: z.string().optional(),
})
export type ComputerEgress = z.infer<typeof ComputerEgressSchema>

export const ComputerCloudSchema = z.object({
  available: z.boolean(),
  running: z.boolean(),
  recovering: z.boolean().optional(),
  provider: z.string().optional(),
  egress: ComputerEgressSchema.optional(),
})
export type ComputerCloud = z.infer<typeof ComputerCloudSchema>

export const ComputerControlStateSchema = z.enum(["agent", "human", "paused"])
export type ComputerControlState = z.infer<typeof ComputerControlStateSchema>

export const ComputerSchema = z.object({
  id: z.string(),
  hostId: z.string().optional(),
  kind: ComputerKindSchema,
  name: z.string(),
  displayName: z.string(),
  platform: z.string().default(""),
  version: z.string().optional(),
  presence: ComputerPresenceSchema.catch("offline"),
  rawPresence: z.string().optional(),
  online: z.boolean().default(false),
  enabled: z.boolean().default(false),
  selected: z.boolean().default(false),
  isPrimary: z.boolean().optional(),
  controlState: ComputerControlStateSchema.catch("agent").optional(),
  controlPausedReason: z.string().optional(),
  liveViewActive: z.boolean().optional(),
  strictApprovalMode: z.boolean().optional(),
  auditScreenshotsEnabled: z.boolean().optional(),
  activeGrantCount: z.number().optional(),
  keyAlg: z.string().optional(),
  keyFingerprint: z.string().optional(),
  enrolledAt: z.string().nullish(),
  lastSeenAt: z.string().nullish(),
  lastActionAt: z.string().nullish(),
  lastActionSummary: z.string().optional(),
  capabilitiesReportedAt: z.string().nullish(),
  capabilities: ComputerCapabilitiesSchema.default({
    screen: false,
    input: false,
    browserCdp: false,
    shell: false,
  }),
  cloud: ComputerCloudSchema.optional(),
})
export type Computer = z.infer<typeof ComputerSchema>

export const ComputersListSchema = z.object({
  threadId: z.string(),
  kgId: z.string().default(""),
  selectedComputerId: z.string(),
  primaryComputerId: z.string().optional(),
  defaultComputerId: z.string(),
  computers: z.array(ComputerSchema).default([]),
})
export type ComputersList = z.infer<typeof ComputersListSchema>

export const ComputerSelectionResponseSchema = z.object({
  threadId: z.string(),
  kgId: z.string().default(""),
  selectedComputerId: z.string(),
  primaryComputerId: z.string().optional(),
  defaultComputerId: z.string(),
})
export type ComputerSelectionResponse = z.infer<
  typeof ComputerSelectionResponseSchema
>

export const PrimaryComputerResponseSchema = z.object({
  primaryComputerId: z.string(),
  defaultComputerId: z.string(),
})
export type PrimaryComputerResponse = z.infer<
  typeof PrimaryComputerResponseSchema
>

export const StopAllComputersResponseSchema = z.object({
  disabledHostIds: z.array(z.string()).default([]),
  disabledCount: z.number().default(0),
  revokedGrantsCount: z.number().default(0),
  cancelledApprovalsCount: z.number().default(0),
  cloudPaused: z.boolean().default(false),
})
export type StopAllComputersResponse = z.infer<
  typeof StopAllComputersResponseSchema
>

export const ComputerActionClassSchema = z.enum([
  "observe",
  "act",
  "sensitive",
  "denied_locally",
  "lifecycle",
])
export type ComputerActionClass = z.infer<typeof ComputerActionClassSchema>

export const ComputerGrantSchema = z.object({
  id: z.string(),
  computerId: z.string(),
  hostId: z.string().optional(),
  threadId: z.string().optional(),
  maxActionClass: z.enum(["observe", "act"]).catch("observe"),
  appBundleId: z.string().optional(),
  appName: z.string().optional(),
  origin: z.string().optional(),
  approvalId: z.string().optional(),
  grantedByUid: z.string().optional(),
  expiresAt: z.string(),
  lastUsedAt: z.string().nullish(),
  revokedAt: z.string().nullish(),
  revokedReason: z.string().optional(),
  useCount: z.number().default(0),
  createdAt: z.string(),
})
export type ComputerGrant = z.infer<typeof ComputerGrantSchema>

export const ComputerGrantsListSchema = z.object({
  grants: z.array(ComputerGrantSchema).default([]),
})
export const ComputerGrantResponseSchema = z.object({
  grant: ComputerGrantSchema,
})

export const ComputerActionRecordSchema = z.object({
  id: z.string(),
  computerId: z.string(),
  computerName: z.string().optional(),
  computerKind: ComputerKindSchema.optional(),
  hostId: z.string().optional(),
  hostKeyFingerprint: z.string().optional(),
  chatId: z.string().optional(),
  requestId: z.string().optional(),
  toolCallId: z.string().optional(),
  toolName: z.string(),
  actionClass: ComputerActionClassSchema.catch("act"),
  targetApp: z.string().optional(),
  targetOrigin: z.string().optional(),
  summary: z.string().default(""),
  sanitizedArgs: z.unknown().optional(),
  decision: z.string().default(""),
  grantId: z.string().optional(),
  approvalId: z.string().optional(),
  decidedByUid: z.string().optional(),
  outcome: z.string().optional(),
  error: z.string().optional(),
  screenshotBlobKey: z.string().optional(),
  startedAt: z.string(),
  finishedAt: z.string().nullish(),
  createdAt: z.string(),
})
export type ComputerActionRecord = z.infer<typeof ComputerActionRecordSchema>

export const ComputerActionsListSchema = z.object({
  actions: z.array(ComputerActionRecordSchema).default([]),
  nextBefore: z.string().optional(),
})
export type ComputerActionsList = z.infer<typeof ComputerActionsListSchema>

export interface ComputerScope {
  threadId?: string
  kgId?: string
}

export function buildComputersListUrl(scope?: ComputerScope): string {
  const params = new URLSearchParams()
  const threadId = scope?.threadId?.trim() || "main"
  params.set("threadId", threadId)
  if (scope?.kgId?.trim()) {
    params.set("kgId", scope.kgId.trim())
  }
  return `/api/v5/computers?${params.toString()}`
}

/** Hourly price in micro-USD for whoever pays in a graph; 0 when nobody is charged. */
export const CloudComputerPriceSchema = z.object({
  minHourMicroUsd: z.number(),
  maxHourMicroUsd: z.number(),
})

export function buildCloudComputerPriceUrl(kgId?: string): string {
  const kg = kgId?.trim()
  return kg
    ? `/api/v5/computers/price?${new URLSearchParams({ kgId: kg })}`
    : "/api/v5/computers/price"
}

export async function selectChatComputer(params: {
  threadId?: string
  kgId?: string
  computerId: string
}): Promise<ComputerSelectionResponse> {
  return fetchDittoAPIOrThrow(
    "/api/v5/computers/selection",
    ComputerSelectionResponseSchema,
    {
      method: "PUT",
      body: {
        threadId: params.threadId?.trim() || "main",
        kgId: params.kgId?.trim() || "",
        computerId: params.computerId,
      },
    }
  )
}

export async function setPrimaryComputer(
  computerId: string
): Promise<PrimaryComputerResponse> {
  return fetchDittoAPIOrThrow(
    "/api/v5/computers/primary",
    PrimaryComputerResponseSchema,
    {
      method: "PUT",
      body: { computerId },
    }
  )
}

export async function stopAllComputers(
  scope?: ComputerScope
): Promise<StopAllComputersResponse> {
  return fetchDittoAPIOrThrow(
    "/api/v5/computers/stop-all",
    StopAllComputersResponseSchema,
    {
      method: "POST",
      body: {
        threadId: scope?.threadId?.trim() || "main",
        kgId: scope?.kgId?.trim() || "",
      },
    }
  )
}

export function buildComputerGrantsUrl(computerId: string): string {
  return `/api/v5/computers/${encodeURIComponent(computerId)}/grants`
}

export function buildComputerActionsUrl(
  computerId: string,
  options?: { before?: string; limit?: number }
): string {
  const params = new URLSearchParams()
  if (options?.limit !== undefined) params.set("limit", String(options.limit))
  if (options?.before) params.set("before", options.before)
  const qs = params.toString()
  return `/api/v5/computers/${encodeURIComponent(computerId)}/actions${qs ? `?${qs}` : ""}`
}

export function buildAllComputerActionsUrl(options?: {
  threadId?: string
  computerId?: string
  before?: string
  limit?: number
}): string {
  const params = new URLSearchParams()
  if (options?.threadId?.trim()) params.set("threadId", options.threadId.trim())
  if (options?.computerId?.trim()) {
    params.set("computerId", options.computerId.trim())
  }
  if (options?.limit !== undefined) params.set("limit", String(options.limit))
  if (options?.before) params.set("before", options.before)
  const qs = params.toString()
  return `/api/v5/computers/actions${qs ? `?${qs}` : ""}`
}

export async function fetchAllComputerActions(options?: {
  threadId?: string
  computerId?: string
  before?: string
  limit?: number
}): Promise<ComputerActionsList> {
  return fetchDittoAPIOrThrow(
    buildAllComputerActionsUrl(options),
    ComputerActionsListSchema
  )
}

export async function createComputerGrant(
  computerId: string,
  params: {
    maxActionClass: "observe" | "act"
    appName?: string
    appBundleId?: string
    origin?: string
    durationMinutes: number
  }
): Promise<ComputerGrant> {
  const res = await fetchDittoAPIOrThrow(
    buildComputerGrantsUrl(computerId),
    ComputerGrantResponseSchema,
    {
      method: "POST",
      body: params,
    }
  )
  return res.grant
}

export async function revokeComputerGrant(
  grantId: string
): Promise<ComputerGrant> {
  const res = await fetchDittoAPIOrThrow(
    `/api/v5/computers/grants/${encodeURIComponent(grantId)}`,
    ComputerGrantResponseSchema,
    { method: "DELETE" }
  )
  return res.grant
}

// --- Local computers P3 (DITTO-3259): Live View, Take over / Hand back -----

export const COMPUTER_LIVE_VIEW_SUBPROTOCOL = "ditto-computer-live-v1"
export const SIMULATOR_LIVE_VIEW_WS_PREFIX = "simulator://computers/live-view/"

export const ComputerLiveViewTokenSchema = z.object({
  token: z.string(),
  streamId: z.string(),
  viewerSessionId: z.string(),
  computerId: z.string(),
  source: z.string().default("screen"),
  wsPath: z.string(),
  controlState: ComputerControlStateSchema.catch("agent"),
  pausedReason: z.string().optional(),
  relayConnected: z.boolean().default(false),
  expiresAt: z.string(),
})
export type ComputerLiveViewToken = z.infer<typeof ComputerLiveViewTokenSchema>

export const ComputerControlRecordSchema = z.object({
  computerId: z.string(),
  state: ComputerControlStateSchema.catch("agent"),
  pausedReason: z.string().optional(),
  actorUid: z.string().optional(),
  handbackNote: z.string().optional(),
  handbackAt: z.string().nullish(),
  updatedAt: z.string().optional(),
  liveViewActive: z.boolean().optional(),
  screenshotCaptured: z.boolean().optional(),
})
export type ComputerControlRecord = z.infer<typeof ComputerControlRecordSchema>

export async function mintComputerLiveViewToken(
  computerId: string,
  params?: { viewerSessionId?: string; source?: "screen" | "browser" }
): Promise<ComputerLiveViewToken> {
  return fetchDittoAPIOrThrow(
    `/api/v5/computers/${encodeURIComponent(computerId)}/live-view/token`,
    ComputerLiveViewTokenSchema,
    {
      method: "POST",
      body: {
        ...(params?.viewerSessionId
          ? { viewerSessionId: params.viewerSessionId }
          : {}),
        ...(params?.source ? { source: params.source } : {}),
      },
    }
  )
}

export function buildComputerLiveViewWSUrl(wsPath: string): string {
  if (wsPath.startsWith(SIMULATOR_LIVE_VIEW_WS_PREFIX)) {
    return wsPath
  }
  const base =
    getAPIBaseURL() ||
    (typeof window !== "undefined" ? window.location.origin : "")
  if (!base && !/^wss?:\/\//i.test(wsPath)) {
    throw new Error("API base URL is not configured for live view")
  }
  const resolved = base ? new URL(wsPath, base) : new URL(wsPath)
  if (resolved.protocol === "https:") {
    resolved.protocol = "wss:"
  } else if (resolved.protocol === "http:") {
    resolved.protocol = "ws:"
  }
  return resolved.toString()
}

export async function getComputerControlState(
  computerId: string
): Promise<ComputerControlRecord> {
  return fetchDittoAPIOrThrow(
    `/api/v5/computers/${encodeURIComponent(computerId)}/control`,
    ComputerControlRecordSchema
  )
}

export async function takeOverComputer(
  computerId: string,
  params?: { reason?: string; chatId?: string; kgId?: string }
): Promise<ComputerControlRecord> {
  return fetchDittoAPIOrThrow(
    `/api/v5/computers/${encodeURIComponent(computerId)}/control/take-over`,
    ComputerControlRecordSchema,
    {
      method: "POST",
      body: params ?? {},
    }
  )
}

export async function handBackComputer(
  computerId: string,
  params?: { note?: string; chatId?: string; kgId?: string }
): Promise<ComputerControlRecord> {
  return fetchDittoAPIOrThrow(
    `/api/v5/computers/${encodeURIComponent(computerId)}/control/hand-back`,
    ComputerControlRecordSchema,
    {
      method: "POST",
      body: params ?? {},
    }
  )
}

export async function resumeComputerControl(
  computerId: string
): Promise<ComputerControlRecord> {
  return fetchDittoAPIOrThrow(
    `/api/v5/computers/${encodeURIComponent(computerId)}/control/resume`,
    ComputerControlRecordSchema,
    {
      method: "POST",
      body: {},
    }
  )
}

export type ComputerLiveInputAction =
  | "click"
  | "double_click"
  | "right_click"
  | "scroll"
  | "drag"
  | "type_text"
  | "press_key"
  | "hotkey"
  | "move_cursor"

export async function sendComputerLiveInput(
  computerId: string,
  action: ComputerLiveInputAction,
  args: Record<string, unknown>
): Promise<{ ok: boolean }> {
  return fetchDittoAPIOrThrow(
    `/api/v5/computers/${encodeURIComponent(computerId)}/live-view/input`,
    z.object({ ok: z.boolean() }),
    {
      method: "POST",
      body: { action, args },
    }
  )
}
