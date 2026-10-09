import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import test from "node:test"

type Step = {
  id?: string
  name?: string
  uses?: string
  run?: string
  if?: string
  with?: Record<string, string>
}
type Job = {
  needs?: string | string[]
  if: string
  "runs-on": string | string[]
  permissions?: Record<string, string>
  steps: Step[]
}
type Workflow = {
  on: { pull_request: { types: string[] } }
  concurrency: { "cancel-in-progress": boolean }
  jobs: Record<string, Job>
}
const read = (file: string) =>
  readFileSync(new URL(`../../${file}`, import.meta.url), "utf8")
const workflows = Object.fromEntries(
  ["github", "depot"].map((provider) => [
    provider,
    Bun.YAML.parse(
      read(`.${provider}/workflows/firebase-hosting-pull-request.yml`)
    ) as Workflow,
  ])
)
const routeScript = (workflow: Workflow) =>
  workflow.jobs.route.steps[0].with!.script

// Execute the actual inline action with a mocked GitHub API. The PR's copy of
// the switch must never influence the owner; both providers share main's copy.
async function resolveOwner(
  content: unknown,
  status?: number,
  labels: string[] = []
) {
  const calls: unknown[] = []
  const fn = new Function(
    "github",
    "context",
    "core",
    `return (async () => { ${routeScript(workflows.depot)} })()`
  )
  const result = await fn(
    {
      rest: {
        repos: {
          getContent: async (input: unknown) => {
            calls.push(input)
            if (status) throw Object.assign(new Error("API error"), { status })
            return {
              data: {
                content: Buffer.from(
                  typeof content === "string"
                    ? content
                    : JSON.stringify(content)
                ).toString("base64"),
              },
            }
          },
        },
      },
    },
    {
      repo: { owner: "ditto-assistant", repo: "ditto-app" },
      payload: {
        repository: { default_branch: "trusted-default" },
        pull_request: { labels: labels.map((name) => ({ name })) },
      },
      ref: "untrusted-pr",
      sha: "untrusted-head",
    },
    { info: () => {} }
  )
  assert.deepEqual(calls, [
    {
      owner: "ditto-assistant",
      repo: "ditto-app",
      path: ".github/preview-deployer.json",
      ref: "trusted-default",
    },
  ])
  return result
}

test("both providers use the same trusted switch with an explicit rollout state", () => {
  assert.equal(routeScript(workflows.github), routeScript(workflows.depot))
  assert.ok(
    ["github", "paused", "depot"].includes(
      JSON.parse(read(".github/preview-deployer.json")).provider
    )
  )
})

test("owner lookup handles activation, pause, and pre-migration absence", async () => {
  for (const provider of ["github", "depot", "paused"])
    assert.equal(await resolveOwner({ provider }), provider)
  assert.equal(await resolveOwner(null, 404), "github")
})

test("a labeled PR can test Depot before cutover but cannot override a pause", async () => {
  assert.equal(
    await resolveOwner({ provider: "github" }, undefined, ["depot-preview"]),
    "depot"
  )
  assert.equal(await resolveOwner(null, 404, ["depot-preview"]), "depot")
  assert.equal(
    await resolveOwner({ provider: "paused" }, undefined, ["depot-preview"]),
    "paused"
  )
  assert.equal(
    await resolveOwner({ provider: "github" }, undefined, ["unrelated"]),
    "github"
  )
  await assert.rejects(
    resolveOwner({ provider: "invalid" }, undefined, ["depot-preview"])
  )
})

test("invalid config, denied credentials, and outages never activate either provider", async () => {
  for (const value of [{}, { provider: "typo" }, null, "not json"])
    await assert.rejects(resolveOwner(value))
  for (const status of [401, 403, 429, 500])
    await assert.rejects(resolveOwner(null, status))
})

test("deployment and cleanup are gated together, including forks and close events", () => {
  for (const [provider, workflow] of Object.entries(workflows)) {
    const { route, changes, build_and_preview: build } = workflow.jobs
    assert.deepEqual(route.permissions, { contents: "read" })
    assert.equal(
      route.if,
      "github.event.pull_request.head.repo.full_name == github.repository"
    )
    assert.equal(changes.needs, "route")
    assert.deepEqual(build.needs, ["route", "changes"])
    // Close events skip changes. Cleanup must not depend on that skipped job.
    const cleanup = workflow.jobs.cleanup_backend
    if (provider === "github") assert.equal(cleanup.needs, "route")
    else assert.equal(cleanup, undefined)
    for (const job of [changes, build, ...(cleanup ? [cleanup] : [])])
      assert.ok(
        job.if.includes(`needs.route.outputs.provider == '${provider}'`)
      )
    assert.ok(changes.if.includes("github.event.action != 'closed'"))
    if (cleanup)
      assert.ok(cleanup.if.includes("github.event.action == 'closed'"))
    assert.equal(workflow.concurrency["cancel-in-progress"], false)
    assert.deepEqual(workflow.on.pull_request.types, [
      "opened",
      "synchronize",
      "reopened",
      "ready_for_review",
      "edited",
      ...(provider === "github" ? ["closed"] : []),
    ])
    const checkouts = build.steps.filter((step) =>
      step.uses?.startsWith("actions/checkout@")
    )
    assert.equal(checkouts.length, 2)
    // The current trusted default branch supplies transport for old events and
    // v2 targets too. The app itself still builds its exact candidate head.
    assert.equal(
      checkouts[0].with!.ref,
      "${{ github.event.repository.default_branch }}"
    )
    assert.equal(checkouts[0].with!.path, ".preview-control")
    assert.equal(checkouts[0].with!["persist-credentials"], false)
    assert.equal(
      checkouts[1].with!.ref,
      "${{ github.event.pull_request.head.sha }}"
    )
    const transport = build.steps.findIndex((step) =>
      step.run?.includes("install-preview-transport.py")
    )
    assert.ok(transport > build.steps.indexOf(checkouts[0]))
    assert.ok(transport < build.steps.indexOf(checkouts[1]))
    assert.ok(build.steps[transport].run!.includes("$RUNNER_TEMP/preview-ssh"))
    if (cleanup) {
      assert.equal(
        cleanup.steps.find((step) =>
          step.uses?.startsWith("actions/checkout@")
        )!.with!.ref,
        "${{ github.event.pull_request.base.ref }}"
      )
      const transportCheckout = cleanup.steps.findIndex(
        (step) => step.with?.path === ".preview-control"
      )
      const install = cleanup.steps.findIndex((step) =>
        step.run?.includes("install-preview-transport.py")
      )
      const destroy = cleanup.steps.findIndex((step) =>
        step.run?.includes("manage-preview-backend.ts destroy")
      )
      assert.ok(transportCheckout > 0)
      assert.equal(
        cleanup.steps[transportCheckout].with!.ref,
        "${{ github.event.repository.default_branch }}"
      )
      assert.equal(
        cleanup.steps[transportCheckout].with!["persist-credentials"],
        false
      )
      assert.ok(install > transportCheckout && destroy > install)
      assert.equal(cleanup.steps[install].if, "always()")
    }
  }
})

test("Depot retains the preview lifecycle with Linux browser dependencies", () => {
  for (const job of Object.values(workflows.depot.jobs))
    assert.match(job["runs-on"] as string, /^depot-ubuntu-24\.04(?:-4)?$/)
  for (const name of ["changes", "build_and_preview"]) {
    const depotSteps = structuredClone(workflows.depot.jobs[name].steps)
    const browser = depotSteps.find(
      (step) => step.name === "Install browser for unified preview QA"
    )
    if (browser) {
      assert.equal(browser.run, "bunx playwright install --with-deps chromium")
      browser.run = "bunx playwright install chromium"
    }
    // Guards, account provisioning, Firebase URL identity, SSH lifecycle calls,
    // and cleanup ordering must stay identical to the working GitHub path.
    assert.deepEqual(depotSteps, workflows.github.jobs[name].steps, name)
  }
})

const dedupeScript = (workflow: Workflow) =>
  workflow.jobs.changes.steps.find(
    (step) =>
      step.name === "Skip superseded heads and already-built ready events"
  )!.with!.script

type CheckRun = {
  name: string
  conclusion: string | null
  completed_at: string | null
  app?: { slug: string }
}

const DEPOT_APP = "depot-code-access"
const GITHUB_APP = "github-actions"

// Execute the actual inline action with a mocked GitHub API.
async function dedupe(options: {
  action: string
  provider?: string
  eventHead?: string
  liveHead?: string
  state?: string
  checks?: CheckRun[]
  timeline?: string[]
  apiError?: boolean
}) {
  const head = options.eventHead ?? "a".repeat(40)
  const provider = options.provider ?? "depot"
  const fn = new Function(
    "github",
    "context",
    "core",
    `return (async () => { ${dedupeScript(workflows[provider])} })()`
  )
  const listForRef = async () => {}
  const listEventsForTimeline = async () => {}
  const previous = process.env.PREVIEW_PROVIDER
  process.env.PREVIEW_PROVIDER = provider
  try {
    return await fn(
      {
        rest: {
          pulls: {
            get: async () => ({
              data: {
                state: options.state ?? "open",
                head: { sha: options.liveHead ?? head },
              },
            }),
          },
          checks: { listForRef },
          issues: { listEventsForTimeline },
        },
        paginate: async (
          method: unknown,
          input: { ref?: string; issue_number?: number }
        ) => {
          if (options.apiError)
            throw Object.assign(new Error("API error"), { status: 403 })
          if (method === listEventsForTimeline) {
            assert.equal(input.issue_number, 7)
            return (options.timeline ?? []).map((event) => ({ event }))
          }
          assert.equal(method, listForRef)
          assert.equal(input.ref, head)
          return (options.checks ?? []).map((run) => ({
            html_url: "https://example.test/run",
            ...run,
          }))
        },
      },
      {
        repo: { owner: "ditto-assistant", repo: "ditto-app" },
        payload: {
          action: options.action,
          pull_request: { number: 7, head: { sha: head } },
        },
      },
      { notice: () => {}, warning: () => {} }
    )
  } finally {
    if (previous === undefined) delete process.env.PREVIEW_PROVIDER
    else process.env.PREVIEW_PROVIDER = previous
  }
}

test("both providers share the preview dedupe step", () => {
  assert.equal(dedupeScript(workflows.github), dedupeScript(workflows.depot))
  for (const workflow of Object.values(workflows)) {
    const steps = workflow.jobs.changes.steps
    const detect = steps.find(
      (step) => step.name === "Detect preview-impacting changes"
    ) as Step & { env?: Record<string, string> }
    const step = steps.find(
      (candidate) => candidate.id === "dedupe"
    ) as Step & {
      env?: Record<string, string>
    }
    assert.equal(
      step.env?.PREVIEW_PROVIDER,
      "${{ needs.route.outputs.provider }}"
    )
    assert.equal(detect.env?.DEDUPE, "${{ steps.dedupe.outputs.result }}")
    assert.match(
      detect.run!,
      /if \[\[ -n "\$DEDUPE" \]\]; then\n\s+echo "preview=false"/
    )
  }
})

test("a superseded or closed head never deploys", async () => {
  for (const action of ["synchronize", "edited", "ready_for_review"]) {
    assert.equal(
      await dedupe({ action, liveHead: "b".repeat(40) }),
      "superseded"
    )
    assert.equal(await dedupe({ action, state: "closed" }), "superseded")
  }
  assert.equal(await dedupe({ action: "synchronize" }), "")
  assert.equal(await dedupe({ action: "edited" }), "")
})

test("ready_for_review reuses only a successful build of the same head", async () => {
  const run = (conclusion: string | null, completed_at: string | null) => ({
    name: "Depot Preview Deployment / build_and_preview",
    app: { slug: DEPOT_APP },
    conclusion,
    completed_at,
  })
  assert.equal(
    await dedupe({
      action: "ready_for_review",
      checks: [run("success", "2026-10-07T10:00:00Z")],
    }),
    "already-built"
  )
  // A later failure (a title retag that failed, say) wins over an old success.
  assert.equal(
    await dedupe({
      action: "ready_for_review",
      checks: [
        run("success", "2026-10-07T10:00:00Z"),
        run("failure", "2026-10-07T11:00:00Z"),
      ],
    }),
    ""
  )
  // Runs that built nothing do not count either way.
  assert.equal(
    await dedupe({
      action: "ready_for_review",
      checks: [
        run("success", "2026-10-07T10:00:00Z"),
        run("skipped", "2026-10-07T11:00:00Z"),
        run("cancelled", "2026-10-07T12:00:00Z"),
        run(null, null),
      ],
    }),
    "already-built"
  )
  assert.equal(
    await dedupe({
      action: "ready_for_review",
      checks: [run("skipped", "2026-10-07T11:00:00Z")],
    }),
    ""
  )
  assert.equal(
    await dedupe({
      action: "ready_for_review",
      checks: [{ ...run("success", "2026-10-07T10:00:00Z"), name: "changes" }],
    }),
    ""
  )
  // Reopened PRs had their preview torn down on close, so they always deploy.
  assert.equal(
    await dedupe({
      action: "reopened",
      checks: [run("success", "2026-10-07T10:00:00Z")],
    }),
    ""
  )
})

test("ready_for_review reuses only this provider's own build", async () => {
  const done = "2026-10-07T10:00:00Z"
  const depot = {
    name: "Depot Preview Deployment / build_and_preview",
    app: { slug: DEPOT_APP },
    conclusion: "success",
    completed_at: done,
  }
  const github = {
    name: "build_and_preview",
    app: { slug: GITHUB_APP },
    conclusion: "success",
    completed_at: done,
  }
  const ready = (provider: string, checks: CheckRun[]) =>
    dedupe({ action: "ready_for_review", provider, checks })
  assert.equal(await ready("depot", [depot]), "already-built")
  assert.equal(await ready("github", [github]), "already-built")
  assert.equal(await ready("depot", [github]), "")
  assert.equal(await ready("github", [depot]), "")
  // A name alone is not identity: another app reusing either name never counts.
  assert.equal(
    await ready("depot", [{ ...depot, app: { slug: "other-app" } }]),
    ""
  )
  assert.equal(
    await ready("github", [{ ...github, app: { slug: "other-app" } }]),
    ""
  )
})

test("a retargeted PR always rebuilds and a failed lookup deploys", async () => {
  const checks = [
    {
      name: "Depot Preview Deployment / build_and_preview",
      app: { slug: DEPOT_APP },
      conclusion: "success",
      completed_at: "2026-10-07T10:00:00Z",
    },
  ]
  for (const provider of ["depot", "github"]) {
    const own =
      provider === "depot"
        ? checks
        : [
            {
              ...checks[0],
              name: "build_and_preview",
              app: { slug: GITHUB_APP },
            },
          ]
    assert.equal(
      await dedupe({
        action: "ready_for_review",
        provider,
        checks: own,
        timeline: ["committed", "base_ref_changed", "reviewed"],
      }),
      ""
    )
    assert.equal(
      await dedupe({
        action: "ready_for_review",
        provider,
        checks: own,
        timeline: ["committed", "renamed"],
      }),
      "already-built"
    )
    assert.equal(
      await dedupe({
        action: "ready_for_review",
        provider,
        checks: own,
        apiError: true,
      }),
      ""
    )
  }
})
