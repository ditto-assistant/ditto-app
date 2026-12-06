import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

export const StandingScopeOptionSchema = z.object({
  level: z.string(),
  key: z.string().nullish(),
  actionKey: z.string().nullish(),
  actionLabel: z.string().nullish(),
  appName: z.string().nullish(),
  targetKind: z.string().nullish(),
  targetValue: z.string().nullish(),
  targetLabel: z.string().nullish(),
  category: z.string().nullish(),
  categoryLabel: z.string().nullish(),
  agentId: z.string().nullish(),
  label: z.string(),
  description: z.string().nullish(),
  scopeSummary: z.string().nullish(),
  requiresTtl: z.boolean().nullish(),
  defaultTtl: z.string().nullish(),
  recommended: z.boolean().nullish(),
  locked: z.boolean().nullish(),
  lockedReason: z.string().nullish(),
})

export type StandingScopeOption = z.infer<typeof StandingScopeOptionSchema>

/**
 * Narrow standing approval metadata attached to an approval card row
 * (tool_approvals or composio_action_proposals).
 */
export const StandingApprovalStatusSchema = z.object({
  eligible: z.boolean(),
  active: z.boolean(),
  grantId: z.string().nullish(),
  actionLabel: z.string().nullish(),
  appName: z.string().nullish(),
  targetKind: z.string().nullish(),
  targetLabel: z.string().nullish(),
  scopeLevel: z.string().nullish(),
  scopeSummary: z.string().nullish(),
  expiresAt: z.string().nullish(),
  category: z.string().nullish(),
  categoryLabel: z.string().nullish(),
  agentId: z.string().nullish(),
  agentLabel: z.string().nullish(),
  multiLevelEnabled: z.boolean().nullish(),
  options: z.array(StandingScopeOptionSchema).nullish(),
  allowedTtls: z.array(z.string()).nullish(),
  excluded: z.boolean().nullish(),
  excludedReason: z.string().nullish(),
  destructive: z.boolean().nullish(),
  outbound: z.boolean().nullish(),
})

export type StandingApprovalStatus = z.infer<
  typeof StandingApprovalStatusSchema
>

/**
 * One active standing approval returned by GET /api/v5/tool-approvals/standing.
 */
export const StandingApprovalGrantSchema = z.object({
  id: z.string(),
  kgId: z.string().default(""),
  source: z.enum(["chat_tool", "composio", "proposal"]).default("chat_tool"),
  toolKey: z.string(),
  actionKey: z.string(),
  actionLabel: z.string(),
  appName: z.string().nullish(),
  targetKind: z.string().nullish(),
  targetValue: z.string().nullish(),
  targetLabel: z.string().nullish(),
  scopeLevel: z.string().nullish(),
  scopeSummary: z.string().nullish(),
  expiresAt: z.string().nullish(),
  agentId: z.string().nullish(),
  category: z.string().nullish(),
  categoryLabel: z.string().nullish(),
  approvalId: z.string().nullish(),
  useCount: z.number().int().nonnegative().default(0),
  destructive: z.boolean().nullish(),
  outbound: z.boolean().nullish(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullish(),
})

export type StandingApprovalGrant = z.infer<typeof StandingApprovalGrantSchema>

export const StandingApprovalAuditEntrySchema = z.object({
  id: z.string(),
  ruleId: z.string(),
  tool: z.string(),
  actionLabel: z.string().nullish(),
  target: z.string(),
  scopeLevel: z.string().nullish(),
  time: z.string(),
})

export type StandingApprovalAuditEntry = z.infer<
  typeof StandingApprovalAuditEntrySchema
>

const ListStandingApprovalsResponseSchema = z.object({
  grants: z.array(StandingApprovalGrantSchema).default([]),
})

const ListStandingApprovalAuditResponseSchema = z.object({
  entries: z.array(StandingApprovalAuditEntrySchema).default([]),
})

const GrantToolStandingResponseSchema = z.object({
  grant: StandingApprovalGrantSchema,
})

const RevokeStandingApprovalResponseSchema = z.object({
  revoked: z.boolean(),
  id: z.string(),
})

export const standingApprovalsQueryKey = (userId: string | undefined) =>
  ["standing-approvals", userId] as const

export const standingApprovalAuditQueryKey = (userId: string | undefined) =>
  ["standing-approval-audit", userId] as const

export interface GrantToolStandingOptions {
  scopeKey?: string
  ttl?: string
}

export function listStandingApprovals(
  kgId?: string
): Promise<Result<StandingApprovalGrant[]>> {
  const path = kgId
    ? `/api/v5/tool-approvals/standing?kgId=${encodeURIComponent(kgId)}`
    : "/api/v5/tool-approvals/standing"
  return fetchDittoAPI(path, ListStandingApprovalsResponseSchema).then((res) =>
    res.err ? res : { ok: res.ok.grants, err: undefined }
  )
}

export function listStandingApprovalAudit(
  limit = 50
): Promise<Result<StandingApprovalAuditEntry[]>> {
  const path = `/api/v5/tool-approvals/standing/audit?limit=${encodeURIComponent(String(limit))}`
  return fetchDittoAPI(path, ListStandingApprovalAuditResponseSchema).then(
    (res) => (res.err ? res : { ok: res.ok.entries, err: undefined })
  )
}

export function grantToolStandingApproval(
  approvalId: string,
  options?: GrantToolStandingOptions
): Promise<Result<StandingApprovalGrant>> {
  const body: Record<string, string> = {}
  if (options?.scopeKey) body.scopeKey = options.scopeKey
  if (options?.ttl) body.ttl = options.ttl
  return fetchDittoAPI(
    `/api/v5/tool-approvals/${encodeURIComponent(approvalId)}/always-approve`,
    GrantToolStandingResponseSchema,
    { method: "POST", body }
  ).then((res) => (res.err ? res : { ok: res.ok.grant, err: undefined }))
}

export function grantComposioStandingApproval(
  userId: string,
  proposalId: string
): Promise<Result<StandingApprovalGrant>> {
  return fetchDittoAPI(
    `/api/v2/users/${encodeURIComponent(userId)}/composio/actions/${encodeURIComponent(proposalId)}/always-approve`,
    GrantToolStandingResponseSchema,
    { method: "POST", body: {} }
  ).then((res) => (res.err ? res : { ok: res.ok.grant, err: undefined }))
}

export type ProposalStandingKind =
  | "feedback_proposal"
  | "feedback_followup_proposal"
  | "recipe_run_proposal"
  | "workflow_action_proposal"

export interface GrantProposalStandingInput {
  kind: ProposalStandingKind
  kgId?: string
  action?: string
  targetValue: string
  targetLabel?: string
  proofId?: string
}

// Mirrors Go's core.normalizeStandingSlug: lowercase, trim, keep only letters,
// digits, '_' and '-' (dropping everything else).
function normalizeStandingSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "")
}

export function proposalStandingToolKey(input: {
  kind: ProposalStandingKind
  action?: string
  targetValue: string
}): string {
  const raw = input.targetValue.trim()
  if (!raw) return ""
  switch (input.kind) {
    case "feedback_proposal": {
      const cat = normalizeStandingSlug(raw)
      return cat ? `proposal:feedback_submit@category:${cat}` : ""
    }
    case "feedback_followup_proposal":
      return `proposal:feedback_followup@ticket:${raw}`
    case "recipe_run_proposal":
      return `proposal:recipe_run@workflow:${raw}`
    case "workflow_action_proposal": {
      const act = (input.action ?? "").trim().toLowerCase()
      if (act !== "pause" && act !== "resume") return ""
      return `proposal:workflow_action:${act}@workflow:${raw}`
    }
  }
}

export function grantProposalStandingApproval(
  input: GrantProposalStandingInput
): Promise<Result<StandingApprovalGrant>> {
  return fetchDittoAPI(
    "/api/v5/tool-approvals/standing/proposal",
    GrantToolStandingResponseSchema,
    {
      method: "POST",
      body: {
        kind: input.kind,
        kgId: input.kgId ?? "",
        action: input.action ?? "",
        targetValue: input.targetValue,
        targetLabel: input.targetLabel ?? "",
        proofId: input.proofId ?? "",
      },
    }
  ).then((res) => (res.err ? res : { ok: res.ok.grant, err: undefined }))
}

export function revokeStandingApproval(
  grantId: string
): Promise<Result<{ revoked: boolean; id: string }>> {
  return fetchDittoAPI(
    `/api/v5/tool-approvals/standing/${encodeURIComponent(grantId)}`,
    RevokeStandingApprovalResponseSchema,
    { method: "DELETE" }
  )
}

export function standingTargetKindLabel(
  kind: string | null | undefined
): string {
  switch ((kind ?? "").trim().toLowerCase()) {
    case "recipient":
      return "Recipient"
    case "conversation":
      return "Conversation"
    case "channel":
      return "Channel"
    case "calendar":
      return "Calendar"
    case "event":
      return "Event"
    case "category":
      return "Category"
    case "ticket":
      return "Ticket"
    case "setting":
      return "Setting"
    case "spreadsheet":
      return "Spreadsheet"
    case "document":
      return "Document"
    case "file":
      return "File"
    case "folder":
      return "Folder"
    case "repo":
      return "Repository"
    case "space":
      return "Space"
    case "agent":
      return "Agent"
    case "workflow":
      return "Workflow"
    case "project":
      return "Project"
    case "location":
      return "Location"
    case "thread":
      return "Thread"
    case "message":
      return "Message"
    case "draft":
      return "Draft"
    case "account":
      return "Account"
    case "workspace":
      return "Workspace"
    case "collection":
      return "Collection"
    case "endpoint":
      return "Destination"
    case "resource":
      return "Item"
    case "tool":
      return "Scope"
    default:
      return "Target"
  }
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HEX_ID_RE = /^[0-9a-f]{12,}$/i

/**
 * Reports whether a raw target string is an opaque machine identifier
 * (such as `mcp:launch:f81e12b6...` or a UUID) that should never be shown
 * verbatim on an approval card or in Settings.
 */
export function isOpaqueRawTargetId(raw: string | null | undefined): boolean {
  const trimmed = (raw ?? "").trim()
  if (!trimmed) return false
  const lower = trimmed.toLowerCase()
  for (const prefix of [
    "mcp:launch:",
    "mcp:",
    "thread:",
    "run:",
    "chat:",
    "acct=",
    "args=",
    "sha256:",
    "user_memories_",
  ]) {
    if (lower.startsWith(prefix)) return true
  }
  if (lower.includes("|args=") || lower.includes("|acct=")) return true
  if (UUID_RE.test(trimmed)) return true
  const bare = trimmed.replace(/^[([{]+|[)\]}….]+$/g, "")
  if (HEX_ID_RE.test(bare) && /\d/.test(bare)) return true
  if (
    trimmed.length >= 20 &&
    (!/[\s@/.#\-–]/.test(trimmed) || /^[A-Za-z0-9_-]{28,33}$/.test(trimmed)) &&
    /[0-9]/.test(trimmed) &&
    /[a-zA-Z]/.test(trimmed)
  ) {
    return true
  }
  return false
}

/**
 * Parses a standing-approval TTL token into a structured unit + count so UI
 * components can localize the duration label consistently across picker and
 * preview while keeping non-finite sentinels out of timed scopes.
 */
export function parseStandingTtl(
  ttl: string
):
  | { kind: "always" }
  | { kind: "hours"; count: number }
  | { kind: "days"; count: number }
  | { kind: "raw"; raw: string } {
  const norm = ttl.trim().toLowerCase()
  if (norm === "always") return { kind: "always" }
  if (norm === "session") return { kind: "hours", count: 4 }
  const match = /^(\d+)([hd])$/.exec(norm)
  if (match) {
    const count = Number.parseInt(match[1], 10)
    if (count > 0) {
      return { kind: match[2] === "h" ? "hours" : "days", count }
    }
  }
  return { kind: "raw", raw: ttl.trim() || "24h" }
}

/**
 * Returns only finite TTL choices (excluding `"always"` and empty entries) so
 * timed tool-wide approvals can never display or submit an unlimited TTL.
 */
export function filterFiniteStandingTtls(
  ttls?: readonly string[] | null
): string[] {
  const filtered = (ttls ?? [])
    .map((v) => v.trim())
    .filter((v) => v.length > 0 && v.toLowerCase() !== "always")
  return filtered.length > 0 ? filtered : ["24h", "7d"]
}

/**
 * Formats a standing approval target label into plain human words and never
 * leaks raw thread IDs, UUIDs, or internal composite keys.
 */
export function formatStandingTargetLabel(params: {
  targetKind?: string | null
  targetLabel?: string | null
  appName?: string | null
  actionKey?: string | null
}): string {
  let label = (params.targetLabel ?? "").trim()
  if (label.toLowerCase().startsWith("acct=")) {
    const idx = label.indexOf("|")
    if (idx >= 0) label = label.slice(idx + 1).trim()
  }
  const argsIdx = label.indexOf("|args=")
  if (argsIdx >= 0) label = label.slice(0, argsIdx).trim()

  const kind = (params.targetKind ?? "").trim().toLowerCase()
  if (label === "*" || kind === "tool") return "all targets"
  if (label && !isOpaqueRawTargetId(label)) return label

  const isT3 =
    (params.appName ?? "").trim().toLowerCase() === "t3 code" ||
    (params.actionKey ?? "").trim().toLowerCase().startsWith("t3_code__") ||
    (params.actionKey ?? "").trim().toLowerCase().startsWith("t3code__")

  switch (kind) {
    case "conversation":
    case "thread":
      return isT3 ? "this T3 thread" : "this thread"
    case "project":
      return isT3 ? "this T3 project" : "this project"
    case "document":
      return "this document"
    case "spreadsheet":
      return "this spreadsheet"
    case "file":
      return "this file"
    case "folder":
      return "this folder"
    case "workflow":
      return "this workflow"
    case "calendar":
      return "this calendar"
    case "event":
      return "this event"
    case "repo":
      return "this repository"
    case "space":
      return "this Space"
    case "agent":
      return "this agent"
    case "channel":
      return "this channel"
    case "recipient":
      return "this recipient"
    case "category":
      return "this agent"
    default:
      return isT3 ? "this T3 target" : "this target"
  }
}

export function formatStandingExpiry(
  expiresAt: string | null | undefined
): string {
  if (!expiresAt) return "Until revoked"
  const d = new Date(expiresAt)
  if (Number.isNaN(d.getTime())) return "Until revoked"
  return `Expires ${d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })}`
}
