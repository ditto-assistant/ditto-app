import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import test from "node:test"

const read = (provider: string, kind: string) =>
  Bun.YAML.parse(
    readFileSync(
      new URL(
        `../../.${provider}/workflows/${kind}-preview.yml`,
        import.meta.url
      ),
      "utf8"
    )
  ) as any

async function forward(kind: string, env: Record<string, string>) {
  const workflow = read("github", kind)
  const calls: unknown[] = []
  const action = new Function(
    "github",
    "context",
    "core",
    "process",
    `return (async () => { ${workflow.jobs.relay.steps[0].with.script} })()`
  )
  await action(
    {
      rest: {
        repos: {
          createDispatchEvent: async (request: unknown) => calls.push(request),
        },
      },
    },
    { repo: { owner: "ditto-assistant", repo: "ditto-app" } },
    {
      summary: {
        addRaw() {
          return this
        },
        async write() {},
      },
    },
    { env }
  )
  return calls
}

for (const kind of ["backend", "backroom"]) {
  const env = {
    PREVIEW_ACTION: "deploy",
    BACKEND_PR: "123",
    BACKROOM_PR: "456",
    BACKEND_BRANCH: "codex/preview-qa",
    BACKEND_SHA: "a".repeat(40),
    BACKROOM_SHA: "b".repeat(40),
  }
  test(`${kind}: executes the relay and preserves the exact deployment selection`, async () => {
    const payload =
      kind === "backend"
        ? {
            action: "deploy",
            backend_pr: "123",
            branch: env.BACKEND_BRANCH,
            sha: env.BACKEND_SHA,
          }
        : {
            action: "deploy",
            backroom_pr: "456",
            backroom_sha: env.BACKROOM_SHA,
            backend_branch: env.BACKEND_BRANCH,
            backend_sha: env.BACKEND_SHA,
          }
    assert.deepEqual(await forward(kind, env), [
      {
        owner: "ditto-assistant",
        repo: "ditto-app",
        event_type: `${kind}-preview-depot`,
        client_payload: payload,
      },
    ])
  })
  test(`${kind}: preserves the existing abbreviated backend commit contract`, async () => {
    for (const length of [7, 39, 40]) {
      const sha = "a".repeat(length)
      const calls = (await forward(kind, {
        ...env,
        BACKEND_SHA: sha,
      })) as any[]
      assert.equal(calls.length, 1)
      assert.equal(
        calls[0].client_payload[kind === "backend" ? "sha" : "backend_sha"],
        sha
      )
    }
    for (const length of [6, 41])
      await assert.rejects(
        forward(kind, { ...env, BACKEND_SHA: "a".repeat(length) })
      )
  })
  test(`${kind}: a closed PR can retire its lane without a build selection`, async () => {
    const calls = (await forward(kind, {
      PREVIEW_ACTION: "destroy",
      [`${kind.toUpperCase()}_PR`]: "42",
    })) as any[]
    assert.equal(calls.length, 1)
    assert.equal(calls[0].client_payload.action, "destroy")
    assert.equal(calls[0].client_payload[`${kind}_pr`], "42")
  })
  test(`${kind}: destroy ignores malformed optional build selectors`, async () => {
    const calls = (await forward(kind, {
      PREVIEW_ACTION: "destroy",
      [`${kind.toUpperCase()}_PR`]: "42",
      BACKEND_SHA: "not-a-commit\nforged-output=unsafe",
      BACKROOM_SHA: "also-not-a-commit\nforged-output=unsafe",
      BACKEND_BRANCH: "ignored\nbranch=unsafe",
    })) as any[]
    assert.equal(calls.length, 1)
    assert.deepEqual(calls[0].client_payload, {
      action: "destroy",
      [`${kind}_pr`]: "42",
    })
  })
  test(`${kind}: non-main dispatch fails without relay permissions`, () => {
    const reject = read("github", kind).jobs["reject-non-main"]
    assert.equal(
      reject.if,
      "github.event_name != 'pull_request' && github.ref != 'refs/heads/main'"
    )
    assert.deepEqual(reject.permissions, {})
    assert.equal(reject.steps.length, 1)
    const result = spawnSync("bash", ["-c", reject.steps[0].run], {
      encoding: "utf8",
    })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /from main; no request was forwarded/)
  })
  test(`${kind}: rejects invalid actions, ids and commit ids before dispatch`, async () => {
    for (const value of ["", "delete", "deploy\ndestroy"])
      await assert.rejects(forward(kind, { ...env, PREVIEW_ACTION: value }))
    for (const value of ["0", "-1", "1\n2", "x", "1;echo unsafe"])
      await assert.rejects(
        forward(kind, { ...env, [`${kind.toUpperCase()}_PR`]: value })
      )
    await assert.rejects(forward(kind, { ...env, BACKEND_SHA: "not-a-commit" }))
    if (kind === "backend")
      await assert.rejects(forward(kind, { ...env, BACKEND_BRANCH: "" }))
    else await assert.rejects(forward(kind, { ...env, BACKROOM_SHA: "bad" }))
  })
  test(`${kind}: GitHub keeps the dispatch contract and grants OIDC only to main provisioning`, () => {
    const workflow = read("github", kind)
    assert.deepEqual(workflow.on.repository_dispatch.types, [`${kind}-preview`])
    assert.equal(
      workflow.on.workflow_dispatch.inputs[`${kind}_pr`].required,
      true
    )
    assert.match(
      workflow.jobs.preview.if,
      /provider == 'github'.*github.ref == 'refs\/heads\/main'/
    )
    assert.equal(workflow.jobs.preview.permissions["id-token"], "write")
    assert.equal(workflow.jobs.preview["runs-on"], "ubuntu-24.04")
    assert.equal(workflow.jobs.test.permissions["id-token"], undefined)
    assert.equal(
      workflow.jobs.relay.if,
      "needs.route.outputs.provider == 'depot'"
    )
    assert.match(
      workflow.jobs.preview.steps[1].uses,
      /^tailscale\/github-action@[0-9a-f]{40}/
    )
  })

  test(`${kind}: one ingress forwards to one Depot listener without checking out code`, () => {
    const relay = read("github", kind)
    const depot = read("depot", kind)
    assert.deepEqual(relay.on.repository_dispatch.types, [`${kind}-preview`])
    assert.deepEqual(depot.on.repository_dispatch.types, [
      `${kind}-preview-depot`,
    ])
    assert.equal(depot.on.workflow_dispatch, undefined)
    assert.match(relay.jobs.route.if, /github.ref == 'refs\/heads\/main'/)
    assert.equal(relay.jobs.relay.if, "needs.route.outputs.provider == 'depot'")
    assert.deepEqual(relay.permissions, {})
    assert.deepEqual(relay.jobs.relay.permissions, { contents: "write" })
    assert.equal(relay.jobs.relay.steps.length, 1)
    assert.match(relay.jobs.relay.steps[0].uses, /^actions\/github-script@/)
    assert.equal(JSON.stringify(relay.jobs.relay).includes("secrets."), false)
    assert.ok(
      depot.concurrency.group.includes("github.event.pull_request.number")
    )
    assert.ok(depot.concurrency.group.includes("test-{0}"))
    assert.ok(
      depot.concurrency.group.includes(`github.event.client_payload.${kind}_pr`)
    )
    assert.equal(depot.jobs.preview["runs-on"], "depot-ubuntu-24.04")
    assert.equal(depot.jobs.preview["timeout-minutes"], 90)
    const steps = depot.jobs.preview.steps
    assert.equal(steps[0].with["persist-credentials"], false)
    const route = steps.findIndex((step: any) =>
      step.run?.includes("install-preview-transport.py")
    )
    const deploy = steps.findIndex((step: any) =>
      step.run?.includes("manage-preview-backend.ts deploy")
    )
    assert.ok(route >= 0 && route < deploy)
    assert.ok(
      steps.some((step: any) =>
        step.run?.includes("manage-preview-backend.ts destroy")
      )
    )
    if (kind === "backroom")
      assert.ok(
        steps.some(
          (step: any) =>
            step.run === "bunx playwright install --with-deps chromium"
        )
      )
  })
}

// ---- DITTO-1535: a backend PR's roster override survives the handoff ------

const heroOnlyBlock =
  '<!-- preview-accounts {"accounts":[{"handle":"hero","planTier":"hero","balanceTokens":50000000000,"memories":false}]} -->'

/** A served Backroom roster with seeded personas: what the override replaces. */
const servedWithPersonas = {
  accounts: [
    {
      handle: "hero",
      planTier: 3,
      balanceTokens: null,
      memories: { seed: 1, count: 48 },
      enabled: true,
    },
    {
      handle: "free-seeded",
      planTier: 0,
      balanceTokens: null,
      memories: { seed: 2, count: 24 },
      enabled: true,
    },
    {
      handle: "strong",
      planTier: 2,
      balanceTokens: null,
      memories: { seed: 3, count: 32 },
      enabled: true,
    },
    {
      handle: "spark",
      planTier: 1,
      balanceTokens: null,
      memories: [],
      enabled: true,
    },
  ],
}

/**
 * Resolve the `${{ ... }}` expressions this workflow uses for the seeder:
 * `github.event.client_payload.<k>` and `env.<k>` (job env falls back to the
 * workflow env), with an absent value read as "" exactly like Actions.
 */
function resolveStepEnv(
  depot: any,
  step: any,
  clientPayload: Record<string, unknown>
) {
  const evalExpr = (raw: unknown, scope: Record<string, string>): string =>
    String(raw ?? "").replace(
      /\$\{\{\s*([^}]+?)\s*\}\}/g,
      (_, expr: string) => {
        const payload = /^github\.event\.client_payload\.([a-z_]+)$/.exec(expr)
        if (payload) return String(clientPayload[payload[1]] ?? "")
        const env = /^env\.([A-Z_]+)$/.exec(expr)
        if (env) return scope[env[1]] ?? ""
        return `<unresolved ${expr}>`
      }
    )
  const workflowEnv: Record<string, string> = {}
  for (const [key, value] of Object.entries(depot.env ?? {}))
    workflowEnv[key] = evalExpr(value, workflowEnv)
  const stepEnv: Record<string, string> = { ...workflowEnv }
  for (const [key, value] of Object.entries(step.env ?? {}))
    stepEnv[key] = evalExpr(value, workflowEnv)
  return stepEnv
}

async function handoff(previewAccounts: string | undefined, action = "deploy") {
  const calls = (await forward("backend", {
    PREVIEW_ACTION: action,
    BACKEND_PR: "3863",
    BACKEND_BRANCH: "codex/ditto-194-local-review",
    BACKEND_SHA: "e08209d59fa472720dc741bd75ca52e30b230cab",
    ...(previewAccounts === undefined
      ? {}
      : { BACKEND_PREVIEW_ACCOUNTS: previewAccounts }),
  })) as any[]
  assert.equal(calls.length, 1)
  const depot = read("depot", "backend")
  const steps = depot.jobs.preview.steps
  const find = (pattern: string) => {
    const index = steps.findIndex((step: any) => step.run?.includes(pattern))
    assert.ok(index >= 0, pattern)
    return { index, step: steps[index] }
  }
  return {
    payload: calls[0].client_payload,
    steps,
    find,
    env: (pattern: string) =>
      resolveStepEnv(depot, find(pattern).step, calls[0].client_payload),
  }
}

const {
  describeRosterOverride,
  deriveAccounts,
  loadRoster,
  provisionRequestBody,
} = await import("../preview-test-accounts")

async function mintedRoster(prBody: string | undefined) {
  const requested: string[] = []
  const result = await loadRoster({
    scope: "be3863",
    apiURL: "https://be-3863-api.heyditto.ai",
    prBody,
    defaultRoster: () =>
      JSON.parse(
        readFileSync(
          new URL("../preview-test-accounts.json", import.meta.url),
          "utf8"
        )
      ),
    fetchImpl: async (input: string) => {
      requested.push(input)
      return new Response(JSON.stringify(servedWithPersonas), { status: 200 })
    },
  })
  return { ...result, requested }
}

test("backend: a hero-only memories:false override reaches the seeder as the minted roster", async () => {
  const { payload, env, find } = await handoff(heroOnlyBlock)
  assert.equal(payload.preview_accounts, heroOnlyBlock)
  const seedEnv = env("manage-preview-test-accounts.ts seed")
  assert.equal(seedEnv.PR_BODY, heroOnlyBlock)
  // Validation reads the same value and runs before any lane exists.
  const check = find("check-preview-roster-override.ts")
  assert.ok(check.index < find("manage-preview-backend.ts deploy").index)
  assert.equal(env("check-preview-roster-override.ts").PR_BODY, heroOnlyBlock)

  const { roster, source, requested } = await mintedRoster(seedEnv.PR_BODY)
  assert.equal(source, "pr-body")
  assert.deepEqual(
    requested,
    [],
    "an override never consults the served roster"
  )
  assert.deepEqual(
    roster.accounts.map((a) => a.handle),
    ["hero"]
  )
  const [hero] = deriveAccounts(roster, "be3863", "synthetic-test-secret-0000")
  const body = provisionRequestBody(hero, "be3863")
  assert.equal(
    "memories" in body,
    false,
    "no memory seed request, so no embedding work"
  )
  assert.equal(body.planTier, "hero")
  assert.equal(body.balanceTokens, 50_000_000_000)
})

test("backend: teardown sees the same override so it sweeps the handles minting used", async () => {
  const { payload, env } = await handoff(heroOnlyBlock, "destroy")
  assert.deepEqual(payload, {
    action: "destroy",
    backend_pr: "3863",
    preview_accounts: heroOnlyBlock,
  })
  assert.equal(
    env("manage-preview-test-accounts.ts destroy").PR_BODY,
    heroOnlyBlock
  )
})

test("backend: `none` disables minting end to end", async () => {
  const { env } = await handoff("<!-- preview-accounts none -->")
  const { roster, source } = await mintedRoster(
    env("manage-preview-test-accounts.ts seed").PR_BODY
  )
  assert.equal(source, "pr-body")
  assert.deepEqual(roster.accounts, [])
})

test("backend: no override is a deliberate default, not a dropped one", async () => {
  for (const value of [undefined, ""]) {
    const { payload, env } = await handoff(value)
    assert.equal("preview_accounts" in payload, false)
    const seedEnv = env("manage-preview-test-accounts.ts seed")
    assert.equal(seedEnv.PR_BODY, "")
    const { source, roster } = await mintedRoster(seedEnv.PR_BODY)
    assert.equal(source, "backroom")
    assert.ok(roster.accounts.length > 1)
    assert.equal(
      describeRosterOverride(seedEnv.PR_BODY),
      "no override; the lane's served roster applies"
    )
  }
})

test("backend: a malformed override fails the preflight before provisioning", async () => {
  const malformed =
    '<!-- preview-accounts {"accounts":[{"handle":"Hero!"}]} -->'
  const { env, find } = await handoff(malformed)
  assert.ok(
    find("check-preview-roster-override.ts").index <
      find("manage-preview-backend.ts deploy").index
  )
  for (const prBody of [
    malformed,
    '<!-- preview-accounts {"accounts": [ -->',
    "free text that is not a block",
    `<!-- preview-accounts ${"x".repeat(16400)} -->`,
  ]) {
    const result = spawnSync(
      "bun",
      ["scripts/ci/check-preview-roster-override.ts"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          ...env("check-preview-roster-override.ts"),
          PR_BODY: prBody,
        },
      }
    )
    assert.equal(result.status, 1, result.stdout)
    assert.match(result.stderr, /preview-accounts: /)
  }
  const ok = spawnSync("bun", ["scripts/ci/check-preview-roster-override.ts"], {
    encoding: "utf8",
    env: { ...process.env, PR_BODY: heroOnlyBlock },
  })
  assert.equal(ok.status, 0, ok.stderr)
  assert.match(ok.stdout, /override with 1 account\(s\): hero \(hero\)/)
})

test("backend: the relay forwards only one bounded preview-accounts block", async () => {
  // The seeder matches the marker case-insensitively; so does the relay.
  const upper = await handoff("<!-- PREVIEW-ACCOUNTS none -->")
  assert.equal(upper.payload.preview_accounts, "<!-- PREVIEW-ACCOUNTS none -->")
  const { roster } = await mintedRoster(
    upper.env("manage-preview-test-accounts.ts seed").PR_BODY
  )
  assert.deepEqual(roster.accounts, [])
  await assert.rejects(handoff("free text that is not a block"))
  await assert.rejects(
    handoff(`<!-- preview-accounts ${"x".repeat(16400)} -->`)
  )
})
