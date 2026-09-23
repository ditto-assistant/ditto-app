import { strict as assert } from "node:assert"
import { spawnSync } from "node:child_process"
import test from "node:test"

function classify(files: string[]) {
  const result = spawnSync("bash", ["scripts/ci/app-change-scope.sh"], {
    input: files.join("\n") + "\n",
    encoding: "utf8",
  })
  assert.equal(result.status, 0, result.stderr)
  return Object.fromEntries(
    result.stdout
      .trim()
      .split("\n")
      .map((line) => line.split("="))
  )
}

test("tooling and preview-only edits skip browser jobs", () => {
  assert.deepEqual(classify(["scripts/ci/preview-cleanup.ts"]), {
    js: "true",
    browser: "false",
  })
  assert.deepEqual(classify([".depot/workflows/preview-cleanup.yml"]), {
    js: "true",
    browser: "false",
  })
  assert.deepEqual(classify(["scripts/lint/ditto-solid-query-plugin.mjs"]), {
    js: "true",
    browser: "false",
  })
})

test("shell, composer, scroll, simulator and unknown edits keep full coverage", () => {
  for (const file of [
    "src/FullApp.tsx",
    "src/components/ChatFeed.tsx",
    "src/components/SendMessage.tsx",
    "src/hooks/useConversationHistory.tsx",
    "src/styles/layouts/chat.css",
    "scripts/tests/simulator-scroll-harness.ts",
    "simulator/routes/chat.ts",
    ".depot/workflows/ci.yml",
    ".github/workflows/ci.yml",
    "package.json",
  ]) {
    assert.equal(classify([file]).browser, "true", file)
    assert.equal(
      classify(["scripts/ci/preview-cleanup.ts", file]).browser,
      "true",
      file
    )
  }
  assert.deepEqual(classify([]), { js: "true", browser: "true" })
})

test("mixed preview and tooling edits still skip browser jobs", () => {
  assert.deepEqual(
    classify([
      "scripts/ci/preview-cleanup.ts",
      ".depot/workflows/preview-cleanup.yml",
    ]),
    { js: "true", browser: "false" }
  )
})
