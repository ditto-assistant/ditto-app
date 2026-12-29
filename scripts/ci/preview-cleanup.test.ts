import { strict as assert } from "node:assert"
import { readdirSync, readFileSync } from "node:fs"
import test from "node:test"
import {
  type API,
  cleanupPreview,
  discoverCleanupPRs,
  eligibleCleanupPR,
  githubAPI,
  isReconcileRun,
  removeDomains,
  selectReconcileBatch,
} from "./preview-cleanup"

const repo = "ditto-assistant/ditto-app"
const root = `repos/${repo}`
const sha = "a".repeat(40)
const pr = {
  number: 123,
  state: "closed",
  body: "QA roster body",
  closed_at: "2026-09-22T00:00:00Z",
  head: { sha, repo: { full_name: repo } },
}
function fixture(
  overrides: Partial<typeof pr> = {},
  provider = "github",
  comments: unknown[] = []
) {
  const calls: { route: string; body?: unknown }[] = []
  const api: API = async <T>(route: string, body?: unknown): Promise<T> => {
    calls.push({ route, body })
    let value: unknown
    if (route === `${root}/pulls/123`) value = { ...pr, ...overrides }
    else if (route.endsWith("/contents/.github/preview-deployer.json"))
      value = {
        content: Buffer.from(JSON.stringify({ provider })).toString("base64"),
      }
    else if (route.includes("/comments")) value = body ? {} : comments
    else throw new Error(`Unexpected API call: ${route}`)
    return value as T
  }
  return { api, calls }
}

test("push reconciliation discovers every layer, paginates, and deduplicates associated PRs", async () => {
  const event = {
    repository: { full_name: repo, default_branch: "main" },
    ref: "refs/heads/main",
    before: "b".repeat(40),
    after: sha,
  }
  const calls: string[] = []
  const api: API = async <T>(route: string): Promise<T> => {
    calls.push(route)
    const page2 = route.includes("page=2")
    const value = route.includes("/compare/")
      ? {
          commits: page2
            ? [{ sha: "c".repeat(40) }]
            : Array.from({ length: 100 }, () => ({ sha })),
        }
      : [{ number: route.includes("c".repeat(40)) ? 124 : 123 }]
    return value as T
  }
  assert.deepEqual(await discoverCleanupPRs("push", event, api), [123, 124])
  assert.ok(
    calls.some(
      (route) => route.includes("/compare/") && route.includes("page=2")
    )
  )
  assert.deepEqual(
    await discoverCleanupPRs(
      "push",
      { ...event, ref: "refs/heads/unrelated" },
      api
    ),
    []
  )
  await assert.rejects(
    discoverCleanupPRs("push", { ...event, before: "0".repeat(40) }, api)
  )
})

test("close and manual events validate repository and positive PR IDs", async () => {
  const event = {
    repository: { full_name: repo, default_branch: "main" },
    action: "closed",
    pull_request: pr,
  }
  const api: API = async () => {
    throw new Error("No API expected")
  }
  assert.deepEqual(await discoverCleanupPRs("pull_request", event, api), [123])
  assert.deepEqual(
    await discoverCleanupPRs(
      "pull_request",
      { ...event, pull_request: { ...pr, head: { ...pr.head, repo: null } } },
      api
    ),
    []
  )
  await assert.rejects(
    discoverCleanupPRs("pull_request_target", event, api),
    /Unsupported cleanup event/
  )
  assert.deepEqual(
    await discoverCleanupPRs(
      "workflow_dispatch",
      { ...event, inputs: { pr_number: "123" } },
      api
    ),
    [123]
  )
  for (const value of [
    "",
    "   ",
    "-1",
    "12; echo bad",
    "0",
    "9007199254740993",
  ])
    await assert.rejects(
      discoverCleanupPRs(
        "workflow_dispatch",
        { ...event, inputs: { pr_number: value } },
        api
      )
    )
})

test("reconcile mode handles schedule and blank manual dispatch with bounded batching", () => {
  const baseEvent = { repository: { full_name: repo, default_branch: "main" } }
  assert.equal(isReconcileRun("schedule", baseEvent), true)
  assert.equal(isReconcileRun("workflow_dispatch", baseEvent), true)
  assert.equal(
    isReconcileRun("workflow_dispatch", {
      ...baseEvent,
      inputs: { pr_number: "" },
    }),
    true
  )
  assert.equal(
    isReconcileRun("workflow_dispatch", {
      ...baseEvent,
      inputs: { pr_number: "  " },
    }),
    true
  )
  assert.equal(
    isReconcileRun("workflow_dispatch", {
      ...baseEvent,
      inputs: { pr_number: "123" },
    }),
    false
  )
  assert.equal(isReconcileRun("pull_request", baseEvent), false)
  assert.equal(isReconcileRun("push", baseEvent), false)

  assert.deepEqual(selectReconcileBatch([1, 2, 3], 50), {
    batch: [1, 2, 3],
    deferred: 0,
  })
  const many = Array.from({ length: 65 }, (_, i) => i + 1)
  const bounded = selectReconcileBatch(many, 50, 0)
  assert.equal(bounded.batch.length, 50)
  assert.equal(bounded.batch[0], 1)
  assert.equal(bounded.batch[49], 50)
  assert.equal(bounded.deferred, 15)

  // Successive reconcile runs rotate past the previous window so persistent
  // failures at the front cannot starve later PRs.
  const nextRun = selectReconcileBatch(many, 50, 1)
  assert.equal(nextRun.batch.length, 50)
  assert.equal(nextRun.batch[0], 51)
  assert.equal(nextRun.batch[14], 65)
  assert.equal(nextRun.batch[15], 1)
  assert.equal(nextRun.deferred, 15)

  // Non-finite or negative run numbers fall back to offset 0.
  assert.deepEqual(selectReconcileBatch(many, 50, Number.NaN), bounded)
  assert.deepEqual(selectReconcileBatch(many, 50, -3), bounded)
})

test("reopened, foreign and paused PRs cannot execute cleanup", async () => {
  for (const f of [
    fixture({ state: "open" }),
    fixture({ head: { sha, repo: { full_name: "other/repo" } } }),
    fixture({}, "paused"),
  ]) {
    const stages: string[] = []
    assert.equal(
      await cleanupPreview(123, f.api, async (_, stage) => {
        stages.push(stage)
      }),
      false
    )
    assert.deepEqual(stages, [])
    assert.equal(f.calls.filter((c) => c.body).length, 0)
  }
  await assert.rejects(eligibleCleanupPR(123, fixture({}, "typo").api))
})

test("cleanup preserves roster ordering, attempts teardown on failure, and never records partial success", async () => {
  const f = fixture()
  const stages: string[] = []
  await assert.rejects(
    cleanupPreview(123, f.api, async (candidate, stage) => {
      assert.equal(candidate.body, pr.body)
      stages.push(stage)
      if (stage === "accounts") throw new Error("Firebase outage")
    }),
    /accounts/
  )
  assert.deepEqual(stages, ["accounts", "channel", "domain", "backend"])
  assert.equal(f.calls.filter((c) => c.body).length, 0)
  const pass = fixture()
  assert.equal(await cleanupPreview(123, pass.api, async () => {}), true)
  assert.equal(pass.calls.filter((c) => c.body).length, 1)
})

test("only a Depot receipt for this exact close suppresses duplicate work", async () => {
  const body = `<!-- depot-preview-cleanup-v2 -->\n${sha} ${pr.closed_at}\n\nDone`
  assert.equal(
    await eligibleCleanupPR(
      123,
      fixture({}, "github", [
        { body, performed_via_github_app: { id: 219785 } },
      ]).api
    ),
    null
  )
  assert.ok(await eligibleCleanupPR(123, fixture({}, "github", [{ body }]).api))
  assert.ok(
    await eligibleCleanupPR(
      123,
      fixture({ closed_at: "2026-09-23T00:00:00Z" }, "github", [
        { body, performed_via_github_app: { id: 219785 } },
      ]).api
    )
  )
})

test("GitHub cleanup uses the same lock and rejects forged close receipts", async () => {
  const workflow = Bun.YAML.parse(
    readFileSync(
      new URL("../../.github/workflows/preview-cleanup.yml", import.meta.url),
      "utf8"
    )
  ) as any
  assert.match(
    workflow.jobs.discover.if,
    /head.repo.full_name == github.repository/
  )
  assert.equal(
    workflow.jobs.cleanup.concurrency.group,
    "frontend-preview-${{ matrix.pr }}"
  )
  assert.equal(workflow.jobs.cleanup["runs-on"], "ubuntu-24.04")
  const body = `<!-- github-preview-cleanup-v1 -->\n${sha} ${pr.closed_at}\n\nDone`
  assert.ok(await eligibleCleanupPR(123, fixture({}, "github", [{ body }]).api))
  assert.equal(
    await eligibleCleanupPR(
      123,
      fixture({}, "github", [{ body, user: { id: 41898282 } }]).api
    ),
    null
  )
  await assert.rejects(eligibleCleanupPR(123, fixture({}, "depot").api))
})

test("cleanup uses trusted default-branch code and shares the deployment lock", () => {
  const workflow = Bun.YAML.parse(
    readFileSync(
      new URL("../../.github/workflows/preview-cleanup.yml", import.meta.url),
      "utf8"
    )
  ) as any
  assert.equal(Object.hasOwn(workflow.on, "pull_request_target"), false)
  assert.deepEqual(workflow.on.push.branches, ["main"])
  assert.deepEqual(workflow.on.pull_request.types, ["closed"])
  assert.equal(workflow.on.workflow_dispatch.inputs.pr_number.required, false)
  assert.equal(
    workflow.jobs.cleanup.concurrency.group,
    "frontend-preview-${{ matrix.pr }}"
  )
  assert.equal(workflow.jobs.cleanup.concurrency["cancel-in-progress"], false)
  assert.equal(workflow.jobs.cleanup.strategy["max-parallel"], 1)
  for (const job of Object.values(workflow.jobs) as any[]) {
    assert.equal(job["runs-on"], "ubuntu-24.04")
    assert.equal(
      job.steps[0].with.ref,
      "${{ github.event.repository.default_branch }}"
    )
    assert.equal(job.steps[0].with["persist-credentials"], false)
  }
  const tailscaleSteps = workflow.jobs.cleanup.steps.filter((s: any) =>
    String(s.name ?? "").includes("preview")
  )
  assert.equal(tailscaleSteps.length, 2)
  for (const step of tailscaleSteps)
    assert.equal(step.if, "needs.discover.outputs.mode != 'reconcile'")
})

test("no repository workflow uses pull_request_target (blocked by public-repo policy)", () => {
  const dir = new URL("../../.github/workflows/", import.meta.url)
  const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))
  assert.ok(files.length > 0)
  for (const file of files) {
    const parsed = Bun.YAML.parse(
      readFileSync(new URL(file, dir), "utf8")
    ) as any
    const on = parsed?.on
    const usesPullRequestTarget =
      on === "pull_request_target" ||
      (Array.isArray(on) && on.includes("pull_request_target")) ||
      (typeof on === "object" &&
        on !== null &&
        Object.hasOwn(on, "pull_request_target"))
    assert.equal(
      usesPullRequestTarget,
      false,
      `${file} must not use pull_request_target (blocked with startup_failure on public repo)`
    )
  }
})

test("daily reconciliation ignores old receipts", async () => {
  assert.ok(await eligibleCleanupPR(123, fixture().api, true))
  const body = `<!-- depot-preview-cleanup-v2 -->\n${sha} ${pr.closed_at}\n\nDone`
  assert.ok(
    await eligibleCleanupPR(
      123,
      fixture({}, "github", [
        { body, performed_via_github_app: { id: 219785 } },
      ]).api,
      true
    )
  )
  const f = fixture()
  await assert.rejects(
    cleanupPreview(123, f.api, async (_, stage) => {
      if (stage === "channel") throw new Error("denied")
    }),
    /channel/
  )
  assert.equal(f.calls.filter((c) => c.body).length, 0)
})

test("Auth domain cleanup runs once per preview site and stops on failure", () => {
  const sites: (string | undefined)[] = []
  const spawn = ((
    _cmd: string,
    args: string[],
    options: { env: NodeJS.ProcessEnv }
  ) => {
    assert.deepEqual(args, [
      "scripts/sync-firebase-auth-domains.sh",
      "--remove-pr",
      "123",
    ])
    assert.equal(options.env.FIREBASE_ACCESS_TOKEN, "token")
    sites.push(options.env.FIREBASE_HOSTING_SITE)
    return { status: 0 }
  }) as unknown as Parameters<typeof removeDomains>[2]
  removeDomains(123, "token", spawn)
  assert.deepEqual(sites, ["ditto-app-dev", "ditto-v2"])
  const failing = ((
    _cmd: string,
    _args: string[],
    options: { env: NodeJS.ProcessEnv }
  ) => ({
    status: options.env.FIREBASE_HOSTING_SITE === "ditto-v2" ? 1 : 0,
  })) as unknown as Parameters<typeof removeDomains>[2]
  assert.throws(() => removeDomains(123, "token", failing), /ditto-v2/)
})

test("GitHub GETs retry transient failures; 4xx and POSTs fail at once", async () => {
  const waits: number[] = []
  const wait = async (ms: number) => void waits.push(ms)
  let cancelled = 0
  const script = (...steps: (number | Error)[]) => {
    const calls: string[] = []
    const fetcher = (async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method} ${url}`)
      const step = steps.shift()!
      if (step instanceof Error) throw step
      const response = new Response(JSON.stringify({ step }), { status: step })
      const cancel = response.body!.cancel.bind(response.body)
      response.body!.cancel = async (reason?: unknown) => {
        cancelled++
        return cancel(reason)
      }
      return response
    }) as unknown as typeof fetch
    return { calls, api: githubAPI("t", fetcher, wait, [1, 2, 3]) }
  }

  // A discover-time 500 (ditto-app#2799) and a dropped connection recover.
  const flaky = script(500, new Error("ECONNRESET"), 200)
  assert.deepEqual(await flaky.api(`${root}/pulls/2799`), { step: 200 })
  assert.equal(flaky.calls.length, 3)
  assert.deepEqual(waits, [1, 2])
  // The discarded 500 body was released before retrying.
  assert.equal(cancelled, 1)

  // Retries are bounded and the final status is reported.
  const down = script(502, 502, 502, 503)
  await assert.rejects(down.api(`${root}/pulls/1`), { status: 503 })
  assert.equal(down.calls.length, 4)

  // A 404 is an answer, not an outage.
  const missing = script(404, 200)
  const before404 = cancelled
  await assert.rejects(missing.api(`${root}/pulls/1`), { status: 404 })
  assert.equal(missing.calls.length, 1)
  // A handled error still releases its connection.
  assert.equal(cancelled, before404 + 1)

  // The receipt comment is never retried, so it cannot be posted twice.
  const post = script(500, 201)
  await assert.rejects(post.api(`${root}/issues/1/comments`, { body: "x" }), {
    status: 500,
  })
  assert.deepEqual(post.calls, [
    `POST https://api.github.com/${root}/issues/1/comments`,
  ])
})
