import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import {
  HEYDITTO_CLI_PACKAGE,
  heydittoCliClosure,
  resolveStagedCliVersion,
  stageHeydittoCli,
} from "../desktop-heyditto-cli.mjs"

const pinned = JSON.parse(readFileSync("package.json", "utf8")).dependencies[
  HEYDITTO_CLI_PACKAGE
]

test("Desktop pins an exact Ditto CLI version", () => {
  assert.match(pinned, /^\d+\.\d+\.\d+$/)
  const installed = JSON.parse(
    readFileSync(`node_modules/${HEYDITTO_CLI_PACKAGE}/package.json`, "utf8")
  )
  assert.equal(installed.version, pinned)
})

test("the packaged Ditto CLI runs with its own dependency closure, beside the runtime", () => {
  const snapshot = realpathSync(
    mkdtempSync(join(tmpdir(), "desktop-heyditto-cli-"))
  )
  try {
    const app = join(snapshot, "app")
    const licenses = join(snapshot, "licenses")
    const staged = stageHeydittoCli({ root: process.cwd(), app, licenses })
    const cliDir = join(app, "node_modules", HEYDITTO_CLI_PACKAGE)
    assert.ok(staged.some((entry) => entry.name === HEYDITTO_CLI_PACKAGE))
    assert.equal(
      staged.length,
      heydittoCliClosure(process.cwd()).length,
      "every closure package is staged"
    )
    // The CLI hands these scripts to harnesses by path; they must stay files.
    for (const rel of ["dist/cli.js", "dist/remote/hook.js"])
      assert.ok(existsSync(join(cliDir, rel)), `${rel} is staged`)
    assert.equal(
      readdirSync(join(cliDir, "dist")).some((name) =>
        /\.(d\.ts|map)$/.test(name)
      ),
      false,
      "type declarations and source maps are left out"
    )

    // Runs outside the repository: only the staged closure can satisfy imports.
    const run = spawnSync(
      process.execPath,
      [join(cliDir, "dist/cli.js"), "--version"],
      {
        cwd: snapshot,
        encoding: "utf8",
        env: { PATH: process.env.PATH ?? "", HOME: snapshot },
      }
    )
    assert.equal(run.status, 0, run.stderr)
    assert.equal(run.stdout.trim(), pinned)

    // Packages left out of the closure are never loaded: every wallet module
    // and the lazily imported chain API resolve without them.
    for (const name of [
      "@polkadot/types-support",
      "@substrate/connect",
      "smoldot",
    ])
      assert.equal(existsSync(join(app, "node_modules", name)), false, name)
    const wallet = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { readdirSync } from "node:fs"
         import { pathToFileURL } from "node:url"
         const dir = ${JSON.stringify(join(cliDir, "dist/gamma"))}
         const files = readdirSync(dir).filter((name) => name.endsWith(".js"))
         for (const name of files) await import(pathToFileURL(dir + "/" + name))
         const { ApiPromise, WsProvider } = await import("@polkadot/api")
         if (!files.length || !ApiPromise || !WsProvider) process.exit(1)`,
      ],
      { cwd: app, encoding: "utf8" }
    )
    assert.equal(wallet.status, 0, wallet.stderr)

    // The runtime resolver finds the staged copy from the packaged runtime.
    mkdirSync(join(app, "desktop/runtime/src"), { recursive: true })
    cpSync(
      "desktop/runtime/src/heyditto-cli.cjs",
      join(app, "desktop/runtime/src/heyditto-cli.cjs")
    )
    const load = createRequire(join(app, "desktop/runtime/src/index.cjs"))
    const resolver = load("./heyditto-cli.cjs")
    assert.equal(resolver.cliScript(), join(cliDir, "dist/cli.js"))
    assert.equal(resolver.cliAvailable(), true)
    assert.equal(resolver.cliVersion(), pinned)

    // Notices ship for every staged package that has one.
    assert.match(
      readFileSync(
        join(
          licenses,
          `${HEYDITTO_CLI_PACKAGE.replace("/", "_")}@${pinned}`,
          "LICENSE"
        ),
        "utf8"
      ),
      /MIT/
    )
  } finally {
    rmSync(snapshot, { recursive: true, force: true })
  }
})

test("resolveStagedCliVersion refuses missing or empty CLI version metadata", () => {
  assert.equal(
    resolveStagedCliVersion([
      { name: "other-pkg", version: "1.0.0" },
      { name: HEYDITTO_CLI_PACKAGE, version: pinned },
    ]),
    pinned
  )
  assert.throws(
    () => resolveStagedCliVersion([{ name: "other-pkg", version: "1.0.0" }]),
    /has no version/
  )
  assert.throws(
    () =>
      resolveStagedCliVersion([{ name: HEYDITTO_CLI_PACKAGE, version: "   " }]),
    /has no version/
  )
})

test("packaging unpacks the staged CLI so harnesses can run its scripts", () => {
  const stage = readFileSync("scripts/stage-desktop-package.mjs", "utf8")
  assert.match(stage, /stageHeydittoCli\(/)
  assert.match(stage, /resolveStagedCliVersion\(/)
  // electron-builder's default AppFileWalker skips a root node_modules entry;
  // selecting { from: "node_modules", to: "node_modules" } walks our staged
  // closure and asarUnpack places every file under app.asar.unpacked.
  assert.match(
    stage,
    /config\.files = \[\s*\.\.\.\(Array\.isArray\(config\.files\) \? config\.files : \[\]\),\s*\{\s*from:\s*"node_modules",\s*to:\s*"node_modules",\s*filter:\s*\["\*\*\/\*"\],?\s*\},?\s*\]/
  )
  assert.match(stage, /config\.asarUnpack = \[\s*"node_modules\/\*\*"/)
  // The resolver maps an ASAR path to its unpacked twin.
  const resolver = readFileSync("desktop/runtime/src/heyditto-cli.cjs", "utf8")
  assert.match(resolver, /app\.asar\.unpacked/)
})

test("electron-builder file matching + AsarPackager unpacks staged node_modules (including nested node_modules)", async () => {
  const require = createRequire(import.meta.url)
  const {
    getMainFileMatchers,
    getFileMatchers,
  } = require("app-builder-lib/out/fileMatcher")
  const { computeFileSets } = require("app-builder-lib/out/util/appFileCopier")
  const { AsarPackager } = require("app-builder-lib/out/asar/asarUtil")
  const { listPackage } = require("@electron/asar")

  const sandbox = realpathSync(
    mkdtempSync(join(tmpdir(), "desktop-asar-unpack-"))
  )
  try {
    const appDir = join(sandbox, "app")
    const outDir = join(sandbox, "out")
    const resourcesDir = join(sandbox, "resources")
    mkdirSync(join(appDir, "desktop/runtime/src"), { recursive: true })
    mkdirSync(resourcesDir, { recursive: true })
    cpSync(
      "desktop/runtime/src/heyditto-cli.cjs",
      join(appDir, "desktop/runtime/src/heyditto-cli.cjs")
    )
    cpSync("package.json", join(appDir, "package.json"))

    stageHeydittoCli({
      root: process.cwd(),
      app: appDir,
      licenses: join(sandbox, "licenses"),
    })

    const config = {
      files: [
        "desktop/runtime/**",
        "package.json",
        { from: "node_modules", to: "node_modules", filter: ["**/*"] },
      ],
      asarUnpack: ["node_modules/**"],
    }
    const fakePackagerInfo = {
      projectDir: sandbox,
      appDir,
      buildResourcesDir: "build-resources",
      isPrepackedAppAsar: false,
      areNodeModulesHandledExternally: true,
      config,
      debugLogger: { isEnabled: false, add() {} },
      getWorkspaceRoot: async () => sandbox,
    }
    const fakePlatformPackager = { info: fakePackagerInfo }
    const macroExpander = (s) => s
    const defaultDestination = join(resourcesDir, "app")

    const mainMatchers = getMainFileMatchers(
      appDir,
      defaultDestination,
      macroExpander,
      {},
      fakePlatformPackager,
      outDir,
      false
    )
    const fileSets = await computeFileSets(
      mainMatchers,
      null,
      fakePlatformPackager,
      false
    )
    const unpackMatchers = getFileMatchers(
      config,
      "asarUnpack",
      defaultDestination,
      {
        macroExpander,
        customBuildOptions: {},
        globalOutDir: outDir,
        defaultSrc: appDir,
      }
    )

    await new AsarPackager(fakePlatformPackager, {
      defaultDestination,
      resourcePath: resourcesDir,
      options: {},
      unpackPattern: unpackMatchers[0].createFilter(),
    }).pack(fileSets)

    const unpackedCli = join(
      resourcesDir,
      "app.asar.unpacked",
      "node_modules",
      "@heyditto",
      "cli",
      "dist",
      "cli.js"
    )
    const unpackedNestedDep = join(
      resourcesDir,
      "app.asar.unpacked",
      "node_modules",
      "@heyditto",
      "cli",
      "node_modules",
      "commander",
      "package.json"
    )
    const unpackedPty = join(
      resourcesDir,
      "app.asar.unpacked",
      "node_modules",
      "@lydell",
      "node-pty",
      "index.js"
    )

    assert.ok(
      existsSync(unpackedCli),
      "unpacked @heyditto/cli/dist/cli.js exists"
    )
    assert.ok(
      existsSync(unpackedNestedDep),
      "nested node_modules under @heyditto/cli are preserved and unpacked"
    )
    assert.ok(
      existsSync(unpackedPty),
      "unpacked @lydell/node-pty/index.js exists"
    )

    const entries = new Set(
      listPackage(join(resourcesDir, "app.asar")).map((p) =>
        p.replaceAll("\\", "/")
      )
    )
    assert.ok(
      entries.has("/node_modules/@heyditto/cli/package.json"),
      "app.asar header indexes @heyditto/cli/package.json for require.resolve()"
    )
    assert.ok(
      entries.has("/node_modules/@lydell/node-pty/index.js"),
      "app.asar header indexes @lydell/node-pty/index.js"
    )

    // Verify the unpacked CLI actually executes from inside app.asar.unpacked.
    const run = spawnSync(process.execPath, [unpackedCli, "--version"], {
      cwd: sandbox,
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "", HOME: sandbox },
    })
    assert.equal(run.status, 0, run.stderr)
    assert.equal(run.stdout.trim(), pinned)

    // When a real Electron binary is available locally (e.g. after desktop:pack
    // or electron install), also exercise the non-mocked ASAR + ELECTRON_RUN_AS_NODE
    // probe in after-pack-update.cjs directly against the AsarPackager output.
    const candidateElectrons = [
      join(
        process.cwd(),
        "release/desktop/mac-arm64/Ditto.app/Contents/MacOS/Ditto"
      ),
      join(process.cwd(), "release/desktop/mac/Ditto.app/Contents/MacOS/Ditto"),
      join(process.cwd(), "release/desktop/win-unpacked/Ditto.exe"),
      join(process.cwd(), "release/desktop/linux-unpacked/Ditto"),
    ]
    const electronBin = candidateElectrons.find((candidate) =>
      existsSync(candidate)
    )
    if (electronBin) {
      const asarPath = join(resourcesDir, "app.asar")
      const probe = spawnSync(
        electronBin,
        [
          "-e",
          [
            "const cli = require(process.argv[1]);",
            "if (!cli.cliAvailable()) throw new Error('cliAvailable() returned false');",
            "const pty = require(process.argv[2]);",
            "if (typeof pty.spawn !== 'function') throw new Error('missing pty.spawn');",
            "console.log(JSON.stringify({ script: cli.cliScript(), version: cli.cliVersion() }));",
          ].join(" "),
          join(asarPath, "desktop", "runtime", "src", "heyditto-cli.cjs"),
          join(asarPath, "node_modules", "@lydell", "node-pty"),
        ],
        {
          cwd: sandbox,
          encoding: "utf8",
          env: {
            PATH: process.env.PATH ?? "",
            HOME: sandbox,
            ELECTRON_RUN_AS_NODE: "1",
          },
        }
      )
      assert.equal(probe.status, 0, probe.stderr)
      const parsed = JSON.parse(probe.stdout.trim())
      assert.equal(parsed.version, pinned)
      assert.equal(realpathSync(parsed.script), realpathSync(unpackedCli))
    }
  } finally {
    rmSync(sandbox, { recursive: true, force: true })
  }
})
