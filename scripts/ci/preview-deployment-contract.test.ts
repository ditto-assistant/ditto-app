import { strict as assert } from "node:assert"
import { spawnSync } from "node:child_process"
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

type Step = {
  id?: string
  name?: string
  uses?: string
  run?: string
  "working-directory"?: string
  if?: string
  with?: Record<string, string>
  env?: Record<string, string>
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
  ["depot"].map((provider) => [
    provider,
    Bun.YAML.parse(
      read(`.${provider}/workflows/firebase-hosting-pull-request.yml`)
    ) as Workflow,
  ])
)
const routeScript = (workflow: Workflow) =>
  workflow.jobs.route.steps[0].with!.script

const githubPreview = Bun.YAML.parse(
  read(".github/workflows/firebase-hosting-pull-request.yml")
) as Workflow

test("GitHub preview deploys candidate assets with trusted configurations and credential-bearing scripts", () => {
  const steps = githubPreview.jobs.build_and_preview.steps
  const checkout = steps.findIndex(
    (step) => step.name === "Re-checkout trusted preview control"
  )
  assert.equal(
    steps[checkout].with!.ref,
    "${{ github.event.repository.default_branch }}"
  )
  assert.equal(steps[checkout].with!.path, ".preview-control")
  assert.equal(steps[checkout].with!["persist-credentials"], false)
  assert.ok(
    steps.findIndex((step) =>
      step.run?.startsWith("bun run build:staging:backend")
    ) < checkout
  )
  for (const name of [
    "Resolve exact service preview builds",
    "Select V2 Hosting site for V2 pull requests",
    "Register preview domain with Firebase Auth",
    "Link ephemeral backend to this frontend",
    "Link companion frontend without replacing its shared backend",
    "Mint preview test accounts",
    "Write this preview's QA password for the smoke tests",
    "Retire a previous branch backend after switching to production",
  ]) {
    const index = steps.findIndex((step) => step.name === name)
    assert.ok(index > checkout, name)
    assert.equal(steps[index]["working-directory"], ".preview-control", name)
  }
  assert.equal(
    steps.find((step) => step.id === "firebase_deploy")?.with?.entryPoint,
    ".preview-control"
  )
  assert.equal(
    steps.find(
      (step) => step.name === "QA shared session across app and consoles"
    )?.["working-directory"],
    undefined
  )
})

test("GitHub preview rebuilds on retargets and skips description-only edits even if comparison fails", () => {
  const step = githubPreview.jobs.changes.steps.find(
    (step) => step.id === "changed"
  )!
  assert.equal(
    step.env!.PREVIOUS_BASE,
    "${{ github.event.changes.base.ref.from }}"
  )
  const cwd = mkdtempSync(join(tmpdir(), "preview-edit-"))
  try {
    mkdirSync(join(cwd, "scripts/ci"), { recursive: true })
    const comparison = join(cwd, "scripts/ci/comparison-files.sh")
    const output = join(cwd, "output")
    for (const body of ["echo README.md", "echo firebase.v2.json", "exit 1"]) {
      writeFileSync(comparison, body)
      for (const previousBase of ["", "main"]) {
        writeFileSync(output, "")
        const result = spawnSync("bash", ["-c", step.run!], {
          cwd,
          encoding: "utf8",
          env: {
            ...process.env,
            PR_ACTION: "edited",
            DEDUPE: "",
            PREVIOUS_PR_TITLE: "",
            PREVIOUS_BASE: previousBase,
            BASE_SHA: "base",
            HEAD_SHA: "head",
            GITHUB_OUTPUT: output,
          },
        })
        assert.equal(result.status, 0, result.stderr)
        assert.equal(
          result.stdout.includes("::warning::This preview uses"),
          body.includes("firebase.v2.json")
        )
        assert.match(
          readFileSync(output, "utf8"),
          new RegExp(`^preview=${Boolean(previousBase)}$`, "m")
        )
      }
    }
  } finally {
    rmSync(cwd, { recursive: true })
  }
})

test("shared-session QA uses the controller-validated companion backlink", () => {
  for (const workflow of Object.values(workflows)) {
    const steps = workflow.jobs.build_and_preview.steps
    const link = steps.find(
      (step) => step.name === "Link ephemeral backend to this frontend"
    )!
    const qa = steps.find(
      (step) => step.name === "QA shared session across app and consoles"
    )!
    assert.equal(link.id, "unified_link")
    assert.equal(
      qa.env?.PREVIEW_LINKED_APP_URL,
      "${{ steps.unified_link.outputs.linked_app_url }}"
    )
    assert.ok(steps.indexOf(link) < steps.indexOf(qa))
  }
})

// Execute the actual inline action with a mocked GitHub API. The PR's copy of
// the switch must never influence the owner; Depot reads main's copy.
async function resolveOwner(
  content: unknown,
  status?: number,
  labels: string[] = [],
  canary?: string
) {
  const calls: unknown[] = []
  const fn = new Function(
    "github",
    "context",
    "core",
    "process",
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
        pull_request: { number: 42, labels: labels.map((name) => ({ name })) },
      },
      ref: "untrusted-pr",
      sha: "untrusted-head",
    },
    { info: () => {} },
    { env: { APP_PREVIEW_CANARY_PR: canary } }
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

test("GitHub preview keeps the fork guard and scopes OIDC to the deploy job", () => {
  const github = Bun.YAML.parse(
    read(".github/workflows/firebase-hosting-pull-request.yml")
  ) as Workflow
  assert.match(github.jobs.route.if, /head.repo.full_name == github.repository/)
  const deploy = github.jobs.build_and_preview
  assert.match(deploy.if, /head.repo.full_name == github.repository/)
  assert.match(deploy.if, /provider == 'github'/)
  assert.equal(deploy.permissions?.["id-token"], "write")
  assert.equal(github.jobs.route.permissions?.["id-token"], undefined)
  assert.equal(deploy["runs-on"], "ubuntu-24.04")
  assert.equal(github.concurrency["cancel-in-progress"], false)
})

test("owner lookup handles activation, pause, and pre-migration absence", async () => {
  for (const provider of ["github", "depot", "paused"])
    assert.equal(await resolveOwner({ provider }), provider)
  assert.equal(await resolveOwner(null, 404), "github")
})

test("a single configured GitHub canary uses the same gate as Depot", async () => {
  assert.equal(
    await resolveOwner({ provider: "depot" }, undefined, [], "42"),
    "github"
  )
  assert.equal(
    await resolveOwner({ provider: "depot" }, undefined, [], "43"),
    "depot"
  )
  assert.equal(
    await resolveOwner({ provider: "paused" }, undefined, [], "42"),
    "paused"
  )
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
    // Third: the trusted default branch again, after the candidate checkout's
    // clean removed the first, so the secret-holding steps run main's code.
    assert.equal(checkouts.length, 3)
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
    // ditto-app is public (DITTO-2431): the steps that hold the preview secret
    // run the default branch's code from the re-checkout, and PR-head smoke
    // tests get only this preview's password, in a file.
    assert.equal(
      checkouts[2].with!.ref,
      "${{ github.event.repository.default_branch }}"
    )
    assert.equal(checkouts[2].with!.path, ".preview-control")
    assert.equal(checkouts[2].with!["persist-credentials"], false)
    const holdsSecret = build.steps.filter((step) =>
      Object.values(step.env ?? {}).some((value) =>
        String(value).includes("secrets.PREVIEW_LOGIN_SECRET")
      )
    )
    assert.ok(holdsSecret.length >= 2)
    for (const step of holdsSecret) {
      assert.ok(step.run!.startsWith("bun .preview-control/scripts/"))
      assert.ok(build.steps.indexOf(step) > build.steps.indexOf(checkouts[2]))
    }
    if (cleanup)
      assert.equal(
        cleanup.steps.find((step) =>
          step.uses?.startsWith("actions/checkout@")
        )!.with!.ref,
        "${{ github.event.pull_request.base.ref }}"
      )
  }
})

test("Depot retains the preview lifecycle with Linux browser dependencies", () => {
  for (const job of Object.values(workflows.depot.jobs))
    assert.match(job["runs-on"] as string, /^depot-ubuntu-24\.04(?:-4)?$/)
  const steps = workflows.depot.jobs.build_and_preview.steps
  assert.equal(
    steps.find((step) => step.name === "Install browser for unified preview QA")
      ?.run,
    "bunx playwright install --with-deps chromium"
  )
  // Assert the deployed path directly now that the GitHub mirror is retired.
  const provision = steps.find(
    (step) => step.name === "Provision selected backend"
  )
  assert.equal(
    provision?.run,
    "bun .preview-control/scripts/manage-preview-backend.ts deploy"
  )
  const candidateCheckout = steps.find(
    (step) => step.with?.ref === "${{ github.event.pull_request.head.sha }}"
  )
  assert.ok(
    provision &&
      candidateCheckout &&
      steps.indexOf(provision) < steps.indexOf(candidateCheckout)
  )

  let previous = -1
  for (const name of [
    "Provision selected backend",
    "Link ephemeral backend to this frontend",
    "Mint preview test accounts",
    "QA shared session across app and consoles",
  ]) {
    const index = steps.findIndex((step) => step.name === name)
    assert.ok(index > previous, name)
    previous = index
  }
  assert.ok(
    steps.some((step) =>
      /^omniaura\/firebase-action-hosting-deploy@[a-f0-9]{40}$/.test(
        step.uses ?? ""
      )
    )
  )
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
    `return (async () => { ${dedupeScript(workflows.depot)} })()`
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

test("Depot applies preview dedupe before change detection", () => {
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
