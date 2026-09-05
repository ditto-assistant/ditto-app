import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// Teleport: a capsule is one teleportable root (a repo or a folder of repos)
// plus coding-harness session state, stored in Ditto Cloud as immutable
// generations of content-addressed chunks and mirrored to Ditto's secondary
// store and the user's own buckets. See TELEPORT-DESIGN.md.

export const TELEPORT_TIER = 3

export const TeleportRootKindSchema = z.enum(["repo", "folder"])
export const TeleportCapsuleStatusSchema = z
  .enum(["active", "offloaded", "deleted"])
  .or(z.string())
export const TeleportMirrorStatusSchema = z
  .enum(["pending", "copying", "complete", "failed", "stale"])
  .or(z.string())
export const TeleportHarnessSchema = z.enum(["claude-code", "codex"])

export const TeleportMachineSchema = z.object({
  hostname: z.string().default(""),
  os: z.string().default(""),
  arch: z.string().default(""),
  cliVersion: z.string().default(""),
})

export const TeleportMirrorSchema = z.object({
  target: z.string(),
  providerId: z.string().default(""),
  generation: z.number().int().default(0),
  status: TeleportMirrorStatusSchema.default("pending"),
  verifiedAt: z.coerce.date().nullable().default(null),
  error: z.string().default(""),
  updatedAt: z.coerce.date().optional(),
})

export const TeleportMirrorPolicySchema = z.object({
  mode: z.enum(["all", "selected"]).or(z.string()).default("all"),
  targets: z.array(z.string()).default([]),
})

export const TeleportCapsuleSchema = z.object({
  id: z.string(),
  name: z.string().default(""),
  rootKind: TeleportRootKindSchema.or(z.string()).default("repo"),
  machine: TeleportMachineSchema.default(() => ({
    hostname: "",
    os: "",
    arch: "",
    cliVersion: "",
  })),
  harnessKind: z.string().default(""),
  harnessSessionId: z.string().default(""),
  headGeneration: z.number().int().default(0),
  mirrorPolicy: TeleportMirrorPolicySchema.default(() => ({
    mode: "all",
    targets: [],
  })),
  bytesTotal: z.number().default(0),
  chunkCount: z.number().int().default(0),
  agentId: z.string().default(""),
  threadId: z.string().default(""),
  status: TeleportCapsuleStatusSchema.default("active"),
  createdAt: z.coerce.date().optional(),
  updatedAt: z.coerce.date().optional(),
  lastPushedAt: z.coerce.date().nullable().default(null),
  lastPulledAt: z.coerce.date().nullable().default(null),
  mirrors: z.array(TeleportMirrorSchema).default([]),
})

export const TeleportCapsulesResponseSchema = z.object({
  capsules: z.array(TeleportCapsuleSchema).default([]),
  // -1 = unlimited; 0 = the plan has no teleport allowance.
  limit: z.number().int().default(-1),
  used: z.number().int().default(0),
  // Plan tier that unlocks teleport, from the server (the app gates on the number).
  requiredTier: z.number().int().default(TELEPORT_TIER),
})

export const TeleportCapsuleStatusResponseSchema = z.object({
  headGeneration: z.number().int().default(0),
  mirrors: z.array(TeleportMirrorSchema).default([]),
  offloadReady: z.boolean().default(false),
  bytesTotal: z.number().default(0),
})

export const TeleportMirrorTargetSchema = z.object({
  id: z.string(),
  kind: z.enum(["ditto-primary", "ditto-secondary", "user"]).or(z.string()),
  label: z.string().default(""),
  bucketId: z.string().default(""),
  required: z.boolean().default(false),
})

export const TeleportMirrorTargetsResponseSchema = z.object({
  targets: z.array(TeleportMirrorTargetSchema).default([]),
})

export const TeleportCloudSessionResponseSchema = z.object({
  jobId: z.string().default(""),
  threadId: z.string().default(""),
  agentId: z.string().default(""),
})

export type TeleportCapsule = z.infer<typeof TeleportCapsuleSchema>
export type TeleportMirror = z.infer<typeof TeleportMirrorSchema>
export type TeleportMirrorTarget = z.infer<typeof TeleportMirrorTargetSchema>
export type TeleportCapsulesResponse = z.infer<
  typeof TeleportCapsulesResponseSchema
>
export type TeleportCapsuleStatus = z.infer<
  typeof TeleportCapsuleStatusResponseSchema
>
export type TeleportCloudSession = z.infer<
  typeof TeleportCloudSessionResponseSchema
>
export type TeleportHarness = z.infer<typeof TeleportHarnessSchema>

export interface TeleportCapsulePatch {
  name?: string
  mirrorPolicy?: { mode: "all" | "selected"; targets?: string[] }
}

export interface TeleportCloudSessionInput {
  harness: TeleportHarness
  endpointId?: string
  prompt?: string
}

export const teleportCapsulesUrl = "/api/v5/teleport/capsules"
export const teleportMirrorTargetsUrl = "/api/v5/teleport/mirrors"
export const teleportCapsuleUrl = (id: string) =>
  `${teleportCapsulesUrl}/${encodeURIComponent(id)}`

export function listTeleportCapsules(): Promise<
  Result<TeleportCapsulesResponse>
> {
  return fetchDittoAPI(teleportCapsulesUrl, TeleportCapsulesResponseSchema)
}

export function getTeleportCapsuleStatus(
  id: string
): Promise<Result<TeleportCapsuleStatus>> {
  return fetchDittoAPI(
    `${teleportCapsuleUrl(id)}/status`,
    TeleportCapsuleStatusResponseSchema
  )
}

export function updateTeleportCapsule(
  id: string,
  patch: TeleportCapsulePatch
): Promise<Result<TeleportCapsule>> {
  return fetchDittoAPI(teleportCapsuleUrl(id), TeleportCapsuleSchema, {
    method: "PATCH",
    body: patch,
  })
}

export function deleteTeleportCapsule(id: string): Promise<Result<void>> {
  return fetchDittoAPI(teleportCapsuleUrl(id), z.void(), { method: "DELETE" })
}

export function verifyTeleportCapsule(
  id: string
): Promise<Result<TeleportCapsuleStatus>> {
  return fetchDittoAPI(
    `${teleportCapsuleUrl(id)}/verify`,
    TeleportCapsuleStatusResponseSchema,
    { method: "POST" }
  )
}

export function launchTeleportCloudSession(
  id: string,
  input: TeleportCloudSessionInput
): Promise<Result<TeleportCloudSession>> {
  const body: Record<string, unknown> = { harness: input.harness }
  if (input.endpointId) body.endpointId = input.endpointId
  if (input.prompt?.trim()) body.prompt = input.prompt.trim()
  return fetchDittoAPI(
    `${teleportCapsuleUrl(id)}/cloud-sessions`,
    TeleportCloudSessionResponseSchema,
    { method: "POST", body }
  )
}

/** Mirror states that count as "safe to rely on" for offload. */
export function isMirrorVerified(mirror: TeleportMirror): boolean {
  return mirror.status === "complete" && mirror.verifiedAt !== null
}

/** Human label for a mirror target id ("ditto-primary", "user:<bucket>"). */
export function teleportMirrorLabel(target: string): string {
  switch (target) {
    case "ditto-primary":
      return "Ditto storage"
    case "ditto-secondary":
      return "Ditto backup"
    default:
      return target.startsWith("user:")
        ? `Your bucket ${target.slice("user:".length)}`
        : target
  }
}

export function formatTeleportBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  const units = ["B", "KB", "MB", "GB", "TB"]
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
}

/** CLI snippets shown in the empty state; the CLI is the push side of teleport. */
export const TELEPORT_CLI_SNIPPETS = [
  "npx -y @heyditto/cli teleport            # pick a session, push it to Ditto Cloud",
  "npx -y @heyditto/cli teleport push .     # snapshot this repo or folder of repos",
  "npx -y @heyditto/cli teleport pull <capsule> ~/code/project --resume",
  "npx -y @heyditto/cli offload .           # verify every mirror, then free the disk",
] as const
