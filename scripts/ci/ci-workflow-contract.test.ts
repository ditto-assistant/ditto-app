import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import test from "node:test"

const workflow = readFileSync(
  new URL("../../.github/workflows/ci.yml", import.meta.url),
  "utf8"
)
const depotWorkflow = readFileSync(
  new URL("../../.depot/workflows/ci.yml", import.meta.url),
  "utf8"
)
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

test("every required job uses exact source and cannot honor optimizer skips", () => {
  const parseWorkflow = (source: string) =>
    Bun.YAML.parse(source) as {
      jobs: Record<
        string,
        {
          outputs?: Record<string, string>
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
  for (const [name, config] of [
    ["GitHub Actions", parseWorkflow(workflow)],
    ["Depot", parseWorkflow(depotWorkflow)],
  ] as const) {
    assert.deepEqual(
      config.jobs["app-required"].needs,
      ["changes", ...required],
      name
    )
    assert.equal(
      config.jobs.changes.outputs?.browser,
      "${{ steps.changed.outputs.browser }}",
      `${name}: browser scope output`
    )
    // An explicit status function suppresses Actions' implicit success() guard:
    // !cancelled() is false for user/supersession cancellation, but remains true
    // after upstream failure or skips so the required gate can report failure.
    for (const jobName of ["changes", "app-required"])
      assert.equal(
        config.jobs[jobName].if,
        "${{ !cancelled() }}",
        `${name}: ${jobName}`
      )
    for (const jobName of required) {
      const job = config.jobs[jobName]
      assert.equal(job.needs, "changes", `${name}: ${jobName}`)
      assert.equal(
        job.if,
        [
          "simulator-scroll",
          "simulator-stability",
          "ui-stability-contracts",
        ].includes(jobName)
          ? "${{ needs.changes.outputs.browser == 'true' }}"
          : "${{ needs.changes.outputs.js == 'true' }}",
        `${name}: ${jobName}`
      )
      const checkout = job.steps.find((step) =>
        step.uses?.startsWith("actions/checkout@")
      )
      assert.equal(
        checkout?.with?.ref,
        "${{ github.event.pull_request.head.sha || github.sha }}",
        `${name}: ${jobName}`
      )
    }
    assert.deepEqual(
      config.jobs["simulator-stability"].strategy?.matrix.simulator_mode,
      ["production"],
      name
    )
    const stabilitySteps = config.jobs["simulator-stability"].steps
    assert.ok(
      stabilitySteps.some((step) =>
        step.run?.includes("playwright install --with-deps webkit")
      ),
      `${name}: WebKit is available for native iOS regressions`
    )
    assert.ok(
      stabilitySteps.some(
        (step) => step.run === "bun run test:simulator-ios-keyboard:ci"
      ),
      `${name}: required stability job runs iOS keyboard coverage`
    )
  }
  const config = parseWorkflow(workflow)
  assert.ok(
    config.jobs["test"].steps.some((step) =>
      step.run?.includes("bun test ./scripts/ci")
    )
  )
  // The live demo (heyditto.ai) depends on simulator coverage staying
  // complete; the required capabilities job must keep enforcing it.
  for (const [name, source] of [
    ["GitHub Actions", workflow],
    ["Depot", depotWorkflow],
  ] as const) {
    const steps = parseWorkflow(source).jobs["capabilities"].steps
    for (const run of [
      "bun run check:simulator-coverage",
      "bun test ./scripts/simulator-coverage",
    ])
      assert.ok(
        steps.some((step) => step.run === run),
        `${name}: capabilities runs ${run}`
      )
  }
  assert.ok(
    config.jobs["app-required"].steps.some((step) =>
      step.run?.includes("bun scripts/ci/required-app-gate.ts")
    )
  )
  assert.match(stabilityRunner, /export VITE_SIMULATOR=true/)
})

test("CI scroll runner runs every viewport concurrently and retains full evidence", () => {
  assert.match(friendSearchRunner, /bun run build:simulator/)
  assert.match(friendSearchRunner, /bun run test:friend-search-layout/)
  assert.match(scrollRunner, /Simulator scroll filters are fixed by CI/)
  assert.match(scrollRunner, /export SCROLL_HARNESS_SCENARIOS/)
  assert.match(scrollRunner, /SCROLL_VIEWPORTS=\(mobile tablet desktop\)/)
  assert.match(scrollRunner, /SCROLL_HARNESS_VIEWPORTS="\$viewport"/)
  assert.match(scrollRunner, /simulator-scroll-report\.txt/)
  assert.match(scrollRunner, /simulator-scroll-\$\{viewport\}-report\.txt/)
  assert.match(stabilityRunner, /STABILITY_HARNESS_SCENARIOS is fixed by CI/)
  assert.match(stabilityRunner, /export STABILITY_HARNESS_SCENARIOS/)
  assert.match(stabilityRunner, /simulator-stability-report\.txt/)
  assert.match(stabilityRunner, /simulator-stability-timing\.txt/)
})

// Both probes execute real composer/feed code in WebKit. Keep the motion probe
// in the required job so removing the ResizeObserver wiring is observable.
test("native iOS keyboard runner includes launch and populated-feed motion", () => {
  const runner = readFileSync(
    new URL("../tests/run-simulator-ios-keyboard-ci.sh", import.meta.url),
    "utf8"
  )
  assert.match(runner, /bun run test:simulator-ios-launch-keyboard/)
  assert.match(runner, /bun run test:simulator-ios-keyboard-motion/)
})
