// Exercise generated metadata and the bundled library's real checksum path.
// Electron networking is adapted to local Node HTTP; Squirrel is not emulated.
const assert = require("node:assert/strict")
const { spawnSync } = require("node:child_process")
const { EventEmitter } = require("node:events")
const fs = require("node:fs")
const http = require("node:http")
const Module = require("node:module")
const os = require("node:os")
const path = require("node:path")

const bundle = process.env.DITTO_DESKTOP_UPDATER_BUNDLE
const config = process.env.DITTO_DESKTOP_UPDATER_CONFIG
if (!bundle || !config)
  throw new Error("Pass the packaged updater bundle and config paths")
const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-provider-smoke-"))
const zip = path.join(root, "Ditto-3.30.0-mac-arm64.zip")
const metadata = path.join(root, "latest-mac.yml")
fs.writeFileSync(zip, "correct artifact")
const generated = spawnSync(
  process.execPath,
  ["scripts/desktop-update-metadata.mjs", "3.30.0", zip, metadata],
  { encoding: "utf8" }
)
assert.equal(generated.status, 0, generated.stderr)

const native = new EventEmitter()
const originalLoad = Module._load
Module._load = function (id, ...args) {
  if (id === "electron")
    return {
      autoUpdater: native,
      session: { fromPartition: () => ({}) },
      net: { request: (options) => http.request(options) },
    }
  return originalLoad.call(this, id, ...args)
}
const { MacUpdater, ElectronHttpExecutor } = require(path.resolve(bundle))
const server = http.createServer((req, res) => {
  if (req.url.startsWith("/latest-mac.yml"))
    return res.end(fs.readFileSync(metadata))
  if (req.url.startsWith("/Ditto-3.30.0-mac-arm64.zip"))
    return res.end("tampered artifact")
  res.writeHead(404).end()
})
const originalArch = Object.getOwnPropertyDescriptor(process, "arch")
Object.defineProperty(process, "arch", { value: "arm64", configurable: true })
server.listen(0, "127.0.0.1", async () => {
  try {
    const app = {
      version: "3.29.9",
      name: "Ditto",
      baseCachePath: root,
      userDataPath: root,
      isPackaged: true,
      whenReady: async () => {},
    }
    const updater = new MacUpdater(undefined, app)
    updater.httpExecutor = new ElectronHttpExecutor()
    updater.updateConfigPath = path.resolve(config)
    updater._testOnlyOptions = {
      platform: "darwin",
      isUseDifferentialDownload: false,
    }
    updater.autoDownload = false
    updater.autoInstallOnAppQuit = false
    updater.setFeedURL({
      provider: "generic",
      url: `http://127.0.0.1:${server.address().port}`,
    })
    const result = await updater.checkForUpdates()
    assert.equal(result.isUpdateAvailable, true)
    assert.equal(result.updateInfo.version, "3.30.0")
    assert.equal(result.updateInfo.files[0].url, path.basename(zip))
    await assert.rejects(updater.downloadUpdate(), /sha512 checksum mismatch/i)
    console.log(
      "Bundled updater parsed generated metadata and rejected altered ZIP bytes"
    )
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  } finally {
    Module._load = originalLoad
    Object.defineProperty(process, "arch", originalArch)
    server.close(() => fs.rmSync(root, { recursive: true, force: true }))
  }
})
