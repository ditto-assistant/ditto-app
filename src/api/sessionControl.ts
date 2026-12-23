import { z } from "zod"
import type { User } from "firebase/auth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { ErrorPaymentRequired } from "@/types/errors"

/**
 * Remote Control: a Ditto Router session thread whose harness (Claude Code,
 * Codex) runs somewhere the app can drive — a linked device (`local`) or a
 * Ditto Code sandbox (`cloud`). The thread's chat input posts *turns* to that
 * placement instead of Ditto chat messages; the harness records the
 * conversation into the same thread through the inference gateway, so the
 * feed keeps rendering as usual.
 */

export const HarnessNameSchema = z.enum([
  "claude-code",
  "codex",
  "grok",
  "gemini",
  "cursor",
  "opencode",
  "pi",
])
export type HarnessName = z.infer<typeof HarnessNameSchema>

export const SessionModeSchema = z.enum(["chat", "coding"])
export type SessionMode = z.infer<typeof SessionModeSchema>

/** Sentinel project value sent for BYOS Ditto Chat sessions without a local repo. */
export const CHAT_SESSION_PROJECT = "__ditto_chat__"

export const SessionPlacementKindSchema = z.enum(["cloud", "local", "none"])
export type SessionPlacementKind = z.infer<typeof SessionPlacementKindSchema>

export const HostPresenceSchema = z.enum([
  "online",
  "idle",
  "asleep",
  "locked",
  "offline",
  "revoked",
])
export type HostPresence = z.infer<typeof HostPresenceSchema>

export const SessionHostSchema = z.object({
  id: z.string(),
  name: z.string(),
  displayName: z.string().optional(),
  deviceId: z.string().optional(),
  kind: z.enum(["cli", "desktop"]).catch("cli"),
  platform: z.string().optional(),
  version: z.string().optional(),
  online: z.boolean(),
  presence: HostPresenceSchema.catch("offline").optional(),
  keyAlg: z.string().optional(),
  keyFingerprint: z.string().optional(),
  enrolled: z.boolean().optional(),
  enrolledAt: z.string().nullish(),
  revoked: z.boolean().optional(),
  revokedAt: z.string().nullish(),
  revokedReason: z.string().optional(),
  computerEnabled: z.boolean().optional(),
  strictApprovalMode: z.boolean().optional(),
  auditScreenshotsEnabled: z.boolean().optional(),
  lastSeenAt: z.string().nullish(),
  /** The host accepts `POST /api/v5/hosts/{id}/sessions` right now. */
  sessionStart: z.boolean().optional(),
  /** What the host can run (host protocol v1.2); stale while offline. */
  inventory: z
    .object({
      harnesses: z
        .array(
          z.object({
            id: z.string(),
            installed: z.boolean().catch(false),
            startable: z.boolean().catch(false),
            signedIn: z.boolean().nullish(),
            inference: z.array(z.string()).catch([]),
          })
        )
        .catch([]),
      projects: z.array(z.string()).catch([]),
      defaultInference: z.string().optional(),
      /** Ditto Router readiness; `endpoint` is the machine's default slug. */
      router: z
        .object({
          available: z.boolean().catch(false),
          endpoint: z.string().optional(),
        })
        .optional()
        .catch(undefined),
      /** Local CLIProxy readiness and discovered model IDs. */
      cliproxy: z
        .object({
          available: z.boolean().catch(false),
          models: z.array(z.string()).optional(),
        })
        .optional()
        .catch(undefined),
      stale: z.boolean().optional(),
    })
    .nullish()
    .catch(null),
})
export type SessionHost = z.infer<typeof SessionHostSchema>

export const SessionTurnStatusSchema = z.enum([
  "delivered",
  "queued",
  "host_offline",
  "running",
  "finished",
  "interrupted",
  "failed",
  // The harness finished the turn without being able to run what was asked
  // (a command it does not know, or a TUI-only command in headless mode).
  "unsupported",
  // Client-only fallback: retain placement/permission controls without treating
  // a future wire status as successful completion or allowing a duplicate send.
  "unknown",
])

/**
 * A question the harness is blocked on (a permission check, an
 * AskUserQuestion, a multiple-choice pick). Answered through
 * `POST /api/v5/sessions/{threadId}/prompts/{promptId}/answer`.
 */
export const PendingPromptSchema = z.object({
  promptId: z.string(),
  kind: z.enum(["permission", "question", "choice"]).catch("question"),
  text: z.string(),
  options: z.array(z.object({ id: z.string(), label: z.string() })).optional(),
  default: z.string().optional(),
})
export type PendingPrompt = z.infer<typeof PendingPromptSchema>

export const SessionControlSchema = z.object({
  placement: z.object({
    kind: SessionPlacementKindSchema.catch("none"),
    hostId: z.string().optional(),
    executionRef: z.string().optional(),
  }),
  host: SessionHostSchema.optional(),
  /** Readiness of this session; host.online describes the shared device. */
  online: z.boolean().optional(),
  harness: z.string().optional(),
  mode: z.enum(["tui", "headless"]).optional(),
  status: z.string().optional(),
  lastTurn: z
    .object({
      turnId: z.string(),
      status: SessionTurnStatusSchema.catch("unknown"),
      queued: z.boolean().optional(),
      startedAt: z.string().optional(),
      reason: z.string().optional(),
      response: z.string().optional(),
    })
    .optional(),
  pendingPrompt: PendingPromptSchema.nullish(),
})
export type SessionControl = z.infer<typeof SessionControlSchema>

// Harness commands (`/compact`, `/review-pr`, …) and skills the session can
// run. Skills and the repo's custom commands lead the palette; builtins and
// plugin commands follow.
export const CommandSourceSchema = z.enum([
  "builtin",
  "custom",
  "skill",
  "plugin",
])
export type CommandSource = z.infer<typeof CommandSourceSchema>

export const SessionCommandSchema = z.object({
  name: z.string(),
  description: z.string().default(""),
  source: CommandSourceSchema.catch("builtin"),
  argsHint: z.string().optional(),
  /** False when the command only works in the interactive TUI. */
  headless: z.boolean().default(true),
})
export type SessionCommand = z.infer<typeof SessionCommandSchema>

export const CommandCatalogSchema = z.object({
  mode: z.enum(["tui", "headless"]).optional(),
  commands: z.array(SessionCommandSchema).default([]),
})
export type CommandCatalog = z.infer<typeof CommandCatalogSchema>

export const COMMAND_SOURCE_ORDER: Record<CommandSource, number> = {
  skill: 0,
  custom: 1,
  plugin: 2,
  builtin: 3,
}

export const SubmitTurnResponseSchema = z.object({
  turnId: z.string(),
  status: z.enum([
    "delivered",
    "queued",
    "host_offline",
    "running",
    "finished",
  ]),
  /** True only when the server accepted work into its reconnect queue. */
  queued: z.boolean().optional(),
})
export type SubmitTurnResponse = z.infer<typeof SubmitTurnResponseSchema>

export const HostSessionSchema = z.object({
  threadId: z.string(),
  harness: z.string().optional(),
  cwd: z.string().optional(),
  mode: z.enum(["tui", "headless"]).optional(),
  status: z.string().optional(),
})

export const HostSchema = SessionHostSchema.extend({
  sessions: z.array(HostSessionSchema).default([]),
})
export type Host = z.infer<typeof HostSchema>

export const HostListSchema = z.object({ hosts: z.array(HostSchema) })

export const HostEnrollmentStatusSchema = z.enum([
  "pending",
  "approved",
  "denied",
  "expired",
])
export type HostEnrollmentStatus = z.infer<typeof HostEnrollmentStatusSchema>

export const HostEnrollmentSchema = z.object({
  id: z.string(),
  code: z.string().optional(),
  status: HostEnrollmentStatusSchema.catch("pending"),
  deviceName: z.string(),
  deviceId: z.string().optional(),
  platform: z.string(),
  version: z.string().optional(),
  keyAlg: z.string(),
  keyFingerprint: z.string(),
  approxLocation: z.string().optional(),
  requestedAt: z.string(),
  expiresAt: z.string(),
  decidedAt: z.string().nullish(),
  host: HostSchema.optional(),
})
export type HostEnrollment = z.infer<typeof HostEnrollmentSchema>

export const HostEnrollmentListSchema = z.object({
  enrollments: z.array(HostEnrollmentSchema).default([]),
})

export const HostEnrollmentDecisionSchema = z.object({
  enrollment: HostEnrollmentSchema,
  host: HostSchema.optional(),
})

export const HostMutationResponseSchema = z.object({
  host: HostSchema,
})

export async function approveHostEnrollment(
  enrollmentId: string,
  params?: { displayName?: string; computerEnabled?: boolean }
) {
  return fetchDittoAPIOrThrow(
    `/api/v5/hosts/enrollments/${encodeURIComponent(enrollmentId)}/approve`,
    HostEnrollmentDecisionSchema,
    { method: "POST", body: params ?? {} }
  )
}

export async function denyHostEnrollment(enrollmentId: string) {
  return fetchDittoAPIOrThrow(
    `/api/v5/hosts/enrollments/${encodeURIComponent(enrollmentId)}/deny`,
    HostEnrollmentDecisionSchema,
    { method: "POST", body: {} }
  )
}

export async function approveHostEnrollmentByCode(
  code: string,
  params?: { displayName?: string; computerEnabled?: boolean }
) {
  return fetchDittoAPIOrThrow(
    "/api/v5/hosts/enrollments/approve-code",
    HostEnrollmentDecisionSchema,
    { method: "POST", body: { code, ...params } }
  )
}

export async function updateHostSettings(
  hostId: string,
  params: {
    displayName?: string
    computerEnabled?: boolean
    strictApprovalMode?: boolean
    auditScreenshotsEnabled?: boolean
  }
) {
  return fetchDittoAPIOrThrow(
    `/api/v5/hosts/${encodeURIComponent(hostId)}`,
    HostMutationResponseSchema,
    { method: "PATCH", body: params }
  )
}

export async function revokeHost(hostId: string, reason?: string) {
  return fetchDittoAPIOrThrow(
    `/api/v5/hosts/${encodeURIComponent(hostId)}/revoke`,
    HostMutationResponseSchema,
    { method: "POST", body: reason ? { reason } : {} }
  )
}

export const REMOTE_CONTROL_TIER = 3

/** Thrown when the account's plan is below the Remote Control tier. */
export class RemoteControlTierError extends Error {
  readonly requiredTier = REMOTE_CONTROL_TIER
  constructor(message = "Remote Control needs a higher plan tier") {
    super(message)
    this.name = "RemoteControlTierError"
  }
}

export function isRemoteControlTierError(
  error: unknown
): error is RemoteControlTierError {
  return (
    error instanceof RemoteControlTierError || error === ErrorPaymentRequired
  )
}

/** `GET` here returns the placement (`SessionControlSchema`). */
export const sessionPath = (threadId: string) =>
  `/api/v5/sessions/${encodeURIComponent(threadId)}`

export type PromptDeliveryMode = "queue" | "steer"

export type SubmitTurnParams = {
  text: string
  /** Content ids from POST /api/v5/uploads; legacy v2 fileIDs do not resolve. */
  attachmentIds: string[]
  /** Preserve original display names; upload_blobs stores bytes, not filenames. */
  attachments?: { id: string; name: string }[]
  /** `command` runs a harness command or skill; `prompt` (default) is text. */
  kind?: "prompt" | "command"
  /** Prompt transport scheduling; explicit commands keep their existing path. */
  deliveryMode?: PromptDeliveryMode
  command?: { name: string; args: string }
}

export async function submitSessionTurn(
  threadId: string,
  params: SubmitTurnParams
): Promise<SubmitTurnResponse> {
  try {
    return await fetchDittoAPIOrThrow(
      `${sessionPath(threadId)}/turns`,
      SubmitTurnResponseSchema,
      { method: "POST", body: params }
    )
  } catch (error) {
    if (error === ErrorPaymentRequired) throw new RemoteControlTierError()
    throw error
  }
}

export async function interruptSessionTurn(threadId: string): Promise<void> {
  await fetchDittoAPIOrThrow(
    `${sessionPath(threadId)}/interrupt`,
    z.object({ status: z.string().optional() }).passthrough(),
    { method: "POST", body: {} }
  )
}

export async function answerSessionPrompt(
  threadId: string,
  promptId: string,
  value: string
): Promise<void> {
  await fetchDittoAPIOrThrow(
    `${sessionPath(threadId)}/prompts/${encodeURIComponent(promptId)}/answer`,
    z.object({ status: z.string().optional() }).passthrough(),
    { method: "POST", body: { value } }
  )
}

/** `/name rest of line` → `{name, args}`; anything else → null. */
export function parseCommandInput(
  text: string
): { name: string; args: string } | null {
  const match = text.trim().match(/^\/([^\s/]+)(?:\s+([\s\S]*))?$/)
  if (!match) return null
  return { name: match[1], args: (match[2] ?? "").trim() }
}

/** True when the command cannot run in the session's current mode. */
export function commandUnavailable(
  command: Pick<SessionCommand, "headless">,
  mode: "tui" | "headless" | undefined
): boolean {
  return mode === "headless" && command.headless === false
}

/**
 * Subsequence match: higher is better, null is no match. Prefix beats
 * substring beats scattered characters, so "/rev" ranks review-pr first.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.toLowerCase()
  const s = text.toLowerCase()
  if (!q) return 0
  if (s.startsWith(q)) return 1000 - s.length
  const at = s.indexOf(q)
  if (at >= 0) return 500 - at
  let cursor = 0
  let gaps = 0
  for (const ch of q) {
    const found = s.indexOf(ch, cursor)
    if (found < 0) return null
    gaps += found - cursor
    cursor = found + 1
  }
  return 100 - gaps
}

/** Palette order: skills, custom, plugin, builtin; then best match, then name. */
export function filterCommands(
  commands: SessionCommand[],
  query: string
): SessionCommand[] {
  const q = query.trim().toLowerCase()
  const scored: { command: SessionCommand; score: number }[] = []
  for (const command of commands) {
    const byName = fuzzyScore(q, command.name)
    const byDescription =
      q && command.description.toLowerCase().includes(q) ? 50 : null
    const score = Math.max(byName ?? -Infinity, byDescription ?? -Infinity)
    if (score === -Infinity) continue
    scored.push({ command, score })
  }
  scored.sort(
    (a, b) =>
      COMMAND_SOURCE_ORDER[a.command.source] -
        COMMAND_SOURCE_ORDER[b.command.source] ||
      b.score - a.score ||
      a.command.name.localeCompare(b.command.name)
  )
  return scored.map((s) => s.command)
}

// Continue in the cloud: when the linked device is offline, restore the thread's
// last teleport capsule generation into a Ditto Code session (backend
// `POST /api/v5/teleport/capsules/{capsule}/cloud-session`) and hand the user
// the resumed thread.
export const CloudSessionResponseSchema = z
  .object({
    jobId: z.string().optional(),
    threadId: z.string().optional(),
    threadUrl: z.string().optional(),
    harness: z.string().optional(),
  })
  .passthrough()
export type CloudSessionResponse = z.infer<typeof CloudSessionResponseSchema>

export async function continueSessionInCloud(
  capsuleId: string,
  params: { prompt: string; harness?: string; endpointId?: string },
  user?: User
): Promise<CloudSessionResponse> {
  try {
    return await fetchDittoAPIOrThrow(
      `/api/v5/teleport/capsules/${encodeURIComponent(capsuleId)}/cloud-session`,
      CloudSessionResponseSchema,
      { method: "POST", body: params, user }
    )
  } catch (error) {
    if (error === ErrorPaymentRequired) throw new RemoteControlTierError()
    throw error
  }
}

/** Human label for a placement, used by the composer strip and Devices list. */
export function placementLabel(control: SessionControl | undefined): string {
  if (!control) return ""
  switch (control.placement.kind) {
    case "local":
      return control.host?.name ?? "linked device"
    case "cloud":
      return "Ditto Code"
    default:
      return ""
  }
}

export const HostSessionStartResultSchema = z.object({
  threadId: z.string(),
  sessionId: z.string(),
  hostId: z.string(),
  turnId: z.string().optional(),
  requestId: z.string().optional(),
  sessionMode: SessionModeSchema.optional(),
})
export type HostSessionStartResult = z.infer<
  typeof HostSessionStartResultSchema
>

export interface HostSessionStartRequest {
  harness: HarnessName | (string & {})
  /** Project name or path for coding sessions; omitted or `__ditto_chat__` for chat mode. */
  project?: string
  /** `chat` runs a BYOS Ditto Chat session without a project; `coding` runs in a project. */
  sessionMode?: SessionMode
  prompt: string
  model?: string
  title?: string
  /** A branch name, or `true` for a generated one. */
  worktree?: string | true
  /** Ditto endpoint slug; required when the machine has no default one. */
  endpoint?: string
  /** router | cliproxy | native; omitted uses the machine's default. */
  inference?: string
  /** Idempotency key: the same id returns the same session. */
  requestId: string
}

/**
 * Start a coding session on one of the caller's own machines:
 * `POST /api/v5/hosts/{hostId}/sessions`. Resolves once the session announced
 * itself and received the prompt as its first turn. The machine still checks
 * its own opt-in, project list and permission cap.
 */
export async function startHostSession(
  hostId: string,
  request: HostSessionStartRequest
): Promise<HostSessionStartResult> {
  return fetchDittoAPIOrThrow(
    `/api/v5/hosts/${encodeURIComponent(hostId)}/sessions`,
    HostSessionStartResultSchema,
    { method: "POST", body: request }
  )
}
