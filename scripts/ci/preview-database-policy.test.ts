import { strict as assert } from "node:assert"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

test("unmarked frontend previews select production without backend credentials", () => {
  const directory = mkdtempSync(join(tmpdir(), "preview-production-"))
  try {
    const output = join(directory, "output")
    const result = spawnSync(
      process.execPath,
      ["scripts/manage-preview-backend.ts", "deploy"],
      {
        cwd: new URL("../../", import.meta.url),
        env: {
          ...process.env,
          DITTOBOX_SSH_KEY: "",
          PR_NUMBER: "12",
          PR_TITLE: "feat: frontend only",
          GITHUB_OUTPUT: output,
        },
        encoding: "utf8",
        timeout: 10_000,
      }
    )
    assert.equal(result.status, 0, result.stderr)
    const outputs = readFileSync(output, "utf8")
    assert.match(outputs, /^backend_alias=prod$/m)
    assert.match(outputs, /^api_url=https:\/\/api\.heyditto\.ai$/m)
    assert.match(outputs, /^mint=false$/m)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

// Run the shipped script, replacing only its network transports. Never contact
// a host or load a real key: the fake ssh captures the actual JSON on stdin.
for (const kind of ["frontend", "backend", "backroom"] as const) {
  for (const mode of [
    "trimmed",
    "old-client",
    "synthetic",
    "legacy",
    "missing",
    "full",
    "cleanup-failed",
  ] as const) {
    for (const title of [
      "feat: preview [db:full]",
      "feat: preview [database:full]",
      "feat: preview [db:full] [db:full]",
      "feat: preview [db:full",
    ]) {
      test(
        `${kind}/${mode}: ${title} cannot select a full database`,
        { timeout: 30_000 },
        () => {
          const directory = mkdtempSync(join(tmpdir(), "preview-db-policy-"))
          try {
            const capture = join(directory, "request.json")
            const output = join(directory, "output")
            const summary = join(directory, "summary")
            const prefix = { frontend: "pr", backend: "be", backroom: "br" }[
              kind
            ]
            writeFileSync(join(directory, "bash"), "#!/bin/sh\nexit 0\n", {
              mode: 0o700,
            })
            writeFileSync(
              join(directory, "ssh"),
              `#!/usr/bin/env bun
const request = JSON.parse(await Bun.stdin.text())
const file = process.env.CAPTURE_REQUEST
const prior = await Bun.file(file).exists() ? await Bun.file(file).text() : ""
await Bun.write(file, prior + JSON.stringify(request) + "\\n")
if (request.action === "destroy" && process.env.POLICY_MODE === "cleanup-failed") process.exit(1)
if (request.action === "capabilities") {
  console.log(JSON.stringify(process.env.POLICY_MODE === "legacy" ? {} : {database_policy:"named-previews-trimmed-v1",synthetic_preview_database:process.env.POLICY_MODE !== "old-client"}))
} else {
  console.log(JSON.stringify({status:request.action === "destroy" ? "destroyed" : "ready",generation:"abcd1234",api_url:"https://${prefix}-12-api.heyditto.ai", ...(process.env.POLICY_MODE === "missing" ? {} : {database_scope:process.env.POLICY_MODE === "synthetic" ? "synthetic" : ["full", "cleanup-failed"].includes(process.env.POLICY_MODE) ? "full" : "trimmed"}), sha:"a".repeat(40)}))
}
`,
              { mode: 0o700 }
            )
            const result = spawnSync(
              process.execPath,
              ["scripts/manage-preview-backend.ts", "deploy", "--kind", kind],
              {
                cwd: new URL("../../", import.meta.url),
                env: {
                  ...process.env,
                  PATH: directory + ":" + process.env.PATH,
                  DITTOBOX_SSH_KEY: "test-only-placeholder-not-a-key",
                  CAPTURE_REQUEST: capture,
                  POLICY_MODE: mode,
                  PR_NUMBER: "12",
                  PR_TITLE: `${title} [backend:feature/test]`,
                  BACKEND_PR: "12",
                  BACKROOM_PR: "12",
                  BACKEND_BRANCH: "feature/test",
                  BACKEND_SHA: "a".repeat(40),
                  DATABASE_MODE: "full",
                  GITHUB_OUTPUT: output,
                  GITHUB_STEP_SUMMARY: summary,
                },
                encoding: "utf8",
                timeout: 25_000,
              }
            )
            const requests = readFileSync(capture, "utf8")
              .trim()
              .split("\n")
              .map((line) => JSON.parse(line))
            assert.equal(requests[0].action, "capabilities")
            if (mode === "legacy" || mode === "old-client") {
              assert.notEqual(result.status, 0)
              assert.equal(
                requests.length,
                1,
                "legacy controller must never receive deploy"
              )
            } else {
              const request = requests[1]
              assert.equal(Object.hasOwn(request, "full_database"), false)
              assert.equal(
                request.require_database_policy,
                "named-previews-trimmed-v1"
              )
              assert.equal(request.allow_synthetic_database, true)
              assert.equal(request.branch, "feature/test")
              assert.equal(request.kind ?? "frontend", kind)
              if (mode !== "synthetic") {
                assert.notEqual(result.status, 0)
                assert.equal(requests[2].action, "destroy")
                assert.equal(Bun.file(output).size, 0)
                if (mode === "cleanup-failed")
                  assert.match(
                    result.stderr,
                    /did not affirm synthetic scope; destroy failed \(Preview host operation failed\); the preview may still be running with full production data/
                  )
              } else {
                assert.equal(result.status, 0, result.stderr)
                assert.match(
                  readFileSync(output, "utf8"),
                  /^database_mode=synthetic$/m
                )
                if (kind === "frontend")
                  assert.match(
                    readFileSync(output, "utf8"),
                    /^preview_generation=abcd1234$/m
                  )
                if (kind === "frontend")
                  assert.match(
                    readFileSync(summary, "utf8"),
                    /Database title markers are ignored/
                  )
              }
            }
          } finally {
            rmSync(directory, { recursive: true, force: true })
          }
        }
      )
    }
  }
}

test("workflow passes coordinator provenance to account comments, not title selection", () => {
  const workflow = readFileSync(
    new URL(
      "../../.github/workflows/firebase-hosting-pull-request.yml",
      import.meta.url
    ),
    "utf8"
  )
  assert.match(
    workflow,
    /DATABASE_MODE: \$\{\{ steps\.backend_alias\.outputs\.database_mode \}\}/
  )
  const mintStep = workflow
    .split("- name: Mint preview test accounts")[1]
    .split("- name:")[0]
  assert.match(
    mintStep,
    /PR_TITLE: \$\{\{ github.event.pull_request.title \}\}/
  )
  const script = readFileSync(
    new URL("../manage-preview-backend.ts", import.meta.url),
    "utf8"
  )
  assert.doesNotMatch(
    script,
    /full_database|process\.env\.DATABASE_MODE|parseDatabaseSelection/
  )
  assert.doesNotMatch(script, /database_mode:\s*"(full|trimmed)"/)
})
