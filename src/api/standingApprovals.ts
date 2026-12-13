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
  /** Set when a chat app's sending permission decides this grant's sends:
   * the grant is kept but not used while the permission is set (DITTO-3839). */
  pausedReason: z.string().nullish(),
  useCount: z.number().int().nonnegative().default(0),
  destructive: z.boolean().nullish(),
  outbound: z.boolean().nullish(),
  consolidated: z.boolean().nullish(),
  consolidatable: z.boolean().nullish(),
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

const ConsolidateStandingApprovalsResponseSchema = z.object({
  grant: StandingApprovalGrantSchema,
  replacedGrantIds: z.array(z.string()).default([]),
  auditId: z.string(),
})

export type ConsolidateStandingApprovalsResult = z.infer<
  typeof ConsolidateStandingApprovalsResponseSchema
>

export interface ConsolidateStandingApprovalsInput {
  actionKey: string
  grantIds: string[]
  confirmed: boolean
}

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

export function consolidateStandingApprovals(
  input: ConsolidateStandingApprovalsInput
): Promise<Result<ConsolidateStandingApprovalsResult>> {
  return fetchDittoAPI(
    "/api/v5/tool-approvals/standing/consolidate",
    ConsolidateStandingApprovalsResponseSchema,
    {
      method: "POST",
      body: {
        actionKey: input.actionKey,
        grantIds: input.grantIds,
        confirmed: input.confirmed,
      },
    }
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
  if (label === "*") return "all targets"
  if (kind === "tool") return "all targets"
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

export type StandingScopeBadgeKind =
  | "account_wide"
  | "agent_category"
  | "conversation"
  | "workflow"
  | "narrow"

export interface StandingGrantScopeInfo {
  kind: StandingScopeBadgeKind
  label: string
}

/**
 * Returns a plain-word scope label for every standing approval entry so the
 * user can tell at a glance whether a grant is per conversation, per workflow,
 * or account-wide.
 */
export function standingGrantScopeLabel(
  grant: Pick<StandingApprovalGrant, "scopeLevel" | "targetKind">
): StandingGrantScopeInfo {
  const level = (grant.scopeLevel ?? "").trim().toLowerCase()
  const targetKind = (grant.targetKind ?? "").trim().toLowerCase()
  if (level === "tool" || targetKind === "tool") {
    return { kind: "account_wide", label: "Account-wide" }
  }
  if (level === "category" || targetKind === "category") {
    if (level === "category") {
      return { kind: "agent_category", label: "Agent category" }
    }
    return { kind: "narrow", label: "Per category" }
  }
  switch (targetKind) {
    case "conversation":
    case "thread":
      return { kind: "conversation", label: "Per conversation" }
    case "workflow":
      return { kind: "workflow", label: "Per workflow" }
    case "project":
      return { kind: "narrow", label: "Per project" }
    case "channel":
      return { kind: "narrow", label: "Per channel" }
    case "recipient":
      return { kind: "narrow", label: "Per recipient" }
    case "calendar":
      return { kind: "narrow", label: "Per calendar" }
    case "event":
      return { kind: "narrow", label: "Per event" }
    case "document":
      return { kind: "narrow", label: "Per document" }
    case "spreadsheet":
      return { kind: "narrow", label: "Per spreadsheet" }
    case "file":
      return { kind: "narrow", label: "Per file" }
    case "folder":
      return { kind: "narrow", label: "Per folder" }
    case "repo":
      return { kind: "narrow", label: "Per repository" }
    case "ticket":
      return { kind: "narrow", label: "Per ticket" }
    case "space":
      return { kind: "narrow", label: "Per Space" }
    case "agent":
      return { kind: "narrow", label: "Per agent" }
    default:
      return { kind: "narrow", label: "Per target" }
  }
}

function isT3CodeActionKey(actionKey: string): boolean {
  const lower = actionKey.trim().toLowerCase()
  return lower.startsWith("t3_code__") || lower.startsWith("t3code__")
}

const HARD_EXCLUDED_CONSOLIDATION_PREFIXES = [
  "telegram_",
  "telegram__",
  "discord_",
  "discord__",
  "slack_",
  "slack__",
  "groupme_",
  "groupme__",
  "whatsapp_",
  "whatsapp__",
  "google_messages_",
  "google_messages__",
  "gmail_",
  "gmail__",
  "outlook_",
  "outlook__",
  "sms_",
  "sms__",
  "email_",
  "email__",
  "x_",
  "x__",
  "twitter_",
  "twitter__",
  "teamsnap_",
  "teamsnap__",
  "cloudflare",
  "route53",
  "terraform",
  "ansible",
  "kubectl",
  "k8s_",
  "stripe",
  "paypal",
  "composio:telegram:",
  "composio:discord:",
  "composio:slack:",
  "composio:slackbot:",
  "composio:whatsapp:",
  "composio:gmail:",
  "composio:outlook:",
  "composio:x:",
  "composio:twitter:",
  "composio:stripe:",
  "composio:cloudflare:",
]

const HARD_EXCLUDED_CONSOLIDATION_TOKENS = new Set([
  "delete",
  "remove",
  "destroy",
  "purge",
  "wipe",
  "drop",
  "disconnect",
  "merge",
  "merges",
  "merging",
  "pay",
  "payout",
  "purchase",
  "charge",
  "refund",
  "transfer",
  "withdraw",
  "wire",
  "stake",
  "unstake",
  "swap",
  "secret",
  "secrets",
  "token",
  "tokens",
  "credential",
  "credentials",
  "share",
  "unshare",
  "acl",
  "webhook",
  "webhooks",
  "deploy",
  "rollback",
  "dns",
  "firewall",
])

/**
 * Mirrors backend `core.CanConsolidateStandingGrant` as a fallback when a
 * server response omits `consolidatable`.
 */
export function canConsolidateStandingTool(params: {
  actionKey: string
  source?: string | null
  scopeLevel?: string | null
  agentId?: string | null
  destructive?: boolean | null
  outbound?: boolean | null
}): boolean {
  const clean = params.actionKey.trim()
  if (!clean) return false
  if (params.destructive) return false
  if ((params.scopeLevel ?? "").trim().toLowerCase() === "category") {
    return false
  }
  if ((params.agentId ?? "").trim() !== "") return false
  const lower = clean.toLowerCase()
  if (lower.startsWith("category:")) return false

  if (lower.startsWith("proposal:")) {
    return (
      lower === "proposal:recipe_run" ||
      lower === "proposal:workflow_action:pause" ||
      lower === "proposal:workflow_action:resume" ||
      lower === "proposal:feedback_submit"
    )
  }

  const tokens = lower
    .replace(/^[a-z0-9_-]+__/, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
  if (tokens.some((tok) => HARD_EXCLUDED_CONSOLIDATION_TOKENS.has(tok))) {
    return false
  }

  if (isT3CodeActionKey(lower)) {
    return (
      !lower.includes("mcp_server_update") &&
      !lower.includes("environment_link") &&
      !lower.includes("request_secret")
    )
  }

  // Non-T3 user MCP tools (`<server>__<tool>`) are capped at exact targeted
  // grants on the scope ladder and cannot be consolidated tool-wide.
  if (lower.includes("__")) return false

  if (params.outbound) return false
  if (
    HARD_EXCLUDED_CONSOLIDATION_PREFIXES.some((prefix) =>
      lower.startsWith(prefix)
    )
  ) {
    return false
  }
  return true
}

export interface ConsolidatedScopePreview {
  toolName: string
  statement: string
  scopeLabel: string
}

/**
 * Builds the exact plain-English preview shown in the consolidation
 * confirmation dialog before the user confirms.
 */
export function consolidatedScopePreview(params: {
  actionKey: string
  actionLabel: string
}): ConsolidatedScopePreview {
  const toolName = params.actionLabel.trim() || params.actionKey.trim()
  const lower = params.actionKey.trim().toLowerCase()
  let scopeLabel = "All targets"
  if (isT3CodeActionKey(lower) && lower.includes("thread")) {
    scopeLabel = "All threads in this environment"
  } else if (isT3CodeActionKey(lower)) {
    scopeLabel = "All targets in this environment"
  } else if (
    lower === "proposal:recipe_run" ||
    lower.startsWith("proposal:workflow_action:")
  ) {
    scopeLabel = "All workflows"
  } else if (lower === "proposal:feedback_submit") {
    scopeLabel = "All feedback categories"
  }
  return {
    toolName,
    statement: `Any use of ${toolName} is always allowed.`,
    scopeLabel,
  }
}

export interface StandingApprovalToolGroup {
  groupKey: string
  actionKey: string
  actionLabel: string
  appName: string
  source: StandingApprovalGrant["source"]
  kgScope: string
  grants: StandingApprovalGrant[]
  count: number
  isFullyConsolidated: boolean
  canConsolidate: boolean
  consolidateGrantIds: string[]
  preview: ConsolidatedScopePreview
}

function normalizeStandingKgScope(kgId: string | null | undefined): string {
  const trimmed = (kgId ?? "").trim()
  if (!trimmed || trimmed.startsWith("user_memories_")) return ""
  return trimmed
}

function isPermanentConsolidatedGrant(grant: StandingApprovalGrant): boolean {
  const level = (grant.scopeLevel ?? "").trim().toLowerCase()
  return Boolean(grant.consolidated && level === "tool" && !grant.expiresAt)
}

/**
 * Groups active standing approvals by tool (and workspace scope when grants
 * belong to separate Space graphs), preserving newest-first group ordering and
 * computing consolidation eligibility per group.
 */
export function groupStandingApprovalsByTool(
  grants: readonly StandingApprovalGrant[]
): StandingApprovalToolGroup[] {
  const map = new Map<string, StandingApprovalGrant[]>()
  for (const grant of grants) {
    const actionKey =
      grant.actionKey?.trim() || grant.toolKey.split("@")[0]?.trim() || grant.id
    const kgScope = normalizeStandingKgScope(grant.kgId)
    const groupKey = kgScope ? `${actionKey}::${kgScope}` : actionKey
    const bucket = map.get(groupKey)
    if (bucket) {
      bucket.push(grant)
    } else {
      map.set(groupKey, [grant])
    }
  }

  const groups: StandingApprovalToolGroup[] = []
  for (const [groupKey, bucket] of map) {
    const first = bucket[0]
    const actionKey =
      first.actionKey?.trim() || first.toolKey.split("@")[0]?.trim() || first.id
    const actionLabel = first.actionLabel?.trim() || actionKey
    const appName = first.appName?.trim() || ""
    const kgScope = normalizeStandingKgScope(first.kgId)
    const anyDestructive = bucket.some((g) => Boolean(g.destructive))
    const anyOutbound = bucket.some((g) => Boolean(g.outbound))
    const anyCategoryOrAgent = bucket.some(
      (g) =>
        (g.scopeLevel ?? "").trim().toLowerCase() === "category" ||
        Boolean(g.agentId?.trim())
    )
    const allConsolidated =
      bucket.length === 1 && isPermanentConsolidatedGrant(bucket[0])
    const hasNarrowOrTimed = bucket.some(
      (g) => !isPermanentConsolidatedGrant(g)
    )
    const hasToolIdentity = Boolean(
      first.actionKey?.trim() || first.toolKey.split("@")[0]?.trim()
    )
    const anyServerDenied = bucket.some((g) => g.consolidatable === false)
    const allServerAllowed = bucket.every((g) => g.consolidatable === true)
    const toolAllowed =
      hasToolIdentity &&
      !anyCategoryOrAgent &&
      !anyServerDenied &&
      (allServerAllowed ||
        canConsolidateStandingTool({
          actionKey,
          source: first.source,
          scopeLevel: first.scopeLevel,
          agentId: first.agentId,
          destructive: anyDestructive,
          outbound: anyOutbound,
        }))

    groups.push({
      groupKey,
      actionKey,
      actionLabel,
      appName,
      source: first.source,
      kgScope,
      grants: bucket,
      count: bucket.length,
      isFullyConsolidated: allConsolidated,
      canConsolidate: toolAllowed && hasNarrowOrTimed,
      consolidateGrantIds: bucket.map((g) => g.id),
      preview: consolidatedScopePreview({ actionKey, actionLabel }),
    })
  }
  return groups
}
