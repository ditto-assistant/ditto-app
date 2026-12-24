const { execFileSync } = require("node:child_process")
const {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} = require("node:fs")
const os = require("node:os")
const { join, resolve } = require("node:path")

const ARCH_NAMES = {
  0: "ia32",
  1: "x64",
  2: "armv7l",
  3: "arm64",
}

function resolveTargetArch(arch, platform, hostPlatform, hostArch) {
  if (typeof arch === "number") return ARCH_NAMES[arch] ?? null
  if (typeof arch === "string" && arch && arch !== "universal") return arch
  return platform === hostPlatform ? hostArch : null
}

function resolvePackagedPaths(context) {
  const platform = context?.electronPlatformName || process.platform
  const rawAppOutDir = context?.appOutDir
  if (!rawAppOutDir) {
    throw new Error("afterPack context is missing appOutDir")
  }
  const appOutDir = resolve(rawAppOutDir)
  const productFilename = context?.packager?.appInfo?.productFilename || "Ditto"
  const executableName = context?.packager?.executableName || productFilename

  if (platform === "darwin" || platform === "mas") {
    const appBundle = join(appOutDir, `${productFilename}.app`)
    return {
      platform,
      resourcesDir: join(appBundle, "Contents", "Resources"),
      executablePath: join(appBundle, "Contents", "MacOS", executableName),
    }
  }
  return {
    platform,
    resourcesDir: join(appOutDir, "resources"),
    executablePath: join(
      appOutDir,
      platform === "win32" ? `${executableName}.exe` : executableName
    ),
  }
}

function samePath(left, right) {
  try {
    return realpathSync(left) === realpathSync(right)
  } catch {
    return resolve(left) === resolve(right)
  }
}

function verifyPackagedUnpackedModules(
  context,
  {
    env = process.env,
    hostPlatform = process.platform,
    hostArch = process.arch,
    execFileSyncImpl = execFileSync,
  } = {}
) {
  const { platform, resourcesDir, executablePath } =
    resolvePackagedPaths(context)
  const targetArch = resolveTargetArch(
    context?.arch,
    platform,
    hostPlatform,
    hostArch
  )
  const unpackedDir = join(resourcesDir, "app.asar.unpacked")
  const unpackedModules = join(unpackedDir, "node_modules")

  const requiredFiles = [
    ["@heyditto/cli/package.json", "bundled Ditto CLI package manifest"],
    ["@heyditto/cli/dist/cli.js", "bundled Ditto CLI entrypoint"],
    ["@heyditto/cli/dist/remote/hook.js", "bundled Ditto CLI remote hook"],
    ["@lydell/node-pty/package.json", "bundled node-pty package manifest"],
    ["@lydell/node-pty/index.js", "bundled node-pty entrypoint"],
  ]
  if (targetArch) {
    const ptyPrebuildPkg = `@lydell/node-pty-${platform}-${targetArch}`
    requiredFiles.push([
      `${ptyPrebuildPkg}/package.json`,
      `bundled node-pty prebuild (${ptyPrebuildPkg})`,
    ])
    if (platform === "darwin") {
      requiredFiles.push(
        [
          `${ptyPrebuildPkg}/prebuilds/darwin-${targetArch}/pty.node`,
          `bundled node-pty native addon (${ptyPrebuildPkg})`,
        ],
        [
          `${ptyPrebuildPkg}/prebuilds/darwin-${targetArch}/spawn-helper`,
          `bundled node-pty spawn-helper (${ptyPrebuildPkg})`,
        ]
      )
    }
  }

  for (const [rel, label] of requiredFiles) {
    const fullPath = join(unpackedModules, rel)
    if (!existsSync(fullPath)) {
      throw new Error(
        `Packaged app is missing ${label} at ${fullPath}. Ensure electron-builder packs and unpacks node_modules into app.asar.unpacked.`
      )
    }
  }

  if (platform === "darwin" && targetArch) {
    const spawnHelper = join(
      unpackedModules,
      `@lydell/node-pty-darwin-${targetArch}`,
      "prebuilds",
      `darwin-${targetArch}`,
      "spawn-helper"
    )
    if ((statSync(spawnHelper).mode & 0o111) === 0) {
      throw new Error(
        `Packaged node-pty spawn-helper is not executable: ${spawnHelper}`
      )
    }
  }

  const cliPkgPath = join(unpackedModules, "@heyditto/cli/package.json")
  const cliVersion = JSON.parse(readFileSync(cliPkgPath, "utf8")).version
  if (!cliVersion) {
    throw new Error(
      `Bundled @heyditto/cli package.json has no version: ${cliPkgPath}`
    )
  }
  const expectedCliVersion = String(
    env.DITTO_DESKTOP_EXPECTED_CLI_VERSION || ""
  ).trim()
  if (expectedCliVersion && cliVersion !== expectedCliVersion) {
    throw new Error(
      `Packaged @heyditto/cli version (${cliVersion}) does not match staged version (${expectedCliVersion})`
    )
  }

  const cliEntry = join(unpackedModules, "@heyditto/cli/dist/cli.js")
  const canExecuteNative =
    platform === hostPlatform && (!targetArch || targetArch === hostArch)
  if (!canExecuteNative) {
    return { cliEntry, cliVersion, executed: false }
  }

  if (!existsSync(executablePath)) {
    throw new Error(
      `Packaged app executable not found for unpacked CLI smoke check: ${executablePath}`
    )
  }

  const tempHome = mkdtempSync(join(os.tmpdir(), "ditto-after-pack-"))
  try {
    // Electron's node_init still registers the ASAR fs/Module patch under
    // ELECTRON_RUN_AS_NODE=1 unless ELECTRON_NO_ASAR is set (verified on
    // packaged macOS arm64 and Windows x64 Castlabs Electron builds). Clear
    // ELECTRON_NO_ASAR so a caller's shell cannot disable ASAR resolution here.
    const runEnv = {
      ...env,
      ELECTRON_RUN_AS_NODE: "1",
      HOME: tempHome,
      USERPROFILE: tempHome,
      DITTO_CONFIG_DIR: join(tempHome, "config"),
    }
    delete runEnv.ELECTRON_NO_ASAR
    const versionOut = execFileSyncImpl(
      executablePath,
      [cliEntry, "--version"],
      {
        encoding: "utf8",
        env: runEnv,
        timeout: 30_000,
      }
    ).trim()
    if (versionOut !== cliVersion) {
      throw new Error(
        `Packaged bundled heyditto --version returned ${JSON.stringify(versionOut)}, expected ${JSON.stringify(cliVersion)}`
      )
    }

    const asarPath = join(resourcesDir, "app.asar")
    if (existsSync(asarPath)) {
      const resolverModule = join(
        asarPath,
        "desktop",
        "runtime",
        "src",
        "heyditto-cli.cjs"
      )
      const ptyModule = join(asarPath, "node_modules", "@lydell", "node-pty")
      const probeOut = execFileSyncImpl(
        executablePath,
        [
          "-e",
          [
            "const cli = require(process.argv[1]);",
            "if (!cli.cliAvailable()) throw new Error('cliAvailable() returned false inside packaged app.asar');",
            "const pty = require(process.argv[2]);",
            "if (typeof pty.spawn !== 'function') throw new Error('@lydell/node-pty did not export spawn');",
            "console.log(JSON.stringify({ script: cli.cliScript(), version: cli.cliVersion() }));",
          ].join(" "),
          resolverModule,
          ptyModule,
        ],
        {
          encoding: "utf8",
          env: runEnv,
          timeout: 30_000,
        }
      ).trim()
      const probe = JSON.parse(probeOut)
      if (probe.version !== cliVersion) {
        throw new Error(
          `Packaged heyditto-cli.cjs reported version ${JSON.stringify(probe.version)}, expected ${JSON.stringify(cliVersion)}`
        )
      }
      if (!probe.script || !samePath(probe.script, cliEntry)) {
        throw new Error(
          `Packaged heyditto-cli.cjs resolved ${JSON.stringify(probe.script)}, expected ${JSON.stringify(cliEntry)}`
        )
      }
    }
  } finally {
    rmSync(tempHome, { recursive: true, force: true })
  }

  return { cliEntry, cliVersion, executed: true }
}

// electron-builder 26 enables NSAllowsArbitraryLoads for its Squirrel proxy.
// Keep its localhost exceptions, but do not disable ATS for arbitrary hosts.
// afterPack runs before signing, so the resulting Info.plist is signed.
async function afterPack(context) {
  verifyPackagedUnpackedModules(context)

  if (context.electronPlatformName !== "darwin") return
  const plist = join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
    "Contents",
    "Info.plist"
  )
  const buddy = "/usr/libexec/PlistBuddy"
  execFileSync(buddy, [
    "-c",
    "Set :NSAppTransportSecurity:NSAllowsArbitraryLoads false",
    plist,
  ])
  const value = execFileSync(
    buddy,
    ["-c", "Print :NSAppTransportSecurity:NSAllowsArbitraryLoads", plist],
    { encoding: "utf8" }
  ).trim()
  if (value !== "false")
    throw new Error("Desktop app must not allow arbitrary network loads")
  for (const key of [
    "NSAllowsLocalNetworking",
    "NSExceptionDomains:localhost:NSTemporaryExceptionAllowsInsecureHTTPLoads",
    "NSExceptionDomains:127.0.0.1:NSTemporaryExceptionAllowsInsecureHTTPLoads",
  ]) {
    const local = execFileSync(
      buddy,
      ["-c", `Print :NSAppTransportSecurity:${key}`, plist],
      { encoding: "utf8" }
    ).trim()
    if (local !== "true")
      throw new Error(`Desktop update proxy needs a loopback exception: ${key}`)
  }

  // On macOS, Castlabs EVS VMP signing must run BEFORE Apple Developer ID
  // codesign and notarization so codesign seals the generated `.sig` files
  // inside Ditto.app and Squirrel.Mac auto-updates validate cleanly.
  if (
    process.env.DITTO_DESKTOP_RELEASE === "true" &&
    process.env.DITTO_DESKTOP_MAC_SIGNING === "true"
  ) {
    const { runEvsVmpSign } = require("./evs-vmp-sign.cjs")
    runEvsVmpSign({ appOutDir: context.appOutDir, platform: "darwin" })
  }
}

module.exports = afterPack
module.exports.verifyPackagedUnpackedModules = verifyPackagedUnpackedModules
