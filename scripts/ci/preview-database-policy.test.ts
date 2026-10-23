import { strict as assert } from "node:assert"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

// Run the shipped script, replacing only its network transports. Never contact
// a host or load a real key: the fake ssh captures the actual JSON on stdin.
for (const kind of ["frontend", "backend", "backroom"] as const) {
  for (const title of [
    "feat: preview [db:full]",
    "feat: preview [database:full]",
    "feat: preview [db:full] [db:full]",
    "feat: preview [db:full",
  ]) {
    test(`${kind}: ${title} cannot select a full database`, () => {
      const directory = mkdtempSync(join(tmpdir(), "preview-db-policy-"))
      try {
        const capture = join(directory, "request.json")
        const output = join(directory, "output")
        const summary = join(directory, "summary")
        const prefix = { frontend: "pr", backend: "be", backroom: "br" }[kind]
        writeFileSync(join(directory, "bash"), "#!/bin/sh\nexit 0\n", {
          mode: 0o700,
        })
        writeFileSync(
          join(directory, "ssh"),
          `#!/bin/sh\n/bin/cat > "$CAPTURE_REQUEST"\nprintf '%s' '{"status":"ready","api_url":"https://${prefix}-12-api.heyditto.ai","database_scope":"trimmed","sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}'\n`,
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
            timeout: 10_000,
          }
        )
        assert.equal(result.status, 0, result.stderr)
        const request = JSON.parse(readFileSync(capture, "utf8"))
        assert.equal(Object.hasOwn(request, "full_database"), false)
        assert.equal(request.branch, "feature/test")
        assert.equal(request.kind ?? "frontend", kind)
        assert.match(readFileSync(output, "utf8"), /database_mode=trimmed/)
        if (kind === "frontend")
          assert.match(
            readFileSync(summary, "utf8"),
            /Database title markers are ignored/
          )
      } finally {
        rmSync(directory, { recursive: true, force: true })
      }
    })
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
  const script = readFileSync(
    new URL("../manage-preview-backend.ts", import.meta.url),
    "utf8"
  )
  assert.doesNotMatch(
    script,
    /full_database|process\.env\.DATABASE_MODE|parseDatabaseSelection/
  )
})
