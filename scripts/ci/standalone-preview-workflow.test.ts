import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import test from "node:test"

const read = (kind: string) =>
  Bun.YAML.parse(
    readFileSync(
      new URL(`../../.github/workflows/${kind}-preview.yml`, import.meta.url),
      "utf8"
    )
  ) as any

for (const kind of ["backend", "backroom"]) {
  const workflow = read(kind)
  const provision = workflow.jobs.preview
  const ids = { BACKEND_PR: "123", BACKROOM_PR: "456" }
  const inputs = {
    ...ids,
    PREVIEW_ACTION: "deploy",
    BACKEND_BRANCH: "feature/trusted-preview",
    BACKEND_SHA: "a".repeat(40),
    BACKROOM_SHA: "b".repeat(40),
  }
  const validate = provision.steps.find(
    (step: any) => step.name === "Validate inputs"
  )
  const run = (overrides: Record<string, string>) =>
    spawnSync("bash", ["-c", validate.run], {
      env: { ...process.env, ...inputs, ...overrides },
      encoding: "utf8",
    })

  test(`${kind}: existing dispatches reach only the trusted GitHub provisioning job`, () => {
    assert.deepEqual(workflow.on.repository_dispatch.types, [`${kind}-preview`])
    assert.equal(
      workflow.on.workflow_dispatch.inputs[`${kind}_pr`].required,
      true
    )
    assert.match(workflow.jobs.route.if, /github.ref == 'refs\/heads\/main'/)
    assert.match(
      provision.if,
      /provider == 'github'.*github.ref == 'refs\/heads\/main'/
    )
    assert.equal(provision.permissions["id-token"], "write")
    assert.equal(workflow.jobs.test.permissions["id-token"], undefined)
    assert.equal(provision["runs-on"], "ubuntu-24.04")
    assert.match(
      provision.steps.find((step: any) =>
        step.name.includes("tailnet over OIDC")
      ).uses,
      /^tailscale\/github-action@[0-9a-f]{40}/
    )
    assert.equal(
      provision.steps.find((step: any) => step.name === "Checkout").with[
        "persist-credentials"
      ],
      false
    )
    assert.match(workflow.concurrency.group, new RegExp(`inputs\\.${kind}_pr`))
  })

  test(`${kind}: validates deploy selection and permits branchless teardown`, () => {
    assert.equal(run({}).status, 0)
    for (const length of [7, 39, 40])
      assert.equal(run({ BACKEND_SHA: "a".repeat(length) }).status, 0)
    for (const length of [6, 41])
      assert.notEqual(run({ BACKEND_SHA: "a".repeat(length) }).status, 0)
    for (const id of ["0", "-1", "1\n2", "1;echo unsafe"])
      assert.notEqual(run({ [`${kind.toUpperCase()}_PR`]: id }).status, 0)
    assert.notEqual(run({ PREVIEW_ACTION: "delete" }).status, 0)
    assert.equal(
      run({
        PREVIEW_ACTION: "destroy",
        BACKEND_BRANCH: "",
        BACKEND_SHA: "",
        BACKROOM_SHA: "",
      }).status,
      0
    )
  })
}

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

test("backend: both ingress events pass the same roster to validation and account cleanup", () => {
  const workflow = read("backend")
  const steps = workflow.jobs.preview.steps
  assert.equal(
    workflow.env.BACKEND_PREVIEW_ACCOUNTS,
    "${{ inputs.preview_accounts || github.event.client_payload.preview_accounts }}"
  )
  for (const name of [
    "Validate roster override",
    "Seed preview test accounts",
    "Destroy preview test accounts",
  ]) {
    const step = steps.find((step: any) => step.name === name)
    assert.equal(step.env.PR_BODY, "${{ env.BACKEND_PREVIEW_ACCOUNTS }}")
  }
  assert.ok(
    steps.findIndex((step: any) => step.name === "Validate roster override") <
      steps.findIndex(
        (step: any) => step.name === "Deploy backend preview lane"
      )
  )
})

test("backend: a validated override replaces the served roster and may disable minting", async () => {
  const { source, roster, requested } = await mintedRoster(heroOnlyBlock)
  assert.equal(source, "pr-body")
  assert.deepEqual(requested, [])
  assert.deepEqual(
    roster.accounts.map((account) => account.handle),
    ["hero"]
  )
  const [hero] = deriveAccounts(roster, "be3863", "synthetic-test-secret-0000")
  assert.equal("memories" in provisionRequestBody(hero, "be3863"), false)
  assert.equal(
    provisionRequestBody(hero, "be3863").balanceTokens,
    50_000_000_000
  )
  assert.deepEqual(
    (await mintedRoster("<!-- preview-accounts none -->")).roster.accounts,
    []
  )
  assert.equal((await mintedRoster(undefined)).source, "backroom")
  assert.equal(
    describeRosterOverride(""),
    "no override; the lane's served roster applies"
  )
})

test("backend: dispatch rejects invalid or oversized roster inputs before provisioning", () => {
  for (const body of [
    "free text that is not a block",
    '<!-- preview-accounts {"accounts":[{"handle":"Hero!"}]} -->',
    "<!-- preview-accounts " + "x".repeat(16400) + " -->",
  ]) {
    const result = spawnSync(
      "bun",
      ["scripts/ci/check-preview-roster-override.ts"],
      {
        env: { ...process.env, PR_BODY: body },
        encoding: "utf8",
      }
    )
    assert.equal(result.status, 1)
    assert.match(result.stderr, /preview-accounts: /)
  }
  const valid = spawnSync(
    "bun",
    ["scripts/ci/check-preview-roster-override.ts"],
    {
      env: { ...process.env, PR_BODY: heroOnlyBlock },
      encoding: "utf8",
    }
  )
  assert.equal(valid.status, 0, valid.stderr)
})
