import type { GitHubRepo, GitHubStatus } from "@/api/github"

let connected = true
// Seeded needing re-auth so the "app needs attention" notification path has a
// GitHub case to render — the source the first version of that feature missed.
let reauthorizationRequired = true
let repos: GitHubRepo[] = []
let repoDelayMs = 0

export function configureSimulatorGitHub(options: {
  connected: boolean
  repos?: GitHubRepo[]
  repoDelayMs?: number
}): void {
  connected = options.connected
  repos = options.repos ?? []
  repoDelayMs = options.repoDelayMs ?? 0
}

/** A completed OAuth round trip (true) or a disconnect (false). */
export function setSimulatorGitHubConnected(next: boolean): void {
  connected = next
  reauthorizationRequired = false
}

export function getSimulatorGitHubStatus(): GitHubStatus {
  return {
    connected,
    reauthorizationRequired,
    connection: connected
      ? {
          id: "sim-github-connection",
          githubLogin: "ditto-assistant",
          githubUserId: 1,
          avatarUrl: "",
          installationId: 1,
          createdAt: "2026-01-01T00:00:00.000Z",
        }
      : null,
    dittoAccounts: [],
  }
}

export async function listSimulatorGitHubRepos(): Promise<GitHubRepo[]> {
  if (repoDelayMs > 0) {
    await new Promise((resolve) => window.setTimeout(resolve, repoDelayMs))
  }
  return repos
}
