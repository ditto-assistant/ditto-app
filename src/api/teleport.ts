import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// Teleport: a capsule is one teleportable root (a repo or a folder of repos)
// plus coding-harness session state, stored in Ditto Cloud as immutable
// generations of content-addressed chunks and mirrored to Ditto's secondary
// store and the user's own buckets. Shapes mirror pkg/api/v5/teleport.go.

/** Plan tier that unlocks teleport (Hero). The name always comes from the API. */
export const TELEPORT_TIER = 3

export const TeleportRootKindSchema = z.enum(["repo", "folder"])
export const TeleportCapsuleStatusSchema = z
  .enum(["active", "offloaded", "deleted"])
  .or(z.string())
export const TeleportMirrorStateSchema = z
  .enum(["pending", "copying", "complete", "failed", "stale"])
  .or(z.string())
export const TeleportHarnessSchema = z.enum(["claude-code", "codex", "pi"])

export const TeleportMachineSchema = z
  .object({
    hostname: z.string().default(""),
    os: z.string().default(""),
    arch: z.string().default(""),
    cliVersion: z.string().default(""),
  })
  .passthrough()

export const TeleportMirrorPolicySchema = z.object({
  mode: z.enum(["all", "some"]).or(z.string()).default("all"),
  targets: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
})

export const TeleportCapsuleSchema = z.object({
  id: z.string(),
  name: z.string().default(""),
  rootKind: TeleportRootKindSchema.or(z.string()).default("repo"),
  machine: TeleportMachineSchema.nullish().transform(
    (v) => v ?? { hostname: "", os: "", arch: "", cliVersion: "" }
  ),
  harnessKind: z.string().default(""),
  harnessSessionId: z.string().default(""),
  headGeneration: z.number().int().default(0),
  mirrorPolicy: TeleportMirrorPolicySchema.nullish().transform(
    (v) => v ?? { mode: "all", targets: [] }
  ),
  bytesTotal: z.number().default(0),
  chunkCount: z.number().int().default(0),
  agentId: z.string().default(""),
  threadId: z.string().default(""),
  status: TeleportCapsuleStatusSchema.default("active"),
  createdAt: z.coerce.date().optional(),
  updatedAt: z.coerce.date().optional(),
  lastPushedAt: z.coerce.date().nullable().default(null),
  lastPulledAt: z.coerce.date().nullable().default(null),
})

export const TeleportCapsulesResponseSchema = z.object({
  capsules: z.array(TeleportCapsuleSchema).default([]),
})

export const TeleportMirrorSchema = z.object({
  target: z.string(),
  providerId: z.string().default(""),
  status: TeleportMirrorStateSchema.default("pending"),
  error: z.string().default(""),
  generation: z.number().int().default(0),
  verifiedAt: z.coerce.date().nullable().default(null),
  required: z.boolean().default(false),
})

export const TeleportCapsuleStatusResponseSchema = z.object({
  capsule: TeleportCapsuleSchema.optional(),
  mirrors: z.array(TeleportMirrorSchema).default([]),
  headGeneration: z.number().int().default(0),
  bytesTotal: z.number().default(0),
  offloadReady: z.boolean().default(false),
})

export const TeleportTargetSchema = z.object({
  target: z.string(),
  providerId: z.string().default(""),
  label: z.string().default(""),
  required: z.boolean().default(false),
  available: z.boolean().default(true),
})

export const TeleportTargetsResponseSchema = z.object({
  targets: z.array(TeleportTargetSchema).default([]),
  // GB of capsule storage the plan allows; 0 = no teleport allowance.
  quotaGb: z.number().int().default(0),
  // -1 = unlimited capsules; 0 = none for this plan.
  capsuleLimit: z.number().int().default(0),
})

export const TeleportGenerationSchema = z.object({
  generation: z.number().int(),
  manifestSha256: z.string().default(""),
  bytes: z.number().default(0),
  chunkCount: z.number().int().default(0),
  committedAt: z.coerce.date().optional(),
  committedBy: z.string().default(""),
})

export const TeleportGenerationsResponseSchema = z.object({
  generations: z.array(TeleportGenerationSchema).default([]),
})

export const TeleportCloudSessionResponseSchema = z.object({
  jobId: z.string().default(""),
  sessionId: z.string().default(""),
  agentId: z.string().default(""),
  threadId: z.string().default(""),
  threadUrl: z.string().default(""),
  // The ?graph= alias of the graph holding threadId; the thread is only
  // readable with that graph selected. Older backends send only threadUrl.
  graphAlias: z.string().default(""),
  endpointId: z.string().default(""),
  harness: z.string().default(""),
  harnessSessionId: z.string().default(""),
  generation: z.number().int().default(0),
  workspaceId: z.string().optional(),
})

/** The graph alias a launched cloud session's thread lives in ("" = unknown). */
export function teleportSessionGraphAlias(session: {
  graphAlias: string
  threadUrl: string
}): string {
  if (session.graphAlias) return session.graphAlias
  try {
    return new URL(session.threadUrl).searchParams.get("graph") ?? ""
  } catch {
    return ""
  }
}

export const TeleportHandoffTargetSchema = z.enum([
  "host",
  "cloud",
  "cloud_local",
])
export type TeleportHandoffTarget = z.infer<typeof TeleportHandoffTargetSchema>

export const TeleportHandoffSchema = z.object({
  id: z.string(),
  status: z.string().default("pending"),
  sourceKind: z.string().default(""),
  sourceId: z.string().default(""),
  targetKind: z.string().default(""),
  targetHostId: z.string().optional().default(""),
  capsuleId: z.string().optional().default(""),
  generation: z.number().int().optional().default(0),
  workspaceId: z.string().optional().default(""),
  projectFolder: z.string().optional().default(""),
  harnessKind: z.string().optional().default(""),
  harnessSessionId: z.string().optional().default(""),
  targetJobId: z.string().optional().default(""),
  targetSessionId: z.string().optional().default(""),
  threadId: z.string().optional().default(""),
  errorCode: z.string().optional().default(""),
  errorMessage: z.string().optional().default(""),
  sourceDeactivated: z.boolean().optional().default(false),
  deduplicated: z.boolean().optional().default(false),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
  completedAt: z.string().nullable().optional(),
})
export type TeleportHandoff = z.infer<typeof TeleportHandoffSchema>

export const TeleportHandoffsResponseSchema = z.object({
  handoffs: z
    .array(TeleportHandoffSchema)
    .nullable()
    .optional()
    .transform((v) => v ?? []),
})
export type TeleportHandoffsResponse = z.infer<
  typeof TeleportHandoffsResponseSchema
>

export interface CreateTeleportHandoffInput {
  sourceKind: "host_session" | "agent_job"
  sourceId: string
  targetKind: TeleportHandoffTarget
  targetHostId?: string
  endpointId?: string
  harness?: TeleportHarness
  prompt?: string
  reason?: string
  idempotencyKey?: string
}

export type TeleportCapsule = z.infer<typeof TeleportCapsuleSchema>
export type TeleportMirror = z.infer<typeof TeleportMirrorSchema>
export type TeleportTarget = z.infer<typeof TeleportTargetSchema>
export type TeleportCapsulesResponse = z.infer<
  typeof TeleportCapsulesResponseSchema
>
export type TeleportCapsuleStatus = z.infer<
  typeof TeleportCapsuleStatusResponseSchema
>
export type TeleportTargetsResponse = z.infer<
  typeof TeleportTargetsResponseSchema
>
export type TeleportGeneration = z.infer<typeof TeleportGenerationSchema>
export type TeleportCloudSession = z.infer<
  typeof TeleportCloudSessionResponseSchema
>
export type TeleportHarness = z.infer<typeof TeleportHarnessSchema>

export interface TeleportCapsulePatch {
  name?: string
  mirrorPolicy?: { mode: "all" | "some"; targets?: string[] }
  status?: "active" | "offloaded"
}

export interface TeleportCloudSessionInput {
  prompt?: string
  harness?: TeleportHarness
  endpointId?: string
  generation?: number
  model?: string
  fresh?: boolean
}

export const teleportCapsulesUrl = "/api/v5/teleport/capsules"
export const teleportTargetsUrl = "/api/v5/teleport/targets"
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

/** Starts a verification sweep; the server answers 202 with the current status. */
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
  const body: Record<string, unknown> = { prompt: input.prompt?.trim() ?? "" }
  if (input.harness) body.harness = input.harness
  if (input.endpointId) body.endpointId = input.endpointId
  if (input.generation) body.generation = input.generation
  if (input.model?.trim()) body.model = input.model.trim()
  if (input.fresh) body.fresh = true
  return fetchDittoAPI(
    `${teleportCapsuleUrl(id)}/cloud-session`,
    TeleportCloudSessionResponseSchema,
    { method: "POST", body }
  )
}

export const teleportHandoffsUrl = "/api/v5/teleport/handoffs"

const TeleportHandoffEnvelopeSchema = z
  .union([TeleportHandoffSchema, z.object({ handoff: TeleportHandoffSchema })])
  .transform((v) => ("handoff" in v ? v.handoff : v))

export function createTeleportHandoff(
  input: CreateTeleportHandoffInput
): Promise<Result<TeleportHandoff>> {
  return fetchDittoAPI(teleportHandoffsUrl, TeleportHandoffEnvelopeSchema, {
    method: "POST",
    body: input,
  })
}

export function listTeleportHandoffs(
  limit = 20
): Promise<Result<TeleportHandoffsResponse>> {
  return fetchDittoAPI(
    `${teleportHandoffsUrl}?limit=${encodeURIComponent(String(limit))}`,
    TeleportHandoffsResponseSchema
  )
}

export function getTeleportHandoff(
  handoffId: string
): Promise<Result<TeleportHandoff>> {
  return fetchDittoAPI(
    `${teleportHandoffsUrl}/${encodeURIComponent(handoffId)}`,
    TeleportHandoffEnvelopeSchema
  )
}

export function reconcileTeleportHandoff(
  handoffId: string
): Promise<Result<TeleportHandoff>> {
  return fetchDittoAPI(
    `${teleportHandoffsUrl}/${encodeURIComponent(handoffId)}/reconcile`,
    TeleportHandoffEnvelopeSchema,
    { method: "POST", body: {} }
  )
}

export function teleportRemoteSession(
  threadId: string,
  input: Omit<CreateTeleportHandoffInput, "sourceKind" | "sourceId">
): Promise<Result<TeleportHandoff>> {
  return fetchDittoAPI(
    `/api/v5/sessions/${encodeURIComponent(threadId)}/teleport`,
    TeleportHandoffEnvelopeSchema,
    { method: "POST", body: input }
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

/**
 * Label for a mirror target. The API's label for Ditto's own stores names the
 * storage vendor, so those use Ditto's names; a user's bucket keeps its own.
 */
export function teleportTargetLabel(
  target: Pick<TeleportTarget, "target" | "label">
): string {
  switch (target.target) {
    case "ditto-primary":
    case "ditto-secondary":
      return teleportMirrorLabel(target.target)
    default:
      return target.label || teleportMirrorLabel(target.target)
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
  "# pick a session, push it to Ditto Cloud",
  "npx -y @heyditto/cli teleport",
  "# snapshot this repo or folder of repos",
  "npx -y @heyditto/cli teleport push .",
  "# restore a capsule on this machine",
  "npx -y @heyditto/cli teleport pull <capsule> ~/code/project --resume",
  "# verify every mirror, then free the disk",
  "npx -y @heyditto/cli offload .",
] as const
