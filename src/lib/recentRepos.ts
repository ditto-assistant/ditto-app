// Recently chosen repositories for agent tasks. Persisted to localStorage so
// the New Agent modal can surface the user's last-used repos as one-click
// buttons across sessions. Independent of the GitHub repo list query — these
// survive even when the list hasn't loaded (or GitHub isn't connected).

export interface RecentRepo {
  fullName: string
  url: string
  private?: boolean
}

const KEY_PREFIX = "ditto:recent-repos"
const MAX = 5

export interface RecentRepoScope {
  uid: string
  accountVersion: number
}

const storageKey = (scope: RecentRepoScope) =>
  `${KEY_PREFIX}:${encodeURIComponent(scope.uid)}:${scope.accountVersion}`

export function getRecentRepos(scope: RecentRepoScope): RecentRepo[] {
  try {
    if (!scope.uid) return []
    const raw = localStorage.getItem(storageKey(scope))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (r): r is RecentRepo =>
        !!r && typeof r.url === "string" && typeof r.fullName === "string"
    )
  } catch {
    return []
  }
}

export function addRecentRepo(
  scope: RecentRepoScope,
  repo: RecentRepo
): RecentRepo[] {
  // De-dupe by url, newest first, capped at MAX.
  if (!scope.uid) return []
  const existing = getRecentRepos(scope).filter((r) => r.url !== repo.url)
  const next = [repo, ...existing].slice(0, MAX)
  try {
    localStorage.setItem(storageKey(scope), JSON.stringify(next))
  } catch {
    // localStorage can throw (quota / privacy mode) — recents are best-effort.
  }
  return next
}

// Pull "owner/repo" out of a github URL (https or ssh, with or without .git).
// Falls back to the raw string so a non-github URL still gets a usable label.
export function deriveRepoFullName(url: string): string {
  const m = url.match(/github\.com[/:]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i)
  return m ? m[1] : url
}
