import { createHash, createHmac } from "node:crypto"
import { readFileSync } from "node:fs"
import {
  ENCRYPTED_AGENT_SCENARIO,
  ENCRYPTED_PREVIEW_FEATURES,
} from "./preview-encrypted-scenario"
import { AI_DATA_CONSENT_VERSION } from "../src/api/aiDataConsentPolicy"
import { ignoredDatabaseMarkerNote } from "./preview-backend"
import { parseServiceSelection } from "./preview-services"

/** Reserved non-deliverable domain; the backend refuses it on production. */
export const PREVIEW_TEST_EMAIL_DOMAIN = "preview-test.heyditto.ai"
export const PREVIEW_ACCOUNTS_MAX = 12
export const PREVIEW_MEMORIES_MAX = 200
export const PLAN_TIERS = ["free", "spark", "strong", "hero", "legend"] as const
export type PlanTier = (typeof PLAN_TIERS)[number]

/**
 * Return the feature flags a minted app-preview account still lacks.
 *
 * The provisioning response proves plan and seed data, but it does not prove
 * that the account can enter the app under test. Keep this parser fail-closed:
 * an absent or malformed feature response is not equivalent to access.
 */
export function missingRequiredFeatures(
  input: unknown,
  required: readonly string[] = ["v2"]
): string[] {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return [...required]
  }
  const features = (input as Record<string, unknown>).features
  if (
    typeof features !== "object" ||
    features === null ||
    Array.isArray(features)
  ) {
    return [...required]
  }
  const flags = features as Record<string, unknown>
  return required.filter((flag) => flags[flag] !== true)
}

/** Backroom previews test their own role gate; app previews must enter V2. */
export function requiredPreviewFeatures(scope: string): readonly string[] {
  return isBackroomPreviewScope(scope) ? [] : ["v2"]
}

/** Most feature flags one roster account may request; the backend enforces the same cap. */
export const PREVIEW_FEATURES_MAX = 20
/** A feature flag key as the backend stores it (`workflow_from_chat`). */
export const FEATURE_KEY_PATTERN = /^[a-z0-9][a-z0-9_.-]{0,63}$/

/**
 * Validate a roster account's `features`: flag keys the preview backend turns
 * on for that account. Whether a key exists is the backend's call (it answers
 * 400 for an unknown one); this only bounds the shape, so the keys are safe to
 * print in the sticky comment.
 */
function parseFeatures(value: unknown, handle: string): string[] | undefined {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value)) {
    fail(handle + ".features must be an array of feature flag keys")
  }
  if (value.length > PREVIEW_FEATURES_MAX) {
    fail(
      handle +
        ".features may list at most " +
        PREVIEW_FEATURES_MAX +
        " feature flags"
    )
  }
  const keys: string[] = []
  for (const raw of value) {
    const key = typeof raw === "string" ? raw.trim() : ""
    if (!FEATURE_KEY_PATTERN.test(key)) {
      fail(
        handle +
          ".features entries must match " +
          FEATURE_KEY_PATTERN.source +
          " (a flag key such as workflow_from_chat)"
      )
    }
    if (!keys.includes(key)) keys.push(key)
  }
  return keys.length ? keys : undefined
}

/**
 * Simulated connected apps a preview backend can attach to an account
 * (backend `pkg/previewsim`, DITTO-2213). Each is an in-process fake with
 * canned data: no real provider, mailbox or message is ever reached.
 */
export const PREVIEW_CONNECTION_KEYS = [
  "gmail",
  "googlecalendar",
  "notion",
  "linear",
  "google",
  "mcp",
] as const
const PREVIEW_CONNECTION_ALIASES: Record<string, string> = {
  calendar: "googlecalendar",
  google_calendar: "googlecalendar",
  "google-calendar": "googlecalendar",
  mcp_server: "mcp",
  "mcp-server": "mcp",
}
export const PREVIEW_CONNECTIONS_MAX = 10

/** Validate and canonicalize a roster account's simulated `connections`. */
function parseConnections(
  value: unknown,
  handle: string
): string[] | undefined {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value)) {
    fail(handle + ".connections must be an array of simulated app keys")
  }
  if (value.length > PREVIEW_CONNECTIONS_MAX) {
    fail(
      handle +
        ".connections may list at most " +
        PREVIEW_CONNECTIONS_MAX +
        " apps"
    )
  }
  const keys: string[] = []
  for (const raw of value) {
    const lowered = typeof raw === "string" ? raw.trim().toLowerCase() : ""
    const key = PREVIEW_CONNECTION_ALIASES[lowered] ?? lowered
    if (!(PREVIEW_CONNECTION_KEYS as readonly string[]).includes(key)) {
      fail(
        handle +
          ".connections entries must be one of " +
          PREVIEW_CONNECTION_KEYS.join(", ")
      )
    }
    if (!keys.includes(key)) keys.push(key)
  }
  return keys.length ? keys : undefined
}

const CONNECTIONS_NOT_CONNECTED =
  "simulated apps not connected by the backend: "

/** Error text for simulated apps the backend did not echo back. */
export function connectionsNotConnectedMessage(
  keys: readonly string[]
): string {
  return CONNECTIONS_NOT_CONNECTED + keys.join(", ")
}

const FEATURES_NOT_GRANTED = "feature flags not granted by the backend: "
const FEATURES_UNKNOWN = "unknown feature flag key(s): "

/**
 * The requested flags the provisioning response did not echo back. A backend
 * branch that predates `features` ignores the field and echoes nothing, so a
 * non-empty result means the account was minted without the flags.
 */
export function missingGrantedFeatures(
  requested: readonly string[] | undefined,
  echoed: unknown
): string[] {
  const granted = Array.isArray(echoed)
    ? echoed.filter((key): key is string => typeof key === "string")
    : []
  return (requested ?? []).filter((key) => !granted.includes(key))
}

/** Error text for flags the backend did not grant; rendered by publicProvisionFailure. */
export function featuresNotGrantedMessage(keys: readonly string[]): string {
  return FEATURES_NOT_GRANTED + keys.join(", ")
}

/** Error text for flags the backend does not know; rendered by publicProvisionFailure. */
export function unknownFeaturesMessage(keys: readonly string[]): string {
  return FEATURES_UNKNOWN + keys.join(", ")
}

/**
 * The roster's own keys that a `preview_unknown_feature` rejection names, or
 * null when the response is some other failure. Only keys the roster sent are
 * returned, so nothing from a backend response body can reach the PR comment.
 */
export function unknownFeaturesFromRejection(
  status: number,
  body: string,
  requested: readonly string[] | undefined
): string[] | null {
  if (status !== 400 || !requested?.length) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return null
  }
  if (typeof parsed !== "object" || parsed === null) return null
  const rec = parsed as Record<string, unknown>
  if (rec.code !== "preview_unknown_feature") return null
  const params = rec.params
  const named =
    typeof params === "object" && params !== null
      ? (params as Record<string, unknown>).unknown
      : undefined
  const unknown = Array.isArray(named)
    ? requested.filter((key) => named.includes(key))
    : []
  // The code alone is authoritative; without a usable list, name them all.
  return unknown.length ? unknown : [...requested]
}

function sameFeatures(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined
): boolean {
  const left = [...(a ?? [])].sort()
  const right = [...(b ?? [])].sort()
  return (
    left.length === right.length && left.every((key, i) => key === right[i])
  )
}

export interface MemoriesSpec {
  seed: number
  count: number
}

export const BACKROOM_ROLES = ["viewer", "admin"] as const
export type BackroomRole = (typeof BACKROOM_ROLES)[number]

/** Company (organization) membership roles the preview backend can seed. */
export const ORG_ROLES = ["owner", "admin", "member"] as const
export type OrgRole = (typeof ORG_ROLES)[number]
/** Company handle: lowercase, digits and dashes, 2-63 chars, like the backend's slugs. */
export const ORG_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/

/**
 * The organization every account of one preview scope joins by default, so
 * `hero` (owner) and `friend` (member) of the same PR share an org while two
 * PRs sharing a lane never collide.
 */
export function defaultOrgSlug(scope: string): string {
  return scope + "-org"
}

export interface AccountSpec {
  scenario?: typeof ENCRYPTED_AGENT_SCENARIO
  fixtureState?: "ready" | "fresh"
  handle: string
  planTier: PlanTier
  balanceTokens?: number
  memories?: MemoriesSpec
  firstName?: string
  lastName?: string
  /**
   * Active @omniaura company membership the preview backend grants the account
   * (viewer = read-only Backroom, admin = write). Only honoured on ephemeral
   * previews; production never provisions these accounts at all.
   */
  backroomRole?: BackroomRole
  /**
   * Company membership the preview backend seeds for the account: `owner`
   * creates (or joins) the org as its owner, `admin`/`member` join it. Only
   * honoured on ephemeral previews.
   */
  orgRole?: OrgRole
  /** Org handle to create or join; defaults to `defaultOrgSlug(scope)` when minted. */
  orgSlug?: string
  /**
   * Feature flag keys the preview backend turns on for the account (a user
   * override), so a flagged feature can be tested on the preview. A flag with
   * a prerequisite only takes effect when the prerequisite is listed too.
   */
  features?: string[]
  /**
   * Simulated connected apps (PREVIEW_CONNECTION_KEYS) the preview backend
   * attaches to the account, backed by canned-data fakes.
   */
  connections?: string[]
}

export interface Roster {
  accounts: AccountSpec[]
}

export interface DerivedAccount extends AccountSpec {
  uid: string
  email: string
  displayName: string
  password: string
}

const HANDLE_PATTERN = /^[a-z0-9][a-z0-9-]{0,30}$/

function fail(message: string): never {
  throw new Error("preview-accounts: " + message)
}

function asRecord(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail(what + " must be an object")
  }
  return value as Record<string, unknown>
}

function optionalString(value: unknown, what: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "string" || value.length > 60) {
    fail(what + " must be a string of at most 60 characters")
  }
  return value
}

function parseMemories(
  value: unknown,
  handle: string
): MemoriesSpec | undefined {
  if (value === undefined || value === false || value === null) return undefined
  if (value === true) return { seed: hashSeed(handle), count: 24 }
  const rec = asRecord(value, handle + ".memories")
  const seed = rec.seed === undefined ? hashSeed(handle) : rec.seed
  const count = rec.count === undefined ? 24 : rec.count
  if (!Number.isSafeInteger(seed))
    fail(handle + ".memories.seed must be an integer")
  if (
    !Number.isInteger(count) ||
    (count as number) < 1 ||
    (count as number) > PREVIEW_MEMORIES_MAX
  ) {
    fail(
      handle + ".memories.count must be between 1 and " + PREVIEW_MEMORIES_MAX
    )
  }
  return { seed: seed as number, count: count as number }
}

/** Small deterministic hash so `memories: true` still yields a stable persona. */
export function hashSeed(text: string): number {
  let h = 2166136261
  for (const ch of text) {
    h ^= ch.codePointAt(0) ?? 0
    h = Math.imul(h, 16777619) >>> 0
  }
  return h
}

/** Validate an untrusted roster document (repo file or PR body). */
export function parseRoster(input: unknown): Roster {
  const doc = asRecord(input, "roster")
  if (!Array.isArray(doc.accounts)) fail("roster.accounts must be an array")
  if (doc.accounts.length > PREVIEW_ACCOUNTS_MAX) {
    fail("roster may define at most " + PREVIEW_ACCOUNTS_MAX + " accounts")
  }
  const seen = new Set<string>()
  const accounts = doc.accounts.map((raw, index) => {
    const rec = asRecord(raw, "accounts[" + index + "]")
    const handle = rec.handle
    if (typeof handle !== "string" || !HANDLE_PATTERN.test(handle)) {
      fail("accounts[" + index + "].handle must match " + HANDLE_PATTERN.source)
    }
    if (seen.has(handle)) fail("duplicate handle " + handle)
    seen.add(handle)
    const tierRaw = rec.planTier ?? "free"
    const planTier =
      typeof tierRaw === "string" ? tierRaw.toLowerCase() : tierRaw
    if (!PLAN_TIERS.includes(planTier as PlanTier)) {
      fail(handle + ".planTier must be one of " + PLAN_TIERS.join(", "))
    }
    const spec: AccountSpec = { handle, planTier: planTier as PlanTier }
    if (rec.scenario !== undefined) {
      if (rec.scenario !== ENCRYPTED_AGENT_SCENARIO || handle !== "encrypted")
        fail(
          handle +
            ".scenario must be encrypted-agents-v1 on the encrypted persona"
        )
      spec.scenario = ENCRYPTED_AGENT_SCENARIO
    }
    if (
      rec.fixtureState !== undefined &&
      rec.fixtureState !== "ready" &&
      rec.fixtureState !== "fresh"
    ) {
      fail(handle + ".fixtureState must be ready or fresh")
    }
    if (rec.fixtureState !== undefined)
      spec.fixtureState = rec.fixtureState as "ready" | "fresh"
    if (rec.balanceTokens !== undefined) {
      if (
        !Number.isSafeInteger(rec.balanceTokens) ||
        (rec.balanceTokens as number) < 0
      ) {
        fail(handle + ".balanceTokens must be a non-negative integer")
      }
      spec.balanceTokens = rec.balanceTokens as number
    }
    const memories = parseMemories(rec.memories, handle)
    if (memories) spec.memories = memories
    const firstName = optionalString(rec.firstName, handle + ".firstName")
    const lastName = optionalString(rec.lastName, handle + ".lastName")
    if (firstName !== undefined) spec.firstName = firstName
    if (lastName !== undefined) spec.lastName = lastName
    if (rec.backroomRole !== undefined) {
      const role =
        typeof rec.backroomRole === "string"
          ? rec.backroomRole.toLowerCase()
          : rec.backroomRole
      if (!BACKROOM_ROLES.includes(role as BackroomRole)) {
        fail(
          handle + ".backroomRole must be one of " + BACKROOM_ROLES.join(", ")
        )
      }
      spec.backroomRole = role as BackroomRole
    }
    if (rec.orgRole !== undefined) {
      const role =
        typeof rec.orgRole === "string"
          ? rec.orgRole.toLowerCase()
          : rec.orgRole
      if (!ORG_ROLES.includes(role as OrgRole)) {
        fail(handle + ".orgRole must be one of " + ORG_ROLES.join(", "))
      }
      spec.orgRole = role as OrgRole
    }
    if (rec.orgSlug !== undefined) {
      const slug =
        typeof rec.orgSlug === "string" ? rec.orgSlug.trim().toLowerCase() : ""
      if (!ORG_SLUG_PATTERN.test(slug)) {
        fail(handle + ".orgSlug must match " + ORG_SLUG_PATTERN.source)
      }
      spec.orgSlug = slug
    }
    const features = parseFeatures(rec.features, handle)
    if (features) spec.features = features
    const connections = parseConnections(rec.connections, handle)
    if (connections) spec.connections = connections
    if (spec.scenario) {
      if (spec.fixtureState === "fresh")
        fail("encrypted scenario requires a ready fixture")
      spec.features = [
        ...new Set([...(spec.features ?? []), ...ENCRYPTED_PREVIEW_FEATURES]),
      ]
    }
    return spec
  })
  return { accounts }
}

// Anchored to a line start so prose that merely mentions the syntax (for
// example inside backticks in a PR description) is never mistaken for a block.
const BODY_BLOCK = /^[ \t]*<!--\s*preview-accounts\s*:?\s*([\s\S]*?)-->/im
const CODE_SPANS = /```[\s\S]*?```|`[^`\n]*`/g

/**
 * A PR body may replace the default roster with
 * `<!-- preview-accounts {"accounts":[...]} -->` or disable minting with
 * `<!-- preview-accounts none -->`. Returns null when the body has no block.
 */
export function rosterFromPRBody(
  body: string | undefined | null
): Roster | null {
  if (!body) return null
  const match = BODY_BLOCK.exec(body.replace(CODE_SPANS, ""))
  if (!match) return null
  const payload = match[1].trim()
  if (/^(none|off|disabled?)$/i.test(payload)) return { accounts: [] }
  let parsed: unknown
  try {
    parsed = JSON.parse(payload)
  } catch (error) {
    fail("PR body preview-accounts block is not valid JSON: " + String(error))
  }
  return parseRoster(parsed)
}

/**
 * A one-line account of the override a request carries, for the preflight
 * that runs before a lane is provisioned (DITTO-1535). Throws, like
 * `rosterFromPRBody`, when the block is malformed, so a bad override fails the
 * preview before any lane, account or embedding work exists instead of
 * surfacing after the deploy.
 */
export function describeRosterOverride(
  body: string | undefined | null
): string {
  const roster = rosterFromPRBody(body)
  if (!roster) return "no override; the lane's served roster applies"
  if (roster.accounts.length === 0)
    return "override disables minting (preview-accounts none)"
  return (
    "override with " +
    roster.accounts.length +
    " account(s): " +
    roster.accounts
      .map((account) => {
        const extras: string[] = [account.planTier]
        if (account.memories) extras.push(account.memories.count + " memories")
        if (account.features?.length)
          extras.push("features " + account.features.join("+"))
        if (account.connections?.length)
          extras.push("apps " + account.connections.join("+"))
        return account.handle + " (" + extras.join(", ") + ")"
      })
      .join(", ")
  )
}

export function resolveRoster(
  defaultRoster: unknown,
  prBody: string | undefined | null
): Roster {
  return rosterFromPRBody(prBody) ?? parseRoster(defaultRoster)
}

/** Where the roster that was minted came from, for the sticky comment. */
export type RosterSource = "backroom" | "repo" | "pr-body"

/** Preview-mode backends serve the roster staff maintain in Backroom here. */
export const ROSTER_PATH = "/api/v2/preview-test-accounts/roster"

/**
 * The roster served by the preview backend is edited in Backroom and may spell
 * seeded memories as an array of strings rather than the `{seed, count}` spec
 * the provisioning endpoint takes; keep the count so the persona is the same
 * size, and derive the seed from the handle as `memories: true` does. Anything
 * else is validated exactly like the repo file.
 */
export function normalizeServerRoster(input: unknown): Roster {
  const doc = asRecord(input, "server roster")
  if (!Array.isArray(doc.accounts))
    fail("server roster.accounts must be an array")
  const accounts = doc.accounts
    .filter((raw) => {
      if (typeof raw !== "object" || raw === null || Array.isArray(raw))
        return true
      return (raw as Record<string, unknown>).enabled !== false
    })
    .map((raw) => {
      if (typeof raw !== "object" || raw === null || Array.isArray(raw))
        return raw
      const rec = { ...(raw as Record<string, unknown>) }
      // The backend encodes the tier as an integer 0..4 (0 free … 4 legend).
      if (typeof rec.planTier === "number") {
        rec.planTier =
          Number.isInteger(rec.planTier) &&
          rec.planTier >= 0 &&
          rec.planTier < PLAN_TIERS.length
            ? PLAN_TIERS[rec.planTier]
            : `tier-${String(rec.planTier)}`
      }
      // null balance means "use the tier's default".
      if (rec.balanceTokens === null) delete rec.balanceTokens
      if (Array.isArray(rec.memories)) {
        const texts = rec.memories.filter(
          (m): m is string => typeof m === "string" && m.trim().length > 0
        )
        rec.memories = texts.length
          ? { count: Math.min(texts.length, PREVIEW_MEMORIES_MAX) }
          : undefined
      } else if (rec.memories === null) {
        delete rec.memories
      }
      // `{seed, count}` objects pass straight through to parseRoster, which
      // honors the explicit seed exactly like the repo roster.
      return rec
    })
  return parseRoster({ accounts })
}

/**
 * Fetch the Backroom-managed roster from the preview backend. Only preview-mode
 * runtimes serve it; a 404 (older backend, or a lane not in preview mode), any
 * other non-2xx status, a network error or a malformed body all return null so
 * the caller falls back to the checked-in file.
 */
/** Minimal fetch shape so tests can inject a stub without matching `typeof fetch`. */
export type RosterFetch = (
  input: string,
  init?: RequestInit
) => Promise<Response>

export async function fetchServerRoster(
  apiURL: string,
  fetchImpl: RosterFetch = (input: string, init?: RequestInit) =>
    fetch(input, init)
): Promise<Roster | null> {
  try {
    const response = await fetchImpl(apiURL.replace(/\/+$/, "") + ROSTER_PATH, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) return null
    return normalizeServerRoster(await response.json())
  } catch {
    return null
  }
}

export interface RosterLookup {
  scope: string
  /**
   * Preview backend to ask for the Backroom-managed roster. An empty string
   * skips it, for a scope whose lane is not (or no longer) reachable.
   */
  apiURL: string
  prBody?: string | null
  /** The checked-in roster for the scope, read only if it is needed. */
  defaultRoster: () => unknown
  /**
   * The Backroom staff roster (`preview-test-accounts.backroom.json`), given
   * only when an app (`pr<N>`) lane links a Backroom build: its staff entries
   * are added to whichever roster the lane resolved. See
   * `withBackroomStaffAccounts`.
   */
  backroomStaffRoster?: () => unknown
  fetchImpl?: RosterFetch
}

/**
 * Roster precedence: a PR-body override wins; otherwise the roster the preview
 * backend serves (maintained in Backroom); otherwise the checked-in file.
 * Backroom-only (`br-N`) previews skip the served roster: it describes app QA
 * personas, while a Backroom lane exists to sign staff in, so it takes the
 * checked-in staff roster unless the PR body overrides it.
 *
 * An app (`pr<N>`) lane that also links a Backroom build
 * (`[backroom:<branch>]`) gets the staff accounts on top of whichever roster
 * won, so someone can pass Backroom's staff gate at `pr-N-backroom`.
 *
 * Both minting and cleanup resolve the roster through here, so teardown looks
 * for the accounts minting actually created.
 */
export async function loadRoster(
  lookup: RosterLookup
): Promise<{ roster: Roster; source: RosterSource }> {
  const staffRoster =
    lookup.backroomStaffRoster && isAppPreviewScope(lookup.scope)
      ? parseRoster(lookup.backroomStaffRoster())
      : undefined
  const resolved = await loadBaseRoster(lookup, staffRoster)
  // Keep explicit overrides/disabled rosters intact. Default isolated app lanes
  // gain a real encrypted persona alongside the existing plaintext controls.
  if (
    isAppPreviewScope(lookup.scope) &&
    lookup.apiURL === `https://pr-${lookup.scope.slice(2)}-api.heyditto.ai` &&
    resolved.source !== "pr-body" &&
    resolved.roster.accounts.length &&
    resolved.roster.accounts.length <
      PREVIEW_ACCOUNTS_MAX -
        missingBackroomStaffCount(resolved.roster, staffRoster) &&
    !resolved.roster.accounts.some((account) => account.handle === "encrypted")
  ) {
    resolved.roster.accounts.push({
      handle: "encrypted",
      planTier: "hero",
      balanceTokens: 50_000_000_000,
      memories: { seed: 404, count: 6 },
      scenario: ENCRYPTED_AGENT_SCENARIO,
      features: [...ENCRYPTED_PREVIEW_FEATURES],
    })
  }
  if (!staffRoster) return resolved
  return {
    roster: withBackroomStaffAccounts(resolved.roster, staffRoster),
    source: resolved.source,
  }
}

async function loadBaseRoster(
  lookup: RosterLookup,
  staffRoster?: Roster
): Promise<{ roster: Roster; source: RosterSource }> {
  const override = rosterFromPRBody(lookup.prBody)
  if (override) return { roster: override, source: "pr-body" }
  if (lookup.apiURL && !isBackroomPreviewScope(lookup.scope)) {
    const served = await fetchServerRoster(lookup.apiURL, lookup.fetchImpl)
    if (served) {
      // Staff's routine personas remain intact; reserve an explicit fresh
      // onboarding fixture when the maintained roster has room for one. Staff
      // accounts for a linked Backroom take precedence over that fixture.
      const reserved = missingBackroomStaffCount(served, staffRoster)
      if (
        served.accounts.length &&
        served.accounts.length < PREVIEW_ACCOUNTS_MAX - reserved &&
        !served.accounts.some((account) => account.fixtureState === "fresh") &&
        !served.accounts.some(
          (account) => account.handle === "onboarding-fresh"
        )
      ) {
        served.accounts.push({
          handle: "onboarding-fresh",
          planTier: "free",
          fixtureState: "fresh",
        })
      }
      return { roster: served, source: "backroom" }
    }
  }
  return { roster: parseRoster(lookup.defaultRoster()), source: "repo" }
}

/** Handles an app lane borrows from the Backroom staff roster. */
const BACKROOM_STAFF_HANDLES = ["staff-admin", "staff-viewer"] as const

function missingBackroomStaffCount(
  roster: Roster,
  staffRoster?: Roster
): number {
  if (!staffRoster) return 0
  return BACKROOM_STAFF_HANDLES.filter(
    (handle) =>
      !roster.accounts.some((account) => account.handle === handle) &&
      staffRoster.accounts.some((account) => account.handle === handle)
  ).length
}

/**
 * Add the Backroom staff accounts (`staff-admin`, `staff-viewer`) to an app
 * lane's roster. A handle the roster already defines keeps its own entry, an
 * empty roster (`<!-- preview-accounts none -->`, or a served roster with no
 * accounts) stays empty because it means "mint nothing", and the
 * `PREVIEW_ACCOUNTS_MAX` cap still holds: a staff account that does not fit is
 * left out rather than failing the mint.
 */
export function withBackroomStaffAccounts(
  roster: Roster,
  staffRoster: Roster
): Roster {
  if (roster.accounts.length === 0) return roster
  const accounts = [...roster.accounts]
  const handles = new Set(accounts.map((account) => account.handle))
  for (const handle of BACKROOM_STAFF_HANDLES) {
    if (handles.has(handle) || accounts.length >= PREVIEW_ACCOUNTS_MAX) continue
    const staff = staffRoster.accounts.find(
      (account) => account.handle === handle
    )
    if (!staff) continue
    accounts.push({ ...staff })
    handles.add(handle)
  }
  return { accounts }
}

/** What the mint step knows about the services linked into an app lane. */
export interface BackroomLinkEvidence {
  /**
   * The parsed `PREVIEW_SERVICES_FILE` that `resolve-preview-services.ts`
   * wrote (`{"<service>": {"url", "sha"}}`), or null when a path was given but
   * nothing was written there: the resolve step only runs for branch lanes,
   * and nothing else links Backroom. Leave it undefined when no path was given.
   */
  services?: unknown
  /** PR title, consulted only when no services file path was given at all. */
  prTitle?: string
}

/**
 * Whether an app (`pr<N>`) lane links a Backroom build. The resolved services
 * file is authoritative; the `[backroom:<ref>]` title marker is a fallback for
 * runs that have no services file path (a manual seed). Any other scope —
 * including `br<N>`, which always takes the staff roster — answers false.
 */
export function appLaneLinksBackroom(
  scope: string,
  evidence: BackroomLinkEvidence
): boolean {
  if (!isAppPreviewScope(scope)) return false
  if (evidence.services !== undefined) {
    const services = evidence.services
    if (typeof services !== "object" || services === null) return false
    const backroom = (services as Record<string, unknown>).backroom
    return (
      typeof backroom === "object" &&
      backroom !== null &&
      typeof (backroom as { url?: unknown }).url === "string"
    )
  }
  if (!evidence.prTitle) return false
  try {
    return parseServiceSelection(evidence.prTitle).backroom !== undefined
  } catch {
    return false
  }
}

export interface RosterCleanup {
  uids: string[]
  source?: RosterSource
  /** Why the roster could not be resolved, when it could not. */
  error?: string
}

/**
 * The uids a mint for this scope would have created, for teardown to delete.
 * A roster that cannot be resolved at all — an unparseable PR-body block, a
 * broken roster file — is reported rather than thrown, because the caller also
 * knows the uids the sticky comment recorded and deleting those still beats
 * leaving every account behind.
 */
export async function rosterCleanupUIDs(
  lookup: RosterLookup,
  secret: string
): Promise<RosterCleanup> {
  try {
    const { roster, source } = await loadRoster(lookup)
    const uids = new Set(
      deriveAccounts(roster, lookup.scope, secret).map((account) => account.uid)
    )
    // Teardown cannot tell whether minting linked Backroom, and that changes
    // the roster (staff accounts, and the onboarding fixture they displace),
    // so sweep the roster resolved both ways.
    if (lookup.backroomStaffRoster) {
      const unlinked = await loadRoster({
        ...lookup,
        backroomStaffRoster: undefined,
      })
      for (const account of deriveAccounts(
        unlinked.roster,
        lookup.scope,
        secret
      ))
        uids.add(account.uid)
    }
    return { uids: [...uids], source }
  } catch (error) {
    return {
      uids: [],
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

const SCOPE_PATTERN = /^[a-z0-9][a-z0-9-]{0,40}$/

/**
 * A scope namespaces one set of accounts: `pr2559` for a PR preview,
 * `local-<user>` for a developer's local backend. It appears in every uid and
 * email so cleanup can be prefix-scoped and scopes never collide.
 */
export function accountScope(raw: string): string {
  const scope = raw.trim().toLowerCase()
  if (!SCOPE_PATTERN.test(scope))
    fail("account scope must match " + SCOPE_PATTERN.source)
  return scope
}

export function prScope(pr: number): string {
  if (!Number.isSafeInteger(pr) || pr <= 0) fail("invalid PR number")
  return "pr" + pr
}

/** An app PR preview's scope, `pr<N>`. */
export function isAppPreviewScope(scope: string): boolean {
  return /^pr\d+$/.test(scope)
}

/**
 * Backend-only previews (`be-N` lanes for backend PR N) get their own scope so
 * a backend PR and a frontend PR with the same number never share logins, and
 * so the derived password differs between the two.
 */
export function backendPreviewScope(pr: number): string {
  if (!Number.isSafeInteger(pr) || pr <= 0) fail("invalid PR number")
  return "be" + pr
}

export function isBackendPreviewScope(scope: string): boolean {
  return /^be\d+$/.test(scope)
}

/**
 * Backroom-only previews (`br-N` lanes for Backroom PR N) likewise get their
 * own scope, so a Backroom PR never shares logins or a password with a frontend
 * or backend PR of the same number.
 */
export function backroomPreviewScope(pr: number): string {
  if (!Number.isSafeInteger(pr) || pr <= 0) fail("invalid PR number")
  return "br" + pr
}

export function isBackroomPreviewScope(scope: string): boolean {
  return /^br\d+$/.test(scope)
}

export function previewTestUID(scope: string, handle: string): string {
  return "preview-" + scope + "-" + handle
}

export function previewTestEmail(scope: string, handle: string): string {
  return scope + "-" + handle + "@" + PREVIEW_TEST_EMAIL_DOMAIN
}

/**
 * One password per scope, derived from a repository secret so it is stable
 * across reruns, differs between PRs, and is never stored. 20 base64url
 * characters with a fixed prefix satisfies Firebase's password policy. PR
 * scopes keep the original "pr-<N>" derivation so existing previews still match.
 */
export function derivePassword(secret: string, scope: string): string {
  if (!secret || secret.length < 16)
    fail("PREVIEW_TEST_ACCOUNT_SECRET must be at least 16 characters")
  const material = /^pr\d+$/.test(scope) ? "pr-" + scope.slice(2) : scope
  const digest = createHmac("sha256", secret)
    .update("preview-test-accounts:" + material)
    .digest("base64url")
  return "Pv-" + digest.slice(0, 20)
}

/**
 * The password a preview smoke test signs in with. CI never hands PR-head
 * code the secret that derives every preview's password: a trusted step
 * (scripts/ci/write-preview-qa-password.ts, run from the default branch)
 * writes only this preview's password to QA_PASSWORD_FILE. QA_PASSWORD covers
 * a manual run; PREVIEW_TEST_ACCOUNT_SECRET remains a local fallback.
 */
export function previewQAPassword(
  scope: string,
  env: Record<string, string | undefined> = process.env
): string {
  if (env.QA_PASSWORD?.trim()) return env.QA_PASSWORD.trim()
  if (env.QA_PASSWORD_FILE)
    return readFileSync(env.QA_PASSWORD_FILE, "utf8").trim()
  if (env.PREVIEW_TEST_ACCOUNT_SECRET)
    return derivePassword(env.PREVIEW_TEST_ACCOUNT_SECRET, scope)
  return ""
}

function titleCase(handle: string): string {
  return handle
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}

export function deriveAccounts(
  roster: Roster,
  rawScope: string,
  secret: string
): DerivedAccount[] {
  const scope = accountScope(rawScope)
  const password = derivePassword(secret, scope)
  const defaultLastName = /^pr\d+$/.test(scope)
    ? "Preview " + scope.slice(2)
    : isBackendPreviewScope(scope)
      ? "Backend " + scope.slice(2)
      : isBackroomPreviewScope(scope)
        ? "Backroom " + scope.slice(2)
        : titleCase(scope)
  return roster.accounts.map((spec) => {
    const firstName = spec.firstName ?? titleCase(spec.handle)
    const lastName = spec.lastName ?? defaultLastName
    return {
      ...spec,
      firstName,
      lastName,
      uid: previewTestUID(scope, spec.handle),
      email: previewTestEmail(scope, spec.handle),
      displayName: firstName + " " + lastName,
      password,
    }
  })
}

/**
 * The accounts an automated check may sign in as. Signing in accepts the Terms
 * for a `fresh` account, and the PR comment has already promised people that
 * account for first-run testing (DITTO-2942).
 */
export function routineAccounts<T extends Pick<AccountSpec, "fixtureState">>(
  accounts: readonly T[]
): T[] {
  return accounts.filter((account) => account.fixtureState !== "fresh")
}

/**
 * The body of `POST /api/v2/users/{uid}/preview-test-account` for one account.
 * `memories` is present only when the roster asks for them: the backend embeds
 * every new seeded pair, so an account without it costs no embedding work.
 */
export function provisionRequestBody(
  account: DerivedAccount,
  scope: string
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    fixtureState: account.fixtureState ?? "ready",
    aiConsentVersion: AI_DATA_CONSENT_VERSION,
    scope,
    planTier: account.planTier,
    firstName: account.firstName,
    lastName: account.lastName,
  }
  if (account.balanceTokens !== undefined)
    body.balanceTokens = account.balanceTokens
  if (account.memories && !account.scenario) body.memories = account.memories
  if (account.backroomRole) body.backroomRole = account.backroomRole
  if (account.orgRole) {
    body.orgRole = account.orgRole
    // Every account of one scope joins the same default org unless the roster
    // names one, so owner and members of a PR land in one organization.
    body.orgSlug = account.orgSlug ?? defaultOrgSlug(scope)
    if (!account.orgSlug) body.orgName = "Preview QA " + scope
  }
  if (account.features?.length) body.features = account.features
  if (account.connections?.length) body.connections = account.connections
  return body
}

export interface ProvisionOutcome {
  scenario?: typeof ENCRYPTED_AGENT_SCENARIO
  scenarioAgents?: Record<string, string>
  fixtureState?: "ready" | "fresh"
  termsVersion?: string
  aiConsentVersion?: string
  handle: string
  email: string
  uid: string
  planTier: PlanTier
  status: "ready" | "failed" | "unsupported"
  balance?: number
  memoriesUnavailable?: boolean
  memoriesInserted?: number
  memoriesSkipped?: number
  /** Backroom role the preview backend confirmed for this account, if any. */
  backroomRole?: string
  /** Organization role and handle the preview backend confirmed, if any. */
  orgRole?: string
  orgSlug?: string
  /** Feature flags the preview backend confirmed it turned on, if any were requested. */
  features?: string[]
  /** Simulated apps the preview backend confirmed it connected, if any were requested. */
  connections?: string[]
  error?: string
}

/** A prior backend that ignores the fixture must never be advertised as ready. */
export function confirmedPreviewFixture(
  input: unknown,
  expected: "ready" | "fresh"
): boolean {
  if (typeof input !== "object" || input === null) return false
  const result = input as Record<string, unknown>
  return (
    result.fixtureState === expected &&
    result.aiConsentVersion === AI_DATA_CONSENT_VERSION &&
    typeof result.termsVersion === "string" &&
    /^[a-zA-Z0-9_.-]{1,80}$/.test(result.termsVersion)
  )
}

export const COMMENT_MARKER = "<!-- preview-test-accounts -->"

/**
 * ditto-app is a public repository, so the per-preview password is never
 * written to a PR, a job summary or an artifact. Staff read it in Backroom
 * (Preview logins) or through the Backroom MCP tool `get_preview_login`,
 * which derive it from the same secret.
 */
export const BACKROOM_PREVIEW_LOGINS_URL =
  "https://backroom.heyditto.ai/preview-logins"

export function backroomPreviewLoginsLink(scope: string): string {
  return BACKROOM_PREVIEW_LOGINS_URL + "?scope=" + encodeURIComponent(scope)
}
const STATE_PREFIX = "<!-- preview-test-accounts-state "

export function hashAPIURL(apiURL: string): string {
  return createHash("sha256").update(apiURL).digest("hex").slice(0, 16)
}

export type StoredProvisionOutcome = Omit<ProvisionOutcome, "email"> & {
  email?: string
}

export interface CommentState {
  pr: number
  uids: string[]
  scope?: string
  backendBranch?: string
  backendSHA?: string
  apiURL?: string
  apiHash?: string
  outcomes?: StoredProvisionOutcome[]
}

export function encodeCommentState(state: CommentState): string {
  return STATE_PREFIX + JSON.stringify(state) + " -->"
}

function validProvisionOutcome(
  value: unknown
): value is StoredProvisionOutcome {
  if (typeof value !== "object" || value === null) return false
  const outcome = value as StoredProvisionOutcome
  const nonnegativeInteger = (n: unknown) =>
    typeof n === "number" && Number.isSafeInteger(n) && n >= 0
  return (
    typeof outcome.handle === "string" &&
    (outcome.email === undefined || typeof outcome.email === "string") &&
    typeof outcome.uid === "string" &&
    ["free", "spark", "strong", "hero", "legend"].includes(outcome.planTier) &&
    ["ready", "failed", "unsupported"].includes(outcome.status) &&
    (outcome.fixtureState === undefined ||
      ((outcome.fixtureState === "ready" || outcome.fixtureState === "fresh") &&
        confirmedPreviewFixture(outcome, outcome.fixtureState))) &&
    (outcome.balance === undefined || nonnegativeInteger(outcome.balance)) &&
    (outcome.memoriesUnavailable === undefined ||
      typeof outcome.memoriesUnavailable === "boolean") &&
    (outcome.memoriesInserted === undefined ||
      nonnegativeInteger(outcome.memoriesInserted)) &&
    (outcome.memoriesSkipped === undefined ||
      nonnegativeInteger(outcome.memoriesSkipped)) &&
    (outcome.backroomRole === undefined ||
      typeof outcome.backroomRole === "string") &&
    (outcome.orgRole === undefined || typeof outcome.orgRole === "string") &&
    (outcome.orgSlug === undefined || typeof outcome.orgSlug === "string") &&
    (outcome.features === undefined ||
      (Array.isArray(outcome.features) &&
        outcome.features.every((key) => FEATURE_KEY_PATTERN.test(key)))) &&
    (outcome.connections === undefined ||
      (Array.isArray(outcome.connections) &&
        outcome.connections.every((key) =>
          (PREVIEW_CONNECTION_KEYS as readonly string[]).includes(key)
        ))) &&
    (outcome.error === undefined || typeof outcome.error === "string")
  )
}

export function decodeCommentState(comment: string): CommentState | null {
  const start = comment.indexOf(STATE_PREFIX)
  if (start < 0) return null
  const end = comment.indexOf(" -->", start + STATE_PREFIX.length)
  if (end < 0) return null
  try {
    const parsed = JSON.parse(
      comment.slice(start + STATE_PREFIX.length, end)
    ) as unknown
    const rec = asRecord(parsed, "comment state")
    if (!Number.isSafeInteger(rec.pr) || !Array.isArray(rec.uids)) return null
    return {
      pr: rec.pr as number,
      uids: rec.uids.filter((uid): uid is string => typeof uid === "string"),
      ...(typeof rec.scope === "string" ? { scope: rec.scope } : {}),
      ...(typeof rec.backendBranch === "string"
        ? { backendBranch: rec.backendBranch }
        : {}),
      ...(typeof rec.backendSHA === "string"
        ? { backendSHA: rec.backendSHA }
        : {}),
      ...(typeof rec.apiURL === "string" ? { apiURL: rec.apiURL } : {}),
      ...(typeof rec.apiHash === "string" ? { apiHash: rec.apiHash } : {}),
      ...(Array.isArray(rec.outcomes)
        ? {
            outcomes: rec.outcomes.filter(validProvisionOutcome),
          }
        : {}),
    }
  } catch {
    return null
  }
}

/** Reuse only a ready result for this exact backend build and roster persona. */
export function reusablePreviewOutcomes(
  state: CommentState | null,
  expected: {
    pr: number
    scope: string
    backendSHA: string
    apiURL: string
    accounts: readonly DerivedAccount[]
  }
): Map<string, ProvisionOutcome> {
  const apiMatches =
    state !== null &&
    (state.apiURL === expected.apiURL ||
      (state.apiURL === undefined &&
        state.apiHash === hashAPIURL(expected.apiURL)))
  if (
    !state ||
    !expected.backendSHA ||
    state.pr !== expected.pr ||
    state.scope !== expected.scope ||
    state.backendSHA !== expected.backendSHA ||
    !apiMatches
  ) {
    return new Map()
  }
  const accounts = new Map(
    expected.accounts.map((account) => [account.handle, account])
  )
  return new Map(
    (state.outcomes ?? [])
      .filter((outcome) => {
        const account = accounts.get(outcome.handle)
        return (
          !account?.scenario &&
          !outcome.memoriesUnavailable &&
          outcome.status === "ready" &&
          account !== undefined &&
          (outcome.email === undefined || outcome.email === account.email) &&
          outcome.uid === account.uid &&
          outcome.planTier === account.planTier &&
          outcome.fixtureState === (account.fixtureState ?? "ready") &&
          outcome.aiConsentVersion === AI_DATA_CONSENT_VERSION &&
          typeof outcome.termsVersion === "string" &&
          outcome.termsVersion.length > 0 &&
          // A roster that gained or lost a flag must be provisioned again even
          // on the same backend build.
          sameFeatures(outcome.features, account.features) &&
          sameFeatures(outcome.connections, account.connections)
        )
      })
      .map((outcome) => {
        const account = accounts.get(outcome.handle)!
        return [
          outcome.handle,
          {
            ...outcome,
            email: outcome.email ?? account.email,
          },
        ]
      })
  )
}

function formatTokens(value: number | undefined): string {
  if (value === undefined) return "—"
  if (value >= 1_000_000_000)
    return (
      (value / 1_000_000_000).toFixed(value % 1_000_000_000 === 0 ? 0 : 1) + "B"
    )
  if (value >= 1_000_000)
    return (value / 1_000_000).toFixed(value % 1_000_000 === 0 ? 0 : 1) + "M"
  return String(value)
}

/** Never put an API response body, email, or token into a public PR comment. */
export function publicProvisionFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "")
  if (message.startsWith("backend did not confirm the consent fixture"))
    return "Backend provisioning: consent fixture was not confirmed — rebase the backend branch onto main"
  if (message.startsWith("preview consent state"))
    return "Backend provisioning: preview consent state changed or is unavailable — retry provisioning"
  // The keys are the roster's own (shape-checked) input, so naming them tells
  // the PR author what to fix without exposing anything from the backend.
  if (message.startsWith(CONNECTIONS_NOT_CONNECTED)) {
    const keys = message
      .slice(CONNECTIONS_NOT_CONNECTED.length)
      .split(", ")
      .filter((key) =>
        (PREVIEW_CONNECTION_KEYS as readonly string[]).includes(key)
      )
    return (
      "Simulated apps: backend did not connect " +
      (keys.length ? keys.map((key) => "`" + key + "`").join(", ") : "?") +
      " — rebase the backend branch onto main"
    )
  }
  for (const [prefix, text, hint] of [
    [
      FEATURES_UNKNOWN,
      "unknown key(s) ",
      " — check that the feature flag key exists",
    ],
    [
      FEATURES_NOT_GRANTED,
      "backend did not grant ",
      " — rebase the backend branch onto main",
    ],
  ] as const) {
    if (!message.startsWith(prefix)) continue
    const keys = message
      .slice(prefix.length)
      .split(", ")
      .filter((key) => FEATURE_KEY_PATTERN.test(key))
    return (
      "Feature flags: " +
      text +
      (keys.length ? keys.map((key) => "`" + key + "`").join(", ") : "?") +
      hint
    )
  }
  const operation = message.includes("/accounts:lookup")
    ? "Firebase lookup"
    : message.includes("/accounts:update")
      ? "Firebase user update"
      : message.startsWith("Firebase user setup")
        ? "Firebase user setup"
        : message.includes("/accounts")
          ? "Firebase user creation"
          : message.startsWith("sign-in") ||
              message.startsWith("Firebase sign-in")
            ? "Firebase sign-in"
            : message.startsWith("provision failed") ||
                message.startsWith("Backend provisioning")
              ? "Backend provisioning"
              : message.startsWith("feature access check") ||
                  message.startsWith("V2 access check") ||
                  message.includes("missing required feature")
                ? "V2 access check"
                : "Persona provisioning"
  const status = /(?:failed(?::| for [^:]+:))\s*(\d{3})\b/.exec(message)?.[1]
  const code = status ? Number(status) : 0
  const category = /timed out|abort/i.test(message)
    ? "timeout"
    : code === 429
      ? "rate limited (HTTP 429)"
      : code === 401 || code === 403
        ? "authentication rejected (HTTP " + code + ")"
        : code >= 500 && code <= 599
          ? "server error (HTTP " + code + ")"
          : code >= 400 && code <= 499
            ? "request rejected (HTTP " + code + ")"
            : message.includes("missing required feature")
              ? "required grant missing"
              : /fetch|network|socket/i.test(message)
                ? "network error"
                : "unexpected error"
  return operation + ": " + category
}

export interface CommentInput {
  pr: number
  scope: string
  apiURL: string
  previewURL: string
  backendBranch: string
  backendSHA?: string
  outcomes: ProvisionOutcome[]
  /**
   * Exact sign-in link when it is not simply `<previewURL>/login`: backend-only
   * previews have no frontend of their own and are opened through the staging
   * frontend with `?apiBase=<api url>`, which must be on the first navigation.
   */
  loginURL?: string
  /** Which roster was minted; omitted when the caller does not know. */
  rosterSource?: RosterSource
  /** `trimmed` or `full`, when the workflow knows which database the preview got. */
  databaseMode?: string
  prTitle?: string
  /**
   * Whether the rendered text lands on a public surface (such as ditto-app PR
   * comments or GitHub Actions step summaries). Defaults to true for app
   * previews (`pr<N>`) and omits preview URLs, test account emails, and
   * internal tooling references.
   */
  publicRepo?: boolean
}

function rosterSourceNote(
  source: RosterSource | undefined,
  scope: string,
  publicRepo: boolean
): string | null {
  switch (source) {
    case "backroom":
      return publicRepo
        ? "Roster: served by the preview backend."
        : "Roster: the preview backend's roster, edited in Backroom → Preview accounts."
    case "repo":
      if (isBackroomPreviewScope(scope))
        return "Roster: the staff roster `scripts/preview-test-accounts.backroom.json` (Backroom-only previews always use it)."
      return "Roster: the repository default `scripts/preview-test-accounts.json` (the backend served no roster)."
    case "pr-body":
      return "Roster: this PR's `<!-- preview-accounts -->` body block."
    default:
      return null
  }
}

function databaseModeNote(
  mode: string | undefined,
  publicRepo: boolean
): string | null {
  if (!mode) return null
  if (mode === "full-fallback")
    return "Database: full production clone from a legacy coordinator fallback — not a trimmed preview. Reinstall the trusted coordinator and recreate this preview before QA."
  if (mode === "full")
    return "Database: full production clone (real user data). It predates the DITTO-2772 trim; only a redeploy under the tester-only coordinator replaces it with tester data."
  if (mode === "synthetic")
    return "Database: synthetic tester data with no imported production records."
  if (mode !== "trimmed")
    return "Database: unknown coordinator provenance (" + mode + ")."
  return publicRepo
    ? "Database: trimmed to allowlisted testers."
    : "Database: trimmed to allowlisted testers — only @omniaura.ai and the " +
        "Backroom-listed accounts keep their data."
}

/**
 * Compatibility lanes are shared by every frontend preview that did not pin its
 * own backend, and each lane redeploy restores a fresh database from the
 * production snapshot. The Firebase logins survive that, but the plan tier,
 * balance and seeded memories do not, so QA needs to know how to get them back.
 */
function sharedLaneNote(apiURL: string): string | null {
  let host: string
  try {
    host = new URL(apiURL).host
  } catch {
    return null
  }
  if (!/^staging-api(-[0-9]+)?\.heyditto\.ai$/.test(host)) return null
  return (
    "This is a shared compatibility lane, not a per-PR backend. If the lane is " +
    "redeployed these accounts fall back to plain free users — edit the PR " +
    "title to retrigger the preview and they are provisioned again."
  )
}

/** Sticky PR comment body for preview test accounts. */
export function renderComment(input: CommentInput): string {
  const isPublic = input.publicRepo ?? isAppPreviewScope(input.scope)
  const backroom = input.outcomes.some((o) => o.backroomRole !== undefined)
  const org = input.outcomes.some((o) => o.orgRole !== undefined)
  const flags = input.outcomes.some((o) => o.features?.length)
  const apps = input.outcomes.some((o) => o.connections?.length)
  const rows = input.outcomes.map((o) => {
    const memories = o.memoriesUnavailable
      ? "not seeded (pricing unavailable)"
      : o.memoriesInserted === undefined && o.memoriesSkipped === undefined
        ? "none"
        : (o.memoriesInserted ?? 0) +
          " new / " +
          (o.memoriesSkipped ?? 0) +
          " existing"
    const status =
      o.status === "ready"
        ? "ready"
        : o.status === "unsupported"
          ? "backend lacks endpoint"
          : "failed: " + publicProvisionFailure(o.error)
    return (
      "| `" +
      o.handle +
      "` | " +
      (isPublic ? "" : "`" + o.email + "` | ") +
      o.planTier +
      " | " +
      formatTokens(o.balance) +
      " | " +
      memories +
      " | " +
      (o.fixtureState === "ready"
        ? "synthetic consent; onboarding complete (Terms " +
          (o.termsVersion ?? "?") +
          "; AI " +
          (o.aiConsentVersion ?? "?") +
          ")"
        : o.fixtureState === "fresh"
          ? "fresh; consent and onboarding required"
          : "unverified") +
      (backroom ? " | " + (o.backroomRole ?? "—") : "") +
      (org
        ? " | " +
          (o.orgRole ? "@" + (o.orgSlug ?? "?") + " · " + o.orgRole : "—")
        : "") +
      (flags
        ? " | " +
          (o.features?.length
            ? o.features.map((key) => "`" + key + "`").join(", ")
            : "—")
        : "") +
      (apps
        ? " | " +
          (o.connections?.length
            ? o.connections.map((key) => "`" + key + "`").join(", ")
            : "—")
        : "") +
      (o.scenario ? " · encrypted synthetic agents" : "") +
      " | " +
      status +
      " |"
    )
  })
  const ready = input.outcomes.filter((o) => o.status === "ready").length
  const laneNote = sharedLaneNote(input.apiURL)
  const provenance = [
    databaseModeNote(input.databaseMode, isPublic),
    ignoredDatabaseMarkerNote(input.prTitle ?? ""),
    rosterSourceNote(input.rosterSource, input.scope, isPublic),
  ].filter((line): line is string => line !== null)
  const readyOutcomes: StoredProvisionOutcome[] = input.outcomes
    .filter((outcome) => outcome.status === "ready")
    .map((outcome) => {
      if (!isPublic) return outcome
      const { email: _omitted, ...rest } = outcome
      return rest
    })
  const state: CommentState = {
    pr: input.pr,
    scope: input.scope,
    uids: input.outcomes.map((o) => o.uid),
    backendBranch: input.backendBranch,
    backendSHA: input.backendSHA,
    ...(isPublic
      ? { apiHash: hashAPIURL(input.apiURL) }
      : { apiURL: input.apiURL }),
    // Persist only reusable success state. Failure diagnostics stay in the
    // visible table and are retried on the next run; omitting them also keeps
    // arbitrary backend error text out of the hidden HTML comment.
    outcomes: readyOutcomes,
  }
  const roleHeader = isPublic ? " Staff role |" : " Backroom |"
  const tableHeader =
    "| Handle |" +
    (isPublic ? "" : " Email |") +
    " Plan | Balance | Memories | Consent / onboarding |" +
    (backroom ? roleHeader : "") +
    (org ? " Org |" : "") +
    (flags ? " Flags |" : "") +
    (apps ? " Simulated apps |" : "") +
    " Status |"
  const tableDivider =
    "| --- |" +
    (isPublic ? "" : " --- |") +
    " --- | --- | --- | --- |" +
    (backroom ? " --- |" : "") +
    (org ? " --- |" : "") +
    (flags ? " --- |" : "") +
    (apps ? " --- |" : "") +
    " --- |"
  const lines = isPublic
    ? [
        COMMENT_MARKER,
        encodeCommentState(state),
        "## Preview test accounts",
        "",
        ready +
          " of " +
          input.outcomes.length +
          " accounts ready on `" +
          input.backendBranch +
          "`.",
        "",
        "Preview URLs and sign-in credentials are omitted from public PR comments. Maintainers can retrieve them from internal preview tooling (scope `" +
          input.scope +
          "`).",
        "",
        tableHeader,
        tableDivider,
        ...rows,
        "",
        ...(laneNote ? [laneNote, ""] : []),
        ...provenance.flatMap((line) => [line, ""]),
        "These accounts only work on ephemeral previews. " +
          'Override the roster for this PR with a `<!-- preview-accounts {"accounts":[...]} -->` block in the PR body (or `<!-- preview-accounts none -->`), then retrigger the preview by editing the PR title.',
      ]
    : [
        COMMENT_MARKER,
        encodeCommentState(state),
        "## Preview test accounts",
        "",
        ready +
          " of " +
          input.outcomes.length +
          " accounts ready on `" +
          input.backendBranch +
          "` at " +
          input.apiURL +
          ".",
        "",
        "Sign in at " +
          (input.loginURL ?? (input.previewURL || "the frontend") + "/login") +
          " with any email below. Every account shares one password.",
        "",
        "**Password:** staff only, from Backroom → [Preview logins](" +
          backroomPreviewLoginsLink(input.scope) +
          ") or the Backroom MCP tool `get_preview_login` with `" +
          input.scope +
          "`. It is never posted on GitHub.",
        "",
        ...(input.loginURL && /[?&]apiBase=/.test(input.loginURL)
          ? [
              "Open that exact link: the `?apiBase=` query must be present on the " +
                "first load. The app then remembers this backend in that browser's " +
                "localStorage for the staging frontend until you open it with " +
                "`?apiBase=prod` (or another backend) again.",
              "",
            ]
          : []),
        tableHeader,
        tableDivider,
        ...rows,
        "",
        ...(laneNote ? [laneNote, ""] : []),
        ...provenance.flatMap((line) => [line, ""]),
        "These accounts only work on ephemeral previews; production rejects the `@" +
          PREVIEW_TEST_EMAIL_DOMAIN +
          "` domain. " +
          'Edit the default roster in Backroom, or override it for this PR with a `<!-- preview-accounts {"accounts":[...]} -->` block in the PR body (or `<!-- preview-accounts none -->`), then retrigger the preview by editing the PR title.',
      ]
  return lines.join("\n")
}

/** Public-safe step summary text with no hidden state, preview URLs, or emails. */
export function renderPublicStepSummary(input: CommentInput): string {
  return renderComment({ ...input, publicRepo: true })
    .split("\n")
    .filter((line) => !line.startsWith("<!-- preview-test-accounts"))
    .join("\n")
    .trimStart()
}
