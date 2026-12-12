import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

/**
 * Per-chat-app sending permissions (DITTO-3802, DITTO-3839). A level changes
 * only when the person approves its card: Settings can raise that card
 * (proposeChannelPrivilegeChange), never set a level.
 */

export const CHANNEL_PRIVILEGE_LEVELS = [
  "ask_every_time",
  "allowlisted_recipients",
  "unrestricted",
] as const

export type ChannelPrivilegeLevel = (typeof CHANNEL_PRIVILEGE_LEVELS)[number]

/** The tool name a privilege change card carries. */
export const CHANNEL_PRIVILEGE_PROPOSE_TOOL = "propose_channel_privilege_change"

const AccountSchema = z.object({
  connection_id: z.string(),
  label: z.string().nullish(),
  is_default: z.boolean().nullish(),
})

export const ChannelPrivilegeSchema = z.object({
  app: z.string(),
  appName: z.string(),
  /** "default" when no level is set. */
  level: z.string(),
  levelLabel: z.string(),
  levelDescription: z.string().default(""),
  recipients: z.array(z.string()).default([]),
  recipientDetails: z
    .array(
      z.object({
        id: z.string(),
        name: z.string().nullish(),
        found: z.boolean().default(false),
      })
    )
    .default([]),
  automationConnectionId: z.string().nullish(),
  automationAccount: z
    .object({
      connectionId: z.string(),
      label: z.string().nullish(),
      status: z.string(),
    })
    .nullish(),
  connectedAccounts: z.array(AccountSchema).default([]),
  unrestrictedAvailable: z.boolean().default(false),
  approvalId: z.string().nullish(),
  updatedAt: z.string().nullish(),
})

export type ChannelPrivilege = z.infer<typeof ChannelPrivilegeSchema>

const ListChannelPrivilegesResponseSchema = z.object({
  channels: z.array(ChannelPrivilegeSchema).default([]),
})

export const ChannelPrivilegeAuditEntrySchema = z.object({
  id: z.string(),
  app: z.string(),
  appName: z.string(),
  action: z.string(),
  previousLevel: z.string(),
  newLevel: z.string(),
  previousRecipientCount: z.number().int().nonnegative().default(0),
  newRecipientCount: z.number().int().nonnegative().default(0),
  previousAutomationConnectionId: z.string().nullish(),
  newAutomationConnectionId: z.string().nullish(),
  approvalId: z.string(),
  createdAt: z.string(),
})

export type ChannelPrivilegeAuditEntry = z.infer<
  typeof ChannelPrivilegeAuditEntrySchema
>

const ListChannelPrivilegeAuditResponseSchema = z.object({
  entries: z.array(ChannelPrivilegeAuditEntrySchema).default([]),
})

/** What raising a change returns: a pending card, or that nothing changes. */
export const ProposeChannelPrivilegeResponseSchema = z.discriminatedUnion(
  "status",
  [
    z.object({
      status: z.literal("pending"),
      approval: z
        .object({
          id: z.string(),
          toolName: z.string(),
          toolTitle: z.string().nullish(),
        })
        .passthrough(),
    }),
    z.object({
      status: z.literal("unchanged"),
      app: z.string(),
      level: z.string(),
    }),
  ]
)

export type ProposeChannelPrivilegeResponse = z.infer<
  typeof ProposeChannelPrivilegeResponseSchema
>

export interface ChannelPrivilegeChange {
  app: string
  level: ChannelPrivilegeLevel
  /** allowlisted_recipients only: synced conversation session ids. */
  recipients?: string[]
  /** unrestricted only: the account to designate. */
  connectionId?: string
  reason?: string
}

export const channelPrivilegesQueryKey = (uid: string | undefined) =>
  ["channelPrivileges", uid ?? ""] as const

export const channelPrivilegeAuditQueryKey = (uid: string | undefined) =>
  ["channelPrivilegeAudit", uid ?? ""] as const

export async function listChannelPrivileges(): Promise<
  Result<ChannelPrivilege[]>
> {
  const res = await fetchDittoAPI(
    "/api/v5/channel-privileges",
    ListChannelPrivilegesResponseSchema
  )
  if (res.err) return res
  return { ok: res.ok.channels, err: undefined }
}

export async function listChannelPrivilegeAudit(
  limit = 50
): Promise<Result<ChannelPrivilegeAuditEntry[]>> {
  const res = await fetchDittoAPI(
    `/api/v5/channel-privileges/audit?limit=${encodeURIComponent(String(limit))}`,
    ListChannelPrivilegeAuditResponseSchema
  )
  if (res.err) return res
  return { ok: res.ok.entries, err: undefined }
}

/**
 * Raises an approval card for a sending permission change. It changes
 * nothing: the level changes only when the person approves the card.
 */
export function proposeChannelPrivilegeChange(
  change: ChannelPrivilegeChange
): Promise<Result<ProposeChannelPrivilegeResponse>> {
  const body: Record<string, unknown> = {
    app: change.app,
    level: change.level,
  }
  if (change.level === "allowlisted_recipients") {
    body.recipients = (change.recipients ?? []).map((id) => ({ id }))
  }
  if (change.level === "unrestricted" && change.connectionId) {
    body.connectionId = change.connectionId
  }
  const reason = change.reason?.trim()
  if (reason) body.reason = reason
  return fetchDittoAPI(
    "/api/v5/channel-privileges/proposals",
    ProposeChannelPrivilegeResponseSchema,
    { method: "POST", body }
  )
}
