import { strict as assert } from "node:assert"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

for (const scope of ["trimmed", "full", "unknown", "starting"]) {
  for (const title of ["feat: preview", "feat: preview [backend:qa]"]) {
    test(`shared QA accepts ${title} only with trimmed provenance (${scope})`, () => {
      const directory = mkdtempSync(join(tmpdir(), "shared-qa-db-policy-"))
      try {
        const output = join(directory, "output")
        writeFileSync(join(directory, "bash"), "#!/bin/sh\nexit 0\n", {
          mode: 0o700,
        })
        writeFileSync(
          join(directory, "ssh"),
          `#!/usr/bin/env bun
const request = JSON.parse(await Bun.stdin.text())
if (request.action !== "status" || request.lane !== 1) process.exit(1)
const scope = process.env.TEST_DATABASE_SCOPE
const manifest = scope === "starting"
  ? { status: "starting", database_scope: "trimmed" }
  : { status: "ready", database_scope: scope === "unknown" ? undefined : scope }
console.log(JSON.stringify(manifest))
`,
          { mode: 0o700 }
        )
        const preload = join(directory, "health.ts")
        writeFileSync(
          preload,
          "globalThis.fetch = async () => Response.json({ serving: true })\n"
        )
        const result = spawnSync(
          process.execPath,
          ["--preload", preload, "scripts/manage-preview-backend.ts", "deploy"],
          {
            cwd: new URL("../../", import.meta.url),
            env: {
              ...process.env,
              PATH: directory + ":" + process.env.PATH,
              DITTOBOX_SSH_KEY: "test-only-placeholder-not-a-key",
              TEST_DATABASE_SCOPE: scope,
              PR_NUMBER: "12",
              PR_TITLE: title,
              GITHUB_OUTPUT: output,
            },
            encoding: "utf8",
            timeout: 10_000,
          }
        )
        if (scope === "trimmed") {
          assert.equal(result.status, 0, result.stderr)
          const outputs = readFileSync(output, "utf8")
          assert.match(outputs, /^database_mode=trimmed$/m)
          assert.match(outputs, /^mint=true$/m)
        } else {
          assert.equal(result.status, 1, result.stderr)
          assert.match(
            result.stderr,
            /does not have a certified trimmed database/
          )
          assert.equal(Bun.file(output).size, 0)
        }
      } finally {
        rmSync(directory, { recursive: true, force: true })
      }
    })
  }
}

// Run the shipped script, replacing only its network transports. Never contact
// a host or load a real key: the fake ssh captures the actual JSON on stdin.
for (const kind of ["frontend", "backend", "backroom"] as const) {
  for (const mode of [
    "safe",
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
  console.log(JSON.stringify(process.env.POLICY_MODE === "legacy" ? {} : {database_policy:"named-previews-trimmed-v1"}))
} else {
  console.log(JSON.stringify({status:request.action === "destroy" ? "destroyed" : "ready",api_url:"https://${prefix}-12-api.heyditto.ai", ...(process.env.POLICY_MODE === "missing" ? {} : {database_scope:["full", "cleanup-failed"].includes(process.env.POLICY_MODE) ? "full" : "trimmed"}), sha:"a".repeat(40)}))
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
            if (mode === "legacy") {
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
              assert.equal(request.branch, "feature/test")
              assert.equal(request.kind ?? "frontend", kind)
              if (mode !== "safe") {
                assert.notEqual(result.status, 0)
                assert.equal(requests[2].action, "destroy")
                assert.equal(Bun.file(output).size, 0)
                if (mode === "cleanup-failed")
                  assert.match(
                    result.stderr,
                    /did not affirm trimmed scope; destroy failed \(Preview host operation failed\); the preview may still be running with full production data/
                  )
              } else {
                assert.equal(result.status, 0, result.stderr)
                assert.match(
                  readFileSync(output, "utf8"),
                  /database_mode=trimmed/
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
      "../../.depot/workflows/firebase-hosting-pull-request.yml",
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
  // DITTO-2772: the QA lane is trimmed, and one deployed before that is not,
  // so its provenance is read from the coordinator, never hard-coded.
  assert.doesNotMatch(script, /database_mode:\s*"(full|trimmed)"/)
  assert.match(script, /laneDatabaseMode\(lane,/)
})
