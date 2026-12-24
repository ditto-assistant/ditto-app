import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"
import test from "node:test"
import { parse } from "yaml"
import { buildDesktopUpdateConfig } from "../desktop-update-config.mjs"

test("metadata describes the exact release ZIP and rejects mismatches", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ditto-update-metadata-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const zip = join(dir, "Ditto-3.30.0-mac-arm64.zip")
  const output = join(dir, "latest-mac.yml")
  const bytes = Buffer.from("test artifact")
  writeFileSync(zip, bytes)
  const run = (...args) =>
    spawnSync(
      process.execPath,
      ["scripts/desktop-update-metadata.mjs", ...args],
      { encoding: "utf8" }
    )
  assert.equal(run("3.30.0", zip, output).status, 0)
  const metadata = parse(readFileSync(output, "utf8"))
  assert.equal(metadata.version, "3.30.0")
  assert.equal(metadata.files[0].url, "Ditto-3.30.0-mac-arm64.zip")
  assert.equal(metadata.files[0].size, bytes.length)
  assert.equal(
    metadata.files[0].sha512,
    createHash("sha512").update(bytes).digest("base64")
  )
  assert.notEqual(run("3.30.1", zip, output).status, 0)
  assert.notEqual(run("3.30.0-beta.1", zip, output).status, 0)

  const exe = join(dir, "Ditto-3.30.0-win-x64.exe")
  const winOutput = join(dir, "latest.yml")
  const exeBytes = Buffer.from("test windows installer")
  writeFileSync(exe, exeBytes)
  assert.equal(run("3.30.0", exe, winOutput).status, 0)
  const winMetadata = parse(readFileSync(winOutput, "utf8"))
  assert.equal(winMetadata.version, "3.30.0")
  assert.equal(winMetadata.path, "Ditto-3.30.0-win-x64.exe")
  assert.equal(winMetadata.files[0].url, "Ditto-3.30.0-win-x64.exe")
  assert.equal(winMetadata.files[0].size, exeBytes.length)
  assert.equal(
    winMetadata.files[0].sha512,
    createHash("sha512").update(exeBytes).digest("base64")
  )
})

test("stable publication accepts only a strictly newer desktop version", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ditto-update-version-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const latest = join(dir, "latest.json")
  writeFileSync(
    latest,
    JSON.stringify({
      draft: false,
      prerelease: false,
      tag_name: "desktop-v3.9.10-abcdef123",
    })
  )
  const run = (version) =>
    spawnSync(
      process.execPath,
      ["scripts/desktop-update-version-check.mjs", version, latest],
      { encoding: "utf8" }
    )
  assert.equal(run("3.10.0").status, 0)
  assert.notEqual(run("3.9.10").status, 0)
  assert.notEqual(run("3.9.9").status, 0)
  assert.notEqual(run("3.10.0-beta.1").status, 0)
  writeFileSync(
    latest,
    JSON.stringify({
      draft: false,
      prerelease: true,
      tag_name: "desktop-v3.9.10-abcdef123",
    })
  )
  assert.notEqual(run("3.10.0").status, 0)
})

test("buildDesktopUpdateConfig embeds publisherName for signed Windows builds and fails closed when missing", () => {
  const signedWin = parse(
    buildDesktopUpdateConfig({
      isWin: true,
      release: true,
      signing: true,
      publisherName: "Omni Aura Inc.",
    })
  )
  assert.equal(signedWin.updaterCacheDirName, "ditto-desktop-updater")
  assert.deepEqual(signedWin.publisherName, ["Omni Aura Inc."])

  assert.throws(
    () =>
      buildDesktopUpdateConfig({
        isWin: true,
        release: true,
        signing: true,
        publisherName: "   ",
      }),
    /WIN_PUBLISHER_NAME/
  )

  const unsignedWin = parse(
    buildDesktopUpdateConfig({
      isWin: true,
      release: true,
      signing: false,
      publisherName: "",
    })
  )
  assert.equal(unsignedWin.updaterCacheDirName, "ditto-desktop-updater")
  assert.equal("publisherName" in unsignedWin, false)

  const signedMac = parse(
    buildDesktopUpdateConfig({
      isWin: false,
      release: true,
      signing: true,
      publisherName: "",
    })
  )
  assert.equal(signedMac.updaterCacheDirName, "ditto-desktop-updater")
  assert.equal("publisherName" in signedMac, false)
})
