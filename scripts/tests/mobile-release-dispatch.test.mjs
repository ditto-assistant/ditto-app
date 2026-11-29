import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

// DITTO-3174: the Depot deploy dispatches the Android and iOS release
// workflows itself, because they cannot see a Depot run's workflow_run.
test("mobile dispatch runs only for a new published release of this commit", () => {
  const workflow = readFileSync(
    ".depot/workflows/firebase-hosting-merge.yml",
    "utf8"
  )
  const job = workflow.split("\n  mobile_release:\n")[1]
  const script = job?.split("\n        run: |\n")[1]?.replace(/^ {10}/gm, "")
  assert.ok(script, "mobile dispatch script exists")
  const dir = mkdtempSync(join(tmpdir(), "mobile-dispatch-"))
  try {
    writeFileSync(join(dir, "workflow.sh"), script)
    writeFileSync(
      join(dir, "gh"),
      `#!/usr/bin/env bash
set -euo pipefail
if [ "$1" = workflow ]; then echo "dispatched $3 $*"; exit 0; fi
case "$2" in
  */commits/*)
    case "$SCENARIO" in
      missing-tag) echo 'gh: Not Found (HTTP 404)' >&2; exit 1;;
      error) echo 'gh: Server Error (HTTP 500)' >&2; exit 1;;
      other-commit) echo "${"b".repeat(40)}"; exit 0;;
    esac
    echo "$GITHUB_SHA";;
  */releases/tags/*)
    if [ "$SCENARIO" = missing-release ]; then echo 'gh: Not Found (HTTP 404)' >&2; exit 1; fi
    echo v3.39.0;;
  *) exit 2;;
esac
`,
      { mode: 0o755 }
    )
    const run = (scenario, { attempt = "1", ios = "false" } = {}) =>
      spawnSync("bash", [join(dir, "workflow.sh")], {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${dir}:${process.env.PATH}`,
          RUNNER_TEMP: dir,
          GITHUB_REPOSITORY: "ditto-assistant/ditto-app",
          GITHUB_SHA: "a".repeat(40),
          GITHUB_RUN_ATTEMPT: attempt,
          VERSION: "3.39.0",
          IOS_AUTOMATIC: ios,
          SCENARIO: scenario,
        },
      })
    for (const scenario of ["missing-tag", "missing-release", "other-commit"]) {
      const result = run(scenario)
      assert.equal(result.status, 0, result.stderr)
      assert.doesNotMatch(result.stdout, /dispatched/)
    }
    assert.notEqual(run("error").status, 0)

    const android = run("valid")
    assert.equal(android.status, 0, android.stderr)
    assert.match(android.stdout, /dispatched android-release\.yml/)
    assert.match(android.stdout, new RegExp(`ref=${"a".repeat(40)}`))
    assert.match(android.stdout, /publish=true/)
    assert.doesNotMatch(android.stdout, /dispatched ios-release\.yml/)

    const both = run("valid", { ios: "true" })
    assert.match(both.stdout, /dispatched android-release\.yml/)
    assert.match(both.stdout, /dispatched ios-release\.yml/)

    // A rerun never dispatches; it fails with the manual recovery commands.
    const rerun = run("valid", { attempt: "2", ios: "true" })
    assert.notEqual(rerun.status, 0)
    assert.doesNotMatch(rerun.stdout, /dispatched/)
    assert.match(
      rerun.stdout,
      /gh workflow run android-release\.yml .*ref=a{40}/
    )
    assert.match(rerun.stdout, /gh workflow run ios-release\.yml .*ref=a{40}/)

    // With automatic iOS releases off now, the recovery text must not offer
    // a TestFlight publish, nor claim what attempt 1 did.
    const rerunNoIos = run("valid", { attempt: "2", ios: "false" })
    assert.notEqual(rerunNoIos.status, 0)
    assert.match(rerunNoIos.stdout, /gh workflow run android-release\.yml/)
    assert.doesNotMatch(rerunNoIos.stdout, /gh workflow run ios-release\.yml/)
    assert.match(rerunNoIos.stdout, /Automatic iOS releases are currently off/)
    assert.doesNotMatch(rerunNoIos.stdout, /never dispatched/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
