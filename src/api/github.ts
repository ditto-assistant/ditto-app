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

const PersonalPRAuthorSchema = z.object({
  login: z.string(),
  avatarUrl: z.string().optional().default(""),
})

const PersonalPRLabelSchema = z.object({
  name: z.string(),
  color: z.string().optional().default(""),
})

export type PersonalPRAuthor = z.infer<typeof PersonalPRAuthorSchema>
export type PersonalPRLabel = z.infer<typeof PersonalPRLabelSchema>

const PersonalPullRequestSchema = z.object({
  id: z.number(),
  number: z.number(),
  title: z.string(),
  repository: z.string(),
  url: z.string(),
  updatedAt: z.string(),
  state: z.enum(["open", "closed", "merged"]).optional(),
  draft: z.boolean().optional(),
  author: PersonalPRAuthorSchema.nullable().optional(),
  comments: z.number().optional(),
  labels: z.array(PersonalPRLabelSchema).optional(),
  baseRef: z.string().optional(),
  headRef: z.string().optional(),
  headSha: z.string().optional(),
  additions: z.number().optional(),
  deletions: z.number().optional(),
  changedFiles: z.number().optional(),
})

const PersonalPullRequestPageSchema = z.object({
  items: z.array(PersonalPullRequestSchema),
  totalCount: z.number(),
  incomplete: z.boolean(),
  hasMore: z.boolean(),
})

const PersonalPullRequestDetailSchema = z.object({
  number: z.number(),
  repository: z.string(),
  repositoryId: z.number(),
  url: z.string().optional(),
  title: z.string(),
  body: z.string().optional().default(""),
  state: z.enum(["open", "closed"]),
  draft: z.boolean().optional().default(false),
  author: PersonalPRAuthorSchema.nullable().optional(),
  baseSha: z.string(),
  headSha: z.string(),
  baseRef: z.string().optional().default(""),
  headRef: z.string().optional().default(""),
  additions: z.number().optional().default(0),
  deletions: z.number().optional().default(0),
  changedFiles: z.number().optional().default(0),
  commits: z.number().optional().default(0),
  comments: z.number().optional().default(0),
  reviewComments: z.number().optional().default(0),
  labels: z.array(PersonalPRLabelSchema).optional().default([]),
  mergedAt: z.string().nullable().optional(),
  updatedAt: z.string().nullable().optional(),
})

export type PersonalPullRequestDetail = z.infer<
  typeof PersonalPullRequestDetailSchema
>

export type PersonalPullRequest = Omit<
  z.infer<typeof PersonalPullRequestSchema>,
  "id"
> & { id: number | string }
export type PersonalPullRequestKind = "review-requested" | "authored"

export interface PersonalPRConversationDetail {
  threadId: string
  actor: { id: number; login: string }
  pullRequest: PersonalPullRequestDetail
}

export class GitHubPRConversationDeletedError extends Error {
  constructor() {
    super("This conversation was deleted")
    this.name = "GitHubPRConversationDeletedError"
  }
}

export async function listPersonalPullRequests(
  userId: string,
  kind: PersonalPullRequestKind,
  page: number
) {
  const params = new URLSearchParams({ kind, page: String(page) })
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${encodeURIComponent(userId)}/github/pull-requests?${params}`
  )
  if (!res.ok) throw new Error("Couldn't load pull requests")
  return PersonalPullRequestPageSchema.parse(await res.json())
}

export async function listPersonalPRConversations(
  userId: string,
  page: number,
  archived = false
) {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${encodeURIComponent(userId)}/github/pull-request-conversations?page=${page}&status=${archived ? "archived" : "active"}`
  )
  if (!res.ok) throw new Error("Couldn't load pull request conversations")
  const data = z
    .object({
      items: z.array(
        z.object({
          threadId: z.string(),
          repository: z.string(),
          repositoryId: z.number(),
          url: z.string().optional(),
          number: z.number(),
          title: z.string(),
          state: z.enum(["open", "closed"]),
          draft: z.boolean().optional(),
          author: PersonalPRAuthorSchema.nullable().optional(),
          baseRef: z.string().optional(),
          headRef: z.string().optional(),
          headSha: z.string().optional(),
          additions: z.number().optional(),
          deletions: z.number().optional(),
          changedFiles: z.number().optional(),
          labels: z.array(PersonalPRLabelSchema).optional(),
          mergedAt: z.string().nullable(),
          updatedAt: z.string().nullable().optional(),
        })
      ),
      unavailable: z.number(),
      hasMore: z.boolean(),
    })
    .parse(await res.json())
  return {
    items: data.items.map((item) => ({
      id: item.threadId,
      number: item.number,
      title: item.title,
      repository: item.repository,
      url:
        item.url || `https://github.com/${item.repository}/pull/${item.number}`,
      updatedAt: item.updatedAt ?? "",
      state: item.mergedAt ? ("merged" as const) : item.state,
      draft: item.draft,
      author: item.author ?? undefined,
      baseRef: item.baseRef,
      headRef: item.headRef,
      headSha: item.headSha,
      additions: item.additions,
      deletions: item.deletions,
      changedFiles: item.changedFiles,
      labels: item.labels,
    })),
    incomplete: data.unavailable > 0,
    hasMore: data.hasMore,
  }
}

export async function getPersonalPRConversation(
  userId: string,
  threadId: string
): Promise<PersonalPRConversationDetail> {
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${encodeURIComponent(userId)}/github/pull-request-conversations/${encodeURIComponent(threadId)}`
  )
  if (res.status === 410) throw new GitHubPRConversationDeletedError()
  if (!res.ok) throw new Error("Couldn't load pull request details")
  return z
    .object({
      threadId: z.string().min(1),
      actor: z.object({ id: z.number(), login: z.string() }),
      pullRequest: PersonalPullRequestDetailSchema,
    })
    .parse(await res.json())
}

export async function openPersonalPullRequest(
  userId: string,
  pullRequest: PersonalPullRequest,
  startNew = false
) {
  const segments = pullRequest.repository.split("/")
  if (segments.length !== 2 || segments.some((segment) => !segment)) {
    throw new Error("Invalid repository")
  }
  const [owner, repo] = segments.map(encodeURIComponent)
  const res = await fetchWithDittoHeaders(
    `${getAPIBaseURL()}/api/v2/users/${encodeURIComponent(userId)}/github/repos/${owner}/${repo}/pulls/${pullRequest.number}/conversation${startNew ? "/start-new" : ""}`,
    { method: "POST" }
  )
  if (res.status === 410 && !startNew)
    throw new GitHubPRConversationDeletedError()
  if (!res.ok) throw new Error("Couldn't open pull request")
  return z
    .object({
      threadId: z.string().min(1),
      actor: z.object({ id: z.number(), login: z.string() }),
      pullRequest: PersonalPullRequestDetailSchema.optional(),
    })
    .parse(await res.json())
}
