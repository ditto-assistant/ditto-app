import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"
import test from "node:test"
import { parse } from "yaml"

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
})
