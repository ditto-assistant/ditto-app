const assert = require("node:assert/strict")
const {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} = require("node:fs")
const Module = require("node:module")
const { tmpdir } = require("node:os")
const { join } = require("node:path")
const test = require("node:test")

function createFakePackagedApp({
  platform = "darwin",
  arch = "arm64",
  cliVersion = "3.44.0",
  withUnpacked = true,
  withAsar = false,
  executableSpawnHelper = true,
} = {}) {
  const appOutDir = mkdtempSync(join(tmpdir(), "desktop-after-pack-"))
  const resourcesDir =
    platform === "darwin"
      ? join(appOutDir, "Ditto.app", "Contents", "Resources")
      : join(appOutDir, "resources")
  const executablePath =
    platform === "darwin"
      ? join(appOutDir, "Ditto.app", "Contents", "MacOS", "Ditto")
      : join(appOutDir, platform === "win32" ? "Ditto.exe" : "Ditto")

  mkdirSync(resourcesDir, { recursive: true })
  mkdirSync(join(executablePath, ".."), { recursive: true })
  writeFileSync(executablePath, "")
  if (withAsar) {
    writeFileSync(join(resourcesDir, "app.asar"), "")
  }

  if (withUnpacked) {
    const unpackedModules = join(
      resourcesDir,
      "app.asar.unpacked",
      "node_modules"
    )
    const write = (rel, content = "") => {
      const full = join(unpackedModules, rel)
      mkdirSync(join(full, ".."), { recursive: true })
      writeFileSync(full, content)
      return full
    }
    write(
      "@heyditto/cli/package.json",
      JSON.stringify({ name: "@heyditto/cli", version: cliVersion })
    )
    write("@heyditto/cli/dist/cli.js", "// cli")
    write("@heyditto/cli/dist/remote/hook.js", "// hook")
    write(
      "@lydell/node-pty/package.json",
      JSON.stringify({ name: "@lydell/node-pty", version: "1.2.0-beta.15" })
    )
    write("@lydell/node-pty/index.js", "// pty")
    const prebuildPkg = `@lydell/node-pty-${platform}-${arch}`
    write(
      `${prebuildPkg}/package.json`,
      JSON.stringify({ name: prebuildPkg, version: "1.2.0-beta.15" })
    )
    if (platform === "darwin") {
      write(`${prebuildPkg}/prebuilds/darwin-${arch}/pty.node`, "")
      const helper = write(
        `${prebuildPkg}/prebuilds/darwin-${arch}/spawn-helper`,
        ""
      )
      chmodSync(helper, executableSpawnHelper ? 0o755 : 0o644)
    }
  }

  return {
    appOutDir,
    resourcesDir,
    executablePath,
    cleanup: () => rmSync(appOutDir, { recursive: true, force: true }),
  }
}

test("macOS packaging fails if arbitrary network loads remain enabled", async () => {
  const originalLoad = Module._load
  const commands = []
  let setting = "false\n"
  let loopback = "true\n"
  const fixture = createFakePackagedApp({
    platform: "darwin",
    arch: process.arch,
    cliVersion: "3.44.0",
    withAsar: true,
  })
  const linuxFixture = createFakePackagedApp({
    platform: "linux",
    arch: "x64",
    cliVersion: "3.44.0",
  })

  try {
    Module._load = function (id, ...args) {
      if (id === "node:child_process")
        return {
          execFileSync: (file, argv) => {
            if (file === "/usr/libexec/PlistBuddy") {
              commands.push(argv)
              return argv[1].includes("NSAllowsArbitraryLoads")
                ? setting
                : loopback
            }
            if (argv[1] === "--version") return "3.44.0\n"
            return (
              JSON.stringify({
                script: join(
                  fixture.resourcesDir,
                  "app.asar.unpacked",
                  "node_modules",
                  "@heyditto",
                  "cli",
                  "dist",
                  "cli.js"
                ),
                version: "3.44.0",
              }) + "\n"
            )
          },
        }
      return originalLoad.call(this, id, ...args)
    }
    delete require.cache[require.resolve("../desktop/after-pack-update.cjs")]
    let afterPack
    try {
      afterPack = require("../desktop/after-pack-update.cjs")
    } finally {
      Module._load = originalLoad
    }

    const mac = {
      electronPlatformName: "darwin",
      appOutDir: fixture.appOutDir,
      arch: process.arch === "arm64" ? 3 : 1,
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
    await afterPack({
      electronPlatformName: "linux",
      appOutDir: linuxFixture.appOutDir,
      arch: 1,
      packager: { appInfo: { productFilename: "Ditto" } },
    })
    assert.equal(commands.length, count)
  } finally {
    fixture.cleanup()
    linuxFixture.cleanup()
  }
})

test("afterPack fails fast when app.asar.unpacked modules are missing or broken", () => {
  delete require.cache[require.resolve("../desktop/after-pack-update.cjs")]
  const {
    verifyPackagedUnpackedModules,
  } = require("../desktop/after-pack-update.cjs")

  const missingUnpacked = createFakePackagedApp({
    platform: "darwin",
    arch: "arm64",
    withUnpacked: false,
  })
  try {
    assert.throws(
      () =>
        verifyPackagedUnpackedModules(
          {
            electronPlatformName: "darwin",
            appOutDir: missingUnpacked.appOutDir,
            arch: 3,
            packager: { appInfo: { productFilename: "Ditto" } },
          },
          { hostPlatform: "darwin", hostArch: "arm64" }
        ),
      /missing bundled Ditto CLI package manifest/
    )
  } finally {
    missingUnpacked.cleanup()
  }

  const badSpawnHelper = createFakePackagedApp({
    platform: "darwin",
    arch: "arm64",
    executableSpawnHelper: false,
  })
  try {
    assert.throws(
      () =>
        verifyPackagedUnpackedModules(
          {
            electronPlatformName: "darwin",
            appOutDir: badSpawnHelper.appOutDir,
            arch: 3,
            packager: { appInfo: { productFilename: "Ditto" } },
          },
          { hostPlatform: "darwin", hostArch: "arm64" }
        ),
      /spawn-helper is not executable/
    )
  } finally {
    badSpawnHelper.cleanup()
  }

  const winFixture = createFakePackagedApp({
    platform: "win32",
    arch: "x64",
    cliVersion: "3.44.0",
  })
  try {
    // Cross-platform verification still checks unpacked files without trying to exec Ditto.exe.
    const crossResult = verifyPackagedUnpackedModules(
      {
        electronPlatformName: "win32",
        appOutDir: winFixture.appOutDir,
        arch: 1,
        packager: { appInfo: { productFilename: "Ditto" } },
      },
      {
        env: { DITTO_DESKTOP_EXPECTED_CLI_VERSION: "3.44.0" },
        hostPlatform: "darwin",
        hostArch: "arm64",
      }
    )
    assert.equal(crossResult.executed, false)
    assert.equal(crossResult.cliVersion, "3.44.0")

    assert.throws(
      () =>
        verifyPackagedUnpackedModules(
          {
            electronPlatformName: "win32",
            appOutDir: winFixture.appOutDir,
            arch: 1,
            packager: { appInfo: { productFilename: "Ditto" } },
          },
          {
            env: { DITTO_DESKTOP_EXPECTED_CLI_VERSION: "3.45.0" },
            hostPlatform: "darwin",
            hostArch: "arm64",
          }
        ),
      /does not match staged version/
    )
  } finally {
    winFixture.cleanup()
  }

  // Native probe clears ELECTRON_NO_ASAR and rejects mismatched script/version output.
  const nativeFixture = createFakePackagedApp({
    platform: "darwin",
    arch: "arm64",
    cliVersion: "3.44.0",
    withAsar: true,
  })
  try {
    const seenEnvs = []
    const okResult = verifyPackagedUnpackedModules(
      {
        electronPlatformName: "darwin",
        appOutDir: nativeFixture.appOutDir,
        arch: 3,
        packager: { appInfo: { productFilename: "Ditto" } },
      },
      {
        env: {
          DITTO_DESKTOP_EXPECTED_CLI_VERSION: "3.44.0",
          ELECTRON_NO_ASAR: "1",
        },
        hostPlatform: "darwin",
        hostArch: "arm64",
        execFileSyncImpl: (_file, argv, opts) => {
          seenEnvs.push(opts.env)
          if (argv[1] === "--version") return "3.44.0\n"
          return JSON.stringify({
            script: join(
              nativeFixture.resourcesDir,
              "app.asar.unpacked",
              "node_modules",
              "@heyditto",
              "cli",
              "dist",
              "cli.js"
            ),
            version: "3.44.0",
          })
        },
      }
    )
    assert.equal(okResult.executed, true)
    assert.equal(seenEnvs.length, 2)
    for (const childEnv of seenEnvs) {
      assert.equal(childEnv.ELECTRON_RUN_AS_NODE, "1")
      assert.equal("ELECTRON_NO_ASAR" in childEnv, false)
    }

    assert.throws(
      () =>
        verifyPackagedUnpackedModules(
          {
            electronPlatformName: "darwin",
            appOutDir: nativeFixture.appOutDir,
            arch: 3,
            packager: { appInfo: { productFilename: "Ditto" } },
          },
          {
            hostPlatform: "darwin",
            hostArch: "arm64",
            execFileSyncImpl: (_file, argv) => {
              if (argv[1] === "--version") return "3.44.0\n"
              return JSON.stringify({
                script: "/wrong/path/cli.js",
                version: "3.44.0",
              })
            },
          }
        ),
      /resolved "\/wrong\/path\/cli\.js"/
    )
  } finally {
    nativeFixture.cleanup()
  }
})
