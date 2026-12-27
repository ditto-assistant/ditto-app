import { z } from "zod"
import { fetchDittoAPI, fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import type {
  DesktopMacRunnerAttestationReport,
  DesktopMacRunnerConsentInput,
  DesktopMacRunnerConsentReceipt,
  DesktopMacRunnerHardwareSummary,
  DesktopMacRunnerPreferences,
} from "@/types/desktop"
import { getErrorStatus } from "@/types/errors"

/**
 * Ditto Mac Compute v5 API client (`/api/v5/mac-compute/*`).
 *
 * Matches `ditto-assistant/backend` (`pkg/api/v5/mac_compute.go` and
 * `pkg/services/maccompute/{types,service,verifier}.go`).
 *
 * Security & settlement invariants:
 * - All endpoints authenticate via `fetchDittoAPI` (Ditto Bearer token + headers).
 * - Never handles local sidecar tokens or private keys (those stay strictly in
 *   the Electron main process inside `desktop/macRunnerSidecar.ts`).
 * - Settlement is strictly Ditto Credits only (`cashPayoutSupported === false`).
 */
export const MAC_COMPUTE_API_BASE = "/api/v5/mac-compute"
export const MAC_COMPUTE_CONSENT_VERSION = "mac-compute-v1" as const
export const MAC_COMPUTE_SN118_NETUID = 118
export const MAC_COMPUTE_MAX_APPLE_SILICON_VM_SLOTS = 2

export const MAC_COMPUTE_REQUIRED_RISK_IDS = [
  "separate_sidecar_bsl",
  "isolated_vm_workloads",
  "managed_sn118_gamma_credits",
  "hardware_power_beta_risks",
] as const

export type MacComputeRiskId = (typeof MAC_COMPUTE_REQUIRED_RISK_IDS)[number]

export const MacComputeSecurityTierSchema = z.enum([
  "tier1",
  "tier2",
  "tier2-mdm",
])
export type MacComputeSecurityTier = z.infer<
  typeof MacComputeSecurityTierSchema
>

export const MacComputeNodeStatusSchema = z.enum([
  "registered",
  "active",
  "paused",
  "drained",
  "revoked",
])
export type MacComputeNodeStatus = z.infer<typeof MacComputeNodeStatusSchema>

export const MacComputeManagedRegistrationStatusSchema = z.enum([
  "not_enrolled",
  "pending_sync",
  "pending_tier2_verification",
  "registered",
  "active",
  "suspended",
  "revoked",
])
export type MacComputeManagedRegistrationStatus = z.infer<
  typeof MacComputeManagedRegistrationStatusSchema
>

export const MacComputeChallengeResponseSchema = z.object({
  challenge: z.string().min(1),
  expiresAt: z.string().min(1),
  ttlSeconds: z.number().int().nonnegative().optional(),
})
export type MacComputeChallengeResponse = z.infer<
  typeof MacComputeChallengeResponseSchema
>

export const MacComputeNodeViewSchema = z.object({
  id: z.string().min(1),
  nodeFingerprint: z.string(),
  keyBacking: z.string(),
  chipModel: z.string().default(""),
  hardwareModel: z.string().default(""),
  unifiedMemoryBytes: z.number().default(0),
  totalPhysicalCores: z.number().int().default(0),
  maxVmSlots: z.number().int().nonnegative(),
  activeVmSlots: z.number().int().nonnegative(),
  availableVmSlots: z.number().int().nonnegative(),
  securityTier: z.string(),
  tier2Eligible: z.boolean(),
  tier2StrictMdmEligible: z.boolean().default(false),
  sipEnabled: z.boolean().nullable().optional(),
  ssvSealed: z.boolean().nullable().optional(),
  bootSecurity: z.string().default(""),
  hardenedRuntime: z.boolean().nullable().optional(),
  runnerBinarySha256: z.string().nullable().optional(),
  blockingReasons: z.array(z.string()).default([]),
  consentVersion: z.string(),
  acknowledgedRiskIds: z.array(z.string()).default([]),
  consentAcknowledgedAt: z.string(),
  managedSn118Hotkey: z.string().nullable().optional(),
  managedRegistrationStatus:
    MacComputeManagedRegistrationStatusSchema.catch("pending_sync"),
  status: MacComputeNodeStatusSchema.catch("registered"),
  lastAttestationAt: z.string().nullable().optional(),
  lastHeartbeatAt: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type MacComputeNodeView = z.infer<typeof MacComputeNodeViewSchema>

export const MacComputeStatusResponseSchema = z.object({
  mode: z.string().default("managed_sn118_gamma_credits"),
  settlementAsset: z.literal("ditto_credits").default("ditto_credits"),
  cashPayoutSupported: z.literal(false).default(false),
  sn118Netuid: z.number().int().default(MAC_COMPUTE_SN118_NETUID),
  managedRegistrationStatus:
    MacComputeManagedRegistrationStatusSchema.catch("not_enrolled"),
  pendingCreditsUsd: z.string().default("0.00"),
  lifetimeCreditsUsd: z.string().default("0.00"),
  lastSyncedAt: z.string().nullable().optional(),
  platformEndpoint: z.string().default("/api/v5/mac-compute/status"),
  nodes: z.array(MacComputeNodeViewSchema).default([]),
})
export type MacComputeStatusResponse = z.infer<
  typeof MacComputeStatusResponseSchema
>

export const MacComputeVerificationResultSchema = z.object({
  highestEligibleTier: z.string(),
  nodeFingerprint: z.string(),
  nodeId: z.string().optional().default(""),
  publicKeyPEM: z.string().optional().default(""),
  runnerBinarySHA256: z.string().optional(),
  blockingReasons: z.array(z.string()).default([]),
  strictMdmBlockingReasons: z.array(z.string()).optional(),
  valid: z.boolean(),
  signatureValid: z.boolean(),
  tier2Eligible: z.boolean(),
  tier2StrictMdmEligible: z.boolean().default(false),
})
export type MacComputeVerificationResult = z.infer<
  typeof MacComputeVerificationResultSchema
>

export const MacComputeEnrollResponseSchema =
  MacComputeStatusResponseSchema.extend({
    node: MacComputeNodeViewSchema,
    verification: MacComputeVerificationResultSchema,
  })
export type MacComputeEnrollResponse = z.infer<
  typeof MacComputeEnrollResponseSchema
>

export const MacComputeHeartbeatResponseSchema = z.object({
  node: MacComputeNodeViewSchema,
  mode: z.string().default("managed_sn118_gamma_credits"),
  settlementAsset: z.literal("ditto_credits").default("ditto_credits"),
  cashPayoutSupported: z.literal(false).default(false),
  sn118Netuid: z.number().int().default(MAC_COMPUTE_SN118_NETUID),
})
export type MacComputeHeartbeatResponse = z.infer<
  typeof MacComputeHeartbeatResponseSchema
>

export const MacComputeRevokeResponseSchema = z.object({
  node: MacComputeNodeViewSchema,
  status: MacComputeStatusResponseSchema,
})
export type MacComputeRevokeResponse = z.infer<
  typeof MacComputeRevokeResponseSchema
>

export interface MacComputeHardwareInfo {
  readonly chipModel?: string
  readonly hardwareModel?: string
  readonly unifiedMemoryBytes?: number
  readonly totalPhysicalCores?: number
  readonly maxVmSlots?: number
  readonly activeVmSlots?: number
  readonly availableVmSlots?: number
}

export interface MacComputeRequestOptions {
  /** Pin the request to the submitting user so an account switch drops stale writes. */
  readonly expectedUserID?: string
  readonly signal?: AbortSignal
}

export interface MacComputeEnrollInput {
  readonly challenge: string
  readonly consent:
    | DesktopMacRunnerConsentReceipt
    | DesktopMacRunnerConsentInput
  readonly attestation: DesktopMacRunnerAttestationReport
  readonly hardware?: MacComputeHardwareInfo
}

export interface MacComputeHeartbeatInput {
  readonly nodeId?: string
  readonly nodeFingerprint?: string
  readonly status?: "registered" | "active" | "paused" | "drained"
  readonly paused?: boolean
  readonly maxVmSlots?: number
  readonly activeVmSlots?: number
  readonly availableVmSlots?: number
  readonly hardware?: MacComputeHardwareInfo
  readonly challenge?: string
  readonly attestation?: DesktopMacRunnerAttestationReport
}

export interface MacComputeRevokeInput {
  readonly nodeId?: string
  readonly nodeFingerprint?: string
  readonly drainOnly?: boolean
}

function clampSlotCount(value: number, max: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(max, Math.floor(value)))
}

/**
 * Builds a backend-safe `HardwareInfo` payload from local sidecar telemetry
 * and user preferences, enforcing Apple Silicon's 2-VM hardware ceiling and
 * slot accounting invariants (`active + available <= max`).
 */
export function buildMacComputeHardwareInfo(
  hardware: DesktopMacRunnerHardwareSummary | null | undefined,
  preferences: DesktopMacRunnerPreferences | null | undefined
): MacComputeHardwareInfo {
  const rawMax = preferences?.maxVmSlots ?? hardware?.maxVmSlots ?? 1
  const maxVmSlots = Math.max(
    1,
    clampSlotCount(rawMax, MAC_COMPUTE_MAX_APPLE_SILICON_VM_SLOTS)
  )
  const activeVmSlots = clampSlotCount(hardware?.activeVmSlots ?? 0, maxVmSlots)
  const rawAvailable =
    hardware?.availableVmSlots !== undefined
      ? hardware.availableVmSlots
      : maxVmSlots - activeVmSlots
  const availableVmSlots = clampSlotCount(
    rawAvailable,
    maxVmSlots - activeVmSlots
  )

  return {
    ...(hardware?.chipModel ? { chipModel: hardware.chipModel } : {}),
    ...(hardware?.hardwareModel
      ? { hardwareModel: hardware.hardwareModel }
      : {}),
    ...(hardware?.unifiedMemoryBytes && hardware.unifiedMemoryBytes > 0
      ? { unifiedMemoryBytes: Math.floor(hardware.unifiedMemoryBytes) }
      : {}),
    ...(hardware?.totalPhysicalCores && hardware.totalPhysicalCores > 0
      ? { totalPhysicalCores: Math.floor(hardware.totalPhysicalCores) }
      : {}),
    maxVmSlots,
    activeVmSlots,
    availableVmSlots,
  }
}

/**
 * Selects the best matching active (non-revoked) node from `status.nodes`.
 * Prefers an exact `nodeId` or `nodeFingerprint` match, then falls back to the
 * most recently updated non-revoked node.
 */
export function selectActiveMacComputeNode(
  nodes: readonly MacComputeNodeView[],
  preferred?: {
    readonly nodeId?: string | null
    readonly nodeFingerprint?: string | null
  }
): MacComputeNodeView | null {
  const nonRevoked = nodes.filter(
    (node) =>
      node.status !== "revoked" && node.managedRegistrationStatus !== "revoked"
  )
  if (nonRevoked.length === 0) return null

  const wantedId = preferred?.nodeId?.trim()
  if (wantedId) {
    const byId = nonRevoked.find((node) => node.id === wantedId)
    if (byId) return byId
  }

  const wantedFp = preferred?.nodeFingerprint?.trim().toLowerCase()
  if (wantedFp) {
    const byFp = nonRevoked.find(
      (node) => node.nodeFingerprint.trim().toLowerCase() === wantedFp
    )
    if (byFp) return byFp
  }

  return nonRevoked[0] ?? null
}

/**
 * Mints a single-use 32-byte hex cryptographic attestation challenge (TTL 5m)
 * for passing to local `window.dittoDesktop.macRunner.attest(challenge)`.
 */
export async function requestMacComputeChallenge(
  options?: MacComputeRequestOptions
): Promise<MacComputeChallengeResponse> {
  return fetchDittoAPIOrThrow(
    `${MAC_COMPUTE_API_BASE}/challenge`,
    MacComputeChallengeResponseSchema,
    {
      method: "POST",
      body: {},
      expectedUserID: options?.expectedUserID,
      signal: options?.signal,
    }
  )
}

/**
 * Submits explicit `mac-compute-v1` consent + a fresh signed `AttestationReport`
 * to enroll or re-attest this Mac in Ditto's managed SN118 compute pool.
 */
export async function enrollMacComputeNode(
  input: MacComputeEnrollInput,
  options?: MacComputeRequestOptions
): Promise<MacComputeEnrollResponse> {
  const consentPayload = {
    consentVersion: input.consent.consentVersion,
    acknowledgedRiskIds: [...input.consent.acknowledgedRiskIds],
    ...("acknowledgedAt" in input.consent && input.consent.acknowledgedAt
      ? { acknowledgedAt: input.consent.acknowledgedAt }
      : {}),
  }

  return fetchDittoAPIOrThrow(
    `${MAC_COMPUTE_API_BASE}/enroll`,
    MacComputeEnrollResponseSchema,
    {
      method: "POST",
      body: {
        challenge: input.challenge,
        consent: consentPayload,
        attestation: input.attestation,
        ...(input.hardware ? { hardware: input.hardware } : {}),
      },
      expectedUserID: options?.expectedUserID,
      signal: options?.signal,
    }
  )
}

/**
 * Fetches the authenticated user's live Mac Compute status, SN118 pool
 * standing, Ditto Credits summary, and enrolled nodes.
 *
 * Returns `null` when the backend answers 404 (feature flag off and no
 * enrolled node for this account).
 */
export async function getMacComputeStatus(
  options?: MacComputeRequestOptions
): Promise<MacComputeStatusResponse | null> {
  const res = await fetchDittoAPI(
    `${MAC_COMPUTE_API_BASE}/status`,
    MacComputeStatusResponseSchema,
    {
      cache: "no-store",
      expectedUserID: options?.expectedUserID,
      signal: options?.signal,
    }
  )
  if (res.ok) return res.ok
  if (getErrorStatus(res.err) === 404) return null
  throw res.err
}

/**
 * Sends a live VM slot & pause/active heartbeat (and optional fresh signed
 * attestation) for an enrolled Mac Compute node.
 */
export async function sendMacComputeHeartbeat(
  input: MacComputeHeartbeatInput,
  options?: MacComputeRequestOptions
): Promise<MacComputeHeartbeatResponse> {
  return fetchDittoAPIOrThrow(
    `${MAC_COMPUTE_API_BASE}/heartbeat`,
    MacComputeHeartbeatResponseSchema,
    {
      method: "POST",
      body: input,
      expectedUserID: options?.expectedUserID,
      signal: options?.signal,
    }
  )
}

/**
 * Cleanly drains or revokes an enrolled Mac Compute node on opt-out or sidecar
 * uninstall.
 */
export async function revokeMacComputeNode(
  input: MacComputeRevokeInput = {},
  options?: MacComputeRequestOptions
): Promise<MacComputeRevokeResponse> {
  return fetchDittoAPIOrThrow(
    `${MAC_COMPUTE_API_BASE}/revoke`,
    MacComputeRevokeResponseSchema,
    {
      method: "POST",
      body: input,
      expectedUserID: options?.expectedUserID,
      signal: options?.signal,
    }
  )
}
