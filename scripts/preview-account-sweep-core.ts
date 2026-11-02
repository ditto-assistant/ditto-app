/**
 * Which Firebase logins the preview-account sweep may delete. Pure: no network,
 * no clock, no environment, so every branch is covered by
 * src/lib/previewAccountSweep.test.ts.
 *
 * A login is only ever a candidate when ALL of these hold:
 *   - its stored email is on the reserved preview domain and matches the
 *     scope pattern exactly (no case folding or trimming: Firebase stores the
 *     email the mint wrote, so anything else is not one of ours);
 *   - its uid is the one the mint derives from that email
 *     (`preview-<scope>-<handle>` for `<scope>-<handle>@...`);
 *   - for `pr<N>`/`be<N>`/`br<N>`: the owning PR was read live from GitHub as
 *     CLOSED or MERGED. OPEN and anything unknown are spared;
 *   - for `local-*`: it was created more than `localMaxAgeDays` ago.
 * Everything else on the domain (`qa-*`, `staging-*`, a uid that does not
 * match) is spared and counted, never selected.
 */

export const PREVIEW_DOMAIN = "preview-test.heyditto.ai"
export const PREVIEW_LOGIN_PATTERN =
  /^((?:pr|be|br)[1-9][0-9]*)-[a-z0-9-]+@preview-test\.heyditto\.ai$/
export const LOCAL_LOGIN_PATTERN =
  /^local-[a-z0-9-]+@preview-test\.heyditto\.ai$/
export const LOCAL_MAX_AGE_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000

export type PRState = "OPEN" | "CLOSED" | "MERGED" | "UNKNOWN"

export interface SweepUser {
  uid: string
  email?: string
  /** Creation time in epoch milliseconds, when Firebase reported one. */
  createdAt?: number
}

export type SpareReason =
  | "open"
  | "unknown-state"
  | "uid-mismatch"
  | "local-recent"
  | "local-no-created-at"
  | "unscoped"
  | "other-scope"

export type Verdict =
  | { kind: "non-preview" }
  | {
      kind: "delete"
      scope: string
      reason: "closed" | "merged" | "local-expired"
    }
  | { kind: "spare"; scope?: string; reason: SpareReason }

const SCOPE_REPOS = {
  pr: "ditto-assistant/ditto-app",
  be: "ditto-assistant/backend",
  br: "ditto-assistant/backroom",
} as const

/** The repository and PR number a `pr<N>`/`be<N>`/`br<N>` scope belongs to. */
export function scopePR(
  scope: string
): { repo: string; number: number } | null {
  const match = /^(pr|be|br)([1-9][0-9]*)$/.exec(scope)
  if (!match) return null
  const number = Number(match[2])
  if (!Number.isSafeInteger(number)) return null
  return { repo: SCOPE_REPOS[match[1] as keyof typeof SCOPE_REPOS], number }
}

/** The `pr<N>`/`be<N>`/`br<N>` scope of a preview login, or null. */
export function previewLoginScope(email: string | undefined): string | null {
  return email ? (PREVIEW_LOGIN_PATTERN.exec(email)?.[1] ?? null) : null
}

function uidMatchesEmail(user: SweepUser): boolean {
  const local = user.email!.slice(0, -("@" + PREVIEW_DOMAIN).length)
  return user.uid === "preview-" + local
}

export interface SweepOptions {
  now: number
  localMaxAgeDays?: number
  /** Restrict the sweep to one `pr<N>`/`be<N>`/`br<N>` scope (no `local-*`). */
  onlyScope?: string
}

export function classifyLogin(
  user: SweepUser,
  states: ReadonlyMap<string, PRState>,
  options: SweepOptions
): Verdict {
  const email = user.email
  if (!email || !email.endsWith("@" + PREVIEW_DOMAIN))
    return { kind: "non-preview" }
  const scope = previewLoginScope(email)
  if (scope) {
    if (options.onlyScope && scope !== options.onlyScope)
      return { kind: "spare", scope, reason: "other-scope" }
    if (!uidMatchesEmail(user))
      return { kind: "spare", scope, reason: "uid-mismatch" }
    const state = states.get(scope) ?? "UNKNOWN"
    if (state === "CLOSED") return { kind: "delete", scope, reason: "closed" }
    if (state === "MERGED") return { kind: "delete", scope, reason: "merged" }
    if (state === "OPEN") return { kind: "spare", scope, reason: "open" }
    return { kind: "spare", scope, reason: "unknown-state" }
  }
  if (LOCAL_LOGIN_PATTERN.test(email)) {
    if (options.onlyScope) return { kind: "spare", reason: "other-scope" }
    if (!uidMatchesEmail(user)) return { kind: "spare", reason: "uid-mismatch" }
    const createdAt = user.createdAt
    if (
      createdAt === undefined ||
      !Number.isFinite(createdAt) ||
      createdAt <= 0
    )
      return { kind: "spare", reason: "local-no-created-at" }
    const maxAge = (options.localMaxAgeDays ?? LOCAL_MAX_AGE_DAYS) * DAY_MS
    if (options.now - createdAt > maxAge)
      return { kind: "delete", scope: "local", reason: "local-expired" }
    return { kind: "spare", reason: "local-recent" }
  }
  return { kind: "spare", reason: "unscoped" }
}

/** The `pr<N>`/`be<N>`/`br<N>` scopes whose PR state the sweep must read. */
export function scopesToResolve(
  users: readonly SweepUser[],
  onlyScope?: string
): string[] {
  const scopes = new Set<string>()
  for (const user of users) {
    const scope = previewLoginScope(user.email)
    if (scope && (!onlyScope || scope === onlyScope)) scopes.add(scope)
  }
  return [...scopes].sort()
}

export interface SweepPlan {
  inspected: number
  preview: number
  selected: SweepUser[]
  /** Selected login count per scope (`local` for expired local logins). */
  selectedByScope: Map<string, number>
  spared: Map<SpareReason, number>
  /** Scopes spared because their PR state could not be read. */
  unknownScopes: string[]
}

export function planSweep(
  users: readonly SweepUser[],
  states: ReadonlyMap<string, PRState>,
  options: SweepOptions
): SweepPlan {
  const plan: SweepPlan = {
    inspected: users.length,
    preview: 0,
    selected: [],
    selectedByScope: new Map(),
    spared: new Map(),
    unknownScopes: [],
  }
  const unknown = new Set<string>()
  for (const user of users) {
    const verdict = classifyLogin(user, states, options)
    if (verdict.kind === "non-preview") continue
    plan.preview++
    if (verdict.kind === "delete") {
      plan.selected.push(user)
      plan.selectedByScope.set(
        verdict.scope,
        (plan.selectedByScope.get(verdict.scope) ?? 0) + 1
      )
    } else {
      plan.spared.set(
        verdict.reason,
        (plan.spared.get(verdict.reason) ?? 0) + 1
      )
      if (verdict.reason === "unknown-state" && verdict.scope)
        unknown.add(verdict.scope)
    }
  }
  plan.unknownScopes = [...unknown].sort()
  return plan
}

/**
 * Every login of one `pr<N>`/`be<N>`/`br<N>` scope, for teardown. The caller
 * has already established that the scope is being torn down, so PR state is
 * not consulted here; the domain, pattern and uid rules still apply.
 */
export function scopeLogins(
  users: readonly SweepUser[],
  scope: string
): SweepUser[] {
  if (!scopePR(scope)) throw new Error("scopeLogins needs a pr/be/br scope")
  return users.filter(
    (user) => previewLoginScope(user.email) === scope && uidMatchesEmail(user)
  )
}

/** A GitHub REST pull-request body, reduced to what decides its state. */
export interface PullRequestLike {
  number?: number
  state?: string
  merged_at?: string | null
  base?: { repo?: { full_name?: string } }
}

/** OPEN/CLOSED/MERGED only for a well-formed answer about exactly this PR. */
export function pullRequestState(
  pr: PullRequestLike | null | undefined,
  repo: string,
  number: number
): PRState {
  if (!pr || pr.number !== number || pr.base?.repo?.full_name !== repo)
    return "UNKNOWN"
  if (pr.state === "open") return "OPEN"
  if (pr.state === "closed") return pr.merged_at ? "MERGED" : "CLOSED"
  return "UNKNOWN"
}
