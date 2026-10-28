#!/usr/bin/env node
/** Trusted-main controller. Never check out or execute a notes PR's code. */
import { execFileSync } from "node:child_process"
import { appendFileSync, readFileSync, writeFileSync } from "node:fs"
import { pathToFileURL } from "node:url"

import {
  isTranslationFile,
  translationProblem,
} from "./generated-translations.mjs"

export const REPOSITORY = "ditto-assistant/ditto-app"
export const RELEASE_BOT = 316714704
export const REVIEW_BOT = 288481362
export const REQUIRED_CHECKS = new Map([
  ["validate", 15368],
  ["Depot Preview Deployment / route", 219785],
  ["Depot Preview Deployment / changes", 219785],
  ["Depot Preview Deployment / build_and_preview", 219785],
  ["Deploy Preview", 219785],
  ["Ditto Review", 3889634],
])
const SEMVER = /^\d+\.\d+\.\d+$/
const SHA = /^[a-f0-9]{40}$/
const NOTES = "src/components/WhatsNew/versions/"
const branchVersion = (ref) =>
  /^release-notes\/(?:backfill-)?v(\d+\.\d+\.\d+)$/.exec(ref)?.[1]
const compare = (a, b) => {
  const left = a.split(".").map(Number),
    right = b.split(".").map(Number)
  for (let i = 0; i < 3; i++)
    if (left[i] !== right[i]) return left[i] - right[i]
  return 0
}
const keys = (object, expected) =>
  object &&
  !Array.isArray(object) &&
  Object.keys(object).sort().join() === [...expected].sort().join()
const text = (value) => typeof value === "string" && value.trim().length > 0
function validNotes(notes) {
  return (
    keys(notes, ["sections"]) &&
    Array.isArray(notes.sections) &&
    notes.sections.length > 0 &&
    notes.sections.every(
      (section) =>
        keys(section, ["title", "features"]) &&
        text(section.title) &&
        Array.isArray(section.features) &&
        section.features.length > 0 &&
        section.features.every(
          (feature) =>
            keys(feature, ["type", "title", "description"]) &&
            ["new", "improved", "fixed"].includes(feature.type) &&
            text(feature.title) &&
            text(feature.description)
        )
    )
  )
}

export function eligible(pr) {
  return (
    pr.state === "open" &&
    !pr.draft &&
    pr.user?.id === RELEASE_BOT &&
    pr.user?.type === "Bot" &&
    pr.user.login === "ditto-release-notes[bot]" &&
    pr.base?.ref === "main" &&
    pr.base.repo?.full_name === REPOSITORY &&
    pr.head?.repo?.id === pr.base.repo.id &&
    SHA.test(pr.head.sha) &&
    Boolean(branchVersion(pr.head.ref)) &&
    pr.title.startsWith(
      `chore(release): v${branchVersion(pr.head.ref)} release notes`
    )
  )
}

/** Author and branch are only the first gate: validate the actual immutable diff. */
export function scopeProblem(snapshot, { allowEmpty = false } = {}) {
  const { pr, files, basePackage, headPackage, mainPackage, notes } = snapshot
  const version = branchVersion(pr.head.ref)
  if (!eligible(pr))
    return "not an open, first-party generated release-notes PR"
  if (files.length !== pr.changed_files || (!allowEmpty && files.length < 1))
    return "incomplete changed-file inventory"
  if (snapshot.releaseTag !== `refs/tags/v${version}`)
    return "release version has no tag"
  const expected = JSON.parse(basePackage),
    after = JSON.parse(headPackage),
    current = JSON.parse(mainPackage)
  if (
    ![expected.version, after.version, current.version].every(
      (v) => typeof v === "string" && SEMVER.test(v)
    )
  )
    return "invalid package version"
  if (
    compare(current.version, version) > 0 ||
    compare(after.version, version) > 0
  )
    return "release has been superseded by a newer package version"
  const packageChange = files.find((file) => file.filename === "package.json")
  if (packageChange) {
    if (
      packageChange.status !== "modified" ||
      after.version !== version ||
      compare(after.version, expected.version) <= 0
    )
      return "package version must advance only to the release version"
    if (
      basePackage.replace(
        /^ {2}"version": "[^"]+"/m,
        `  "version": "${version}"`
      ) !== headPackage
    )
      return "package.json changed beyond its version line"
  } else if (basePackage !== headPackage) return "unlisted package.json change"
  let count = 0
  for (const file of files) {
    if (
      file.filename === "package.json" ||
      isTranslationFile(
        file.filename,
        snapshot.translationConfig ?? { targetLocales: [] }
      )
    )
      continue
    const name = file.filename.startsWith(NOTES)
      ? file.filename.slice(NOTES.length)
      : ""
    const noteVersion = /^(\d+\.\d+\.\d+)\.json$/.exec(name)?.[1]
    if (
      !noteVersion ||
      file.status !== "added" ||
      compare(noteVersion, version) > 0
    )
      return `not a new release-notes JSON: ${file.filename}`
    if (!snapshot.notesTags.includes(noteVersion))
      return `untagged release notes: ${noteVersion}`
    if (!validNotes(notes[file.filename]))
      return `invalid notes schema: ${file.filename}`
    count++
  }
  const translationFiles = files.filter((file) =>
    isTranslationFile(
      file.filename,
      snapshot.translationConfig ?? { targetLocales: [] }
    )
  )
  if (translationFiles.length) {
    const problem = translationProblem(
      translationFiles,
      snapshot.translations,
      snapshot.translationConfig
    )
    if (problem) return problem
  }
  return count > 0 ||
    translationFiles.length > 0 ||
    (allowEmpty && files.length === 0)
    ? null
    : "no generated release content"
}

export function recoveryScopeProblem(snapshot) {
  const problem = scopeProblem(snapshot, { allowEmpty: true })
  // An old package version forbids merging, not regenerating on current main.
  return problem === "release has been superseded by a newer package version"
    ? scopeProblem(
        { ...snapshot, mainPackage: snapshot.basePackage },
        { allowEmpty: true }
      )
    : problem
}
export const recoveryTitle = (number, head) =>
  `Release content recovery #${number} ${head}`
export function recoveryDecision(snapshot) {
  const runs = (snapshot.recoveryRuns ?? []).filter(
    (run) =>
      run.head_branch === "main" &&
      run.display_title ===
        recoveryTitle(snapshot.pr.number, snapshot.pr.head.sha)
  )
  if (runs.some((run) => run.status !== "completed"))
    return {
      action: "recovering",
      reason: "regeneration is already queued or running",
    }
  if (
    runs.filter(
      (run) =>
        run.head_sha === snapshot.baseSha && run.conclusion !== "cancelled"
    ).length >= 3
  )
    return {
      action: "ignore",
      reason:
        "three recovery attempts failed to advance this head; repair the failed workflow",
    }
  return {
    action: "regenerate",
    reason: "regenerate verified release content from latest main",
  }
}

export function assess(snapshot) {
  const problem = scopeProblem(snapshot)
  if (problem && recoveryScopeProblem(snapshot))
    return { action: "ignore", reason: problem }
  if (
    !Number.isSafeInteger(snapshot.behind) ||
    snapshot.behind < 0 ||
    !SHA.test(snapshot.baseSha)
  )
    return { action: "ignore", reason: "incomplete main comparison" }
  if (
    problem ||
    snapshot.mergeState === "DIRTY" ||
    snapshot.pr.mergeable === false
  )
    return recoveryDecision(snapshot)
  if (snapshot.behind > 0) {
    if (snapshot.mergeState === "UNKNOWN" || snapshot.pr.mergeable !== true)
      return {
        action: "wait",
        reason: "awaiting branch mergeability calculation",
      }
    return {
      action: "update",
      reason: "refresh generated content onto current main before review/CI",
    }
  }
  const { pr, reviews, checks, statuses, unresolved, mergeState, comments } =
    snapshot
  const head = pr.head.sha
  // Pagination can contain reruns. The newest check per app/name is authoritative.
  const latest = new Map()
  for (const check of checks) {
    if (check.head_sha !== head) continue
    const key = `${check.app?.id}:${check.name}`
    if (!latest.has(key) || latest.get(key).id < check.id)
      latest.set(key, check)
  }
  const botReviews = reviews
    .filter(
      (review) =>
        review.commit_id === head &&
        review.user?.id === REVIEW_BOT &&
        review.user.type === "Bot" &&
        review.user.login === "ditto-code[bot]" &&
        ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(review.state)
    )
    .sort((a, b) => a.id - b.id)
  const verdict = botReviews.at(-1)
  const approved =
    verdict?.state === "APPROVED" &&
    verdict.body.includes(`<!-- ditto-review-verdict:v1:APPROVE:${head} -->`)
  const marker = `<!-- release-notes-auto-review:${head} -->`
  const requested = comments.some(
    (comment) =>
      comment.user?.id === RELEASE_BOT && comment.body.includes(marker)
  )
  // GitHub may carry an APPROVED review to a base-only merge's new commit_id
  // without changing its old signed marker. That is not a new review run.
  const reviewRunning = latest.has("3889634:Ditto Review")
  if (!approved && !requested && !reviewRunning)
    return { action: "review", reason: "request current-head Ditto Review" }
  if (!approved)
    return {
      action: "wait",
      reason: "awaiting trusted current-head Ditto Review approval",
    }
  if (unresolved !== 0)
    return { action: "wait", reason: "unresolved review threads" }
  for (const [name, app] of REQUIRED_CHECKS) {
    const check = latest.get(`${app}:${name}`)
    const skippedBuild =
      name === "Depot Preview Deployment / build_and_preview" &&
      check?.conclusion === "skipped"
    if (
      !check ||
      check.status !== "completed" ||
      (check.conclusion !== "success" && !skippedBuild)
    )
      return { action: "wait", reason: `waiting for successful ${name}` }
  }
  for (const check of latest.values()) {
    if (check.name === "Release notes auto-merge" && check.app?.id === 15368)
      continue
    if (
      check.status !== "completed" ||
      !["success", "skipped", "neutral"].includes(check.conclusion)
    )
      return { action: "wait", reason: `non-green check: ${check.name}` }
  }
  const legacy = new Map()
  for (const status of statuses)
    if (
      !legacy.has(status.context) ||
      legacy.get(status.context).id < status.id
    )
      legacy.set(status.context, status)
  if ([...legacy.values()].some((status) => status.state !== "success"))
    return { action: "wait", reason: "non-green legacy commit status" }
  // Our own in-progress check can make GitHub report UNSTABLE. Every other
  // check has already passed above; BLOCKED/UNKNOWN/DIRTY remain ineligible.
  if (!["CLEAN", "UNSTABLE"].includes(mergeState) || pr.mergeable !== true)
    return { action: "wait", reason: "GitHub has not confirmed a clean merge" }
  return {
    action: "merge",
    reason: "scope, CI, review and GitHub merge gates passed",
  }
}

/**
 * @param {string} endpoint
 * @param {{token?: string, method?: string, body?: unknown, paginate?: boolean}} [options]
 */
export function api(endpoint, options = {}) {
  const {
    token = process.env.GH_TOKEN,
    method,
    body,
    paginate = false,
  } = options
  const args = ["api", endpoint, "-H", "X-GitHub-Api-Version: 2026-03-10"]
  if (method) args.push("--method", method)
  if (body) args.push("--input", "-")
  if (paginate) args.push("--paginate", "--slurp")
  const output = execFileSync("gh", args, {
    env: { ...process.env, GH_TOKEN: token },
    input: body ? JSON.stringify(body) : undefined,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  })
  return output.trim() ? JSON.parse(output) : null
}
const pages = (endpoint) => api(endpoint, { paginate: true }).flat()
function tagRef(version, request) {
  try {
    return request(`repos/${REPOSITORY}/git/ref/tags/v${version}`).ref
  } catch (error) {
    if (error.status === 404 || /\(HTTP 404\)/.test(String(error.stderr)))
      return null
    throw error
  }
}
// Only immutable commit contents are cached; live heads, reviews and checks
// are fetched on every poll. Avoid downloading every locale again every 15s.
const contentCaches = new WeakMap()
function content(ref, filename, request = api) {
  let cache = contentCaches.get(request)
  if (!cache) {
    cache = new Map()
    contentCaches.set(request, cache)
  }
  const key = SHA.test(ref) ? `${ref}:${filename}` : null
  if (key && cache.has(key)) return cache.get(key)
  let data = request(`repos/${REPOSITORY}/contents/${filename}?ref=${ref}`)
  // GitHub Contents omits the base64 body above 1 MiB. Locale catalogs can
  // exceed that; the immutable blob API still supplies their full contents.
  if (data.encoding === "none" && SHA.test(data.sha))
    data = request(`repos/${REPOSITORY}/git/blobs/${data.sha}`)
  if (data.encoding !== "base64" || typeof data.content !== "string")
    throw new Error("Incomplete file content")
  const value = Buffer.from(data.content, "base64").toString("utf8")
  if (key) cache.set(key, value)
  return value
}
export function untrustedJSON(ref, filename, request = api) {
  try {
    return JSON.parse(content(ref, filename, request))
  } catch (error) {
    if (
      error instanceof SyntaxError ||
      error.status === 404 ||
      /\(HTTP 404\)/.test(String(error.stderr))
    )
      return null
    // Permission, network and server failures remain fatal; none mean that
    // a PR has safe scope. Malformed/missing data is a per-PR rejection.
    throw error
  }
}

export function loadSnapshot(number, request = api, { gates = true } = {}) {
  const list = (endpoint) => request(endpoint, { paginate: true }).flat()
  const pr = request(`repos/${REPOSITORY}/pulls/${number}`)
  if (!eligible(pr)) return { pr, files: [] }
  const files = list(`repos/${REPOSITORY}/pulls/${number}/files?per_page=100`)
  const main = request(`repos/${REPOSITORY}/git/ref/heads/main`).object.sha
  const comparison = request(
    `repos/${REPOSITORY}/compare/${main}...${pr.head.sha}`
  )
  if (!Number.isSafeInteger(comparison.behind_by) || comparison.behind_by < 0)
    throw new Error("Incomplete main comparison")
  const ancestor = comparison.merge_base_commit.sha
  const snapshot = {
    pr,
    files,
    baseSha: main,
    behind: comparison.behind_by,
    basePackage: content(ancestor, "package.json", request),
    headPackage: content(pr.head.sha, "package.json", request),
    mainPackage: content(main, "package.json", request),
    notes: {},
    notesTags: [],
    translationConfig: JSON.parse(
      content(main, "solid-translate.config.json", request)
    ),
    translations: {},
  }
  snapshot.releaseTag = tagRef(branchVersion(pr.head.ref), request)
  // Reject executable/unexpected files before fetching any contributor content.
  for (const file of files) {
    if (
      file.filename !== "package.json" &&
      !isTranslationFile(file.filename, snapshot.translationConfig) &&
      (!/^src\/components\/WhatsNew\/versions\/\d+\.\d+\.\d+\.json$/.test(
        file.filename
      ) ||
        file.status !== "added")
    )
      return { ...snapshot, files, notes: {} }
    if (
      file.filename !== "package.json" &&
      !isTranslationFile(file.filename, snapshot.translationConfig)
    ) {
      snapshot.notes[file.filename] = untrustedJSON(
        pr.head.sha,
        file.filename,
        request
      )
      const version = file.filename.slice(NOTES.length, -5)
      if (tagRef(version, request) === `refs/tags/v${version}`)
        snapshot.notesTags.push(version)
    }
  }
  if (
    files.some((file) =>
      isTranslationFile(file.filename, snapshot.translationConfig)
    )
  ) {
    for (const filename of [
      "src/locales/.solid-translate.lock",
      ...[
        snapshot.translationConfig.sourceLocale,
        ...snapshot.translationConfig.targetLocales,
      ].map((locale) => `src/locales/${locale}.json`),
    ]) {
      snapshot.translations[filename] = untrustedJSON(
        pr.head.sha,
        filename,
        request
      )
    }
  }
  if (recoveryScopeProblem(snapshot) || !gates) return snapshot
  snapshot.reviews = list(
    `repos/${REPOSITORY}/pulls/${number}/reviews?per_page=100`
  )
  snapshot.checks = request(
    `repos/${REPOSITORY}/commits/${pr.head.sha}/check-runs?filter=all&per_page=100`,
    { paginate: true }
  ).flatMap((page) => page.check_runs)
  snapshot.statuses = list(
    `repos/${REPOSITORY}/commits/${pr.head.sha}/statuses?per_page=100`
  )
  snapshot.comments = list(
    `repos/${REPOSITORY}/issues/${number}/comments?per_page=100`
  )
  const query = `query($endCursor:String){repository(owner:"ditto-assistant",name:"ditto-app"){pullRequest(number:${number}){mergeStateStatus reviewThreads(first:100,after:$endCursor){nodes{isResolved} pageInfo{hasNextPage endCursor}}}}}`
  snapshot.unresolved = 0
  let cursor = null
  do {
    const graph = request("graphql", {
      method: "POST",
      body: { query, variables: { endCursor: cursor } },
    })
    const pull = graph.data?.repository?.pullRequest
    if (
      graph.errors ||
      !pull?.reviewThreads?.pageInfo ||
      !Array.isArray(pull.reviewThreads.nodes)
    )
      throw new Error("Incomplete review-thread response")
    snapshot.unresolved += pull.reviewThreads.nodes.filter(
      (thread) => !thread.isResolved
    ).length
    snapshot.mergeState = pull.mergeStateStatus
    const page = pull.reviewThreads.pageInfo
    if (page.hasNextPage && (!page.endCursor || page.endCursor === cursor))
      throw new Error("Review-thread pagination did not advance")
    cursor = page.hasNextPage ? page.endCursor : null
  } while (cursor)
  if (
    scopeProblem(snapshot) ||
    snapshot.mergeState === "DIRTY" ||
    pr.mergeable === false
  ) {
    const since = new Date(Date.now() - 7 * 86400_000)
      .toISOString()
      .slice(0, 10)
    snapshot.recoveryRuns = request(
      `repos/${REPOSITORY}/actions/workflows/release-notes.yml/runs?event=workflow_dispatch&created=${encodeURIComponent(">=" + since)}&per_page=100`,
      { paginate: true }
    ).flatMap((page) => page.workflow_runs)
  }
  return snapshot
}

export function candidates(eventName, event, request = api) {
  const inventory = (endpoint) => request(endpoint, { paginate: true }).flat()
  if (eventName === "workflow_dispatch") return [Number(event.inputs?.pr)]
  if (eventName === "pull_request_target") return [event.pull_request?.number]
  if (eventName === "issue_comment")
    return event.issue?.pull_request ? [event.issue.number] : []
  if (eventName === "workflow_run") {
    if (event.workflow_run?.path === ".github/workflows/release-notes.yml")
      return inventory(
        `repos/${REPOSITORY}/pulls?state=open&base=main&per_page=100`
      )
        .filter(eligible)
        .map((pr) => pr.number)
    const numbers = (event.workflow_run?.pull_requests ?? []).map(
      (pr) => pr.number
    )
    if (numbers.length || !branchVersion(event.workflow_run?.head_branch))
      return numbers
    return inventory(
      `repos/${REPOSITORY}/pulls?state=open&base=main&head=${encodeURIComponent(`ditto-assistant:${event.workflow_run.head_branch}`)}&per_page=100`
    )
      .filter(eligible)
      .map((pr) => pr.number)
  }
  return []
}

export async function act(
  number,
  expectedHead,
  {
    writeToken,
    load = loadSnapshot,
    send = api,
    pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    attempts = 60,
  } = {}
) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const snapshot = load(number)
    if (snapshot.pr.head.sha !== expectedHead)
      return {
        action: "ignore",
        reason: "head changed; a new event must validate it",
      }
    const decision = assess(snapshot)
    console.log(`#${number} ${expectedHead.slice(0, 7)}: ${decision.reason}`)
    if (["ignore", "recovering"].includes(decision.action)) return decision
    if (decision.action === "regenerate") {
      const live = send(`repos/${REPOSITORY}/pulls/${number}`)
      if (!eligible(live) || live.head.sha !== expectedHead)
        return { action: "ignore", reason: "PR changed before regeneration" }
      send(
        `repos/${REPOSITORY}/actions/workflows/release-notes.yml/dispatches`,
        {
          method: "POST",
          // Only workflow dispatch uses the Actions token. Repo writes remain
          // on the publisher App so all normal PR/deploy events are preserved.
          token: process.env.GH_TOKEN,
          body: {
            ref: "main",
            inputs: {
              regenerate_pr: String(number),
              regenerate_head: expectedHead,
            },
          },
        }
      )
      return {
        action: "regeneration-requested",
        reason: "fresh main generation dispatched",
      }
    }
    if (decision.action === "update") {
      const live = send(`repos/${REPOSITORY}/pulls/${number}`)
      if (!eligible(live) || live.head.sha !== expectedHead)
        return { action: "ignore", reason: "PR changed before branch update" }
      try {
        send(`repos/${REPOSITORY}/pulls/${number}/update-branch`, {
          method: "PUT",
          token: writeToken,
          body: { expected_head_sha: expectedHead },
        })
      } catch (error) {
        // The branch can conflict or move after our read. Do not let its
        // 422 refusal prevent other PRs from progressing; outages stay fatal.
        if (error.status === 422 || /\(HTTP 422\)/.test(String(error.stderr)))
          return {
            action: "ignore",
            reason: "branch update refused; a fresh event must reconcile it",
          }
        throw error
      }
      // App-authenticated pushes trigger title/preview events. Those must
      // validate the new head and obtain a fresh review; never reuse approval.
      return {
        action: "update-requested",
        reason: "fresh head must pass CI and review",
      }
    }
    if (decision.action === "review") {
      send(`repos/${REPOSITORY}/issues/${number}/comments`, {
        method: "POST",
        token: writeToken,
        body: {
          body: `@ditto review\n\n<!-- release-notes-auto-review:${expectedHead} -->`,
        },
      })
    }
    if (decision.action === "merge") {
      // Refresh the head immediately before the server-side SHA guard.
      const live = send(`repos/${REPOSITORY}/pulls/${number}`)
      if (
        !eligible(live) ||
        live.head.sha !== expectedHead ||
        live.base.sha !== snapshot.baseSha
      )
        return { action: "ignore", reason: "PR or main changed before merge" }
      const result = send(`repos/${REPOSITORY}/pulls/${number}/merge`, {
        method: "PUT",
        token: writeToken,
        body: { sha: expectedHead, merge_method: "squash" },
      })
      if (result.merged !== true)
        throw new Error("GitHub refused the guarded merge")
      console.log(`Merged #${number} at ${result.sha}`)
      return { action: "merged", sha: result.sha }
    }
    if (attempt + 1 < attempts) await pause(15000)
  }
  return {
    action: "wait",
    reason: "bounded wait ended; later review/CI events can resume",
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (
    process.env.GITHUB_REPOSITORY &&
    process.env.GITHUB_REPOSITORY !== REPOSITORY
  )
    throw new Error("Unexpected repository")
  const planFile =
    process.env.AUTO_MERGE_PLAN ??
    (process.env.RUNNER_TEMP
      ? `${process.env.RUNNER_TEMP}/release-notes-automerge-plan.json`
      : ".tmp/release-notes-automerge-plan.json")
  if (process.argv.includes("--act")) {
    if (!process.env.MERGE_GITHUB_TOKEN)
      throw new Error(
        "Release-notes GitHub App token required; GITHUB_TOKEN merges would suppress deployment"
      )
    for (const { number, head } of JSON.parse(readFileSync(planFile, "utf8")))
      await act(number, head, { writeToken: process.env.MERGE_GITHUB_TOKEN })
  } else {
    const event = process.argv.includes("--pr")
      ? { inputs: { pr: process.argv[process.argv.indexOf("--pr") + 1] } }
      : JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"))
    const name = process.argv.includes("--pr")
      ? "workflow_dispatch"
      : process.env.GITHUB_EVENT_NAME
    const plan = []
    for (const number of [...new Set(candidates(name, event))]) {
      if (!Number.isSafeInteger(number) || number < 1)
        throw new Error("Invalid PR number")
      const snapshot = loadSnapshot(number)
      const decision = assess(snapshot)
      console.log(`#${number}: ${decision.action}: ${decision.reason}`)
      if (!["ignore", "recovering"].includes(decision.action))
        plan.push({ number, head: snapshot.pr.head.sha })
    }
    writeFileSync(planFile, JSON.stringify(plan))
    if (process.env.GITHUB_OUTPUT)
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        `actionable=${plan.length > 0}\n`
      )
  }
}
