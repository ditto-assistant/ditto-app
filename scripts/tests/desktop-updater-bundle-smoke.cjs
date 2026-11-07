// Exercise the slim package's actual bundled updater without an Electron host.
// Signature verification and installation still require a signed macOS app.
const assert = require("node:assert/strict")
const { EventEmitter } = require("node:events")
const fs = require("node:fs")
const Module = require("node:module")
const os = require("node:os")
const path = require("node:path")

const bundle = process.env.DITTO_DESKTOP_UPDATER_BUNDLE
const config = process.env.DITTO_DESKTOP_UPDATER_CONFIG
if (!bundle || !config)
  throw new Error("Pass the packaged updater bundle and config paths")
const originalLoad = Module._load
Module._load = function (id, ...args) {
  if (id === "electron") return { autoUpdater: new EventEmitter() }
  return originalLoad.call(this, id, ...args)
}
const { MacUpdater } = require(path.resolve(bundle))
const cache = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-updater-smoke-"))
const app = { version: "3.29.9", name: "Ditto", baseCachePath: cache }
const updater = new MacUpdater(undefined, app)
updater.updateConfigPath = path.resolve(config)
updater
  .getOrCreateDownloadHelper()
  .then((helper) => {
    assert.equal(helper.cacheDir, path.join(cache, "ditto-desktop-updater"))
    fs.rmSync(cache, { recursive: true, force: true })
    console.log(
      "Bundled desktop updater loads its packaged cache configuration"
    )
  })
  .catch((error) => {
    fs.rmSync(cache, { recursive: true, force: true })
    console.error(error)
    process.exitCode = 1
  })
