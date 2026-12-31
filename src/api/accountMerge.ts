import type { User } from "firebase/auth"
import { z } from "zod"
import {
  EMPTY_SPACE_MERGE_SUMMARY,
  MergeCountsSchema,
  SpaceMergeSummarySchema,
} from "@/api/spaceMerge"
import { passkeyProofHeaders } from "@/lib/confirmIdentity"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

// Account merge (DITTO-2670). One person with two Ditto accounts folds the
// SOURCE account into the TARGET account; the source is then deleted. Both
// accounts approve with their own sign-in: the source by creating the
// request, the target by approving it. When both are signed in on this
// device the app sends the two calls back to back.
//
//   GET  /api/v5/account-merge/preview        (source) Spaces, credits, notices
//   POST /api/v5/account-merge                (source) request with a plan
//   GET  /api/v5/account-merge                (either) live and recent requests
//   POST /api/v5/account-merge/{id}/approve   (target) run the merge
//   POST /api/v5/account-merge/{id}/cancel    (either) while pending

export const ACCOUNT_MERGE_PATH = "/api/v5/account-merge"
const ACCOUNT_MERGE_PREVIEW_PATH = `${ACCOUNT_MERGE_PATH}/preview`

// Go encodes an empty slice as null; read both as an empty list.
const list = <T extends z.ZodType>(item: T) =>
  z
    .array(item)
    .nullish()
    .transform((v) => v ?? [])

// Absent, null and "" all read as a missing (optional) string.
const optionalString = z.preprocess(
  (v) => (typeof v === "string" && v !== "" ? v : undefined),
  z.string().optional()
)

const MergeAccountSchema = z.object({
  uid: z.string(),
  email: z.string().catch(""),
  displayName: z.string().catch(""),
})
export type MergeAccount = z.infer<typeof MergeAccountSchema>

const MergeSpaceActionSchema = z.enum(["move", "merge"])

const MergeSpacePlanSchema = z.object({
  /** "main" for the personal Space, else the Space's app id. */
  source: z.string(),
  action: MergeSpaceActionSchema,
  /** "main" or a Space the target owns, when action is "merge". */
  into: optionalString,
  /** The new Space's name when the personal Space moves. */
  name: optionalString,
})
export type MergeSpacePlanChoice = z.infer<typeof MergeSpacePlanSchema>

const MergePlanSchema = z.object({
  spaces: list(MergeSpacePlanSchema),
})
export type MergePlan = z.infer<typeof MergePlanSchema>

const MergeSourceSpaceSchema = z.object({
  source: z.string(),
  appId: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  name: z.string().catch(""),
  main: z.boolean().catch(false),
  summary: SpaceMergeSummarySchema.nullish().transform(
    (v) => v ?? EMPTY_SPACE_MERGE_SUMMARY
  ),
})
export type MergeSourceSpace = z.infer<typeof MergeSourceSpaceSchema>

const MergeNoticeSchema = z.object({
  code: z.string(),
  count: z.number().int().nonnegative().nullish().catch(undefined),
  detail: optionalString,
})
export type MergeNotice = z.infer<typeof MergeNoticeSchema>

const AccountMergePreviewSchema = z.object({
  account: MergeAccountSchema,
  spaces: list(MergeSourceSpaceSchema),
  /** Purchased credits that move, in credit units (1e9 per USD). */
  credits: z.number().nonnegative().catch(0),
  blockers: list(MergeNoticeSchema),
  notMoved: list(MergeNoticeSchema),
  defaultPlan: MergePlanSchema.nullish().transform((v) => v ?? { spaces: [] }),
})
export type AccountMergePreview = z.infer<typeof AccountMergePreviewSchema>

const MergeSpaceResultSchema = z.object({
  source: z.string(),
  into: z.string().catch(""),
  name: z.string().catch(""),
  moved: MergeCountsSchema.nullish().transform((v) => v ?? undefined),
})

const AccountMergeResultSchema = z.object({
  spaces: list(MergeSpaceResultSchema),
  credits: z.number().catch(0),
})

const AccountMergeStatusSchema = z.enum([
  "pending",
  "running",
  "completed",
  "failed",
  "cancelled",
  "expired",
])

// What the source saw when it asked: each Space with its counts, the credits
// that move and what won't. Older backends omit it; read that as empty.
const EMPTY_REQUEST_SUMMARY = { spaces: [], credits: 0, notMoved: [] }
const AccountMergeRequestSummarySchema = z
  .preprocess(
    (v) => v ?? undefined,
    z
      .object({
        spaces: list(MergeSourceSpaceSchema),
        credits: z.number().nonnegative().catch(0),
        notMoved: list(MergeNoticeSchema),
      })
      .optional()
  )
  .catch(undefined)
  .transform((v) => v ?? EMPTY_REQUEST_SUMMARY)

const AccountMergeRequestSchema = z.object({
  id: z.string(),
  source: MergeAccountSchema,
  target: MergeAccountSchema,
  plan: MergePlanSchema.nullish().transform((v) => v ?? { spaces: [] }),
  status: AccountMergeStatusSchema,
  stage: z.string().catch(""),
  /** The caller's side of the request. */
  role: z.enum(["source", "target"]),
  sourceApprovedAt: optionalString,
  targetApprovedAt: optionalString,
  expiresAt: z.string(),
  completedAt: optionalString,
  // Stored JSON; empty ({} or null) until the target approves.
  result: z
    .preprocess(
      (v) =>
        v == null ||
        (typeof v === "object" && Object.keys(v as object).length === 0)
          ? undefined
          : v,
      AccountMergeResultSchema.optional()
    )
    .catch(undefined),
  errorCode: optionalString,
  summary: AccountMergeRequestSummarySchema,
})
export type AccountMergeRequest = z.infer<typeof AccountMergeRequestSchema>

export const AccountMergeRequestsSchema = z.object({
  requests: list(AccountMergeRequestSchema),
  pendingIncomingCount: z.number().int().nonnegative().optional(),
})

const AccountMergeDeclineSchema = z.object({
  id: z.string(),
  email: z.string().catch(""),
  displayName: z.string().catch(""),
  createdAt: z.string().catch(""),
})
export type AccountMergeDecline = z.infer<typeof AccountMergeDeclineSchema>

export const AccountMergeDeclinesSchema = z.object({
  declines: list(AccountMergeDeclineSchema),
})

const DeclineAllAccountMergesResponseSchema = z.object({
  declined: z.number().int().nonnegative().catch(0),
})

/**
 * The notMoved notice for the merged-away account's own private chats in other
 * people's Spaces. The merge deletes them, so the person agrees to it by itself.
 */
export const OWN_PRIVATE_CHATS = "own_private_chats"

export interface CreateAccountMergeInput {
  targetUid?: string
  targetEmail?: string
  /** The SOURCE account's email, typed by the person. */
  confirmEmail: string
  /**
   * Agreed to when the preview lists OWN_PRIVATE_CHATS. Always sent: without it
   * the backend takes the app for one that can't ask, and answers with a
   * refusal such an app can explain.
   */
  confirmDeletesPrivateChats: boolean
  plan: MergePlan
}

/** The Firebase principal a call acts as; the active account when omitted. */
export type MergePrincipal = User | undefined

export async function previewAccountMerge(
  user: MergePrincipal,
  signal?: AbortSignal
): Promise<Result<AccountMergePreview>> {
  return fetchDittoAPI(ACCOUNT_MERGE_PREVIEW_PATH, AccountMergePreviewSchema, {
    user,
    signal,
  })
}

export async function createAccountMerge(
  user: MergePrincipal,
  input: CreateAccountMergeInput,
  passkeyProof?: string
): Promise<Result<AccountMergeRequest>> {
  return fetchDittoAPI(ACCOUNT_MERGE_PATH, AccountMergeRequestSchema, {
    method: "POST",
    user,
    body: input,
    headers: passkeyProofHeaders(passkeyProof),
  })
}

export async function approveAccountMerge(
  user: MergePrincipal,
  id: string,
  confirmEmail: string,
  passkeyProof?: string
): Promise<Result<AccountMergeRequest>> {
  return fetchDittoAPI(
    `${ACCOUNT_MERGE_PATH}/${encodeURIComponent(id)}/approve`,
    AccountMergeRequestSchema,
    {
      method: "POST",
      user,
      body: { confirmEmail },
      headers: passkeyProofHeaders(passkeyProof),
    }
  )
}

/** Re-run the finish (file copy, then deletion) of a merge whose data moved. */
export async function retryAccountMerge(
  user: MergePrincipal,
  id: string,
  passkeyProof?: string
): Promise<Result<AccountMergeRequest>> {
  return fetchDittoAPI(
    `${ACCOUNT_MERGE_PATH}/${encodeURIComponent(id)}/retry`,
    AccountMergeRequestSchema,
    {
      method: "POST",
      user,
      body: {},
      headers: passkeyProofHeaders(passkeyProof),
    }
  )
}

export async function cancelAccountMerge(
  id: string,
  options?: { forGood?: boolean }
): Promise<Result<unknown>> {
  return fetchDittoAPI(
    `${ACCOUNT_MERGE_PATH}/${encodeURIComponent(id)}/cancel`,
    z.unknown(),
    {
      method: "POST",
      body: options?.forGood ? { forGood: true } : {},
    }
  )
}

export async function declineAllAccountMerges(options?: {
  forGood?: boolean
}): Promise<Result<{ declined: number }>> {
  return fetchDittoAPI(
    `${ACCOUNT_MERGE_PATH}/decline-all`,
    DeclineAllAccountMergesResponseSchema,
    {
      method: "POST",
      body: options?.forGood ? { forGood: true } : {},
    }
  )
}

export async function listAccountMergeDeclines(
  signal?: AbortSignal
): Promise<Result<{ declines: AccountMergeDecline[] }>> {
  return fetchDittoAPI(
    `${ACCOUNT_MERGE_PATH}/declines`,
    AccountMergeDeclinesSchema,
    { signal }
  )
}

export async function undoAccountMergeDecline(
  id: string
): Promise<Result<unknown>> {
  return fetchDittoAPI(
    `${ACCOUNT_MERGE_PATH}/declines/${encodeURIComponent(id)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}
