import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import test from "node:test"

const workflows = [
  ["GitHub", new URL("../../.github/workflows/ci.yml", import.meta.url)],
  ["Depot", new URL("../../.depot/workflows/ci.yml", import.meta.url)],
] as const
const scrollRunner = readFileSync(
  new URL("../tests/run-simulator-scroll-ci.sh", import.meta.url),
  "utf8"
)
const stabilityRunner = readFileSync(
  new URL("../tests/run-simulator-stability-ci.sh", import.meta.url),
  "utf8"
)
const friendSearchRunner = readFileSync(
  new URL("../tests/run-simulator-friend-search-layout-ci.sh", import.meta.url),
  "utf8"
)

for (const [provider, workflowURL] of workflows) {
  test(`${provider} required jobs use exact source and cannot honor optimizer skips`, () => {
    const config = Bun.YAML.parse(readFileSync(workflowURL, "utf8")) as {
      jobs: Record<
        string,
        {
          needs?: string | string[]
          if?: string
          steps: Array<{
            uses?: string
            if?: string
            with?: Record<string, unknown>
            run?: string
          }>
          strategy?: { matrix: { simulator_mode: string[] } }
        }
      >
    }
    const required = [
      "lint",
      "knip",
      "faircopy",
      "typecheck",
      "capabilities",
      "test",
      "friend-search-layout",
      "simulator-scroll",
      "simulator-stability",
      "ui-stability-contracts",
    ]
    assert.deepEqual(config.jobs["app-required"].needs, [
      "changes",
      ...required,
    ])
    // An explicit status function suppresses Actions' implicit success() guard:
    // !cancelled() is false for user/supersession cancellation, but remains true
    // after upstream failure or skips so the required gate can report failure.
    for (const name of ["changes", "app-required"])
      assert.equal(config.jobs[name].if, "${{ !cancelled() }}", name)
    for (const name of required) {
      const job = config.jobs[name]
      assert.equal(job.needs, "changes", name)
      assert.equal(job.if, "${{ needs.changes.outputs.js == 'true' }}", name)
      const checkout = job.steps.find((step) =>
        step.uses?.startsWith("actions/checkout@")
      )
      assert.equal(
        checkout?.with?.ref,
        "${{ github.event.pull_request.head.sha || github.sha }}",
        name
      )
    }
    assert.deepEqual(
      config.jobs["simulator-stability"].strategy?.matrix.simulator_mode,
      ["production", "development"]
    )
    const viteCache = config.jobs["simulator-stability"].steps.find((step) =>
      step.uses?.startsWith("actions/cache@")
    )
    assert.equal(
      viteCache?.if,
      "${{ matrix.simulator_mode == 'development' }}",
      provider
    )
    assert.equal(
      viteCache?.with?.path,
      "node_modules/.vite-simulator",
      provider
    )
    assert.ok(
      config.jobs["test"].steps.some((step) =>
        step.run?.includes("bun test ./scripts/ci")
      )
    )
    assert.ok(
      config.jobs["app-required"].steps.some((step) =>
        step.run?.includes("bun scripts/ci/required-app-gate.ts")
      )
    )
    assert.match(stabilityRunner, /export VITE_SIMULATOR=true/)
  })
}

test("CI runners reject focused harness filters and retain full evidence", () => {
  assert.match(friendSearchRunner, /bun run build:simulator/)
  assert.match(friendSearchRunner, /bun run test:friend-search-layout/)
  assert.match(scrollRunner, /Simulator scroll filters are local-only/)
  assert.match(scrollRunner, /SCROLL_VIEWPORTS=\(mobile tablet desktop\)/)
  assert.match(scrollRunner, /SCROLL_HARNESS_VIEWPORTS="\$viewport"/)
  assert.match(scrollRunner, /simulator-scroll-report\.txt/)
  assert.match(scrollRunner, /simulator-scroll-\$\{viewport\}-report\.txt/)
  assert.match(stabilityRunner, /STABILITY_HARNESS_SCENARIOS is local-only/)
  assert.match(stabilityRunner, /simulator-stability-report\.txt/)
  assert.match(stabilityRunner, /simulator-stability-timing\.txt/)
})
