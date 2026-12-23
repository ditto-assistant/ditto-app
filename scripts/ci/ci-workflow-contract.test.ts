import { strict as assert } from "node:assert"
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import test from "node:test"

// DITTO-843: keep restoration contracts runnable while remote CI is paused.
const readWorkflow = (relative: string) => {
  const active = new URL(relative, import.meta.url)
  const archived = new URL(`${relative}.disabled`, import.meta.url)
  return readFileSync(existsSync(active) ? active : archived, "utf8")
}
const workflow = readWorkflow("../../.github/workflows/ci.yml")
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

const parseWorkflow = (source: string) =>
  Bun.YAML.parse(source) as {
    jobs: Record<
      string,
      {
        outputs?: Record<string, string>
        needs?: string | string[]
        if?: string
        "runs-on": string
        steps: Array<{
          uses?: string
          if?: string
          with?: Record<string, unknown>
          run?: string
          env?: Record<string, string>
        }>
        strategy?: { matrix: { simulator_mode: string[] } }
      }
    >
  }

test("native mobile regressions stay manual-only during the CI cost pause", () => {
  const native = Bun.YAML.parse(
    readWorkflow("../../.github/workflows/native-mobile.yml")
  ) as { on: Record<string, unknown>; jobs: Record<string, unknown> }
  assert.deepEqual(Object.keys(native.on), ["workflow_dispatch"])
  assert.ok(native.jobs["ios-native"])
  assert.ok(native.jobs["android-native"])
})

test("paused validation uses standard runners and installs browser dependencies", () => {
  const config = parseWorkflow(workflow)
  for (const [name, job] of Object.entries(config.jobs)) {
    assert.equal(job["runs-on"], "ubuntu-24.04", name)
  }
  for (const name of [
    "friend-search-layout",
    "simulator-scroll",
    "simulator-stability",
    "simulator-ios-keyboard",
  ]) {
    const cache = config.jobs[name].steps.find((step) =>
      step.uses?.startsWith("actions/cache@")
    )
    assert.equal(cache?.with?.path, "~/.cache/ms-playwright", name)
    assert.match(
      String(cache?.with?.key),
      /hashFiles\('node_modules\/playwright-core\/browsers\.json'\)/,
      name
    )
    assert.ok(
      config.jobs[name].steps.some((step) =>
        step.run?.includes("playwright install --with-deps chromium")
      ),
      name
    )
  }
})

test("every required job uses exact source and cannot honor optimizer skips", () => {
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
    "simulator-ios-keyboard",
    "ui-stability-contracts",
  ]
  const config = parseWorkflow(workflow)
  assert.deepEqual(config.jobs["app-required"].needs, ["changes", ...required])
  assert.equal(
    config.jobs.changes.outputs?.browser,
    "${{ steps.changed.outputs.browser }}",
    `browser scope output`
  )
  assert.equal(
    config.jobs.changes.outputs?.keyboard,
    "${{ steps.changed.outputs.keyboard }}",
    `keyboard scope output`
  )
  assert.ok(
    config.jobs.changes.steps.some((step) =>
      step.run?.includes("bash scripts/ci/keyboard-change-scope.sh")
    ),
    `keyboard scope is computed`
  )
  // An explicit status function suppresses Actions' implicit success() guard:
  // !cancelled() is false for user/supersession cancellation, but remains true
  // after upstream failure or skips so the required gate can report failure.
  for (const jobName of ["changes", "app-required"])
    assert.equal(config.jobs[jobName].if, "${{ !cancelled() }}", `${jobName}`)
  for (const jobName of required) {
    const job = config.jobs[jobName]
    assert.equal(job.needs, "changes", `${jobName}`)
    assert.equal(
      job.if,
      jobName === "simulator-ios-keyboard"
        ? "${{ needs.changes.outputs.keyboard == 'true' }}"
        : [
              "simulator-scroll",
              "simulator-stability",
              "ui-stability-contracts",
            ].includes(jobName)
          ? "${{ needs.changes.outputs.browser == 'true' }}"
          : "${{ needs.changes.outputs.js == 'true' }}",
      `${jobName}`
    )
    const checkout = job.steps.find((step) =>
      step.uses?.startsWith("actions/checkout@")
    )
    assert.equal(
      checkout?.with?.ref,
      "${{ github.event.pull_request.head.sha || github.sha }}",
      `${jobName}`
    )
  }
  assert.deepEqual(
    config.jobs["simulator-stability"].strategy?.matrix.simulator_mode,
    ["production"],
    "GitHub Actions"
  )
  // The stability harness drives WebKit too (appearance and safe-area
  // probes), so both jobs install it.
  for (const jobName of ["simulator-stability", "simulator-ios-keyboard"])
    assert.ok(
      config.jobs[jobName].steps.some((step) =>
        step.run?.includes("playwright install --with-deps chromium webkit")
      ),
      `WebKit is available in ${jobName}`
    )
  const runsKeyboard = (jobName: string) =>
    config.jobs[jobName].steps.some(
      (step) => step.run === "bun run test:simulator-ios-keyboard:ci"
    )
  assert.ok(
    runsKeyboard("simulator-ios-keyboard"),
    `the keyboard job runs iOS keyboard coverage`
  )
  assert.ok(
    !runsKeyboard("simulator-stability"),
    `stability no longer pays for iOS keyboard coverage`
  )
  const gate = config.jobs["app-required"].steps.find(
    (step) => step.env?.KEYBOARD_CHANGED
  )
  assert.equal(
    gate?.env?.KEYBOARD_CHANGED,
    "${{ needs.changes.outputs.keyboard }}",
    "GitHub Actions"
  )
  assert.equal(
    gate?.env?.KEYBOARD,
    "${{ needs.simulator-ios-keyboard.result }}",
    "GitHub Actions"
  )
  assert.ok(
    config.jobs["test"].steps.some((step) =>
      step.run?.includes("bun test ./scripts/ci")
    )
  )
  // The live demo (heyditto.ai) depends on simulator coverage staying
  // complete; the required capabilities job must keep enforcing it.
  const steps = config.jobs.capabilities.steps
  for (const run of [
    "bun run check:simulator-coverage",
    "bun test ./scripts/simulator-coverage",
  ]) {
    assert.ok(
      steps.some((step) => step.run === run),
      `capabilities runs ${run}`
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

test("native platform, composer, and runner changes select automatic coverage", () => {
  const classify = (files: string[]) => {
    const result = spawnSync(
      "bash",
      ["scripts/ci/native-mobile-change-scope.sh"],
      {
        input: files.join("\n") + "\n",
        encoding: "utf8",
      }
    )
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }
  for (const file of [
    "android/app/src/main/java/ai/omniaura/ditto/MainActivity.java",
    "ios/App/App/KeyboardOpeningAnimator.swift",
    "capacitor.config.ts",
    "package.json",
    "bun.lock",
    "src/App.tsx",
    "src/lib/nativeKeyboardMotion.ts",
    "src/lib/androidNavigationSurface.ts",
    "src/components/shell/Chat.tsx",
    "src/components/shell/app.css",
    "src/components/SendMessage.tsx",
    "src/styles/layouts/chat.css",
    "scripts/tests/run-native-android-ci.sh",
    "scripts/tests/prepare-native-android-emulator.py",
    "scripts/ci/native-mobile-change-scope.sh",
    ".github/workflows/native-mobile.yml",
  ]) {
    assert.equal(classify([file]), "native=true", file)
    assert.equal(classify(["docs/readme.md", file]), "native=true", file)
  }
  assert.equal(
    classify(["docs/readme.md", "src/api/services.ts"]),
    "native=false"
  )
  assert.equal(classify([]), "native=true", "Empty diff fails closed")
})

test("keyboard, composer, viewport and native changes select the iOS keyboard suite", () => {
  const classify = (files: string[]) => {
    const result = spawnSync("bash", ["scripts/ci/keyboard-change-scope.sh"], {
      input: files.join("\n") + "\n",
      encoding: "utf8",
    })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }
  for (const file of [
    "src/lib/iosKeyboardState.ts",
    "src/lib/viewport/iosViewportModel.ts",
    "src/lib/nativeKeyboardMotion.ts",
    "src/lib/platform.ts",
    "src/components/SendMessage.tsx",
    "src/components/shell/Chat.tsx",
    "src/components/files/FilePreview.tsx",
    "src/components/shell/app.css",
    "src/styles/layouts/chat.css",
    "src/App.tsx",
    "index.html",
    "vite.config.ts",
    "ios/App/App/KeyboardOpeningAnimator.swift",
    "android/app/src/main/java/ai/omniaura/ditto/MainActivity.java",
    "package.json",
    "bun.lock",
    "scripts/tests/run-simulator-ios-keyboard-ci.sh",
    "scripts/tests/simulator-ios-keyboard-motion.ts",
    "scripts/tests/simulator-native-keyboard-opening.ts",
    "scripts/tests/simulator-file-preview-safe-area.ts",
    "scripts/tests/start-simulator-preview.ts",
    "scripts/ci/keyboard-change-scope.sh",
    ".github/workflows/ci.yml",
  ]) {
    assert.equal(classify([file]), "keyboard=true", file)
    assert.equal(classify(["docs/readme.md", file]), "keyboard=true", file)
  }
  assert.equal(
    classify(["docs/readme.md", "src/api/services.ts"]),
    "keyboard=false"
  )
  assert.equal(classify(["src/components/shell/Sidebar.tsx"]), "keyboard=false")
  assert.equal(classify([]), "keyboard=true", "Empty diff fails closed")
})
