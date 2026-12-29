import { appendFileSync, readFileSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { FirebasePreviews, previewSites } from "./firebase-preview-channels"

export type API = <T>(route: string, body?: unknown) => Promise<T>
type PR = {
  number: number
  state: string
  body: string | null
  closed_at: string | null
  head: { sha: string; repo: { full_name: string } | null }
}
type Event = {
  action?: string
  ref?: string
  before?: string
  after?: string
  pull_request?: PR
  inputs?: { pr_number?: string }
  repository: { full_name: string; default_branch: string }
}
const repository = "ditto-assistant/ditto-app"
const root = `repos/${repository}`
const depotMarker = "<!-- depot-preview-cleanup-v2 -->"
const githubMarker = "<!-- github-preview-cleanup-v1 -->"

async function pages<T>(api: API, route: string): Promise<T[]> {
  const all: T[] = []
  for (let page = 1; page <= 20; page++) {
    const batch = await api<T[]>(`${route}?per_page=100&page=${page}`)
    all.push(...batch)
    if (batch.length < 100) return all
  }
  throw new Error(
    "Preview cleanup pagination limit exceeded; refusing a partial scan"
  )
}

export function isReconcileRun(eventName: string, event: Event): boolean {
  return (
    eventName === "schedule" ||
    (eventName === "workflow_dispatch" &&
      !(event.inputs?.pr_number ?? "").trim())
  )
}

export function selectReconcileBatch(
  eligible: readonly number[],
  limit = 50,
  runNumber = 0
): { batch: number[]; deferred: number } {
  if (eligible.length <= limit) return { batch: [...eligible], deferred: 0 }
  const step =
    Number.isFinite(runNumber) && runNumber > 0 ? Math.trunc(runNumber) : 0
  const offset = (step * limit) % eligible.length
  const rotated = [...eligible.slice(offset), ...eligible.slice(0, offset)]
  return {
    batch: rotated.slice(0, limit),
    deferred: eligible.length - limit,
  }
}

export async function discoverCleanupPRs(
  eventName: string,
  event: Event,
  api: API
): Promise<number[]> {
  if (event.repository.full_name !== repository)
    throw new Error("Unexpected repository")
  const numbers = new Set<number>()
  if (eventName === "push") {
    if (event.ref !== `refs/heads/${event.repository.default_branch}`) return []
    if (
      ![event.before, event.after].every(
        (sha) => /^[a-f0-9]{40}$/.test(sha ?? "") && !/^0+$/.test(sha!)
      )
    )
      throw new Error("Cleanup requires a complete push commit range")
    let complete = false
    for (let page = 1; page <= 20; page++) {
      const comparison = await api<{ commits: { sha: string }[] }>(
        `${root}/compare/${event.before}...${event.after}?per_page=100&page=${page}`
      )
      for (const commit of comparison.commits) {
        if (!/^[a-f0-9]{40}$/.test(commit.sha))
          throw new Error("Invalid commit SHA")
        const prs = await pages<PR>(api, `${root}/commits/${commit.sha}/pulls`)
        for (const pr of prs) numbers.add(pr.number)
      }
      if (comparison.commits.length < 100) {
        complete = true
        break
      }
    }
    if (!complete)
      throw new Error("Cleanup push range exceeds pagination limit")
  } else if (eventName === "pull_request" && event.action === "closed") {
    if (event.pull_request?.head.repo?.full_name === repository)
      numbers.add(event.pull_request.number)
  } else if (eventName === "workflow_dispatch") {
    const raw = (event.inputs?.pr_number ?? "").trim()
    if (!/^[1-9][0-9]*$/.test(raw)) throw new Error("A PR number is required")
    numbers.add(Number(raw))
  } else throw new Error("Unsupported cleanup event")
  if (
    [...numbers].some((n) => !Number.isSafeInteger(n) || n <= 0) ||
    numbers.size > 50
  )
    throw new Error("Invalid or oversized cleanup candidate set")
  return [...numbers].sort((a, b) => a - b)
}

async function content(api: API, file: string, ref?: string): Promise<string> {
  const data = await api<{ content: string }>(
    `${root}/contents/${file}${ref ? `?ref=${encodeURIComponent(ref)}` : ""}`
  )
  return Buffer.from(data.content, "base64").toString("utf8")
}

export async function eligibleCleanupPR(
  number: number,
  api: API,
  reconcile = false
): Promise<PR | null> {
  if (!Number.isSafeInteger(number) || number <= 0)
    throw new Error("Invalid PR number")
  const pr = await api<PR>(`${root}/pulls/${number}`)
  // Re-read after waiting for the per-PR deployment lock. A reopened PR must
  // never lose its accounts/backend because an earlier close was queued.
  if (
    pr.number !== number ||
    pr.state !== "closed" ||
    !pr.closed_at ||
    pr.head.repo?.full_name !== repository
  )
    return null
  const { provider } = JSON.parse(
    await content(api, ".github/preview-deployer.json")
  ) as { provider: string }
  if (provider === "paused") return null
  if (provider !== "github") throw new Error("Invalid preview owner")
  if (reconcile) return pr
  const comments = await pages<{
    body: string
    performed_via_github_app?: { id: number } | null
    user?: { id: number }
  }>(api, `${root}/issues/${number}/comments`)
  const close = `\n${pr.head.sha} ${pr.closed_at}\n`
  if (
    comments.some((comment) => {
      const app = comment.performed_via_github_app?.id
      return (
        (app === 219785 && comment.body.startsWith(depotMarker + close)) ||
        ((app === 15368 || comment.user?.id === 41898282) &&
          comment.body.startsWith(githubMarker + close))
      )
    })
  )
    return null
  return pr
}

export async function cleanupPreview(
  number: number,
  api: API,
  execute: (
    pr: PR,
    stage: "accounts" | "channel" | "domain" | "backend"
  ) => Promise<void>
): Promise<boolean> {
  const pr = await eligibleCleanupPR(number, api)
  if (!pr) return false
  const failures: string[] = []
  // Accounts need the still-live backend roster; domain/backend teardown must
  // still run after an account failure. A receipt requires ALL stages to pass.
  for (const stage of ["accounts", "channel", "domain", "backend"] as const) {
    try {
      await execute(pr, stage)
    } catch {
      failures.push(stage)
    }
  }
  if (failures.length)
    throw new Error(`Preview cleanup failed: ${failures.join(", ")}`)
  await api(`${root}/issues/${number}/comments`, {
    body: `${githubMarker}\n${pr.head.sha} ${pr.closed_at}\n\nRemoved this closed PR's preview accounts, Firebase Hosting channels, Firebase Auth domain, and ephemeral backend.`,
  })
  return true
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * GitHub REST client for cleanup. A close event runs this job once, so a
 * transient 5xx or network error used to drop that PR's cleanup for good
 * (a `discover` 500 for ditto-app#2799 did; DITTO-1051). GETs are retried with
 * backoff on 5xx/429 and network errors; 4xx answers and POSTs are not, so a
 * receipt comment is never posted twice.
 */
export function githubAPI(
  token: string,
  fetcher: typeof fetch = fetch,
  wait: (ms: number) => Promise<unknown> = sleep,
  delays: readonly number[] = [2_000, 5_000, 15_000]
): API {
  return async <T>(route: string, body?: unknown): Promise<T> => {
    const method = body ? "POST" : "GET"
    for (let attempt = 0; ; attempt++) {
      const retry = method === "GET" && attempt < delays.length
      let response: Response
      try {
        response = await fetcher(`https://api.github.com/${route}`, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            "Content-Type": "application/json",
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        })
      } catch (error) {
        if (!retry) throw error
        console.log(`GitHub ${route}: ${error}; retrying`)
        await wait(delays[attempt])
        continue
      }
      if (response.ok) return (await response.json()) as T
      if (retry && (response.status >= 500 || response.status === 429)) {
        console.log(`GitHub API ${response.status} for ${route}; retrying`)
        // Release the connection instead of leaving it to the GC.
        await response.body?.cancel().catch(() => {})
        await wait(delays[attempt])
        continue
      }
      // Callers handle some of these (a 404 in eligibleCleanupPR) and carry on.
      await response.body?.cancel().catch(() => {})
      throw Object.assign(
        new Error(`GitHub API ${response.status} for ${route}`),
        { status: response.status }
      )
    }
  }
}

function accessToken(): string {
  const result = spawnSync("bun", ["scripts/firebase-auth-access-token.ts"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  })
  if (result.error || result.status !== 0 || !result.stdout.trim())
    throw new Error("Firebase token exchange failed")
  return result.stdout.trim()
}
function firebase(): FirebasePreviews {
  return new FirebasePreviews(accessToken())
}
// Each preview site registers <site>--pr<N>-*.web.app with Firebase Auth.
export function removeDomains(
  number: number,
  token = accessToken(),
  spawn: typeof spawnSync = spawnSync
) {
  for (const site of previewSites) {
    const result = spawn(
      "bash",
      ["scripts/sync-firebase-auth-domains.sh", "--remove-pr", String(number)],
      {
        env: {
          ...process.env,
          FIREBASE_ACCESS_TOKEN: token,
          FIREBASE_HOSTING_SITE: site,
        },
        stdio: "inherit",
      }
    )
    if (result.error || result.status !== 0)
      throw new Error(`Auth domain cleanup failed for ${site}`)
  }
}

async function main() {
  if (process.env.GITHUB_REPOSITORY !== repository)
    throw new Error("Unexpected repository")
  const token = process.env.GITHUB_TOKEN
  if (!token) throw new Error("GITHUB_TOKEN is required")
  const api = githubAPI(token)
  if (process.argv[2] === "discover") {
    const eventName = process.env.GITHUB_EVENT_NAME!
    const event = JSON.parse(
      readFileSync(process.env.GITHUB_EVENT_PATH!, "utf8")
    ) as Event
    const reconcile = isReconcileRun(eventName, event)
    const candidates = reconcile
      ? await firebase().candidates()
      : await discoverCleanupPRs(eventName, event, api)
    const eligible: number[] = []
    for (const n of candidates)
      if (await eligibleCleanupPR(n, api, reconcile)) eligible.push(n)
    let selected = eligible
    if (reconcile) {
      const { batch, deferred } = selectReconcileBatch(
        eligible,
        50,
        Number(process.env.GITHUB_RUN_NUMBER ?? 0)
      )
      selected = batch
      if (deferred > 0)
        console.log(
          `Cleanup backlog (${eligible.length}) exceeds 50; processing ${batch.length} this run (${deferred} deferred)`
        )
    } else if (eligible.length > 50)
      throw new Error("Cleanup backlog exceeds 50 PRs; inspect before retrying")
    appendFileSync(
      process.env.GITHUB_OUTPUT!,
      `prs=${JSON.stringify(selected)}\nmode=${reconcile ? "reconcile" : "full"}\n`
    )
    console.log(
      `Cleanup mode=${reconcile ? "reconcile" : "full"} candidates=${candidates.length} eligible=${eligible.length} selected=${selected.length}`
    )
  } else if (process.argv[2] === "cleanup") {
    const number = Number(process.env.PR_NUMBER)
    const reconcile =
      process.env.CLEANUP_MODE === "reconcile" ||
      process.env.GITHUB_EVENT_NAME === "schedule"
    if (reconcile) {
      const pr = await eligibleCleanupPR(number, api, true)
      if (!pr) return
      await firebase().removeChannels(number)
      removeDomains(number)
      // The close-time run may never have reached its accounts stage; the
      // sweep re-reads the PR state and only deletes this closed scope.
      const sweep = spawnSync(
        "bun",
        [
          "scripts/preview-account-sweep.ts",
          "--scope",
          `pr${number}`,
          "--apply",
        ],
        { stdio: "inherit" }
      )
      if (sweep.error || sweep.status !== 0)
        throw new Error(`PR ${number}: preview account sweep failed`)
      console.log(`PR ${number}: reconciled Firebase preview URLs and logins`)
      return
    }
    const cleaned = await cleanupPreview(number, api, async (pr, stage) => {
      const env = {
        ...process.env,
        PR_NUMBER: String(pr.number),
        PR_BODY: pr.body ?? "",
      }
      const run = (args: string[]) => {
        const result = spawnSync(args[0], args.slice(1), {
          env,
          stdio: "inherit",
        })
        if (result.error || result.status !== 0)
          throw new Error(`${stage} command failed`)
      }
      if (stage === "accounts")
        run(["bun", "scripts/manage-preview-test-accounts.ts", "destroy"])
      else if (stage === "channel") await firebase().removeChannels(pr.number)
      else if (stage === "backend")
        run(["bun", "scripts/manage-preview-backend.ts", "destroy"])
      else removeDomains(pr.number)
    })
    console.log(
      `PR ${number}: ${cleaned ? "cleanup completed" : "skipped (open, other owner, paused, or already cleaned)"}`
    )
  } else throw new Error("Usage: preview-cleanup.ts discover|cleanup")
}
if (import.meta.main) await main()
