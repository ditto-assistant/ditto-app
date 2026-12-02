import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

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
  approvalId: z.string().nullish(),
  useCount: z.number().int().nonnegative().default(0),
  destructive: z.boolean().nullish(),
  outbound: z.boolean().nullish(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullish(),
})

export type StandingApprovalGrant = z.infer<typeof StandingApprovalGrantSchema>

const ListStandingApprovalsResponseSchema = z.object({
  grants: z.array(StandingApprovalGrantSchema).default([]),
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

export function grantToolStandingApproval(
  approvalId: string
): Promise<Result<StandingApprovalGrant>> {
  return fetchDittoAPI(
    `/api/v5/tool-approvals/${encodeURIComponent(approvalId)}/always-approve`,
    GrantToolStandingResponseSchema,
    { method: "POST", body: {} }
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
  | "settings_proposal"
  | "artifact_delete_proposal"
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

function normalizeStandingSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "_")
    .replace(/^_+|_+$/g, "")
}

export function settingsStandingTargetValue(
  domain: string,
  keys: string[]
): string {
  const dom = normalizeStandingSlug(domain)
  if (!dom) return ""
  const clean = Array.from(
    new Set(keys.map(normalizeStandingSlug).filter(Boolean))
  ).sort()
  if (clean.length === 0) return ""
  return `${dom}:${clean.join(",")}`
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
    case "settings_proposal": {
      const idx = raw.indexOf(":")
      if (idx <= 0) return ""
      const normalized = settingsStandingTargetValue(
        raw.slice(0, idx),
        raw.slice(idx + 1).split(",")
      )
      return normalized ? `proposal:settings@setting:${normalized}` : ""
    }
    case "artifact_delete_proposal":
      return `proposal:artifact_delete@agent:${raw}`
    case "recipe_run_proposal":
      return `proposal:recipe_run@workflow:${raw}`
    case "workflow_action_proposal": {
      const act = (input.action ?? "").trim().toLowerCase()
      if (act !== "pause" && act !== "resume" && act !== "delete") return ""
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
    default:
      return "Target"
  }
}
