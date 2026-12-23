/** Publish only freshly validated data; never merge or execute the PR tree. */
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import {
  api,
  fetchReviewThread,
  fetchReviewThreads,
  isReviewBotOnlyThread,
} from "./auto-merge-release-notes.mjs"
import {
  readRecoverySnapshot,
  type Recovery,
  validateRecovery,
} from "./prepare-release-recovery"

export function recoveryCommit(
  base: string,
  oldHead: string,
  tree: string,
  git: (args: string[]) => string
): string {
  for (const sha of [base, oldHead, tree])
    if (!/^[a-f0-9]{40}$/.test(sha))
      throw new Error("Invalid recovery Git identity")
  return git([
    "-c",
    "user.name=ditto-bot",
    "-c",
    "user.email=bot@heyditto.ai",
    "commit-tree",
    tree,
    "-p",
    oldHead,
    "-p",
    base,
    "-m",
    "chore(release): regenerate release content from latest main",
  ]).trim()
}

/**
 * Resolve unresolved review threads authored exclusively by `ditto-code[bot]`
 * from an earlier head after pushing a regenerated tree. Human threads and any
 * thread with comments newer than `pushStartedAtIso` are never touched. Fresh
 * Ditto Review runs on the new head and will re-flag any remaining defect.
 */
export function resolveSupersededBotThreads(
  number: number,
  pushStartedAtIso: string,
  request = api
): string[] {
  const cutoff = Date.parse(pushStartedAtIso)
  const { threads } = fetchReviewThreads(number, request)
  const resolved: string[] = []
  const mutation =
    "mutation($threadId:ID!){resolveReviewThread(input:{threadId:$threadId}){thread{id isResolved}}}"
  for (const thread of threads) {
    if (thread.isResolved || !thread.id || !isReviewBotOnlyThread(thread))
      continue
    // Re-fetch live state for this thread only (paginating all comments) before
    // resolving so a human reply arriving after initial inventory is never resolved.
    const current = fetchReviewThread(thread.id, request)
    if (
      !current ||
      current.isResolved ||
      !current.id ||
      !isReviewBotOnlyThread(current)
    )
      continue
    const comments = (current.comments?.nodes ?? []) as { createdAt?: string }[]
    const allBeforePush =
      comments.length > 0 &&
      comments.every((comment: { createdAt?: string }) => {
        const ts = Date.parse(comment?.createdAt ?? "")
        return Number.isFinite(ts) && ts <= cutoff
      })
    if (!allBeforePush) continue
    const result = request("graphql", {
      method: "POST",
      body: { query: mutation, variables: { threadId: current.id } },
    })
    if (result?.errors?.length) {
      throw new Error(
        `Failed to resolve bot review thread ${current.id}: ${result.errors.map((e: { message?: string }) => e.message).join("; ")}`
      )
    }
    if (result?.data?.resolveReviewThread?.thread?.isResolved) {
      resolved.push(current.id)
    }
  }
  return resolved
}

if (import.meta.main) {
  const [planFile, version] = process.argv.slice(2)
  const plan = JSON.parse(readFileSync(planFile, "utf8")) as {
    version: string
    recovery?: Recovery
  }
  const recovery = plan.recovery
  if (!recovery) throw new Error("Missing immutable recovery identity")
  if (!process.env.GH_TOKEN) throw new Error("Publisher App token required")
  const snapshot = readRecoverySnapshot(recovery.number)
  validateRecovery(snapshot, recovery)
  if (!version) {
    // Main is already complete. Retain the branch, and only retire the PR
    // when all of its previously added notes exist in this validated tree.
    if (!Object.keys(snapshot.notes).every((filename) => existsSync(filename)))
      throw new Error("Regeneration omitted existing pending notes")
    const live = api(`repos/ditto-assistant/ditto-app/pulls/${recovery.number}`)
    if (live.head.sha !== recovery.head || live.state !== "open")
      throw new Error("Recovery head moved")
    api(`repos/ditto-assistant/ditto-app/pulls/${recovery.number}`, {
      method: "PATCH",
      body: { state: "closed" },
    })
    const after = api(
      `repos/ditto-assistant/ditto-app/pulls/${recovery.number}`
    )
    if (after.head.sha !== recovery.head) {
      api(`repos/ditto-assistant/ditto-app/pulls/${recovery.number}`, {
        method: "PATCH",
        body: { state: "open" },
      })
      throw new Error("Recovery head moved during close; PR restored")
    }
    console.log("handled=true")
  } else if (recovery.branch !== `release-notes/v${version}`) {
    // A newer tag uses its own canonical PR. The normal publisher retires
    // this older PR only after the complete replacement exists.
    console.log("handled=false")
  } else {
    const git = (args: string[]) =>
      execFileSync("git", args, {
        encoding: "utf8",
        maxBuffer: 32 * 1024 * 1024,
      })
    const authed = (args: string[]) =>
      git([
        "-c",
        "credential.helper=",
        "-c",
        'credential.helper=!f() { echo "username=x-access-token"; echo "password=${GH_TOKEN}"; }; f',
        ...args,
      ])
    const base = git(["rev-parse", "HEAD"]).trim()
    // HEAD is a fresh main checkout. Its index contains only the data that
    // check-generated-release-diff just accepted, never code from oldHead.
    git([
      "add",
      "package.json",
      "src/locales",
      "src/components/WhatsNew/versions",
    ])
    const tree = git(["write-tree"]).trim()
    authed([
      "fetch",
      "https://github.com/ditto-assistant/ditto-app.git",
      recovery.head,
    ])
    const commit = recoveryCommit(base, recovery.head, tree, git)
    const live = api(`repos/ditto-assistant/ditto-app/pulls/${recovery.number}`)
    if (live.head.sha !== recovery.head || live.state !== "open")
      throw new Error("Recovery head moved")
    // Prove history is preserved, then use a lease as a server-side head
    // guard (even a concurrent reset to our main parent must be rejected).
    git(["merge-base", "--is-ancestor", recovery.head, commit])
    const pushStartedAt = new Date().toISOString()
    authed([
      "push",
      `--force-with-lease=refs/heads/${recovery.branch}:${recovery.head}`,
      "https://github.com/ditto-assistant/ditto-app.git",
      `${commit}:refs/heads/${recovery.branch}`,
    ])
    try {
      const resolved = resolveSupersededBotThreads(
        recovery.number,
        pushStartedAt
      )
      if (resolved.length) {
        console.error(
          `Resolved ${resolved.length} superseded Ditto Review bot thread(s) on #${recovery.number}`
        )
      }
    } catch (error) {
      // Never fail publication after the new commit is already pushed;
      // surface clearly so logs show why any thread stayed open.
      console.error(
        `Warning: could not resolve superseded bot review threads on #${recovery.number}: ${error instanceof Error ? error.message : String(error)}`
      )
    }
    console.log("handled=true")
  }
}
