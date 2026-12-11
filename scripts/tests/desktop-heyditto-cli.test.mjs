import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import {
  HEYDITTO_CLI_PACKAGE,
  heydittoCliClosure,
  stageHeydittoCli,
} from "../desktop-heyditto-cli.mjs"

const pinned = JSON.parse(readFileSync("package.json", "utf8")).dependencies[
  HEYDITTO_CLI_PACKAGE
]

test("Desktop pins an exact Ditto CLI version", () => {
  assert.match(pinned, /^\d+\.\d+\.\d+$/)
  const installed = JSON.parse(
    readFileSync(`node_modules/${HEYDITTO_CLI_PACKAGE}/package.json`, "utf8")
  )
  assert.equal(installed.version, pinned)
})

test("the packaged Ditto CLI runs with its own dependency closure, beside the runtime", () => {
  const snapshot = realpathSync(
    mkdtempSync(join(tmpdir(), "desktop-heyditto-cli-"))
  )
  try {
    const app = join(snapshot, "app")
    const licenses = join(snapshot, "licenses")
    const staged = stageHeydittoCli({ root: process.cwd(), app, licenses })
    const cliDir = join(app, "node_modules", HEYDITTO_CLI_PACKAGE)
    assert.ok(staged.some((entry) => entry.name === HEYDITTO_CLI_PACKAGE))
    assert.equal(
      staged.length,
      heydittoCliClosure(process.cwd()).length,
      "every closure package is staged"
    )
    // The CLI hands these scripts to harnesses by path; they must stay files.
    for (const rel of ["dist/cli.js", "dist/remote/hook.js"])
      assert.ok(existsSync(join(cliDir, rel)), `${rel} is staged`)
    assert.equal(
      readdirSync(join(cliDir, "dist")).some((name) =>
        /\.(d\.ts|map)$/.test(name)
      ),
      false,
      "type declarations and source maps are left out"
    )

    // Runs outside the repository: only the staged closure can satisfy imports.
    const run = spawnSync(
      process.execPath,
      [join(cliDir, "dist/cli.js"), "--version"],
      {
        cwd: snapshot,
        encoding: "utf8",
        env: { PATH: process.env.PATH ?? "", HOME: snapshot },
      }
    )
    assert.equal(run.status, 0, run.stderr)
    assert.equal(run.stdout.trim(), pinned)

    // The runtime resolver finds the staged copy from the packaged runtime.
    mkdirSync(join(app, "desktop/runtime/src"), { recursive: true })
    cpSync(
      "desktop/runtime/src/heyditto-cli.cjs",
      join(app, "desktop/runtime/src/heyditto-cli.cjs")
    )
    const load = createRequire(join(app, "desktop/runtime/src/index.cjs"))
    const resolver = load("./heyditto-cli.cjs")
    assert.equal(resolver.cliScript(), join(cliDir, "dist/cli.js"))
    assert.equal(resolver.cliAvailable(), true)
    assert.equal(resolver.cliVersion(), pinned)

    // Notices ship for every staged package that has one.
    assert.match(
      readFileSync(
        join(
          licenses,
          `${HEYDITTO_CLI_PACKAGE.replace("/", "_")}@${pinned}`,
          "LICENSE"
        ),
        "utf8"
      ),
      /MIT/
    )
  } finally {
    rmSync(snapshot, { recursive: true, force: true })
  }
})

test("packaging unpacks the staged CLI so harnesses can run its scripts", () => {
  const stage = readFileSync("scripts/stage-desktop-package.mjs", "utf8")
  assert.match(stage, /stageHeydittoCli\(/)
  // asarUnpack only unpacks selected files: node_modules must be selected too.
  assert.match(
    stage,
    /config\.files = \[\s*\.\.\.\(Array\.isArray\(config\.files\) \? config\.files : \[\]\),\s*"node_modules\/\*\*",\s*\]/
  )
  assert.match(stage, /config\.asarUnpack = \["node_modules\/\*\*"\]/)
  // The resolver maps an ASAR path to its unpacked twin.
  const resolver = readFileSync("desktop/runtime/src/heyditto-cli.cjs", "utf8")
  assert.match(resolver, /app\.asar\.unpacked/)
})
