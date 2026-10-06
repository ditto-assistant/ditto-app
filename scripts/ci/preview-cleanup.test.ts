import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import test from "node:test"
import {
  type API,
  cleanupPreview,
  discoverCleanupPRs,
  eligibleCleanupPR,
  removeDomains,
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
  labels: [{ name: "depot-preview" }],
}
function fixture(
  overrides: Partial<typeof pr> = {},
  provider = "depot",
  guarded = true,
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
    else if (route.includes("/contents/.github/workflows/"))
      value = {
        content: Buffer.from(
          guarded ? "needs.route.outputs.provider" : "legacy GitHub workflow"
        ).toString("base64"),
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
  assert.deepEqual(
    await discoverCleanupPRs("pull_request_target", event, api),
    [123]
  )
  assert.deepEqual(
    await discoverCleanupPRs(
      "pull_request_target",
      { ...event, pull_request: { ...pr, head: { ...pr.head, repo: null } } },
      api
    ),
    []
  )
  assert.deepEqual(
    await discoverCleanupPRs(
      "workflow_dispatch",
      { ...event, inputs: { pr_number: "123" } },
      api
    ),
    [123]
  )
  for (const value of ["", "-1", "12; echo bad", "0", "9007199254740993"])
    await assert.rejects(
      discoverCleanupPRs(
        "workflow_dispatch",
        { ...event, inputs: { pr_number: value } },
        api
      )
    )
})

test("reopened, foreign, paused, and legacy PRs cannot execute cleanup", async () => {
  for (const f of [
    fixture({ state: "open" }),
    fixture({ head: { sha, repo: { full_name: "other/repo" } } }),
    fixture({}, "paused"),
    fixture({}, "github", false),
    fixture({ labels: [] }, "github"),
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
      fixture({}, "depot", true, [
        { body, performed_via_github_app: { id: 219785 } },
      ]).api
    ),
    null
  )
  assert.ok(
    await eligibleCleanupPR(123, fixture({}, "depot", true, [{ body }]).api)
  )
  assert.ok(
    await eligibleCleanupPR(
      123,
      fixture({ closed_at: "2026-09-23T00:00:00Z" }, "depot", true, [
        { body, performed_via_github_app: { id: 219785 } },
      ]).api
    )
  )
})

test("cleanup uses trusted default-branch code and shares the deployment lock", () => {
  const workflow = Bun.YAML.parse(
    readFileSync(
      new URL("../../.depot/workflows/preview-cleanup.yml", import.meta.url),
      "utf8"
    )
  ) as any
  assert.deepEqual(workflow.on.push.branches, ["main"])
  assert.deepEqual(workflow.on.pull_request_target.types, ["closed"])
  assert.equal(
    workflow.jobs.cleanup.concurrency.group,
    "frontend-preview-${{ matrix.pr }}"
  )
  assert.equal(workflow.jobs.cleanup.concurrency["cancel-in-progress"], false)
  assert.equal(workflow.jobs.cleanup.strategy["max-parallel"], 1)
  for (const job of Object.values(workflow.jobs) as any[]) {
    assert.equal(job["runs-on"], "depot-ubuntu-24.04")
    assert.equal(
      job.steps[0].with.ref,
      "${{ github.event.repository.default_branch }}"
    )
    assert.equal(job.steps[0].with["persist-credentials"], false)
  }
})

test("daily reconciliation ignores old receipts and legacy heads after Depot cutover", async () => {
  assert.ok(await eligibleCleanupPR(123, fixture({}, "depot", false).api, true))
  const body = `<!-- depot-preview-cleanup-v2 -->\n${sha} ${pr.closed_at}\n\nDone`
  assert.ok(
    await eligibleCleanupPR(
      123,
      fixture({}, "depot", true, [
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
