const { test } = require("node:test")
const assert = require("node:assert/strict")
const { createHash } = require("node:crypto")
const { mkdtempSync, writeFileSync, rmSync } = require("node:fs")
const { tmpdir } = require("node:os")
const { join } = require("node:path")
const { spawnSync } = require("node:child_process")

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
    const release = {
      tag_name: tag,
      draft: true,
      prerelease: false,
      body: `Built from ditto-app ${source}.`,
      assets: [
        record(name, zip),
        record("latest-mac.yml", metadata),
        record("Ditto-1.2.3-mac-arm64.dmg", zip),
        record("SHA256SUMS.txt", zip),
      ],
    }
    const releaseFile = join(dir, "draft.json")
    const metadataFile = join(dir, "latest-mac.yml")
    const zipFile = join(dir, name)
    writeFileSync(zipFile, zip)
    writeFileSync(metadataFile, metadata)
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
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
