import { z } from "zod"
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
  defaultComputerId: z.string(),
  computers: z.array(ComputerSchema).default([]),
})
export type ComputersList = z.infer<typeof ComputersListSchema>

export const ComputerSelectionResponseSchema = z.object({
  threadId: z.string(),
  kgId: z.string().default(""),
  selectedComputerId: z.string(),
  defaultComputerId: z.string(),
})
export type ComputerSelectionResponse = z.infer<
  typeof ComputerSelectionResponseSchema
>

export const StopAllComputersResponseSchema = z.object({
  disabledHostIds: z.array(z.string()).default([]),
  disabledCount: z.number().default(0),
  cloudPaused: z.boolean().default(false),
})
export type StopAllComputersResponse = z.infer<
  typeof StopAllComputersResponseSchema
>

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
