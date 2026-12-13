import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

test("desktop dispatch distinguishes release absence, errors, reruns and new releases", () => {
  const workflowPath = ".github/workflows/firebase-hosting-merge.yml"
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
})

test("attach-windows-release guards channel mismatches and refuses Windows-only stable release creation", () => {
  const workflow = readFileSync(".github/workflows/desktop-release.yml", "utf8")
  const job = workflow.split("\n  attach-windows-release:\n")[1]
  const script = job?.split("\n        run: |\n")[1]?.replace(/^ {10}/gm, "")
  assert.ok(script, "attach-windows-release script exists")
  const dir = mkdtempSync(join(tmpdir(), "desktop-win-attach-"))
  try {
    writeFileSync(join(dir, "attach.sh"), script)
    writeFileSync(
      join(dir, "gh"),
      `#!/usr/bin/env bash
set -euo pipefail
if [ "$1" = release ] && [ "$2" = view ]; then
  case "$SCENARIO" in
    missing) exit 1;;
    existing-stable) echo '{"isPrerelease":false}'; exit 0;;
    existing-prerelease) echo '{"isPrerelease":true}'; exit 0;;
  esac
fi
if [ "$1" = release ] && [ "$2" = upload ]; then
  echo "UPLOADED:$*"
  exit 0
fi
if [ "$1" = release ] && [ "$2" = create ]; then
  echo "CREATED:$*"
  exit 0
fi
exit 2
`,
      { mode: 0o755 }
    )
    const run = (scenario, extraEnv = {}) =>
      spawnSync("bash", [join(dir, "attach.sh")], {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${dir}:${process.env.PATH}`,
          RUNNER_TEMP: dir,
          GITHUB_STEP_SUMMARY: join(dir, "summary.md"),
          GH_TOKEN: "test-token",
          TAG: "desktop-v3.219.0-123456789",
          VERSION: "3.219.0",
          SOURCE_SHA: "123456789" + "a".repeat(31),
          PLATFORM: "windows",
          SIGNED: "true",
          PRERELEASE: "false",
          SCENARIO: scenario,
          ...extraEnv,
        },
      })

    // Prerelease must NOT overwrite an existing stable release.
    const mismatch = run("existing-stable", { PRERELEASE: "true" })
    assert.notEqual(mismatch.status, 0)
    assert.match(
      mismatch.stderr,
      /does not match the requested prerelease channel/
    )

    // Stable Windows upload to an existing canonical stable release succeeds.
    const stableUpload = run("existing-stable", { PRERELEASE: "false" })
    assert.equal(stableUpload.status, 0, stableUpload.stderr)
    assert.match(stableUpload.stdout, /UPLOADED:.*latest\.yml/)

    // Stable Windows-only run refuses to create a Windows-only canonical draft.
    const stableMissing = run("missing", {
      PLATFORM: "windows",
      PRERELEASE: "false",
    })
    assert.notEqual(stableMissing.status, 0)
    assert.match(
      stableMissing.stderr,
      /Stable Windows-only runs require an existing canonical release/
    )

    // Prerelease Windows run can create a new draft release when missing.
    const preCreate = run("missing", {
      PLATFORM: "windows",
      PRERELEASE: "true",
    })
    assert.equal(preCreate.status, 0, preCreate.stderr)
    assert.match(preCreate.stdout, /CREATED:.*--draft.*--prerelease/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("packaged consent probe repeats only a confirmed flag reset, once", async (t) => {
  const { probeWithoutConsent } = await import("./desktop-release-consent.mjs")
  t.after(() => delete globalThis.window)
  for (const scenario of ["reset", "persistent", "wrong-code", "allowed"]) {
    let attempts = 0
    let available = false
    const status = () => ({
      ok: true,
      value: { available, computer: { enabled: false, running: false } },
    })
    const deny = () => ({
      ok: false,
      code: available ? "computer-disabled" : "unavailable",
    })
    const computerLive = {
      onEvent: () => () => {},
      setAvailable(value) {
        if (value) attempts++
        available = value
        return status()
      },
      status,
      computerSessionStart() {
        if (available && (attempts === 1 || scenario === "persistent")) {
          if (scenario === "wrong-code")
            return { ok: false, code: "unavailable" }
          available = false
          if (scenario === "allowed") return { ok: true, value: true }
        }
        return deny()
      },
      captureScreen: deny,
      frontmost: deny,
      runComputerTool: deny,
      revoke: status,
      liveToggle: deny,
    }
    globalThis.window = { dittoDesktop: { computerLive } }
    const result = await probeWithoutConsent()
    assert.equal(attempts, ["reset", "persistent"].includes(scenario) ? 2 : 1)
    assert.equal(
      Object.values(result.denied).every(
        (reply) => !reply.ok && reply.code === "computer-disabled"
      ),
      scenario === "reset"
    )
  }
})

test("verification-only builds guard every release write", async () => {
  const { parse } = await import("yaml")
  const { jobs } = parse(
    readFileSync(".github/workflows/desktop-release.yml", "utf8")
  )
  const draft = jobs.build.steps.find((step) =>
    step.name?.startsWith("Create draft release")
  )
  for (const target of [
    draft,
    jobs["attach-windows-release"],
    jobs.dispatch_publisher,
  ])
    assert.match(target.if, /!inputs\.verify_only/)
})

test("Windows Azure signing pins main and verifies publisher and timestamp", async () => {
  const { parse } = await import("yaml")
  const job = parse(
    readFileSync(".github/workflows/desktop-release.yml", "utf8")
  ).jobs["build-windows"]
  const login = job.steps.find((step) => step.id === "azure")
  const checkout = job.steps.find((step) =>
    step.uses?.startsWith("actions/checkout@")
  )
  const verify = job.steps.find(
    (step) => step.name === "Verify Windows artifacts and signatures"
  )
  assert.equal(job.permissions["id-token"], "write")
  assert.match(
    job.environment,
    /inputs.signed .*'windows-signing' .*'windows-build'/
  )
  assert.match(login.uses, /^azure\/login@[a-f0-9]{40}$/)
  assert.equal(login.if, job.steps[0].if)
  assert.match(job.steps[0].run, /GITHUB_REF -cne 'refs\/heads\/main'/)
  assert.match(checkout.with.ref, /github.sha \|\| inputs.ref/)
  assert.doesNotMatch(JSON.stringify(job), /AZURE_CLIENT_SECRET/)
  assert.match(
    verify.env.EXPECTED_PUBLISHER,
    /inputs.signed && vars.WIN_PUBLISHER_NAME/
  )
  assert.match(verify.run, /IsNullOrWhiteSpace/)
  assert.match(verify.run, /publisher -cne \$env:EXPECTED_PUBLISHER/)
  assert.match(verify.run, /TimeStamperCertificate/)
})
