import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { newerQueuedVersion } from "../desktop-release-superseded.mjs"

const require = createRequire(import.meta.url)
const { buildAdjustedSignOptions, needsNoSignature } = require("./sign-mac.cjs")
const notarizeBuiltDmg = require("./notarize-built-dmg.cjs")
const here = dirname(fileURLToPath(import.meta.url))
const temporary = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "desktop-release-speed-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test("a build is skipped only for a newer stable Mac release still waiting", () => {
  const run = (id, title, extra = {}) => ({
    id,
    display_title: title,
    status: "pending",
    event: "workflow_dispatch",
    head_branch: "main",
    ...extra,
  })
  const newer = (...runs) =>
    newerQueuedVersion("3.9.2", 1, [run(1, "Desktop Release v3.9.2"), ...runs])
  assert.equal(newer(), undefined)
  assert.equal(newer(run(2, "Desktop Release v3.10.0")), "3.10.0")
  assert.equal(
    newer(
      run(2, "Desktop Release v3.10.0"),
      run(3, "Desktop Release v3.9.10"),
      run(4, "Desktop Release v3.9.1")
    ),
    "3.10.0"
  )
  // The same version, older ones, and runs that will not publish it.
  for (const other of [
    run(2, "Desktop Release v3.9.2"),
    run(2, "Desktop Release v3.9.1"),
    run(2, "Desktop Release"),
    run(2, "Desktop Release v3.10.0", { status: "completed" }),
    run(2, "Desktop Release v3.10.0", { head_branch: "feature" }),
  ])
    assert.equal(newer(other), undefined, JSON.stringify(other))
  assert.throws(() => newerQueuedVersion("", 1, []))
})

test("run titles carry a version for signed stable Mac releases only", () => {
  const workflow = readFileSync(".github/workflows/desktop-release.yml", "utf8")
  const title = /^run-name: (.*)$/m.exec(workflow)?.[1]
  assert.ok(title.includes("format('Desktop Release v{0}'"))
  for (const guard of [
    "inputs.signed &&",
    "!inputs.prerelease",
    "!inputs.verify_only",
    "!inputs.signed_update_qa",
    "inputs.platform != 'windows'",
  ])
    assert.ok(title.includes(guard), guard)
})

test("signing skips sealed data and symlinked duplicates, never code", (t) => {
  const app = join(temporary(t), "Ditto.app")
  const add = (file, bytes) => {
    mkdirSync(dirname(join(app, file)), { recursive: true })
    writeFileSync(join(app, file), Buffer.from(bytes))
    return join(app, file)
  }
  const machO = [0xcf, 0xfa, 0xed, 0xfe, 0]
  const fat = [0xca, 0xfe, 0xba, 0xbe, 0]
  const data = [0, 1, 2, 3, 0]
  const framework = "Contents/Frameworks/Electron Framework.framework"
  const { ignore } = buildAdjustedSignOptions({ app })

  for (const [file, bytes] of [
    ["Contents/MacOS/Ditto", machO],
    ["Contents/Resources/channel-sidecars/ditto-device-key", machO],
    ["Contents/Resources/app.asar.unpacked/node_modules/pty.node", fat],
    [`${framework}/Versions/A/Electron Framework`, machO],
    [`${framework}/Versions/A/Resources/helper`, machO],
    // Data outside Resources is nested code to codesign.
    ["Contents/MacOS/data.bin", data],
  ])
    assert.equal(ignore(add(file, bytes)), false, file)
  for (const file of [
    "Contents/Resources/app.asar",
    "Contents/Resources/app.asar.unpacked/dist-renderer/font.woff2",
    "Contents/Resources/empty.bin",
    `${framework}/Versions/A/Resources/en.lproj/locale.pak`,
  ])
    assert.equal(
      ignore(add(file, file.includes("empty") ? [] : data)),
      true,
      file
    )
  // Bundles themselves are always signed.
  assert.equal(needsNoSignature(app, app), false)
  assert.equal(needsNoSignature(app, join(app, framework)), false)

  symlinkSync("A", join(app, framework, "Versions/Current"))
  symlinkSync(
    "Versions/Current/Electron Framework",
    join(app, framework, "Electron Framework")
  )
  for (const file of [
    "Versions/Current/Electron Framework",
    "Electron Framework",
  ])
    assert.equal(ignore(join(app, framework, file)), true, file)
})

test("the DMG hook notarizes only the DMG and fails the build with it", async (t) => {
  const dir = temporary(t)
  const script = join(dir, "notarize.mjs")
  const seen = join(dir, "seen")
  writeFileSync(
    script,
    `import { appendFileSync } from "node:fs"
appendFileSync(${JSON.stringify(seen)}, process.argv[2])
process.exit(process.argv[2].includes("bad") ? 3 : 0)`
  )
  await notarizeBuiltDmg({ file: "/out/Ditto.zip" }, { script })
  await notarizeBuiltDmg({ file: "/out/Ditto.dmg" }, { script })
  assert.equal(readFileSync(seen, "utf8"), "/out/Ditto.dmg")
  await assert.rejects(
    notarizeBuiltDmg({ file: "/out/bad.dmg" }, { script }),
    /exit 3/
  )
})

test("build lanes run together and report any failure after all finish", (t) => {
  const dir = temporary(t)
  const run = (...commands) =>
    spawnSync(process.execPath, [join(here, "build-lanes.mjs"), ...commands], {
      cwd: dir,
      encoding: "utf8",
      timeout: 20_000,
    })
  writeFileSync(
    join(dir, "meet.mjs"),
    `import { existsSync, writeFileSync } from "node:fs"
const [mine, other] = process.argv.slice(2)
writeFileSync(mine, "")
const wait = setInterval(() => existsSync(other) && clearInterval(wait), 10)`
  )
  // Each lane waits for the other's file, so they only finish side by side.
  const together = run("node meet.mjs a b", "node meet.mjs b a")
  assert.equal(together.status, 0, together.stderr)
  const failed = run("node missing.mjs", "node meet.mjs c c")
  assert.equal(failed.status, 1)
  assert.match(failed.stdout, /node meet\.mjs c c: ok/)
})
