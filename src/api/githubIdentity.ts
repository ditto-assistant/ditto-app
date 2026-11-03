import type { User } from "firebase/auth"
import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

export const GitHubIdentitySchema = z.object({
  linked: z.boolean(),
  githubUserID: z.string().optional(),
  canUnlink: z.boolean(),
})
export type GitHubIdentity = z.infer<typeof GitHubIdentitySchema>

export async function getGitHubIdentity(
  user: User,
  signal?: AbortSignal
): Promise<GitHubIdentity> {
  const result = await fetchDittoAPI(
    "/api/v5/auth/github/status",
    GitHubIdentitySchema,
    { user, cache: "no-store", signal }
  )
  if (result.err) throw result.err
  return result.ok!
}
