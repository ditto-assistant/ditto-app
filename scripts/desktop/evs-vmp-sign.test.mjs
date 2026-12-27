import assert from "node:assert/strict"
import { createRequire } from "node:module"
import path from "node:path"
import test from "node:test"

const require = createRequire(import.meta.url)
const { runEvsVmpSign } = require("./evs-vmp-sign.cjs")

test("runEvsVmpSign skips on Linux where Widevine VMP is not supported", () => {
  const result = runEvsVmpSign({
    appOutDir: "/tmp/linux-unpacked",
    platform: "linux",
    env: {
      DITTO_DESKTOP_REQUIRE_VMP_SIGNING: "true",
    },
  })
  assert.deepEqual(result, {
    status: "skipped",
    reason: "unsupported_platform",
  })
})

test("runEvsVmpSign skips cleanly when optional credentials are absent and throws when required", () => {
  const warnings = []
  const skipped = runEvsVmpSign({
    appOutDir: "/tmp/mac-arm64",
    platform: "darwin",
    env: {},
    warn: (msg) => warnings.push(msg),
  })
  assert.deepEqual(skipped, {
    status: "skipped",
    reason: "missing_credentials",
  })
  assert.equal(warnings.length, 1)

  assert.throws(
    () =>
      runEvsVmpSign({
        appOutDir: "/tmp/mac-arm64",
        platform: "darwin",
        env: { DITTO_DESKTOP_REQUIRE_VMP_SIGNING: "true" },
      }),
    /CASTLABS_EVS_ACCOUNT_NAME/
  )
})

test("runEvsVmpSign runs sign-pkg and verify-pkg passing credentials via env only", () => {
  const calls = []
  const fakeSpawn = (command, args, options) => {
    calls.push({ command, args, env: options.env })
    return { status: 0, stdout: "ok\n", stderr: "" }
  }

  const out = runEvsVmpSign({
    appOutDir: "/tmp/mac-arm64",
    platform: "darwin",
    env: {
      CASTLABS_EVS_ACCOUNT_NAME: "ditto-ci",
      CASTLABS_EVS_PASSWORD: "super-secret-value",
      CASTLABS_EVS_PYTHON: "/opt/evs-venv/bin/python",
    },
    spawnSyncImpl: fakeSpawn,
    log: () => {},
  })

  assert.equal(out.status, "signed")
  assert.equal(calls.length, 2)
  assert.equal(calls[0].command, "/opt/evs-venv/bin/python")
  assert.deepEqual(calls[0].args, [
    "-m",
    "castlabs_evs.vmp",
    "--no-ask",
    "sign-pkg",
    path.resolve("/tmp/mac-arm64"),
  ])
  assert.deepEqual(calls[1].args, [
    "-m",
    "castlabs_evs.vmp",
    "--no-ask",
    "verify-pkg",
    path.resolve("/tmp/mac-arm64"),
  ])
  assert.equal(calls[0].env.EVS_ACCOUNT_NAME, "ditto-ci")
  assert.equal(calls[0].env.EVS_PASSWD, "super-secret-value")
  assert.equal(calls[0].env.EVS_NO_ASK, "1")
  // Secrets must never appear in CLI arguments.
  assert.equal(calls[0].args.join(" ").includes("super-secret-value"), false)
})

test("runEvsVmpSign fails loudly when verify-pkg exits non-zero", () => {
  let step = 0
  const fakeSpawn = () => {
    step += 1
    return {
      status: step === 1 ? 0 : 1,
      stdout: "",
      stderr: step === 1 ? "" : "signature invalid",
    }
  }

  assert.throws(
    () =>
      runEvsVmpSign({
        appOutDir: "/tmp/win-unpacked",
        platform: "win32",
        env: {
          EVS_ACCOUNT_NAME: "ditto-ci",
          EVS_PASSWD: "secret",
        },
        spawnSyncImpl: fakeSpawn,
        log: () => {},
      }),
    /verify-pkg failed with exit code 1/
  )
})
