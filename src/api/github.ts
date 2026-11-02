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
  ownerAvatarUrl: z.string().optional(),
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
  if (import.meta.env.VITE_SIMULATOR) {
    const { getSimulatorGitHubStatus } =
      await import("@/simulator/simulatorGitHub")
    return getSimulatorGitHubStatus()
  }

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
  if (import.meta.env.VITE_SIMULATOR) {
    const { listSimulatorGitHubRepos } =
      await import("@/simulator/simulatorGitHub")
    return listSimulatorGitHubRepos()
  }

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

const DittoCodeInstallationSchema = z.object({
  installed: z.boolean(),
  installationId: z.number().nullable().optional(),
  accountLogin: z.string().optional().default(""),
})

export type DittoCodeInstallation = z.infer<typeof DittoCodeInstallationSchema>

/**
 * Whether the Ditto Code GitHub App is installed where the connected GitHub
 * account can reach it. Returns `null` when the backend cannot answer — an
 * older backend without the endpoint (404), or no GitHub connection — so the
 * caller can fall back instead of reading "unknown" as "not installed".
 */
export async function getDittoCodeInstallation(
  userId: string
): Promise<DittoCodeInstallation | null> {
  if (import.meta.env.VITE_SIMULATOR) {
    const { getSimulatorDittoCodeInstallation } =
      await import("@/simulator/simulatorGitHub")
    return getSimulatorDittoCodeInstallation()
  }

  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${userId}/github/installation`
  )
  if (res.status === 404 || res.status === 405 || res.status === 409)
    return null
  if (!res.ok) {
    const text = await res.text()
    throw new Error(
      text || `Failed to check the Ditto Code installation: ${res.status}`
    )
  }
  return DittoCodeInstallationSchema.parse(await res.json())
}
