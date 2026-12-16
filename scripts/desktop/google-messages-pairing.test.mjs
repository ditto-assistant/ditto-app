import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { readFile, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import test from "node:test"
import pairing from "./google-messages-pairing.cjs"

test("only Google sign-in and Messages origins can navigate", () => {
  for (const host of [
    "accounts.google.com",
    "messages.google.com",
    "myaccount.google.com",
  ]) {
    assert.equal(pairing.allowsNavigation("https://" + host + "/web/"), true)
  }
  for (const url of [
    "http://messages.google.com",
    "https://messages.google.com:444",
    "https://messages.google.com.example.org",
    "https://user@accounts.google.com",
    "blob:https://accounts.google.com/id",
    "file:///tmp/test",
    "invalid",
  ])
    assert.equal(pairing.allowsNavigation(url), false)
})

test("restart reuses one private profile then removes it", async () => {
  const profiles = []
  const result = await pairing.probe(
    async (dir) => {
      profiles.push(dir)
      if (process.platform !== "win32")
        assert.equal((await stat(dir)).mode & 0o077, 0)
      const marker = join(dir, "marker")
      if (profiles.length === 1) await writeFile(marker, "test")
      else assert.equal(await readFile(marker, "utf8"), "test")
    },
    async () => true
  )
  assert.equal(result, true)
  assert.deepEqual(profiles, [profiles[0], profiles[0]])
  assert.equal(existsSync(profiles[0]), false)
})

test("no restart after a failed sign-in and no reuse across attempts", async () => {
  const dirs = []
  for (let i = 0; i < 2; i++) {
    const result = await pairing.probe(
      async (dir) => dirs.push(dir),
      async () => false
    )
    assert.equal(result, false)
  }
  assert.equal(new Set(dirs).size, 2)
  assert.equal(dirs.length, 2)
  assert.ok(dirs.every((dir) => !existsSync(dir)))
})

test("cleanup after a launch error", async () => {
  let dir
  await assert.rejects(
    pairing.probe(
      async (profile) => {
        dir = profile
        throw new Error("launch failed")
      },
      async () => true
    ),
    /launch failed/
  )
  assert.equal(existsSync(dir), false)
})

test("Electron bootstrap imports launch only in the designated QA browser", () => {
  const child = {
    versions: { electron: "43.8.6" },
    type: "browser",
    env: { DITTO_GM_TEST_PROFILE: "/disposable/profile" },
  }
  assert.equal(pairing.isPairingChild(child), true)
  assert.equal(pairing.isPairingChild({ ...child, versions: {} }), false)
  assert.equal(pairing.isPairingChild({ ...child, env: {} }), false)
  assert.equal(pairing.isPairingChild({ ...child, type: "renderer" }), false)
})
