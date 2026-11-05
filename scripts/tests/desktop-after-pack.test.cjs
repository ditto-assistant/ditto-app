const assert = require("node:assert/strict")
const Module = require("node:module")
const test = require("node:test")

test("macOS packaging fails if arbitrary network loads remain enabled", async () => {
  const originalLoad = Module._load
  const commands = []
  let setting = "false\n"
  let loopback = "true\n"
  Module._load = function (id, ...args) {
    if (id === "node:child_process")
      return {
        execFileSync: (_file, argv) => {
          commands.push(argv)
          return argv[1].includes("NSAllowsArbitraryLoads") ? setting : loopback
        },
      }
    return originalLoad.call(this, id, ...args)
  }
  let afterPack
  try {
    afterPack = require("../desktop/after-pack-update.cjs")
  } finally {
    Module._load = originalLoad
  }
  const mac = {
    electronPlatformName: "darwin",
    appOutDir: "/tmp/release",
    packager: { appInfo: { productFilename: "Ditto" } },
  }
  await afterPack(mac)
  assert.match(
    commands[0][1],
    /Set :NSAppTransportSecurity:NSAllowsArbitraryLoads false/
  )
  setting = "true\n"
  await assert.rejects(afterPack(mac), /arbitrary network loads/)
  setting = "false\n"
  loopback = "false\n"
  await assert.rejects(afterPack(mac), /loopback exception/)
  const count = commands.length
  await afterPack({ electronPlatformName: "linux" })
  assert.equal(commands.length, count)
})
