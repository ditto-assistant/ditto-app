import { test } from "node:test"
import assert from "node:assert/strict"
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { execFileSync } from "node:child_process"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { createHash } from "node:crypto"
import {
  act,
  api,
  assess,
  candidates,
  eligible,
  fetchReviewThreads,
  ignoredNotice,
  isReviewBotOnlyThread,
  loadSnapshot,
  recoveryTitle,
  RELEASE_BOT,
  REQUIRED_CHECKS,
  REVIEW_BOT,
  tagRef,
  untrustedJSON,
} from "./auto-merge-release-notes.mjs"

const head = "a".repeat(40),
  base = "b".repeat(40),
  main = "c".repeat(40)
const filename = "src/components/WhatsNew/versions/2.5.2.json"
const pkg = (version) =>
  `{\n  "name": "ditto-pwa",\n  "version": "${version}",\n  "private": true\n}\n`
const notes = {
  sections: [
    {
      title: "Chat",
      features: [
        {
          type: "fixed",
          title: "App connections",
          description: "Start authorization from the chat card.",
        },
      ],
    },
  ],
}
function fixture() {
  return {
    pr: {
      number: 123,
      state: "open",
      draft: false,
      changed_files: 2,
      mergeable: true,
      user: { id: RELEASE_BOT, type: "Bot", login: "ditto-release-notes[bot]" },
      title: "chore(release): v2.5.2 release notes and backfill",
      head: {
        ref: "release-notes/backfill-v2.5.2",
        sha: head,
        repo: { id: 433285336 },
      },
      base: {
        ref: "main",
        sha: base,
        repo: { id: 433285336, full_name: "ditto-assistant/ditto-app" },
      },
    },
    files: [
      { filename: "package.json", status: "modified" },
      { filename, status: "added" },
    ],
    baseSha: base,
    behind: 0,
    basePackage: pkg("2.1.5"),
    headPackage: pkg("2.5.2"),
    mainPackage: pkg("2.1.5"),
    releaseTag: "refs/tags/v2.5.2",
    notesTags: ["2.5.2"],
    notes: { [filename]: structuredClone(notes) },
    reviews: [
      {
        id: 1,
        commit_id: head,
        state: "APPROVED",
        user: { id: REVIEW_BOT, type: "Bot", login: "ditto-code[bot]" },
        body: `<!-- ditto-review-verdict:v1:APPROVE:${head} -->`,
      },
    ],
    previewProvider: "github",
    checks: [...REQUIRED_CHECKS].map(([name, id], i) => ({
      id: i + 1,
      name,
      app: { id },
      head_sha: head,
      status: "completed",
      conclusion: "success",
    })),
    statuses: [],
    unresolved: 0,
    mergeState: "CLEAN",
    comments: [],
  }
}

test("complete generated translations merge with notes or on their own; malformed data stays blocked", () => {
  const s = fixture()
  s.translationConfig = { sourceLocale: "en", targetLocales: ["es"] }
  s.translations = {
    "src/locales/en.json": { Hello: "Hello" },
    "src/locales/es.json": { Hello: "Hola" },
    "src/locales/.solid-translate.lock": {
      version: 1,
      sourceLocale: "en",
      keys: {
        Hello: {
          source: "Hello",
          hash: createHash("sha256").update("Hello").digest("hex").slice(0, 16),
        },
      },
    },
  }
  s.files.push({ filename: "src/locales/es.json", status: "modified" })
  s.pr.changed_files++
  assert.equal(assess(s).action, "merge")
  // An incomplete catalog never merges; it is rebuilt from main instead.
  const partial = structuredClone(s)
  partial.translations["src/locales/es.json"] = {}
  assert.equal(assess(partial).action, "regenerate")
  const malformed = structuredClone(s)
  malformed.translations["src/locales/es.json"] = ["Hola"]
  assert.equal(assess(malformed).action, "ignore")
  s.files = s.files.slice(2)
  s.pr.changed_files = 1
  s.basePackage = s.headPackage = s.mainPackage = pkg("2.5.2")
  assert.equal(assess(s).action, "merge")
  s.files.push({ filename: "src/locales/evil.ts", status: "added" })
  s.pr.changed_files++
  assert.equal(assess(s).action, "ignore")
})

test("the controller's own running check cannot deadlock the merge", () => {
  const s = fixture()
  s.mergeState = "UNSTABLE"
  s.checks.push({
    id: 99,
    head_sha: head,
    app: { id: 15368 },
    name: "Release notes auto-merge",
    status: "in_progress",
  })
  assert.equal(assess(s).action, "merge")
  for (const state of ["UNKNOWN", "BLOCKED", "DRAFT"]) {
    s.mergeState = state
    assert.equal(assess(s).action, "wait")
  }
})

test("workflow executes trusted code and keeps App writes separate from read-only classification", () => {
  const workflow = readFileSync(
    new URL(
      "../../.github/workflows/release-notes-auto-merge.yml",
      import.meta.url
    ),
    "utf8"
  )
  assert.doesNotMatch(workflow, /^  pull_request_target:/m)
  assert.match(workflow, /ref: main/)
  assert.match(workflow, /persist-credentials: false/)
  assert.match(
    workflow,
    /bun test \.\/scripts\/release\/auto-merge-release-notes\.test\.mjs/
  )
  assert.match(workflow, /contents: read/)
  assert.match(workflow, /pull-requests: read/)
  assert.match(
    workflow,
    /MERGE_GITHUB_TOKEN: \$\{\{ steps\.app\.outputs\.token \}\}/
  )
  assert.doesNotMatch(
    workflow,
    /contents: write|pull-requests: write|pull_request_review:|secrets: inherit/
  )
})

test("only a real first-party notes PR can enter automation", () => {
  assert.equal(eligible(fixture().pr), true)
  for (const change of [
    (s) => {
      s.pr.head.repo.id = 999
    },
    (s) => {
      s.pr.user.id = 999
    },
    (s) => {
      s.pr.user.login = "lookalike[bot]"
    },
    (s) => {
      s.pr.user.type = "User"
    },
    (s) => {
      s.pr.head.ref = "codex/feature"
    },
    (s) => {
      s.pr.base.ref = "v2"
    },
    (s) => {
      s.pr.state = "closed"
    },
    (s) => {
      s.pr.draft = true
    },
  ]) {
    const s = fixture()
    change(s)
    assert.equal(assess(s).action, "ignore")
  }
})

test("all scope boundaries are checked even for the trusted author", () => {
  for (const change of [
    (s) => {
      s.files.push({ filename: ".github/workflows/evil.yml", status: "added" })
      s.pr.changed_files++
    },
    (s) => {
      s.files[1].status = "modified"
    },
    (s) => {
      s.files[1].filename = "src/components/WhatsNew/versions/../../evil.json"
    },
    (s) => {
      s.headPackage = s.headPackage.replace(
        '"private": true',
        '"private": false'
      )
    },
    (s) => {
      s.pr.changed_files++
    },
    (s) => {
      s.releaseTag = "refs/tags/v2.5.1"
    },
    (s) => {
      s.notesTags = []
    },
    (s) => {
      s.notes[filename].sections = []
    },
    (s) => {
      s.notes[filename].sections[0].features[0].type = "internal"
    },
    (s) => {
      s.notes[filename].script = "unreviewed metadata"
    },
  ]) {
    const s = fixture()
    change(s)
    assert.equal(assess(s).action, "ignore")
  }
})

test("no notes means no automatic version-only merge", () => {
  const s = fixture()
  s.files.pop()
  s.pr.changed_files = 1
  assert.equal(assess(s).action, "ignore")
})

test("notes-only backfill works without downgrading a newer package", () => {
  const s = fixture()
  s.files.shift()
  s.pr.changed_files = 1
  s.basePackage = s.headPackage = s.mainPackage = pkg("2.5.2")
  assert.equal(assess(s).action, "merge")
})

test("generated releases validate the live title even without a PR Title run", () => {
  const s = fixture()
  s.checks = s.checks.filter((check) => check.name !== "validate")
  assert.equal(assess(s).action, "merge")
  s.pr.title += "\ninvalid second line"
  assert.equal(eligible(s.pr), false)
  assert.equal(assess(s).action, "ignore")
})

test("a title result cannot substitute for the active GitHub Actions fast gate", () => {
  const s = fixture()
  s.checks = s.checks.filter((check) => check.name !== "fast-gate")
  s.checks.push({ ...s.checks[0], name: "validate" })
  assert.equal(assess(s).reason, "waiting for successful fast-gate")
})

test("every named CI job is required; absent checks never mean green", () => {
  for (const [name] of REQUIRED_CHECKS) {
    const s = fixture()
    s.checks = s.checks.filter((check) => check.name !== name)
    assert.notEqual(assess(s).action, "merge", name)
  }
})

test("same check name from the wrong App cannot authorize a merge", () => {
  const s = fixture()
  s.checks[0].app.id = 999
  assert.equal(assess(s).action, "wait")
})

test("neutral or pending reviews/checks cannot masquerade as passing", () => {
  for (const change of [
    (s) => {
      s.reviews[0].commit_id = base
    },
    (s) => {
      s.reviews[0].user.id = 999
    },
    (s) => {
      s.reviews[0].body = "approved"
    },
    (s) => {
      s.reviews[0].state = "DISMISSED"
    },
    (s) => {
      s.checks[0].head_sha = base
    },
    (s) => {
      s.checks[0].status = "in_progress"
    },
    (s) => {
      s.checks[0].conclusion = "neutral"
    },
    (s) => {
      s.unresolved = 1
    },
    (s) => {
      s.mergeState = "UNKNOWN"
    },
    (s) => {
      s.pr.mergeable = false
    },
    (s) => {
      s.statuses = [{ id: 1, context: "external", state: "pending" }]
    },
    (s) => {
      s.checks.push({
        ...s.checks[0],
        id: 99,
        name: "another test",
        conclusion: "failure",
      })
    },
  ]) {
    const s = fixture()
    change(s)
    assert.notEqual(assess(s).action, "merge")
  }
})

test("the latest rerun and latest trusted verdict win", () => {
  const s = fixture()
  s.checks.push({ ...s.checks[0], id: 99, conclusion: "failure" })
  assert.equal(assess(s).action, "wait")
  s.checks.push({ ...s.checks[0], id: 100 })
  assert.equal(assess(s).action, "merge")
  s.reviews.push({ ...s.reviews[0], id: 2, state: "CHANGES_REQUESTED" })
  assert.equal(assess(s).action, "wait")
})

test("the trusted preview owner determines which exact-head checks qualify", () => {
  const s = fixture()
  assert.equal(assess(s).action, "merge")
  const deploy = s.checks.find((c) => c.name === "Deploy Preview")
  deploy.app.id = 219785
  assert.equal(assess(s).action, "wait")
  deploy.app.id = 15368
  s.previewProvider = "paused"
  assert.equal(assess(s).action, "wait")
})

test("a skipped preview build requires a successfully published current-head preview", () => {
  const s = fixture()
  s.checks.find((c) => c.name.endsWith("build_and_preview")).conclusion =
    "skipped"
  assert.equal(assess(s).action, "merge")
  s.checks = s.checks.filter((c) => c.name !== "Deploy Preview")
  assert.equal(assess(s).action, "wait")
})

test("per-head review requests are deduplicated by trusted identity", () => {
  const s = fixture()
  s.reviews = []
  s.checks = s.checks.filter((c) => c.name !== "Ditto Review")
  assert.equal(assess(s).action, "review")
  s.comments = [
    { user: { id: 123 }, body: `<!-- release-notes-auto-review:${head} -->` },
  ]
  assert.equal(assess(s).action, "review")
  s.comments[0].user.id = RELEASE_BOT
  assert.equal(assess(s).action, "wait")
})

test("writes are an exact-head merge only after fresh guards pass", async () => {
  const sent = [],
    s = fixture()
  const result = await act(123, head, {
    writeToken: "test-only-token",
    load: () => s,
    attempts: 1,
    send: (endpoint, options) => {
      sent.push({ endpoint, options })
      if (endpoint.endsWith("/git/ref/heads/main"))
        return { object: { sha: base } }
      return endpoint.endsWith("/merge") ? { merged: true, sha: base } : s.pr
    },
  })
  assert.equal(result.action, "merged")
  assert.equal(sent.length, 3)
  assert.match(sent[1].endpoint, /\/git\/ref\/heads\/main$/)
  assert.deepEqual(sent[2].options.body, { sha: head, merge_method: "squash" })
  assert.equal(sent[2].options.token, "test-only-token")
})

test("a push between the initial gate and final API read aborts the merge", async () => {
  const sent = [],
    s = fixture()
  const result = await act(123, head, {
    load: () => s,
    attempts: 1,
    send: (endpoint) => {
      sent.push(endpoint)
      return { ...s.pr, head: { ...s.pr.head, sha: base } }
    },
  })
  assert.equal(result.action, "ignore")
  assert.equal(sent.length, 1)
})

test("invalid scope and non-green CI never invoke a write", async () => {
  for (const change of [
    (s) => {
      s.pr.head.sha = base
    },
    (s) => {
      s.pr.user.id = 999
    },
    (s) => {
      s.checks[0].conclusion = "failure"
    },
  ]) {
    const s = fixture()
    change(s)
    const sent = []
    const result = await act(123, head, {
      load: () => s,
      attempts: 1,
      send: (...args) => sent.push(args),
    })
    assert.notEqual(result.action, "merged")
    assert.equal(sent.length, 0)
  }
})

test("a review is requested once, and the wait resumes through real gates", async () => {
  const s = fixture(),
    sent = []
  let count = 0
  const result = await act(123, head, {
    writeToken: "test-only-token",
    attempts: 2,
    pause: async () => {},
    load: () => {
      const value = structuredClone(s)
      if (count++ === 0) {
        value.reviews = []
        value.checks = value.checks.filter((c) => c.name !== "Ditto Review")
      }
      return value
    },
    send: (endpoint, options) => {
      sent.push({ endpoint, options })
      if (endpoint.endsWith("/git/ref/heads/main"))
        return { object: { sha: base } }
      return endpoint.endsWith("/merge") ? { merged: true, sha: base } : s.pr
    },
  })
  assert.equal(result.action, "merged")
  assert.equal(
    sent[0].options.body.body,
    `@ditto review\n\n<!-- release-notes-auto-review:${head} -->`
  )
  assert.equal(
    sent.filter((request) => request.endpoint.endsWith("/comments")).length,
    1
  )
})

test("GitHub rejection is never reported as a merge", async () => {
  await assert.rejects(
    act(123, head, {
      load: () => fixture(),
      attempts: 1,
      send: (endpoint) => {
        if (endpoint.endsWith("/git/ref/heads/main"))
          return { object: { sha: base } }
        return endpoint.endsWith("/merge") ? { merged: false } : fixture().pr
      },
    }),
    /refused/
  )
})

test("complete REST inventories and all GraphQL thread pages are inspected", () => {
  const s = fixture(),
    queried = []
  const request = (endpoint, options) => {
    queried.push([endpoint, options])
    if (endpoint === "graphql")
      return {
        data: {
          repository: {
            pullRequest: {
              mergeStateStatus: "CLEAN",
              reviewThreads: options.body.variables.endCursor
                ? {
                    nodes: [{ isResolved: false }],
                    pageInfo: { hasNextPage: false, endCursor: null },
                  }
                : {
                    nodes: Array.from({ length: 100 }, () => ({
                      isResolved: true,
                    })),
                    pageInfo: { hasNextPage: true, endCursor: "next" },
                  },
            },
          },
        },
      }
    if (endpoint.endsWith("/pulls/123")) return s.pr
    if (endpoint.includes("/files?")) {
      assert.equal(options.paginate, true)
      return [[s.files[0]], [s.files[1]]]
    }
    if (endpoint.includes("/compare/"))
      return { behind_by: 0, merge_base_commit: { sha: base } }
    if (endpoint.endsWith("/git/ref/heads/main"))
      return { object: { sha: main } }
    if (endpoint.includes("/git/ref/tags/")) return { ref: "refs/tags/v2.5.2" }
    if (endpoint.includes("/git/blobs/"))
      return {
        encoding: "base64",
        content: Buffer.from(s.headPackage).toString("base64"),
      }
    if (endpoint.includes("/contents/")) {
      if (endpoint.includes(".github/preview-deployer.json")) {
        assert.ok(endpoint.endsWith(main))
        return {
          encoding: "base64",
          content: Buffer.from(JSON.stringify({ provider: "github" })).toString(
            "base64"
          ),
        }
      }
      if (endpoint.includes("package.json") && endpoint.endsWith(head))
        return { encoding: "none", sha: head }
      const value = endpoint.includes("solid-translate.config.json")
        ? JSON.stringify({ sourceLocale: "en", targetLocales: ["es"] })
        : endpoint.includes("package.json")
          ? endpoint.endsWith(head)
            ? s.headPackage
            : s.basePackage
          : JSON.stringify(notes)
      return {
        encoding: "base64",
        content: Buffer.from(value).toString("base64"),
      }
    }
    if (endpoint.includes("/reviews?")) return [s.reviews]
    if (endpoint.includes("/check-runs?")) return [{ check_runs: s.checks }]
    if (endpoint.includes("/statuses?")) return [[]]
    if (endpoint.includes("/comments?")) return [[]]
    throw new Error(endpoint)
  }
  const result = loadSnapshot(123, request)
  assert.equal(
    queried.filter(([endpoint]) => endpoint.includes("/git/blobs/")).length,
    1
  )
  assert.equal(result.unresolved, 1)
  assert.equal(queried.filter(([endpoint]) => endpoint === "graphql").length, 2)
  assert.equal(assess(result).action, "wait")
})

test("missing release/note tags are ignored; other API failures stay fatal", () => {
  for (const missingCall of [1, 2, 0]) {
    const s = fixture()
    if (missingCall === 2) {
      s.files.push({
        filename: "src/components/WhatsNew/versions/2.5.1.json",
        status: "added",
      })
      s.pr.changed_files++
    }
    let tagCalls = 0
    const request = (endpoint) => {
      if (endpoint.endsWith("/pulls/123")) return s.pr
      if (endpoint.includes("/files?")) return [s.files]
      if (endpoint.includes("/compare/"))
        return { behind_by: 0, merge_base_commit: { sha: base } }
      if (endpoint.endsWith("/git/ref/heads/main"))
        return { object: { sha: main } }
      if (endpoint.includes("/contents/")) {
        const value = endpoint.includes("solid-translate.config.json")
          ? JSON.stringify({ sourceLocale: "en", targetLocales: ["es"] })
          : endpoint.includes("package.json")
            ? endpoint.endsWith(head)
              ? s.headPackage
              : s.basePackage
            : JSON.stringify(notes)
        return {
          encoding: "base64",
          content: Buffer.from(value).toString("base64"),
        }
      }
      if (endpoint.includes("/git/ref/tags/")) {
        tagCalls++
        if (!missingCall || tagCalls === missingCall) {
          const error = new Error("GitHub API error")
          error.stderr = `gh: Reference does not exist (HTTP ${missingCall ? 404 : 500})`
          throw error
        }
        const version = endpoint.split("/tags/v")[1]
        return { ref: `refs/tags/v${version}` }
      }
      throw new Error(`Unexpected request: ${endpoint}`)
    }
    if (!missingCall)
      assert.throws(() => loadSnapshot(123, request), /GitHub API error/)
    else {
      const result = assess(loadSnapshot(123, request))
      assert.equal(result.action, "ignore")
      assert.match(result.reason, missingCall === 1 ? /no tag/ : /untagged/)
    }
  }
})

test("event PR numbers come from data, never shell interpolation", () => {
  assert.deepEqual(
    candidates("workflow_dispatch", { inputs: { pr: "123" } }),
    [123]
  )
  assert.deepEqual(
    candidates("pull_request_target", { pull_request: { number: 123 } }),
    [123]
  )
  assert.deepEqual(
    candidates("issue_comment", { issue: { number: 123, pull_request: {} } }),
    [123]
  )
  assert.deepEqual(candidates("issue_comment", { issue: { number: 123 } }), [])
})

test("missing and malformed contributor data rejects one PR without swallowing API outages", async () => {
  for (const request of [
    () => ({
      encoding: "base64",
      content: Buffer.from("invalid JSON").toString("base64"),
    }),
    () => {
      const error = new Error("missing")
      error.status = 404
      throw error
    },
  ]) {
    const data = untrustedJSON(head, "src/locales/es.json", request)
    assert.equal(data, null)
    const invalid = fixture()
    invalid.notes[filename] = data
    const written = []
    for (const number of [123, 124]) {
      await act(number, head, {
        attempts: 1,
        writeToken: "fixture",
        load: () => (number === 123 ? invalid : fixture()),
        send: (endpoint) => {
          written.push(endpoint)
          if (endpoint.endsWith("/git/ref/heads/main"))
            return { object: { sha: base } }
          return endpoint.endsWith("/merge")
            ? { merged: true, sha: base }
            : fixture().pr
        },
      })
    }
    assert.equal(written.length, 3)
    assert.ok(written.every((endpoint) => !endpoint.includes("/123")))
    assert.equal(
      written.filter((endpoint) => endpoint.endsWith("/124/merge")).length,
      1
    )
  }
  assert.throws(
    () =>
      untrustedJSON(head, "src/locales/es.json", () => {
        const error = new Error("API unavailable")
        error.status = 503
        throw error
      }),
    /API unavailable/
  )
})

test("a stale generated batch gets one refresh after a failed fast gate", () => {
  const s = fixture()
  s.pr.commits = 1
  const fast = s.checks.find((check) => check.name === "fast-gate")
  fast.conclusion = "failure"
  assert.equal(assess(s).action, "wait")
  s.behind = 6
  s.mergeState = "UNSTABLE"
  assert.equal(assess(s).action, "update")
  s.pr.commits = 2
  assert.equal(assess(s).action, "wait")
  s.pr.commits = 1
  s.checks.push({ ...fast, id: 99, conclusion: "success" })
  assert.equal(assess(s).action, "merge")
})

test("missing, cancelled or untrusted fast gates never trigger a refresh", () => {
  const s = fixture()
  s.behind = 1
  s.pr.commits = 1
  const fast = s.checks.find((check) => check.name === "fast-gate")
  fast.conclusion = "cancelled"
  assert.equal(assess(s).action, "wait")
  fast.conclusion = "failure"
  fast.app.id = 999
  assert.equal(assess(s).action, "wait")
  s.checks = s.checks.filter((check) => check !== fast)
  assert.equal(assess(s).action, "wait")
})

test("behind generated branches update with a head guard and never reuse approval", async () => {
  const s = fixture(),
    sent = []
  s.behind = 1
  s.checks.push({
    id: 90,
    head_sha: head,
    name: "Entire Gates",
    app: { id: 2626939 },
    status: "completed",
    conclusion: "failure",
  })
  assert.equal(assess(s).action, "update")
  const result = await act(123, head, {
    load: () => s,
    attempts: 1,
    writeToken: "test-token",
    send: (endpoint, options) => {
      sent.push({ endpoint, options })
      return endpoint.endsWith("/update-branch")
        ? { message: "Updating pull request branch." }
        : s.pr
    },
  })
  assert.equal(result.action, "update-requested")
  assert.equal(sent.length, 2)
  assert.match(sent[1].endpoint, /update-branch$/)
  assert.deepEqual(sent[1].options.body, { expected_head_sha: head })
  assert.equal(sent[1].options.token, "test-token")
  const next = structuredClone(s)
  next.behind = 0
  next.pr.head.sha = main
  assert.notEqual(assess(next).action, "merge")
  s.pr.user.id = 999
  assert.equal(assess(s).action, "ignore")
})

test("a concurrent push aborts branch update and a main advance aborts merge", async () => {
  for (const updating of [true, false]) {
    const s = fixture(),
      sent = []
    s.behind = updating ? 1 : 0
    if (updating) s.mergeState = "BEHIND"
    const result = await act(123, head, {
      load: () => s,
      attempts: 1,
      send: (endpoint) => {
        sent.push(endpoint)
        if (endpoint.endsWith("/git/ref/heads/main"))
          return { object: { sha: main } }
        const live = structuredClone(s.pr)
        if (updating) live.head.sha = main
        return live
      },
    })
    assert.equal(result.action, "ignore")
    assert.equal(sent.length, updating ? 1 : 2)
    assert.equal(
      sent.filter((endpoint) => endpoint.endsWith("/merge")).length,
      0
    )
  }
})

test("a clean PR behind main merges on the first attempt despite stale pr.base.sha", async () => {
  const s = fixture()
  s.behind = 5
  s.baseSha = main
  s.pr.base.sha = base // GitHub keeps pr.base.sha on the PR's original base commit
  s.mergeState = "CLEAN"
  s.pr.mergeable = true

  let polls = 0
  const sent = []
  const result = await act(123, head, {
    writeToken: "test-token",
    attempts: 3,
    pause: async () => {
      throw new Error(
        "should not sleep when live main matches snapshot.baseSha"
      )
    },
    load: () => {
      polls++
      return s
    },
    send: (endpoint, options) => {
      sent.push({ endpoint, options })
      if (endpoint.endsWith("/git/ref/heads/main"))
        return { object: { sha: main } }
      return endpoint.endsWith("/merge") ? { merged: true, sha: main } : s.pr
    },
  })
  assert.equal(result.action, "merged")
  assert.equal(polls, 1)
  assert.equal(sent.filter((req) => req.endpoint.endsWith("/merge")).length, 1)

  // If refs/heads/main genuinely advances during the check, act loops once to
  // revalidate against the new main and then merges cleanly.
  const nextMain = "d".repeat(40)
  let revalidatePolls = 0
  let pauses = 0
  const revalidated = await act(123, head, {
    writeToken: "test-token",
    attempts: 3,
    pause: async () => {
      pauses++
    },
    load: () => {
      revalidatePolls++
      return { ...s, baseSha: revalidatePolls === 1 ? main : nextMain }
    },
    send: (endpoint) => {
      if (endpoint.endsWith("/git/ref/heads/main"))
        return { object: { sha: nextMain } }
      return endpoint.endsWith("/merge")
        ? { merged: true, sha: nextMain }
        : s.pr
    },
  })
  assert.equal(revalidated.action, "merged")
  assert.equal(revalidatePolls, 2)
  assert.equal(pauses, 1)
})

test("missing or invalid base comparison never permits a write", () => {
  for (const value of [undefined, null, -1, 0.5]) {
    const s = fixture()
    s.behind = value
    assert.equal(assess(s).action, "ignore")
  }
})

test("immutable contents cache is scoped to commit and authenticated client", () => {
  let calls = 0
  const request = () => ({
    encoding: "base64",
    content: Buffer.from(JSON.stringify({ value: ++calls })).toString("base64"),
  })
  assert.deepEqual(untrustedJSON(head, "a.json", request), { value: 1 })
  assert.deepEqual(untrustedJSON(head, "a.json", request), { value: 1 })
  assert.deepEqual(untrustedJSON(base, "a.json", request), { value: 2 })
  assert.deepEqual(
    untrustedJSON(head, "a.json", () => request()),
    { value: 3 }
  )
  assert.equal(calls, 3)
})

test("behind merge conflicts never request an update or block later PRs", async () => {
  const dirty = fixture()
  dirty.behind = 1
  dirty.mergeState = "DIRTY"
  dirty.pr.mergeable = false
  const writes = []
  for (const s of [dirty, fixture()])
    await act(123, head, {
      load: () => s,
      attempts: 1,
      send: (endpoint) => {
        writes.push(endpoint)
        if (endpoint.endsWith("/git/ref/heads/main"))
          return { object: { sha: base } }
        return endpoint.endsWith("/merge") ? { merged: true, sha: base } : s.pr
      },
    })
  assert.equal(writes.filter((e) => e.endsWith("update-branch")).length, 0)
  assert.equal(writes.filter((e) => e.endsWith("/merge")).length, 1)
})

test("a 422 update refusal is per-PR; permission and server outages stay fatal", async () => {
  for (const status of [422, 403, 500]) {
    const s = fixture()
    s.behind = 1
    s.mergeState = "BEHIND"
    const run = () =>
      act(123, head, {
        load: () => s,
        attempts: 1,
        send: (endpoint) => {
          if (!endpoint.endsWith("update-branch")) return s.pr
          const error = new Error("GitHub refusal")
          error.stderr = `gh: refusal (HTTP ${status})`
          throw error
        },
      })
    if (status === 422) assert.equal((await run()).action, "ignore")
    else await assert.rejects(run(), /GitHub refusal/)
  }
})

test("a GitHub-carried approval with an old signed marker needs a fresh review", () => {
  const s = fixture()
  // GitHub retargets an APPROVED review's commit_id after a base-only merge,
  // while its body still names the commit Ditto actually reviewed.
  s.reviews[0].body = `<!-- ditto-review-verdict:v1:APPROVE:${base} -->`
  s.checks = s.checks.filter((c) => c.name !== "Ditto Review")
  assert.equal(assess(s).action, "review")
})

test("conflicts and superseded versions regenerate instead of merging stale data", async () => {
  for (const superseded of [false, true]) {
    const s = fixture(),
      sent = []
    if (superseded) s.mainPackage = pkg("2.6.0")
    else {
      s.mergeState = "DIRTY"
      s.pr.mergeable = false
    }
    assert.equal(assess(s).action, "regenerate")
    const result = await act(123, head, {
      load: () => s,
      attempts: 1,
      send: (endpoint, options) => {
        sent.push({ endpoint, options })
        return s.pr
      },
    })
    assert.equal(result.action, "regeneration-requested")
    assert.equal(sent.length, 2)
    assert.match(sent[1].endpoint, /release-notes.yml\/dispatches$/)
    assert.deepEqual(sent[1].options.body, {
      ref: "main",
      inputs: { regenerate_pr: "123", regenerate_head: head },
    })
    s.files.push({ filename: "src/evil.ts", status: "added" })
    s.pr.changed_files++
    assert.equal(assess(s).action, "ignore")
  }
})

test("recovery deduplicates active jobs and bounds failures on each main revision", () => {
  const s = fixture()
  s.pr.mergeable = false
  const run = {
    head_branch: "main",
    head_sha: base,
    display_title: recoveryTitle(123, head),
    status: "in_progress",
  }
  s.recoveryRuns = [run]
  assert.equal(assess(s).action, "recovering")
  run.status = "completed"
  run.conclusion = "cancelled"
  s.recoveryRuns = [run, { ...run }, { ...run }]
  assert.equal(assess(s).action, "regenerate")
  s.recoveryRuns = s.recoveryRuns.map((r) => ({ ...r, conclusion: "failure" }))
  assert.equal(assess(s).action, "ignore")
  s.baseSha = main
  assert.equal(assess(s).action, "regenerate")
})

test("a changed head aborts recovery before dispatch", async () => {
  const s = fixture(),
    sent = []
  s.pr.mergeable = false
  const result = await act(123, head, {
    load: () => s,
    attempts: 1,
    send: (endpoint) => {
      sent.push(endpoint)
      return { ...s.pr, head: { ...s.pr.head, sha: main } }
    },
  })
  assert.equal(result.action, "ignore")
  assert.equal(sent.length, 1)
})

test("the generated content commit is isolated from unrelated Husky failures", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/release-notes.yml", import.meta.url),
    "utf8"
  )
  const command = workflow.match(
    /HUSKY=0 git -c user\.name="ditto-bot"[^\n]*\\\n\s+commit -m "chore\(release\): v\$\{VERSION\} release notes and translations"/
  )?.[0]
  assert.ok(command, "expected the scoped generated-content commit")
  const cwd = mkdtempSync(join(tmpdir(), "release-commit-"))
  try {
    const git = (...args) => execFileSync("git", args, { cwd, stdio: "pipe" })
    git("init", "-q")
    mkdirSync(join(cwd, ".git/hooks"), { recursive: true })
    const hook = join(cwd, ".git/hooks/pre-commit")
    // Model Husky's HUSKY=0 handling followed by an unrelated failing check.
    writeFileSync(
      hook,
      '#!/bin/sh\n[ "$HUSKY" = 0 ] && exit 0\necho unrelated-format-failure >&2\nexit 1\n'
    )
    chmodSync(hook, 0o755)
    writeFileSync(join(cwd, "notes.json"), "{}\n")
    git("add", "notes.json")
    const run = (text) =>
      execFileSync("bash", ["-c", text], {
        cwd,
        env: { ...process.env, VERSION: "3.24.4" },
        stdio: "pipe",
      })
    assert.throws(
      () => run(command.replace("HUSKY=0 ", "")),
      (error) => error.stderr.toString().includes("unrelated-format-failure")
    )
    run(command)
    assert.equal(
      git("show", "--format=%s", "--no-patch").toString().trim(),
      "chore(release): v3.24.4 release notes and translations"
    )
    assert.equal(git("show", "HEAD:notes.json").toString(), "{}\n")
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test("the actual workflow gate lets the newest conflicted PR recover before older pending releases", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/release-notes.yml", import.meta.url),
    "utf8"
  )
  const block = workflow
    .split("      - name: Gate combined generation")[1]
    .split("      # v4 artifacts")[0]
  const shell = block
    .split("        run: |\n")[1]
    .split("\n")
    .map((line) => line.slice(10))
    .join("\n")
  const cwd = mkdtempSync(join(tmpdir(), "release-gate-"))
  try {
    mkdirSync(join(cwd, "release-notes-input"))
    writeFileSync(
      join(cwd, "package.json"),
      JSON.stringify({ version: "2.1.5" })
    )
    const pulls = ["2.5.2", "2.6.0"].map((version, i) => ({
      number: 123 + i,
      user: { id: RELEASE_BOT },
      head: { ref: `release-notes/v${version}`, repo: { id: 433285336 } },
      base: { repo: { id: 433285336 } },
    }))
    writeFileSync(join(cwd, "pulls.json"), JSON.stringify([pulls]))
    writeFileSync(join(cwd, "gh"), '#!/bin/sh\ncat "$RUNNER_TEMP/pulls.json"\n')
    chmodSync(join(cwd, "gh"), 0o755)
    const run = (number, branch, recovery = "true", extraPlan = {}) => {
      const output = join(cwd, "output")
      writeFileSync(output, "")
      writeFileSync(
        join(cwd, "release-notes-input/plan.json"),
        JSON.stringify({
          ...(number ? { recovery: { number, branch } } : {}),
          ...extraPlan,
        })
      )
      execFileSync("bash", ["-c", shell], {
        cwd,
        env: {
          ...process.env,
          PATH: `${cwd}:${process.env.PATH}`,
          RUNNER_TEMP: cwd,
          GITHUB_OUTPUT: output,
          GITHUB_REPOSITORY: "fixture",
          RECOVERY: recovery,
          RECOVERY_PR: String(number),
          NOTES: "true",
          STALE: "true",
          VERSION: extraPlan.version ?? "2.6.0",
          OBSOLETE: "false",
        },
      })
      return readFileSync(output, "utf8")
    }
    assert.match(run(124, "release-notes/v2.6.0"), /run=true/)
    assert.match(run(123, "release-notes/v2.5.2"), /run=false/)
    assert.match(run(0, "", "false"), /run=false/)
    // Current open PR 124 (v2.6.0) still defers when plan reaches only v2.6.0.
    assert.match(
      run(0, "", "false", {
        version: "2.6.0",
        releases: [{ version: "2.6.0" }],
      }),
      /run=false/
    )
    // Outgrown open PRs (v2.5.2, v2.6.0) must never deadlock a newer planned
    // release (v2.7.0) even when supersession fell back to recovery=false.
    assert.match(
      run(0, "", "false", {
        version: "2.7.0",
        releases: [{ version: "2.6.0" }, { version: "2.7.0" }],
      }),
      /run=true/
    )
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test("a verified empty generated PR can regenerate or retire, but never merge", () => {
  const s = fixture()
  s.files = []
  s.pr.changed_files = 0
  s.notes = {}
  s.basePackage = s.headPackage = s.mainPackage = pkg("2.5.2")
  assert.equal(assess(s).action, "regenerate")
  s.pr.changed_files = 1
  assert.equal(assess(s).action, "ignore")
  s.pr.changed_files = 0
  s.releaseTag = null
  assert.equal(assess(s).action, "ignore")
})

test("release workflow completion uses its stable path despite a dynamic run name", () => {
  const workflow = readFileSync(
    new URL(
      "../../.github/workflows/release-notes-auto-merge.yml",
      import.meta.url
    ),
    "utf8"
  )
  assert.match(
    workflow,
    /github\.event\.workflow_run\.path == '\.github\/workflows\/release-notes\.yml'/
  )
  assert.doesNotMatch(workflow, /workflow_run\.name == 'Release Notes'/)
  for (const name of ["Release content generation", recoveryTitle(123, head)]) {
    const queried = []
    assert.deepEqual(
      candidates(
        "workflow_run",
        {
          workflow_run: {
            name,
            path: ".github/workflows/release-notes.yml",
            head_branch: "main",
            pull_requests: [],
          },
        },
        (endpoint, options) => {
          queried.push(endpoint)
          assert.equal(options.paginate, true)
          return [[fixture().pr]]
        }
      ),
      [123]
    )
    assert.deepEqual(queried, [
      "repos/ditto-assistant/ditto-app/pulls?state=open&base=main&per_page=100",
    ])
  }
  assert.deepEqual(
    candidates(
      "workflow_run",
      {
        workflow_run: {
          name: "Release Notes",
          path: ".github/workflows/other.yml",
          head_branch: "main",
          pull_requests: [],
        },
      },
      () => {
        throw new Error("Unexpected inventory")
      }
    ),
    []
  )
})

test("behind CLEAN branches merge without interrupting review; BEHIND branches still update", () => {
  const s = fixture()
  s.behind = 3
  s.mergeState = "CLEAN"
  assert.equal(assess(s).action, "merge")

  s.mergeState = "BEHIND"
  assert.equal(assess(s).action, "update")
})

test("unresolved ditto-code bot threads trigger bounded regeneration while human threads stay blocked", async () => {
  const botOnly = fixture()
  botOnly.unresolved = 1
  botOnly.unresolvedBot = 1
  botOnly.unresolvedHuman = 0
  assert.equal(assess(botOnly).action, "regenerate")

  // CHANGES_REQUESTED with bot-only threads also regenerates
  botOnly.reviews[0].state = "CHANGES_REQUESTED"
  assert.equal(assess(botOnly).action, "regenerate")

  // Human threads never regenerate and exit act() immediately instead of spinning
  const human = fixture()
  human.unresolved = 1
  human.unresolvedBot = 0
  human.unresolvedHuman = 1
  const d = assess(human)
  assert.equal(d.action, "wait")
  assert.equal(d.terminal, true)

  let polls = 0
  const acted = await act(123, head, {
    load: () => {
      polls++
      return human
    },
    attempts: 10,
    pause: async () => {
      throw new Error("should not sleep on terminal wait")
    },
  })
  assert.equal(acted.action, "wait")
  assert.equal(polls, 1)
})

test("stopped/cancelled Ditto Review retries once and then stops cleanly", () => {
  const s = fixture()
  s.reviews = []
  const reviewCheck = s.checks.find((c) => c.name === "Ditto Review")
  reviewCheck.status = "completed"
  reviewCheck.conclusion = "cancelled"
  reviewCheck.completed_at = "2026-11-24T15:55:06Z"
  s.comments = [
    {
      user: { id: RELEASE_BOT },
      created_at: "2026-11-24T15:54:56Z",
      body: `@ditto review\n\n<!-- release-notes-auto-review:${head} -->`,
    },
  ]
  assert.equal(assess(s).action, "review")

  // Immediately after posting the retry comment, the old completed check run
  // (completed_at < latest comment created_at) must not end polling as terminal.
  s.comments.push({
    user: { id: RELEASE_BOT },
    created_at: "2026-11-24T15:56:00Z",
    body: `@ditto review\n\n<!-- release-notes-auto-review:${head} -->`,
  })
  const pendingRetry = assess(s)
  assert.equal(pendingRetry.action, "wait")
  assert.notEqual(pendingRetry.terminal, true)

  // Once the retry check run itself completes without approval -> terminal wait
  reviewCheck.completed_at = "2026-11-24T15:56:30Z"
  const d = assess(s)
  assert.equal(d.action, "wait")
  assert.equal(d.terminal, true)
})

test("isReviewBotOnlyThread fails closed on human replies, missing metadata, or truncated pages", () => {
  assert.equal(
    isReviewBotOnlyThread({
      comments: {
        totalCount: 1,
        nodes: [{ author: { __typename: "Bot", login: "ditto-code" } }],
      },
    }),
    true
  )
  assert.equal(
    isReviewBotOnlyThread({
      comments: {
        totalCount: 2,
        nodes: [
          { author: { __typename: "Bot", login: "ditto-code" } },
          { author: { __typename: "User", login: "Peyton-Spencer" } },
        ],
      },
    }),
    false
  )
  assert.equal(
    isReviewBotOnlyThread({
      comments: {
        totalCount: 2,
        nodes: [{ author: { __typename: "Bot", login: "ditto-code" } }],
      },
    }),
    false
  )
  assert.equal(isReviewBotOnlyThread({ isResolved: false }), false)
})

test("api retries transient 5xx reads and fails fast on 404 or non-idempotent writes", () => {
  let calls = 0
  const result = api("repos/ditto-assistant/ditto-app/pulls/1", {
    maxRetries: 2,
    sleep: () => {},
    exec: () => {
      calls++
      if (calls < 3) {
        const err = new Error("server error")
        err.stderr = "gh: Server Error (HTTP 500)"
        throw err
      }
      return '{"ok":true}'
    },
  })
  assert.deepEqual(result, { ok: true })
  assert.equal(calls, 3)

  // 404 is never retried
  let notFoundCalls = 0
  assert.throws(() =>
    api("repos/ditto-assistant/ditto-app/git/ref/tags/v0.0.0", {
      maxRetries: 3,
      sleep: () => {},
      exec: () => {
        notFoundCalls++
        const err = new Error("not found")
        err.stderr = "gh: Not Found (HTTP 404)"
        throw err
      },
    })
  )
  assert.equal(notFoundCalls, 1)

  // Mutating POST is never retried
  let postCalls = 0
  assert.throws(() =>
    api("repos/ditto-assistant/ditto-app/issues/1/comments", {
      method: "POST",
      body: { body: "hi" },
      maxRetries: 3,
      sleep: () => {},
      exec: () => {
        postCalls++
        const err = new Error("server error")
        err.stderr = "gh: Server Error (HTTP 500)"
        throw err
      },
    })
  )
  assert.equal(postCalls, 1)
})

test("schedule event enumerates eligible open release-notes PRs", () => {
  assert.deepEqual(
    candidates("schedule", {}, () => [[fixture().pr]]),
    [123]
  )
})

test("release-notes workflow defaults to an OpenAI-compatible Router model and keeps periodic safety nets", () => {
  const releaseWorkflow = readFileSync(
    new URL("../../.github/workflows/release-notes.yml", import.meta.url),
    "utf8"
  )
  // OpenCode uses @ai-sdk/openai-compatible against router.heyditto.ai/v1;
  // gm/gemini-4-neon requires /v1beta/models/...:generateContent and fails on /v1.
  assert.match(releaseWorkflow, /default: "ditto\/gm\/gpt-6-luna"/)
  assert.match(releaseWorkflow, /'ditto\/gm\/gpt-6-luna'/)
  assert.match(releaseWorkflow, /^\s*schedule:/m)
  const autoMergeWorkflow = readFileSync(
    new URL(
      "../../.github/workflows/release-notes-auto-merge.yml",
      import.meta.url
    ),
    "utf8"
  )
  assert.match(autoMergeWorkflow, /^\s*schedule:/m)
  assert.match(autoMergeWorkflow, /did not finish/)
})

test("transient BLOCKED merge state after all gates pass stays non-terminal so act polls to merge", async () => {
  const s = fixture()
  s.mergeState = "BLOCKED"
  const d = assess(s)
  assert.equal(d.action, "wait")
  assert.notEqual(d.terminal, true)

  let count = 0
  const result = await act(123, head, {
    writeToken: "test-token",
    attempts: 2,
    pause: async () => {},
    load: () => {
      const next = structuredClone(s)
      next.mergeState = count++ === 0 ? "BLOCKED" : "CLEAN"
      return next
    },
    send: (endpoint) => {
      if (endpoint.endsWith("/git/ref/heads/main"))
        return { object: { sha: base } }
      return endpoint.endsWith("/merge") ? { merged: true, sha: base } : s.pr
    },
  })
  assert.equal(result.action, "merged")
})

test("fetchReviewThreads paginates comments beyond the first page", () => {
  let queries = 0
  const request = (_endpoint, options) => {
    queries++
    if (options.body.query.includes("PullRequestReviewThread")) {
      return {
        data: {
          node: {
            comments: {
              totalCount: 2,
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [{ author: { __typename: "Bot", login: "ditto-code" } }],
            },
          },
        },
      }
    }
    return {
      data: {
        repository: {
          pullRequest: {
            mergeStateStatus: "BLOCKED",
            reviewThreads: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [
                {
                  id: "T_long",
                  isResolved: false,
                  comments: {
                    totalCount: 2,
                    pageInfo: { hasNextPage: true, endCursor: "c1" },
                    nodes: [
                      { author: { __typename: "Bot", login: "ditto-code" } },
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    }
  }
  const { threads } = fetchReviewThreads(123, request)
  assert.equal(queries, 2)
  assert.equal(threads[0].comments.nodes.length, 2)
  assert.equal(isReviewBotOnlyThread(threads[0]), true)
})

test("auto-merge blocks merging changed corrupted translations and triggers regeneration instead of deadlocking", () => {
  const s = fixture()
  s.translationConfig = { sourceLocale: "en", targetLocales: ["zh-CN"] }
  s.translations = {
    "src/locales/en.json": { Hello: "Hello" },
    "src/locales/zh-CN.json": { Hello: "你好учиты" },
    "src/locales/.solid-translate.lock": {
      version: 1,
      sourceLocale: "en",
      keys: {
        Hello: {
          source: "Hello",
          hash: createHash("sha256").update("Hello").digest("hex").slice(0, 16),
        },
      },
    },
  }
  s.baseTranslations = { "src/locales/zh-CN.json": {} }
  s.files.push({ filename: "src/locales/zh-CN.json", status: "modified" })
  s.pr.changed_files++
  // Never merges corrupted translations; regenerates cleanly from main instead.
  assert.equal(assess(s).action, "regenerate")

  // Structural/security violations still fail closed with ignore.
  const forged = structuredClone(s)
  forged.translations["src/locales/.solid-translate.lock"].keys.Hello.hash =
    "forged"
  assert.equal(assess(forged).action, "ignore")
})

test("tagRef caches verified release tags per client without caching 404 misses", () => {
  let calls = 0
  let missingTagExists = false
  const request = (endpoint) => {
    calls++
    if (endpoint.endsWith("/tags/v2.5.2")) return { ref: "refs/tags/v2.5.2" }
    if (endpoint.endsWith("/tags/v2.5.3") && missingTagExists)
      return { ref: "refs/tags/v2.5.3" }
    const err = new Error("Not Found")
    err.status = 404
    throw err
  }
  assert.equal(tagRef("2.5.2", request), "refs/tags/v2.5.2")
  assert.equal(tagRef("2.5.2", request), "refs/tags/v2.5.2")
  assert.equal(calls, 1)

  // Missing tags are never negatively cached so a later tag push is picked up.
  assert.equal(tagRef("2.5.3", request), null)
  missingTagExists = true
  assert.equal(tagRef("2.5.3", request), "refs/tags/v2.5.3")
  assert.equal(tagRef("2.5.3", request), "refs/tags/v2.5.3")
  assert.equal(calls, 3)

  // A different request client has its own isolated cache.
  assert.equal(
    tagRef("2.5.2", (endpoint) => request(endpoint)),
    "refs/tags/v2.5.2"
  )
  assert.equal(calls, 4)
})

test("main's new source strings merged by a branch update regenerate instead of stalling", async () => {
  const s = fixture()
  s.translationConfig = { sourceLocale: "en", targetLocales: ["es"] }
  s.translations = {
    // The update brought main's new "Bye" into the source; the generated lock
    // and catalog still describe the pre-update source (#3768, #3774).
    "src/locales/en.json": { Hello: "Hello", Bye: "Bye" },
    "src/locales/es.json": { Hello: "Hola" },
    "src/locales/.solid-translate.lock": {
      version: 1,
      sourceLocale: "en",
      keys: {
        Hello: {
          source: "Hello",
          hash: createHash("sha256").update("Hello").digest("hex").slice(0, 16),
        },
      },
    },
  }
  s.baseTranslations = { "src/locales/es.json": {} }
  s.files.push({ filename: "src/locales/es.json", status: "modified" })
  s.pr.changed_files++
  assert.equal(assess(s).action, "regenerate")
  const sent = []
  const result = await act(123, head, {
    load: () => s,
    attempts: 1,
    send: (endpoint, options) => {
      sent.push({ endpoint, options })
      return s.pr
    },
  })
  assert.equal(result.action, "regeneration-requested")
  assert.match(sent.at(-1).endpoint, /release-notes.yml\/dispatches$/)

  // Recovery stays bounded on each main revision.
  s.recoveryRuns = [1, 2, 3].map(() => ({
    head_branch: "main",
    head_sha: base,
    display_title: recoveryTitle(123, head),
    status: "completed",
    conclusion: "failure",
  }))
  assert.equal(assess(s).action, "ignore")
})

test("a stalled generated PR is announced; ordinary PRs stay quiet", () => {
  const s = fixture()
  s.files.push({ filename: "src/evil.ts", status: "added" })
  s.pr.changed_files++
  const decision = assess(s)
  assert.equal(decision.action, "ignore")
  const notice = ignoredNotice(123, s, decision)
  assert.ok(notice)
  assert.equal(
    notice.annotation,
    "::warning title=Release notes auto-merge::#123 is stalled and needs a repair: not a new release-notes JSON: src/evil.ts"
  )
  assert.match(notice.summary, /^- #123 \(aaaaaaa\) is stalled/)

  // A reason carrying untrusted catalog text cannot open a second command.
  const injected = ignoredNotice(123, s, {
    action: "ignore",
    reason: "invalid translation lock entry: x\n::error::forged 100%",
  })
  assert.equal(injected.annotation.split("\n").length, 1)
  assert.doesNotMatch(injected.annotation, /%(?!25|0A|0D)/)

  assert.equal(ignoredNotice(123, s, { action: "wait", reason: "x" }), null)
  const other = fixture()
  other.pr.user = { id: 1, type: "User", login: "someone" }
  assert.equal(
    ignoredNotice(123, other, {
      action: "ignore",
      reason: "not an open, first-party generated release-notes PR",
    }),
    null
  )
})
