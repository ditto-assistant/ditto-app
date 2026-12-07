import type {
  DittoCodeInstallation,
  GitHubRepo,
  GitHubStatus,
} from "@/api/github"
import { isEmptyAccountScenario, simulatorScenario } from "./simulatorScenario"

let connected = true
// Seeded needing re-auth so the "app needs attention" notification path has a
// GitHub case to render — the source the first version of that feature missed.
// Not in workflow-questions, the demo video account, whose bell stays quiet.
let reauthorizationRequired = simulatorScenario() !== "workflow-questions"
// Whether the Ditto Code GitHub App is installed. `null` = the simulated
// backend predates the installation endpoint (Code mode reads "unverified").
let installed: boolean | null = true
let repos: GitHubRepo[] = []
let repoDelayMs = 0

/** Repositories a developer account would plausibly have, for Code mode. */
export const SIMULATOR_CODE_REPOS: GitHubRepo[] = [
  {
    id: 101,
    name: "ditto-app",
    fullName: "omniaura/ditto-app",
    private: false,
    description: "The Ditto web and mobile app.",
    htmlUrl: "https://github.com/omniaura/ditto-app",
    cloneUrl: "https://github.com/omniaura/ditto-app.git",
    language: "TypeScript",
    defaultBranch: "v2",
  },
  {
    id: 102,
    name: "backend",
    fullName: "omniaura/backend",
    private: true,
    description: "Ditto's Go backend.",
    htmlUrl: "https://github.com/omniaura/backend",
    cloneUrl: "https://github.com/omniaura/backend.git",
    language: "Go",
    defaultBranch: "main",
  },
  {
    id: 103,
    name: "infra",
    fullName: "omniaura/infra",
    private: true,
    description: "Terraform and Ansible for Ditto hosts.",
    htmlUrl: "https://github.com/omniaura/infra",
    cloneUrl: "https://github.com/omniaura/infra.git",
    language: "HCL",
    defaultBranch: "main",
  },
  {
    id: 104,
    name: "brand-kit",
    fullName: "omniaura/brand-kit",
    private: false,
    description: "Palettes, type and the DITTO wordmark.",
    htmlUrl: "https://github.com/omniaura/brand-kit",
    cloneUrl: "https://github.com/omniaura/brand-kit.git",
    language: "CSS",
    defaultBranch: "main",
  },
  {
    id: 105,
    name: "dotfiles",
    fullName: "mayarivera/dotfiles",
    private: false,
    description: "",
    htmlUrl: "https://github.com/mayarivera/dotfiles",
    cloneUrl: "https://github.com/mayarivera/dotfiles.git",
    language: "Shell",
    defaultBranch: "main",
  },
]

/**
 * `?simGitHub=ready|uninstalled|unverified|disconnected|reauth` picks a GitHub
 * state at boot so Code mode's onboarding gate can be screenshotted without a
 * console call. Without the flag the historical default (connected, needing
 * re-auth, no repos) is kept for the existing harness scenarios.
 */
function applyBootFlag(): void {
  if (typeof window === "undefined") return
  let flag: string | null = null
  try {
    flag = new URLSearchParams(window.location.search).get("simGitHub")
  } catch {
    flag = null
  }
  if (!flag && isEmptyAccountScenario()) flag = "disconnected"
  switch (flag) {
    case "ready":
      configureSimulatorGitHub({
        connected: true,
        installed: true,
        repos: SIMULATOR_CODE_REPOS,
      })
      break
    case "uninstalled":
      configureSimulatorGitHub({
        connected: true,
        installed: false,
        repos: SIMULATOR_CODE_REPOS,
      })
      break
    case "unverified":
      configureSimulatorGitHub({
        connected: true,
        installed: null,
        repos: SIMULATOR_CODE_REPOS,
      })
      break
    case "disconnected":
      configureSimulatorGitHub({
        connected: false,
        reauthorizationRequired: false,
      })
      break
    case "reauth":
      configureSimulatorGitHub({
        connected: true,
        reauthorizationRequired: true,
        repos: SIMULATOR_CODE_REPOS,
      })
      break
  }
}

export function configureSimulatorGitHub(options: {
  connected: boolean
  repos?: GitHubRepo[]
  repoDelayMs?: number
  /** Defaults to false: an explicit configuration is a healthy connection. */
  reauthorizationRequired?: boolean
  /** Defaults to true. `null` simulates a backend without the endpoint. */
  installed?: boolean | null
}): void {
  connected = options.connected
  repos = options.repos ?? []
  repoDelayMs = options.repoDelayMs ?? 0
  if (options.reauthorizationRequired !== undefined) {
    reauthorizationRequired = options.reauthorizationRequired
  } else if (options.installed !== undefined) {
    reauthorizationRequired = false
  }
  if (options.installed !== undefined) installed = options.installed
}

/** A completed OAuth round trip (true) or a disconnect (false). */
export function setSimulatorGitHubConnected(next: boolean): void {
  connected = next
  reauthorizationRequired = false
}

applyBootFlag()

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
          // Mirrors production today: nothing persists the installation id
          // until the installation endpoint records it.
          installationId: installed === true ? 99001 : null,
          createdAt: "2026-01-01T00:00:00.000Z",
        }
      : null,
    dittoAccounts: [],
  }
}

export function getSimulatorDittoCodeInstallation(): DittoCodeInstallation | null {
  if (!connected || installed === null) return null
  return {
    installed,
    installationId: installed ? 99001 : null,
    accountLogin: installed ? "ditto-assistant" : "",
  }
}

export async function listSimulatorGitHubRepos(): Promise<GitHubRepo[]> {
  if (repoDelayMs > 0) {
    await new Promise((resolve) => window.setTimeout(resolve, repoDelayMs))
  }
  return repos
}
