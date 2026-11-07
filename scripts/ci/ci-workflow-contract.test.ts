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
const depotWorkflow = readWorkflow("../../.depot/workflows/ci.yml")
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
  for (const [name, config] of [
    ["GitHub Actions", parseWorkflow(workflow)],
    ["Depot", parseWorkflow(depotWorkflow)],
  ] as const) {
    assert.deepEqual(
      config.jobs["app-required"].needs,
      name === "Depot"
        ? ["android-native", "changes", ...required]
        : ["changes", ...required],
      name
    )
    assert.equal(
      config.jobs.changes.outputs?.browser,
      "${{ steps.changed.outputs.browser }}",
      `${name}: browser scope output`
    )
    assert.equal(
      config.jobs.changes.outputs?.keyboard,
      "${{ steps.changed.outputs.keyboard }}",
      `${name}: keyboard scope output`
    )
    assert.ok(
      config.jobs.changes.steps.some((step) =>
        step.run?.includes("bash scripts/ci/keyboard-change-scope.sh")
      ),
      `${name}: keyboard scope is computed`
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
    for (const jobName of name === "Depot"
      ? [...required, "android-native"]
      : required) {
      const job = config.jobs[jobName]
      assert.equal(job.needs, "changes", `${name}: ${jobName}`)
      assert.equal(
        job.if,
        jobName === "android-native"
          ? "${{ needs.changes.outputs.native == 'true' }}"
          : jobName === "simulator-ios-keyboard"
            ? "${{ needs.changes.outputs.keyboard == 'true' }}"
            : [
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
    // The stability harness drives WebKit too (appearance and safe-area
    // probes), so both jobs install it.
    for (const jobName of ["simulator-stability", "simulator-ios-keyboard"])
      assert.ok(
        config.jobs[jobName].steps.some((step) =>
          step.run?.includes("playwright install --with-deps webkit")
        ),
        `${name}: WebKit is available in ${jobName}`
      )
    const runsKeyboard = (jobName: string) =>
      config.jobs[jobName].steps.some(
        (step) => step.run === "bun run test:simulator-ios-keyboard:ci"
      )
    assert.ok(
      runsKeyboard("simulator-ios-keyboard"),
      `${name}: the keyboard job runs iOS keyboard coverage`
    )
    assert.ok(
      !runsKeyboard("simulator-stability"),
      `${name}: stability no longer pays for iOS keyboard coverage`
    )
    const gate = config.jobs["app-required"].steps.find(
      (step) => step.env?.KEYBOARD_CHANGED
    )
    assert.equal(
      gate?.env?.KEYBOARD_CHANGED,
      "${{ needs.changes.outputs.keyboard }}",
      name
    )
    assert.equal(
      gate?.env?.KEYBOARD,
      "${{ needs.simulator-ios-keyboard.result }}",
      name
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

test("Depot native Android coverage feeds a fail-closed required gate", () => {
  const config = parseWorkflow(depotWorkflow)
  assert.equal(
    config.jobs.changes.outputs?.native,
    "${{ steps.changed.outputs.native }}"
  )
  assert.ok(
    config.jobs.changes.steps.some((step) =>
      step.run?.includes("bash scripts/ci/native-mobile-change-scope.sh")
    )
  )
  const native = config.jobs["android-native"]
  assert.ok(
    native.steps.some(
      (step) =>
        step.with?.script === "bash scripts/tests/run-native-android-ci.sh"
    )
  )
  const gate = config.jobs["app-required"].steps.find(
    (step) => step.env?.NATIVE_CHANGED
  )
  assert.equal(gate?.env?.NATIVE_CHANGED, "${{ needs.changes.outputs.native }}")
  assert.equal(gate?.env?.ANDROID_NATIVE, "${{ needs.android-native.result }}")
  assert.ok(gate?.run)
  const segments = gate.run.split("bun scripts/ci/required-app-gate.ts")
  assert.equal(
    segments.length,
    2,
    "Native gate runs before the existing app validation gate"
  )
  for (const [changed, result, expected] of [
    ["true", "success", 0],
    ["true", "failure", 1],
    ["true", "skipped", 1],
    ["true", "cancelled", 1],
    ["true", "", 1],
    ["false", "skipped", 0],
    ["", "success", 1],
    ["unexpected", "success", 1],
  ] as const) {
    const outcome = spawnSync("bash", ["-e", "-c", segments[0]], {
      env: { ...process.env, NATIVE_CHANGED: changed, ANDROID_NATIVE: result },
      encoding: "utf8",
    })
    assert.equal(
      outcome.status,
      expected,
      `${changed}/${result}: ${outcome.stdout}${outcome.stderr}`
    )
  }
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
    ".depot/workflows/ci.yml",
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
    ".depot/workflows/ci.yml",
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
