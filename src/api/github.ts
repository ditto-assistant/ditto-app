import { z } from "zod"
import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"

const GitHubConnectionSchema = z.object({
  id: z.string(),
  githubLogin: z.string(),
  githubUserId: z.number(),
  avatarUrl: z.string().optional().default(""),
  installationId: z.number().nullable().optional(),
  createdAt: z.string(),
})

export type GitHubConnection = z.infer<typeof GitHubConnectionSchema>

const GitHubDittoAccountSchema = z.object({
  username: z.string().optional().default(""),
  current: z.boolean(),
})

export type GitHubDittoAccount = z.infer<typeof GitHubDittoAccountSchema>

const GitHubStatusSchema = z.object({
  connected: z.boolean(),
  reauthorizationRequired: z.boolean().optional().default(false),
  connection: GitHubConnectionSchema.nullable().optional(),
  dittoAccounts: z.array(GitHubDittoAccountSchema).optional().default([]),
})

export type GitHubStatus = z.infer<typeof GitHubStatusSchema>

export class GitHubReauthorizationRequiredError extends Error {
  constructor(message = "GitHub reauthorization required") {
    super(message)
    this.name = "GitHubReauthorizationRequiredError"
  }
}

const GitHubRepoSchema = z.object({
  id: z.number(),
  name: z.string(),
  fullName: z.string(),
  private: z.boolean(),
  description: z.string().optional().default(""),
  htmlUrl: z.string(),
  cloneUrl: z.string(),
  language: z.string().optional().default(""),
  defaultBranch: z.string(),
})

export type GitHubRepo = z.infer<typeof GitHubRepoSchema>

export async function getGitHubAuthURL(
  userId: string,
  redirectUri: string
): Promise<{ url: string; state: string }> {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${userId}/github/auth-url?redirect_uri=${encodeURIComponent(redirectUri)}`
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to get auth URL: ${res.status}`)
  }
  return res.json()
}

export async function exchangeGitHubCode(
  userId: string,
  code: string,
  state: string,
  redirectUri: string
): Promise<GitHubConnection> {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${userId}/github/callback`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, state, redirectUri }),
    }
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to exchange code: ${res.status}`)
  }
  const data = await res.json()
  return GitHubConnectionSchema.parse(data)
}

export async function getGitHubStatus(userId: string): Promise<GitHubStatus> {
  // No simulator short-circuit: `fetchWithDittoHeaders` is aliased to the
  // simulator mock in simulator builds, and that mock serves a connected
  // account, so Settings → Apps exercises the connected branch there instead of
  // hard-coding "never connected" and leaving that whole panel unreachable.
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${userId}/github/status`
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to get GitHub status: ${res.status}`)
  }
  const data = await res.json()
  return GitHubStatusSchema.parse(data)
}

export async function disconnectGitHub(userId: string): Promise<void> {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${userId}/github`,
    { method: "DELETE" }
  )
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to disconnect GitHub: ${res.status}`)
  }
}

export async function listGitHubRepos(userId: string): Promise<GitHubRepo[]> {
  // See getGitHubStatus: the simulator serves a small repo list from its mock.
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${userId}/github/repos`
  )
  if (!res.ok) {
    const text = await res.text()
    if (res.status === 409) {
      throw new GitHubReauthorizationRequiredError(text || undefined)
    }
    throw new Error(text || `Failed to list repos: ${res.status}`)
  }
  const data = await res.json()
  return z.array(GitHubRepoSchema).parse(data.repos ?? data)
}
