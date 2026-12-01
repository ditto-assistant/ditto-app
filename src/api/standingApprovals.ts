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
  source: z.enum(["chat_tool", "composio"]).default("chat_tool"),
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
