const { test } = require("node:test")
const assert = require("node:assert/strict")
const { createHash } = require("node:crypto")
const { mkdtempSync, writeFileSync, rmSync } = require("node:fs")
const { tmpdir } = require("node:os")
const { join } = require("node:path")
const { spawnSync } = require("node:child_process")
const { gzipSync } = require("node:zlib")

test("publication verification binds the reviewed source, asset and update metadata", () => {
  const dir = mkdtempSync(join(tmpdir(), "ditto-release-"))
  try {
    const source = "123456789" + "a".repeat(31)
    const tag = "desktop-v1.2.3-123456789"
    const name = "Ditto-1.2.3-mac-arm64.zip"
    const zip = Buffer.from("fixture ZIP")
    const digest = (algorithm, value, encoding) =>
      createHash(algorithm).update(value).digest(encoding)
    const sha256 = digest("sha256", zip, "hex")
    const sha512 = digest("sha512", zip, "base64")
    const dmgName = "Ditto-1.2.3-mac-arm64.dmg"
    const dmg = Buffer.from("fixture DMG")
    const sums = Buffer.from(
      `${digest("sha256", dmg, "hex")}  ${dmgName}\n${sha256}  ${name}\n`
    )
    const metadata = Buffer.from(
      JSON.stringify({
        version: "1.2.3",
        path: name,
        sha512,
        files: [{ url: name, sha512, size: zip.length }],
      })
    )
    const record = (name, bytes) => ({
      name,
      state: "uploaded",
      size: bytes.length,
      digest: `sha256:${digest("sha256", bytes, "hex")}`,
    })
    const mapOf = (size) =>
      gzipSync(
        JSON.stringify({
          version: "2",
          files: [{ name: "file", offset: 0, checksums: ["a"], sizes: [size] }],
        })
      )
    const blockmapName = `${name}.blockmap`
    const blockmap = mapOf(zip.length)
    const release = {
      tag_name: tag,
      draft: true,
      prerelease: false,
      body: `Built from ditto-app ${source}.`,
      assets: [
        record(name, zip),
        record(blockmapName, blockmap),
        record("latest-mac.yml", metadata),
        record(dmgName, dmg),
        record("SHA256SUMS.txt", sums),
      ],
    }
    const releaseFile = join(dir, "draft.json")
    const metadataFile = join(dir, "latest-mac.yml")
    const zipFile = join(dir, name)
    const dmgFile = join(dir, dmgName)
    const sumsFile = join(dir, "SHA256SUMS.txt")
    const blockmapFile = join(dir, blockmapName)
    writeFileSync(zipFile, zip)
    writeFileSync(blockmapFile, blockmap)
    writeFileSync(metadataFile, metadata)
    writeFileSync(dmgFile, dmg)
    writeFileSync(sumsFile, sums)
    const check = () => {
      writeFileSync(releaseFile, JSON.stringify(release))
      return spawnSync(
        process.execPath,
        [
          "scripts/desktop-verify-release.mjs",
          releaseFile,
          metadataFile,
          zipFile,
          tag,
          source,
          sha256,
          dmgFile,
          sumsFile,
          blockmapFile,
        ],
        { encoding: "utf8" }
      ).status
    }
    assert.equal(check(), 0)
    release.assets.push(release.assets[0])
    assert.notEqual(check(), 0)
    release.assets.pop()
    release.draft = false
    assert.notEqual(check(), 0)
    release.draft = true
    writeFileSync(zipFile, "tampered")
    assert.notEqual(check(), 0)
    writeFileSync(zipFile, zip)
    writeFileSync(metadataFile, "{}")
    assert.notEqual(check(), 0)
    writeFileSync(metadataFile, metadata)
    assert.equal(check(), 0)
    // The DMG people download must be the bytes GitHub recorded (DITTO-2435).
    writeFileSync(dmgFile, "tampered DMG")
    assert.notEqual(check(), 0)
    writeFileSync(dmgFile, dmg)
    // A checksum list that disagrees with the DMG is refused even when GitHub
    // recorded it faithfully.
    const wrongSums = Buffer.from(
      `${"0".repeat(64)}  ${dmgName}\n${sha256}  ${name}\n`
    )
    writeFileSync(sumsFile, wrongSums)
    const sumsIndex = release.assets.findIndex(
      (asset) => asset.name === "SHA256SUMS.txt"
    )
    release.assets[sumsIndex] = record("SHA256SUMS.txt", wrongSums)
    assert.notEqual(check(), 0)
    writeFileSync(sumsFile, sums)
    release.assets[sumsIndex] = record("SHA256SUMS.txt", sums)
    assert.equal(check(), 0)

    // A block map for another ZIP is refused, even when GitHub recorded it.
    writeFileSync(blockmapFile, mapOf(zip.length + 1))
    assert.notEqual(check(), 0)
    release.assets[1] = record(blockmapName, mapOf(zip.length + 1))
    assert.notEqual(check(), 0)
    writeFileSync(blockmapFile, blockmap)
    release.assets[1] = record(blockmapName, blockmap)
    assert.equal(check(), 0)

    // Multi-platform canonical draft (macOS + complete Windows x64 asset set)
    // is accepted, while partial or unknown Windows assets are rejected.
    const winExe = Buffer.from("fixture WIN EXE")
    const winSums = Buffer.from("fixture WIN SUMS")
    const winMeta = Buffer.from("fixture WIN META")
    release.assets.push(
      record("Ditto-1.2.3-win-x64.exe", winExe),
      record("SHA256SUMS-win.txt", winSums)
    )
    assert.notEqual(check(), 0)
    release.assets.push(record("latest.yml", winMeta))
    assert.equal(check(), 0)
    release.assets.push(record("unexpected.bin", Buffer.from("extra")))
    assert.notEqual(check(), 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
