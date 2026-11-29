import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

test("desktop dispatch distinguishes release absence, errors, reruns and new releases", () => {
  for (const workflowPath of [
    ".github/workflows/firebase-hosting-merge.yml",
    ".depot/workflows/firebase-hosting-merge.yml",
  ]) {
    const workflow = readFileSync(workflowPath, "utf8")
    const job = workflow
      .split("\n  desktop_release:\n")[1]
      ?.split("\n  build_and_deploy:\n")[0]
    const script = job?.split("\n        run: |\n")[1]?.replace(/^ {10}/gm, "")
    assert.ok(script, `${workflowPath}: desktop dispatch script exists`)
    const dir = mkdtempSync(join(tmpdir(), "desktop-dispatch-"))
    try {
      writeFileSync(join(dir, "workflow.sh"), script)
      writeFileSync(
        join(dir, "gh"),
        `#!/usr/bin/env bash
set -euo pipefail
if [ "$1" = workflow ]; then echo dispatched; exit 0; fi
case "$2" in
  */commits/*)
    case "$SCENARIO" in
      missing-tag) echo 'gh: Not Found (HTTP 404)' >&2; exit 1;;
      error) echo 'gh: Server Error (HTTP 500)' >&2; exit 1;;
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
      const run = (scenario, attempt = "1") =>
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
            SCENARIO: scenario,
          },
        })
      for (const scenario of ["missing-tag", "missing-release"]) {
        const result = run(scenario)
        assert.equal(result.status, 0, `${workflowPath}: ${result.stderr}`)
        assert.doesNotMatch(result.stdout, /dispatched/, workflowPath)
      }
      assert.notEqual(run("error").status, 0, workflowPath)
      assert.match(run("valid").stdout, /dispatched/, workflowPath)
      assert.doesNotMatch(run("valid", "2").stdout, /dispatched/, workflowPath)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})
