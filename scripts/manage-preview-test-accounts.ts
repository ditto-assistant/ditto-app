/**
 * Mint deterministic QA logins for an ephemeral backend preview.
 *
 *   bun scripts/manage-preview-test-accounts.ts seed     # after the preview is linked
 *   bun scripts/manage-preview-test-accounts.ts destroy  # when the PR closes
 *
 * `seed` creates or refreshes one Firebase Auth user per roster entry (verified
 * email, per-PR password), signs in as each user through the Identity Toolkit
 * REST API, and asks the preview backend to provision that user's plan tier,
 * balance, seeded memories, organization membership (`orgRole`, default org
 * `<scope>-org`) and feature flags (`features`) via
 * POST /api/v2/users/{uid}/preview-test-account.
 * It then upserts a sticky PR comment with the credentials.
 *
 * Environment: PR_NUMBER, PR_BODY, API_URL (or API_BASE_URL), PREVIEW_URL,
 * BACKEND_BRANCH, FIREBASE_SERVICE_ACCOUNT (JSON), FIREBASE_WEB_API_KEY,
 * PREVIEW_TEST_ACCOUNT_SECRET, GITHUB_TOKEN, GITHUB_REPOSITORY.
 *
 * Backend-only previews (`be-N` lanes, see .github/workflows/backend-preview.yml)
 * set PREVIEW_SCOPE=be<N> so accounts become `be<N>-<handle>@...` with uid
 * `preview-be<N>-<handle>` and a password derived from the secret + `be<N>`;
 * LOGIN_URL (defaults to the staging frontend with `?apiBase=<API_BASE_URL>`);
 * and COMMENT_REPO/COMMENT_PR/COMMENT_TOKEN to post the sticky comment on the
 * backend PR. Without a token that can write there, the markdown goes to
 * stdout, the job summary (password redacted) and PREVIEW_ACCOUNTS_COMMENT_FILE
 * for upload as an artifact.
 *
 * Backroom-only previews (`br-N` lanes, see .github/workflows/backroom-preview.yml)
 * set PREVIEW_SCOPE=br<N>: the default roster is scripts/preview-test-accounts.backroom.json
 * (staff accounts carry `backroomRole`, which the preview backend turns into an
 * active @omniaura membership), LOGIN_URL defaults to
 * https://br-N-backroom.heyditto.ai/login, and the comment goes to the Backroom
 * PR through COMMENT_REPO/COMMENT_PR/COMMENT_TOKEN as above.
 *
 * An app preview (`pr<N>`) that links a Backroom build with `[backroom:<ref>]`
 * adds that file's staff-admin and staff-viewer to its own roster, so the lane's
 * https://pr-N-backroom.heyditto.ai has accounts that pass the staff gate. The
 * link is read from PREVIEW_SERVICES_FILE (written by resolve-preview-services.ts);
 * without that variable, PR_TITLE's marker is used instead.
 *
 *   bun run test-accounts:local      # == seed --local
 *
 * `--local` mints accounts scoped to this developer (`local-<user>`) against a
 * local backend (API_URL defaults to http://localhost:3400), using the gcloud
 * user login for Firebase admin calls, the web API key from
 * .env.development.local, and a machine-local secret so the password is stable
 * across runs. The backend enables the provisioning endpoint when DITTO_ENV=local.
 * `destroy --local` removes the accounts again.
 */
import {
  confirmEncryptedSeed,
  provisionEncryptedScenario,
} from "./preview-encrypted-scenario"
import { execFileSync } from "node:child_process"
import { createSign, randomBytes } from "node:crypto"
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import {
  lookup,
  resolve4,
  resolve6,
  resolveNs,
  Resolver,
} from "node:dns/promises"
import { homedir, userInfo } from "node:os"
import { dirname, join } from "node:path"
import { describePreviewDNS, probePreviewDNS } from "../src/lib/previewDNS"
import {
  backendPreviewAPIURL,
  backroomPreviewLoginURL,
  previewAPIURL,
  stagingAppLoginURL,
} from "./preview-backend"
import {
  accountScope,
  appLaneLinksBackroom,
  type BackroomLinkEvidence,
  COMMENT_MARKER,
  confirmedPreviewFixture,
  connectionsNotConnectedMessage,
  decodeCommentState,
  deriveAccounts,
  type DerivedAccount,
  featuresNotGrantedMessage,
  isAppPreviewScope,
  isBackendPreviewScope,
  isBackroomPreviewScope,
  loadRoster,
  missingGrantedFeatures,
  missingRequiredFeatures,
  type ProvisionOutcome,
  provisionRequestBody,
  prScope,
  publicProvisionFailure,
  renderComment,
  renderPublicStepSummary,
  requiredPreviewFeatures,
  reusablePreviewOutcomes,
  rosterCleanupUIDs,
  type RosterLookup,
  unknownFeaturesFromRejection,
  unknownFeaturesMessage,
} from "./preview-test-accounts"
import { listFirebaseUsers } from "./firebase-auth-users"
import { scopeLogins, scopePR } from "./preview-account-sweep-core"
import {
  provisionConcurrently,
  revalidateReadyAccounts,
} from "./preview-account-provisioner"

const LOCAL = process.argv.includes("--local")
const DEFAULT_LOCAL_API = "http://localhost:3400"

function readEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) return {}
  const out: Record<string, string> = {}
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "")
  }
  return out
}

/** Fill in the env a local run would otherwise have to type out by hand. */
function applyLocalDefaults() {
  if (!LOCAL) return
  const user = (process.env.DITTO_LOCAL_USER ?? userInfo().username)
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
  process.env.ACCOUNT_SCOPE ??= accountScope("local-" + user)
  process.env.API_URL ??= DEFAULT_LOCAL_API
  process.env.FIREBASE_SIGN_IN_REFERER ??= "http://localhost:3000/"
  process.env.PREVIEW_URL ??= "http://localhost:3000"
  process.env.PR_NUMBER ??= "0"
  process.env.BACKEND_BRANCH ??= "local"
  if (!process.env.FIREBASE_WEB_API_KEY) {
    const env = {
      ...readEnvFile(".env.development.local"),
      ...readEnvFile(".env.local"),
    }
    if (env.VITE_FIREBASE_API_KEY)
      process.env.FIREBASE_WEB_API_KEY = env.VITE_FIREBASE_API_KEY
    if (env.VITE_FIREBASE_PROJECT_ID)
      process.env.FIREBASE_PROJECT_ID ??= env.VITE_FIREBASE_PROJECT_ID
  }
  process.env.FIREBASE_PROJECT_ID ??= "ditto-app-dev"
  if (
    !process.env.FIREBASE_SERVICE_ACCOUNT &&
    !process.env.FIREBASE_ADMIN_ACCESS_TOKEN
  ) {
    try {
      process.env.FIREBASE_ADMIN_ACCESS_TOKEN = execFileSync(
        "gcloud",
        ["auth", "print-access-token"],
        { encoding: "utf8" }
      ).trim()
    } catch {
      throw new Error(
        "gcloud login required for --local: run `gcloud auth login`"
      )
    }
  }
  if (!process.env.PREVIEW_TEST_ACCOUNT_SECRET) {
    const dir = join(homedir(), ".config", "ditto")
    const file = join(dir, "local-test-accounts-secret")
    if (!existsSync(file)) {
      mkdirSync(dir, { recursive: true })
      writeFileSync(file, randomBytes(24).toString("base64url"), {
        mode: 0o600,
      })
    }
    process.env.PREVIEW_TEST_ACCOUNT_SECRET = readFileSync(file, "utf8").trim()
  }
}

/**
 * `pr<N>` for a frontend PR preview, `be<N>` for a backend-only preview
 * (PREVIEW_SCOPE=be<N>), `local-<user>` for a developer's backend.
 */
function currentScope(): string {
  const explicit = process.env.PREVIEW_SCOPE ?? process.env.ACCOUNT_SCOPE
  if (explicit) return accountScope(explicit)
  return prScope(Number(required("PR_NUMBER")))
}

/**
 * Where the sticky comment goes. Frontend previews comment on their own PR
 * with the workflow token; backend-only previews comment on the backend PR,
 * which needs a token with access to that repository (COMMENT_TOKEN).
 */
function commentTarget(): { repo: string; pr: number; token: string } | null {
  if (LOCAL) return null
  if (process.env.COMMENT_REPO || process.env.COMMENT_PR) {
    const repo = required("COMMENT_REPO")
    const pr = Number(required("COMMENT_PR"))
    if (!Number.isSafeInteger(pr) || pr <= 0)
      throw new Error("COMMENT_PR must be a PR number")
    const token = process.env.COMMENT_TOKEN ?? process.env.GITHUB_TOKEN
    if (!token) return null
    return { repo, pr, token }
  }
  if (process.env.GITHUB_TOKEN && process.env.GITHUB_REPOSITORY) {
    return {
      repo: process.env.GITHUB_REPOSITORY,
      pr: Number(required("PR_NUMBER")),
      token: process.env.GITHUB_TOKEN,
    }
  }
  return null
}

/** The PR the comment (and its embedded state) is keyed to. */
function commentPRNumber(): number {
  return Number(process.env.COMMENT_PR ?? required("PR_NUMBER"))
}

/**
 * When no token can reach the target PR, the same markdown still has to land
 * somewhere a reviewer can read: the job summary (password redacted, like the
 * frontend flow) and a file the workflow uploads as an artifact (full text).
 */
function writeCommentFallback(
  comment: string,
  publicSummary: string,
  reason: string
) {
  log("preview-accounts: not commenting on the PR (" + reason + ")")
  process.stdout.write(
    (process.env.GITHUB_ACTIONS === "true" ? publicSummary : comment) + "\n"
  )
  const file = process.env.PREVIEW_ACCOUNTS_COMMENT_FILE
  if (file) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(
      file,
      (process.env.GITHUB_ACTIONS === "true" ? publicSummary : comment) + "\n"
    )
    log("preview-accounts: wrote the comment to " + file)
  }
}

const IDENTITY_TOOLKIT = "https://identitytoolkit.googleapis.com/v1"
/**
 * Any *.heyditto.ai referrer satisfies the production key's browser
 * restriction; the dev key only accepts localhost, so `--local` overrides it.
 */
const SIGN_IN_REFERER =
  process.env.FIREBASE_SIGN_IN_REFERER ?? "https://app.heyditto.ai/"
const DEVICE_ID = "preview-test-accounts"

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(name + " is required")
  return value
}

function log(message: string) {
  process.stderr.write(message + "\n")
}

/**
 * Asks the zone's AUTHORITATIVE nameservers for a hostname, bypassing every
 * cache between here and them.
 *
 * This is the whole point of the cross-check. `dns.resolve4` would not do: it
 * uses the recursives in `dns.getServers()` — the same ones the OS resolver
 * forwards to — and they honour the zone's negative TTL, so in the exact case
 * this exists to diagnose both paths can fail and the gate would confidently
 * report a lane that is actually up as missing.
 *
 * A and AAAA both, because a lane whose AAAA publishes first would otherwise
 * look absent on an A-only check.
 */
async function resolveAuthoritatively(host: string): Promise<string[]> {
  const labels = host.replace(/\.$/, "").split(".")
  // Walk up to the first zone that actually has nameservers, rather than
  // assuming the last two labels are one. `slice(-2)` alone asks the registry
  // servers for a multi-label suffix (co.uk) or a delegated subzone, and c-ares
  // reports their referral as ENOTFOUND — which this function would then hand
  // back as an authoritative "no such name". Confidently wrong is the one
  // outcome this whole path exists to avoid.
  let nameservers: string[] = []
  // Most specific FIRST: the zone holding the record is the longest suffix that
  // has nameservers. Walking from the two-label suffix upward finds co.uk (a
  // registry) before bbc.co.uk, and a registry answers a referral, which
  // c-ares reports as ENOTFOUND — a confident false "not published".
  for (let i = 1; i <= labels.length - 2; i++) {
    try {
      const found = await resolveNs(labels.slice(i).join("."))
      if (found.length > 0) {
        nameservers = found
        break
      }
    } catch {
      // Not a zone cut; try one label up.
    }
  }
  if (nameservers.length === 0)
    throw Object.assign(new Error("no authoritative nameservers for " + host), {
      code: "ESERVFAIL",
    })
  const addresses: string[] = []
  for (const ns of nameservers) {
    // A and AAAA: collecting only A would strand an IPv6-only runner, the same
    // family blindness this function fixes for the target host.
    for (const lookup of [resolve4(ns), resolve6(ns)]) {
      try {
        addresses.push(...(await lookup))
      } catch {
        // One unreachable nameserver is not an answer; try the next.
      }
    }
  }
  if (addresses.length === 0)
    throw Object.assign(new Error("no authoritative nameserver addresses"), {
      code: "ESERVFAIL",
    })
  // Bounded explicitly: c-ares defaults let a set of unreachable servers burn
  // over a minute per probe, which would blow the caller's whole budget in two
  // polls and make its timeout meaningless.
  const resolver = new Resolver({ timeout: 3_000, tries: 2 })
  resolver.setServers(addresses)
  const found: string[] = []
  const errors: string[] = []
  for (const query of [resolver.resolve4(host), resolver.resolve6(host)]) {
    try {
      found.push(...(await query))
    } catch (cause) {
      errors.push((cause as NodeJS.ErrnoException).code ?? String(cause))
    }
  }
  // ENOTFOUND/ENODATA from the authority is a real negative answer. Anything
  // else means the question could not be put — and the code reported has to be
  // THAT one, not whichever family happened to answer first: reporting a benign
  // ENOTFOUND when the other family failed to ask turns "we do not know" into a
  // confident "not published".
  const blocking = errors.find(
    (code) => code !== "ENOTFOUND" && code !== "ENODATA"
  )
  if (found.length === 0 && blocking !== undefined)
    throw Object.assign(new Error(errors.join("/")), { code: blocking })
  return found
}

/** The gate: diagnose, report, and let the caller carry on either way. */
async function awaitPreviewDNS(apiURL: string) {
  try {
    await diagnosePreviewDNS(apiURL)
  } catch (cause) {
    // A diagnostic must never be the thing that fails the job. getaddrinfo can
    // surface codes outside the retryable set (EAI_FAIL, EAI_SYSTEM), and
    // letting one escape would kill seed() before the sticky comment — the
    // exact regression this gate was written to remove.
    log(
      "preview-accounts: DNS pre-check could not run (" +
        String(cause) +
        "); continuing"
    )
  }
}

async function diagnosePreviewDNS(apiURL: string) {
  const verdict = await probePreviewDNS(apiURL, {
    lookup: (host) => lookup(host),
    authoritative: resolveAuthoritatively,
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    now: () => Date.now(),
    log,
  })
  const explanation = describePreviewDNS(verdict)
  if (explanation) log(explanation)
}

interface ServiceAccount {
  client_email: string
  private_key: string
  project_id: string
  token_uri?: string
}

interface AdminClient {
  projectId: string
  token: string
}

async function serviceAccountToken(sa: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  const header = Buffer.from(
    JSON.stringify({ alg: "RS256", typ: "JWT" })
  ).toString("base64url")
  const claims = Buffer.from(
    JSON.stringify({
      iss: sa.client_email,
      sub: sa.client_email,
      aud: sa.token_uri ?? "https://oauth2.googleapis.com/token",
      scope:
        "https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/cloud-platform",
      iat: now,
      exp: now + 3600,
    })
  ).toString("base64url")
  const signer = createSign("RSA-SHA256")
  signer.update(header + "." + claims)
  const assertion =
    header + "." + claims + "." + signer.sign(sa.private_key, "base64url")
  const response = await fetch(
    sa.token_uri ?? "https://oauth2.googleapis.com/token",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
    }
  )
  if (!response.ok) {
    throw new Error(
      "service account token exchange failed: " +
        response.status +
        " " +
        (await response.text())
    )
  }
  const json = (await response.json()) as { access_token?: string }
  if (!json.access_token) throw new Error("token response had no access_token")
  return json.access_token
}

async function adminClient(): Promise<AdminClient> {
  if (process.env.FIREBASE_ADMIN_ACCESS_TOKEN) {
    return {
      projectId: required("FIREBASE_PROJECT_ID"),
      token: process.env.FIREBASE_ADMIN_ACCESS_TOKEN,
    }
  }
  const sa = JSON.parse(required("FIREBASE_SERVICE_ACCOUNT")) as ServiceAccount
  if (!sa.client_email || !sa.private_key || !sa.project_id) {
    throw new Error(
      "FIREBASE_SERVICE_ACCOUNT is missing client_email, private_key or project_id"
    )
  }
  return {
    projectId: process.env.FIREBASE_PROJECT_ID ?? sa.project_id,
    token: await serviceAccountToken(sa),
  }
}

async function adminPost<T>(
  client: AdminClient,
  path: string,
  body: unknown,
  signal?: AbortSignal
): Promise<T> {
  const response = await fetch(
    IDENTITY_TOOLKIT + "/projects/" + client.projectId + path,
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + client.token,
        "Content-Type": "application/json",
        "X-Goog-User-Project": client.projectId,
      },
      body: JSON.stringify(body),
      signal,
    }
  )
  const text = await response.text()
  if (!response.ok) {
    throw new Error(
      "identitytoolkit " + path + " failed: " + response.status + " " + text
    )
  }
  return (text ? JSON.parse(text) : {}) as T
}

interface LookupResponse {
  users?: { localId: string; email?: string }[]
}

/** Create the Firebase user with a deterministic uid, or refresh an existing one. */
async function ensureFirebaseUser(
  client: AdminClient,
  account: DerivedAccount,
  signal?: AbortSignal
): Promise<string> {
  const lookup = await adminPost<LookupResponse>(
    client,
    "/accounts:lookup",
    {
      email: [account.email],
    },
    signal
  )
  const existing = lookup.users?.[0]
  const profile = {
    email: account.email,
    password: account.password,
    emailVerified: true,
    displayName: account.displayName,
  }
  if (existing) {
    await adminPost(
      client,
      "/accounts:update",
      {
        localId: existing.localId,
        disableUser: false,
        ...profile,
      },
      signal
    )
    return existing.localId
  }
  const created = await adminPost<{ localId?: string }>(
    client,
    "/accounts",
    {
      localId: account.uid,
      ...profile,
    },
    signal
  )
  return created.localId ?? account.uid
}

async function deleteFirebaseUser(
  client: AdminClient,
  uid: string
): Promise<boolean> {
  try {
    await adminPost(client, "/accounts:delete", { localId: uid })
    return true
  } catch (error) {
    if (String(error).includes("USER_NOT_FOUND")) return false
    throw error
  }
}

async function signIn(
  apiKey: string,
  email: string,
  password: string,
  signal?: AbortSignal
): Promise<{ idToken: string; uid: string }> {
  const response = await fetch(
    IDENTITY_TOOLKIT +
      "/accounts:signInWithPassword?key=" +
      encodeURIComponent(apiKey),
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Referer: process.env.FIREBASE_SIGN_IN_REFERER ?? SIGN_IN_REFERER,
      },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
      signal,
    }
  )
  const text = await response.text()
  if (!response.ok)
    throw new Error(
      "sign-in failed for " + email + ": " + response.status + " " + text
    )
  const json = JSON.parse(text) as { idToken?: string; localId?: string }
  if (!json.idToken || !json.localId)
    throw new Error("sign-in response for " + email + " lacked identity")
  return { idToken: json.idToken, uid: json.localId }
}

interface ProvisionResponse {
  fixtureState?: "ready" | "fresh"
  termsVersion?: string
  aiConsentVersion?: string
  uid: string
  planTier: number
  planTierName: string
  balance: number
  memoriesUnavailable?: string
  memoriesInserted: number
  memoriesSkipped: number
  backroomRole?: string
  orgRole?: string
  orgSlug?: string
  features?: string[]
  connections?: string[]
}

async function provision(
  apiURL: string,
  idToken: string,
  uid: string,
  account: DerivedAccount,
  scope: string,
  signal: AbortSignal
): Promise<ProvisionResponse | "unsupported"> {
  // The backend verifies `scope` against this account's uid and email and
  // requires orgSlug to start with it, so previews cannot share an org.
  const body = provisionRequestBody(account, scope)
  const response = await fetch(
    apiURL +
      "/api/v2/users/" +
      encodeURIComponent(uid) +
      "/preview-test-account",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + idToken,
        "Content-Type": "application/json",
        "X-Email": account.email,
        "X-Device-ID": DEVICE_ID,
        "X-Platform": "ci",
      },
      body: JSON.stringify(body),
      signal,
    }
  )
  const text = await response.text()
  if (response.status === 404) return "unsupported"
  const unknownFeatures = unknownFeaturesFromRejection(
    response.status,
    text,
    account.features
  )
  if (unknownFeatures) throw new Error(unknownFeaturesMessage(unknownFeatures))
  if (!response.ok)
    throw new Error("provision failed: " + response.status + " " + text)
  // A backend without this route does not reliably 404: an older build answers
  // an unmatched authenticated path with its 200 HTML shell, which used to fail
  // the whole mint step on `JSON Parse error: Unrecognized token '<'` instead of
  // degrading to Firebase-only logins. Anything that is not the JSON contract
  // means the endpoint is not there.
  try {
    return JSON.parse(text) as ProvisionResponse
  } catch {
    return "unsupported"
  }
}

async function assertAppPreviewAccess(
  apiURL: string,
  idToken: string,
  account: DerivedAccount,
  requiredFeatures: readonly string[],
  signal?: AbortSignal
): Promise<void> {
  const response = await fetch(apiURL + "/api/v5/features", {
    headers: {
      Authorization: "Bearer " + idToken,
      "X-Email": account.email,
      "X-Device-ID": DEVICE_ID,
      "X-Platform": "ci",
    },
    signal: signal ?? AbortSignal.timeout(60_000),
  })
  const text = await response.text()
  if (!response.ok) {
    throw new Error(
      "feature access check failed: " + response.status + " " + text
    )
  }
  let payload: unknown
  try {
    payload = JSON.parse(text)
  } catch {
    throw new Error("feature access check returned invalid JSON")
  }
  const missing = missingRequiredFeatures(payload, requiredFeatures)
  if (missing.length) {
    throw new Error(
      "account cannot enter the app; missing required feature(s): " +
        missing.join(", ") +
        ". Redeploy or rebase the preview backend onto current main"
    )
  }
}

interface GitHubComment {
  id: number
  body?: string
}

class GitHubError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly rateLimited: boolean
  ) {
    super(message)
  }
}

async function github<T>(
  token: string,
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const response = await fetch("https://api.github.com" + path, {
    ...init,
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  })
  if (!response.ok) {
    const detail = await response.text()
    throw new GitHubError(
      response.status,
      `github ${path} failed: ${response.status} ${detail}`,
      response.status === 429 ||
        (response.status === 403 &&
          (response.headers.get("x-ratelimit-remaining") === "0" ||
            response.headers.has("retry-after") ||
            /rate limit/i.test(detail)))
    )
  }
  return (await response.json()) as T
}

async function findStickyComment(
  token: string,
  repo: string,
  pr: number
): Promise<GitHubComment | null> {
  let latest: GitHubComment | null = null
  for (let page = 1; page <= 10; page++) {
    const comments = await github<GitHubComment[]>(
      token,
      "/repos/" + repo + "/issues/" + pr + "/comments?per_page=100&page=" + page
    )
    for (const comment of comments) {
      if (
        comment.body?.startsWith(COMMENT_MARKER) &&
        (!latest || comment.id > latest.id)
      ) {
        latest = comment
      }
    }
    if (comments.length < 100) break
  }
  return latest
}

async function upsertStickyComment(
  token: string,
  repo: string,
  pr: number,
  body: string
) {
  const existing = await findStickyComment(token, repo, pr)
  if (existing) {
    try {
      await github(
        token,
        "/repos/" + repo + "/issues/comments/" + existing.id,
        {
          method: "PATCH",
          body: JSON.stringify({ body }),
        }
      )
      return
    } catch (error) {
      // A comment from the previous CI app may be visible but not editable.
      // The current identity can still publish a newer receipt.
      if (!isAccessDenied(error)) throw error
    }
  }
  await github(token, "/repos/" + repo + "/issues/" + pr + "/comments", {
    method: "POST",
    body: JSON.stringify({ body }),
  })
}

/** True when the token simply cannot see or write the target, not a bug. */
function isAccessDenied(error: unknown): boolean {
  return (
    error instanceof GitHubError &&
    !error.rateLimited &&
    (error.status === 401 || error.status === 403 || error.status === 404)
  )
}

const BACKROOM_ROSTER_FILE = "./preview-test-accounts.backroom.json"

/**
 * Backroom-only previews mint staff-capable accounts by default; every other
 * scope gets the app roster. A PR-body block still overrides either.
 */
function loadDefaultRoster(scope: string): unknown {
  return readRosterFile(
    isBackroomPreviewScope(scope)
      ? BACKROOM_ROSTER_FILE
      : "./preview-test-accounts.json"
  )
}

function readRosterFile(file: string): unknown {
  return JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"))
}

/**
 * What this run knows about the services linked into the lane: the manifest
 * resolve-preview-services.ts wrote to PREVIEW_SERVICES_FILE in the same job
 * (absent when the lane is not a branch preview, since that step only runs for
 * one), else the PR title's `[backroom:<ref>]` marker for a run with no path.
 */
function backroomLinkEvidence(): BackroomLinkEvidence {
  const file = process.env.PREVIEW_SERVICES_FILE
  if (file)
    return {
      services: existsSync(file)
        ? (JSON.parse(readFileSync(file, "utf8")) as unknown)
        : null,
    }
  return { prTitle: process.env.PR_TITLE }
}

/**
 * Everything the shared roster precedence reads from this environment.
 * `withBackroomStaff` adds the Backroom staff accounts (an app lane that links
 * Backroom); it has no effect outside a `pr<N>` scope.
 */
function rosterLookup(
  apiURL: string,
  scope: string,
  withBackroomStaff = false
): RosterLookup {
  return {
    scope,
    apiURL,
    prBody: process.env.PR_BODY,
    defaultRoster: () => loadDefaultRoster(scope),
    backroomStaffRoster: withBackroomStaff
      ? () => readRosterFile(BACKROOM_ROSTER_FILE)
      : undefined,
  }
}

/**
 * The API URL to ask for the served roster during teardown, which the destroy
 * steps do not pass: a previewctl-managed lane's hostname follows from its
 * scope, and the accounts go before the lane does, so the lane is usually still
 * answering. Any miss just falls back to the checked-in roster, so this stays
 * best-effort; "" means there is nothing to ask.
 */
function teardownAPIURL(scope: string): string {
  const configured = process.env.API_BASE_URL ?? process.env.API_URL
  if (configured) return configured.replace(/\/+$/, "")
  const pr = Number(scope.replace(/^[a-z]+/, ""))
  if (!Number.isSafeInteger(pr) || pr <= 0) return ""
  if (isBackendPreviewScope(scope)) return backendPreviewAPIURL(pr)
  if (/^pr\d+$/.test(scope)) return previewAPIURL(pr)
  return ""
}

async function seed() {
  const pr = commentPRNumber()
  const scope = currentScope()
  const apiURL = (process.env.API_BASE_URL ?? required("API_URL")).replace(
    /\/+$/,
    ""
  )
  const previewURL = (process.env.PREVIEW_URL ?? "").replace(/\/+$/, "")
  // Backend-only previews have no frontend of their own: QA signs in on the
  // staging frontend with `?apiBase=<api url>` on the first navigation.
  const loginURL =
    process.env.LOGIN_URL ??
    (isBackendPreviewScope(scope)
      ? stagingAppLoginURL(apiURL)
      : isBackroomPreviewScope(scope)
        ? backroomPreviewLoginURL(pr)
        : undefined)
  const backendBranch = process.env.BACKEND_BRANCH ?? "unknown"
  const backendSHA = process.env.BACKEND_SHA ?? ""
  const databaseMode = process.env.DATABASE_MODE || undefined
  // Before anything talks to the preview: a name this runner cannot resolve
  // fails every account identically and says nothing about why.
  await awaitPreviewDNS(apiURL)
  const linksBackroom = appLaneLinksBackroom(scope, backroomLinkEvidence())
  if (linksBackroom)
    log(
      "preview-accounts: this app lane links Backroom; adding the staff accounts"
    )
  const { roster, source: rosterSource } = await loadRoster(
    rosterLookup(apiURL, scope, linksBackroom)
  )
  log("preview-accounts: roster source " + rosterSource)
  // Hand the effective roster to later steps (the unified smoke) so they judge
  // the accounts that were actually minted, not the repository default.
  if (process.env.PREVIEW_ROSTER_OUT)
    writeFileSync(
      process.env.PREVIEW_ROSTER_OUT,
      JSON.stringify({ source: rosterSource, ...roster }, null, 2) + "\n"
    )
  if (roster.accounts.length === 0) {
    log("preview-accounts: roster is empty; nothing to mint")
    return
  }
  const accounts = deriveAccounts(
    roster,
    scope,
    required("PREVIEW_TEST_ACCOUNT_SECRET")
  )
  const apiKey = required("FIREBASE_WEB_API_KEY")
  const admin = await adminClient()
  const target = commentTarget()
  let priorOutcomes = new Map<string, ProvisionOutcome>()
  if (target) {
    try {
      const previous = await findStickyComment(
        target.token,
        target.repo,
        target.pr
      )
      const state = previous?.body ? decodeCommentState(previous.body) : null
      priorOutcomes = reusablePreviewOutcomes(state, {
        pr,
        scope,
        backendSHA,
        apiURL,
        accounts,
      })
    } catch (error) {
      if (!isAccessDenied(error)) throw error
      log(
        "preview-accounts: cannot read prior state; provisioning every persona"
      )
    }
  }
  // A shared lane can be restored from a fresh database at the SAME backend
  // SHA. Check that each prior login still exists and that its V2 grant is
  // present before trusting a ready result. Backroom-only scopes have no V2
  // access gate to probe, so conservatively re-provision their ready accounts.
  const requiredFeatures = requiredPreviewFeatures(scope)
  let pending: DerivedAccount[]
  if (requiredFeatures.length === 0) {
    priorOutcomes.clear()
    pending = accounts
  } else {
    const validated = await revalidateReadyAccounts(
      accounts,
      priorOutcomes,
      async (account, signal) => {
        // A ready account only needs a live login and backend grant check.
        // Updating its Firebase password here revokes an active QA session on
        // every workflow rerun, even when the deterministic password is unchanged.
        // Failed logins become pending and are repaired by the provisioning path.
        const session = await signIn(
          apiKey,
          account.email,
          account.password,
          signal
        )
        if (session.uid !== account.uid) throw new Error("Firebase UID changed")
        const fixture = await fetch(
          apiURL +
            "/api/v2/users/" +
            encodeURIComponent(account.uid) +
            "/preview-consent-fixture?scope=" +
            encodeURIComponent(scope),
          {
            headers: {
              Authorization: "Bearer " + session.idToken,
              "X-Email": account.email,
              "X-Device-ID": DEVICE_ID,
              "X-Platform": "ci",
            },
            signal,
          }
        )
        if (!fixture.ok) throw new Error("preview consent state unavailable")
        const state = (await fixture.json()) as ProvisionResponse
        const prior = priorOutcomes.get(account.handle)
        if (
          !confirmedPreviewFixture(state, account.fixtureState ?? "ready") ||
          state.termsVersion !== prior?.termsVersion
        ) {
          throw new Error("preview consent state changed")
        }
        // The account's own flags are checked too: a lane restored from a
        // fresh database loses the overrides, and re-provisioning restores them.
        await assertAppPreviewAccess(
          apiURL,
          session.idToken,
          account,
          [...requiredFeatures, ...(account.features ?? [])],
          signal
        )
      }
    )
    priorOutcomes = validated.reusable
    pending = validated.pending
    for (const handle of validated.stale) {
      log(handle + ": prior ready state is stale; re-provisioning")
    }
  }
  for (const account of accounts) {
    if (priorOutcomes.has(account.handle))
      log(account.handle + ": reusing ready result from this backend revision")
  }
  const activeSteps = new Map<string, string>()
  const attempts = await provisionConcurrently(
    pending,
    async (account, signal) => {
      const outcome: ProvisionOutcome = {
        handle: account.handle,
        email: account.email,
        uid: account.uid,
        planTier: account.planTier,
        status: "failed",
      }
      activeSteps.set(account.handle, "Firebase user setup")
      const uid = await ensureFirebaseUser(admin, account, signal)
      outcome.uid = uid
      activeSteps.set(account.handle, "Firebase sign-in")
      const session = await signIn(
        apiKey,
        account.email,
        account.password,
        signal
      )
      if (session.uid !== uid) throw new Error("Firebase UID changed")
      activeSteps.set(account.handle, "Backend provisioning")
      const result = await provision(
        apiURL,
        session.idToken,
        uid,
        account,
        scope,
        signal
      )
      if (result === "unsupported") {
        outcome.status = "unsupported"
        log(
          account.handle +
            ": Firebase login ready; backend branch has no preview-test-account endpoint"
        )
        return outcome
      }
      if (account.scenario) {
        activeSteps.set(account.handle, "Encrypted agent scenario")
        const scenario = await provisionEncryptedScenario({
          api: apiURL,
          scope,
          uid,
          email: account.email,
          password: account.password,
          idToken: session.idToken,
          signal,
        })
        outcome.scenario = scenario.scenario
        outcome.scenarioAgents = scenario.agents
        // Seed through the canonical writer only AFTER graph enrollment.
        if (account.memories) {
          const seeded = await fetch(
            `${apiURL}/api/v2/users/${encodeURIComponent(uid)}/preview-test-account`,
            {
              method: "POST",
              redirect: "error",
              signal,
              headers: {
                Authorization: `Bearer ${session.idToken}`,
                "Content-Type": "application/json",
                "X-Email": account.email,
                "X-Device-ID": DEVICE_ID,
                "X-Platform": "ci",
              },
              body: JSON.stringify({
                planTier: account.planTier,
                memories: account.memories,
              }),
            }
          )
          if (!seeded.ok)
            throw new Error(
              "Encrypted scenario memory seed failed: " + seeded.status
            )
          const seedResult = (await seeded.json()) as ProvisionResponse
          const protection = await fetch(
            `${apiURL}/api/v5/graphs/user_memories_${uid}/encryption`,
            {
              redirect: "error",
              signal,
              headers: { Authorization: `Bearer ${session.idToken}` },
            }
          )
          if (!protection.ok)
            throw new Error("Encrypted scenario protection check failed")
          const protectionState = (await protection.json()) as {
            enrolled?: boolean
            unencryptedMemories?: number
            memoryCount?: number
          }
          confirmEncryptedSeed(
            seedResult,
            protectionState,
            account.memories.count
          )
          result.memoriesInserted = seedResult.memoriesInserted
          result.memoriesSkipped = seedResult.memoriesSkipped
          result.memoriesUnavailable = seedResult.memoriesUnavailable
        }
      }
      outcome.balance = result.balance
      if (!confirmedPreviewFixture(result, account.fixtureState ?? "ready")) {
        throw new Error(
          "backend did not confirm the consent fixture; rebase the backend branch onto main"
        )
      }
      outcome.fixtureState = result.fixtureState
      outcome.termsVersion = result.termsVersion
      outcome.aiConsentVersion = result.aiConsentVersion
      if (account.memories) {
        if (result.memoriesUnavailable) outcome.memoriesUnavailable = true
        outcome.memoriesInserted = result.memoriesInserted
        outcome.memoriesSkipped = result.memoriesSkipped
      }
      if (account.backroomRole) {
        // A staff account that cannot open Backroom is the one thing a Backroom
        // preview exists to provide, so a backend that ignored the role fails
        // the mint instead of quietly minting an ordinary user.
        if (result.backroomRole !== account.backroomRole) {
          throw new Error(
            "backend did not grant the Backroom role; rebase the backend branch onto main"
          )
        }
        outcome.backroomRole = result.backroomRole
      }
      if (account.orgRole) {
        // Org QA on the admin/platform consoles is the point of the role; a
        // backend that ignored it would mint a plain personal account.
        if (result.orgRole !== account.orgRole || !result.orgSlug) {
          throw new Error(
            "backend did not seed the organization; rebase the backend branch onto main"
          )
        }
        outcome.orgRole = result.orgRole
        outcome.orgSlug = result.orgSlug
      }
      if (account.features?.length) {
        // The flag is the thing under test: a backend that ignored `features`
        // would mint an account that silently cannot see the feature.
        const missing = missingGrantedFeatures(
          account.features,
          result.features
        )
        if (missing.length) throw new Error(featuresNotGrantedMessage(missing))
        outcome.features = account.features
      }
      if (account.connections?.length) {
        // A backend branch that predates simulated apps ignores the field; an
        // account minted without them cannot exercise the flow under test.
        const missing = missingGrantedFeatures(
          account.connections,
          result.connections
        )
        if (missing.length)
          throw new Error(connectionsNotConnectedMessage(missing))
        outcome.connections = account.connections
      }
      // The account's own flags are checked too, as on the restored path: a
      // flag echoed back by provisioning may still not take effect.
      const checked = [...requiredFeatures, ...(account.features ?? [])]
      if (checked.length) {
        activeSteps.set(account.handle, "V2 access check")
        await assertAppPreviewAccess(
          apiURL,
          session.idToken,
          account,
          checked,
          signal
        )
      }
      activeSteps.delete(account.handle)
      outcome.status = "ready"
      log(
        account.handle +
          ": ready as " +
          result.planTierName +
          " with balance " +
          result.balance
      )
      return outcome
    },
    {
      concurrency: Number(process.env.PREVIEW_ACCOUNT_CONCURRENCY ?? 3),
      attempts: Number(process.env.PREVIEW_ACCOUNT_ATTEMPTS ?? 2),
      timeoutMs: Number(process.env.PREVIEW_ACCOUNT_TIMEOUT_MS ?? 75_000),
    }
  )
  const freshOutcomes = new Map<string, ProvisionOutcome>()
  for (const attempt of attempts) {
    if (attempt.value) {
      freshOutcomes.set(attempt.item.handle, attempt.value)
    } else {
      const error = attempt.error?.message ?? "unknown provisioning error"
      const outcome: ProvisionOutcome = {
        handle: attempt.item.handle,
        email: attempt.item.email,
        uid: attempt.item.uid,
        planTier: attempt.item.planTier,
        status: "failed",
        error: /timed out|abort/i.test(error)
          ? (activeSteps.get(attempt.item.handle) ?? "Persona provisioning") +
            " timed out"
          : error,
      }
      freshOutcomes.set(attempt.item.handle, outcome)
      log(attempt.item.handle + ": " + publicProvisionFailure(outcome.error))
    }
  }
  const outcomes = accounts.map(
    (account) =>
      priorOutcomes.get(account.handle) ?? freshOutcomes.get(account.handle)!
  )
  const commentInput = {
    pr,
    scope,
    apiURL,
    previewURL,
    backendBranch,
    backendSHA,
    outcomes,
    loginURL,
    rosterSource,
    databaseMode,
    prTitle: process.env.PR_TITLE,
    publicRepo: target
      ? target.repo === "ditto-assistant/ditto-app"
      : isAppPreviewScope(scope),
  }
  const comment = renderComment(commentInput)
  const publicSummary = renderPublicStepSummary(commentInput)
  if (!target) {
    writeCommentFallback(comment, publicSummary, "no token for the target PR")
  } else {
    try {
      await upsertStickyComment(target.token, target.repo, target.pr, comment)
    } catch (error) {
      if (!isAccessDenied(error)) throw error
      writeCommentFallback(
        comment,
        publicSummary,
        "token cannot write " +
          target.repo +
          "#" +
          target.pr +
          ": " +
          (error as Error).message
      )
    }
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    // ditto-app Actions summaries are public, so never write preview URLs,
    // test account emails, or internal tool links into the step summary.
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, publicSummary + "\n")
  }
  const failed = outcomes.filter((o) => o.status === "failed")
  if (failed.length) {
    throw new Error(
      failed.length +
        " preview test account(s) failed: " +
        failed.map((o) => o.handle).join(", ")
    )
  }
}

async function destroy() {
  const pr = commentPRNumber()
  const scope = currentScope()
  const admin = await adminClient()
  const uids = new Set<string>()
  const target = commentTarget()
  if (target) {
    try {
      const comment = await findStickyComment(
        target.token,
        target.repo,
        target.pr
      )
      const state = comment?.body ? decodeCommentState(comment.body) : null
      if (state?.pr === pr) for (const uid of state.uids) uids.add(uid)
    } catch (error) {
      if (!isAccessDenied(error)) throw error
      log("preview-accounts: cannot read the sticky comment; using the roster")
    }
  }
  // Also cover the roster-derived uids in case the comment was edited, deleted,
  // or written by a token this step does not have. Resolve the roster the way
  // seed() did — a PR-body override, else the roster the lane serves, else the
  // checked-in file — so a handle that only ever existed in Backroom's roster
  // is swept too, and an unresolvable roster still leaves the comment's uids.
  const secret =
    process.env.PREVIEW_TEST_ACCOUNT_SECRET ??
    "0123456789abcdef0123456789abcdef"
  // The closing PR's cleanup job has no services manifest, so an app lane
  // always sweeps the Backroom staff handles too; a uid that was never minted
  // is simply not found.
  const cleanup = await rosterCleanupUIDs(
    rosterLookup(teardownAPIURL(scope), scope, isAppPreviewScope(scope)),
    secret
  )
  if (cleanup.error) {
    log(
      "preview-accounts: cannot resolve the roster (" +
        cleanup.error +
        "); removing only the uids the comment recorded"
    )
  }
  for (const uid of cleanup.uids) uids.add(uid)
  // The comment and roster only name handles that exist today. A handle that
  // was minted earlier and then dropped from the roster would otherwise outlive
  // the preview (DITTO-1051), so also delete every login Firebase holds for
  // this scope. `local-*` scopes are excluded: their prefixes can overlap.
  let listingError: unknown
  if (scopePR(scope)) {
    try {
      for (const user of scopeLogins(await listFirebaseUsers(admin), scope))
        uids.add(user.uid)
    } catch (error) {
      listingError = error
      log("preview-accounts: cannot list Firebase users (" + error + ")")
    }
  }
  let removed = 0
  for (const uid of uids) {
    if (!uid.startsWith("preview-" + scope + "-")) continue
    if (await deleteFirebaseUser(admin, uid)) removed++
  }
  log(
    "preview-accounts: removed " +
      removed +
      " Firebase user(s) for scope " +
      scope
  )
  // The known uids are gone; fail the step so the scope is not reported clean
  // while logins the roster no longer names may remain.
  if (listingError) throw listingError
}

applyLocalDefaults()
const action = process.argv[2]
if (action === "seed") await seed()
else if (action === "destroy") await destroy()
else
  throw new Error(
    "usage: manage-preview-test-accounts.ts seed|destroy [--local]"
  )
