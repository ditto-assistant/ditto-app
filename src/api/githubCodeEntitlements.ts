import type { User } from "firebase/auth"
import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

export const GitHubCodeEntitlementsSchema = z.object({
  workspace: z.object({
    userUID: z.string().optional(),
    companyID: z.string().optional(),
  }),
  source: z.literal("github_marketplace"),
  state: z.enum([
    "not_linked",
    "not_purchased",
    "inactive",
    "outside_period",
    "identity_mismatch",
    "seat_required",
    "awaiting_launch",
  ]),
  planKey: z.string().optional(),
  features: z.object({ review: z.boolean(), code: z.boolean() }),
  paidSeats: z.number().int().nonnegative(),
  monthlyAllowanceUnits: z.number().int().nonnegative(),
  periodEnd: z.string().optional(),
  executionAvailable: z.literal(false),
  billingEnabled: z.literal(false),
  publicationEnabled: z.literal(false),
})
export type GitHubCodeEntitlements = z.infer<
  typeof GitHubCodeEntitlementsSchema
>

export async function getGitHubCodeEntitlements(
  user: User,
  companyID?: string,
  signal?: AbortSignal
): Promise<GitHubCodeEntitlements> {
  const query = companyID ? `?companyID=${encodeURIComponent(companyID)}` : ""
  const result = await fetchDittoAPI(
    `/api/v5/github/code-entitlements${query}`,
    GitHubCodeEntitlementsSchema,
    { user, cache: "no-store", signal }
  )
  if (result.err) throw result.err
  return result.ok!
}
