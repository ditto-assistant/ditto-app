const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const test = require("node:test")

const { openApp } = require("../src/omnisynth.cjs")

test("a missing OmniSynth executable rejects instead of resolving silently", async () => {
  const missing = path.join(os.tmpdir(), `omnisynth-missing-${process.pid}`)
  await assert.rejects(openApp(missing, undefined, "linux"), /could not be opened/)
})

test("off macOS the app path is started directly, with the generate URL as its argument", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omnisynth-open-"))
  const marker = path.join(dir, "argv")
  const app = path.join(dir, "omnisynth")
  fs.writeFileSync(app, `#!/bin/sh\nprintf '%s' "$1" > "${marker}"\n`, { mode: 0o755 })
  try {
    await openApp(app, "omnisynth://generate?prompt=x", "linux")
    const deadline = Date.now() + 15000
    while ((!fs.existsSync(marker) || fs.readFileSync(marker, "utf8") !== "omnisynth://generate?prompt=x") && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 25))
    assert.equal(fs.readFileSync(marker, "utf8"), "omnisynth://generate?prompt=x")
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
