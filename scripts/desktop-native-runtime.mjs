import { build } from "esbuild"
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join, relative, resolve } from "node:path"

export async function bundleNativeRuntime(root, app) {
  for (const module of [
    "channels",
    "channel-relay",
    "computer-relay",
    "egress-tunnel",
    "memory",
    "devices",
    "ws",
    "omnisynth-relay",
    "obsidian-relay",
    "local-files-relay",
    "local-harness-relay",
  ]) {
    await build({
      entryPoints: [resolve(root, `desktop/runtime/src/${module}.cjs`)],
      outfile: join(app, `desktop/runtime/src/${module}.cjs`),
      bundle: true,
      platform: "node",
      format: "cjs",
      target: "node22",
      legalComments: "eof",
    })
  }
  await build({
    entryPoints: [
      resolve(root, "desktop/runtime/src/browser-extensions-bridge.cjs"),
    ],
    outfile: join(app, "desktop/runtime/src/browser-extensions-bridge.cjs"),
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    external: ["electron"],
    legalComments: "eof",
  })
  const require = createRequire(
    resolve(root, "desktop/runtime/src/omnisynth-relay.cjs")
  )
  cpSync(
    require.resolve("electron-chrome-extensions/preload"),
    join(app, "desktop/runtime/src/chrome-extension-api.preload.js")
  )
  cpSync(
    require.resolve("electron-chrome-web-store/preload"),
    join(app, "desktop/runtime/src/chrome-web-store.preload.js")
  )
  const license = join(dirname(require.resolve("ws/package.json")), "LICENSE")
  mkdirSync(join(app, "desktop/runtime/licenses"), { recursive: true })
  cpSync(license, join(app, "desktop/runtime/licenses/ws-LICENSE"))
}

export function verifyNativeRuntime(app) {
  const isolated = mkdtempSync(join(tmpdir(), "ditto-native-runtime-"))
  try {
    const source = join(app, "desktop/runtime")
    cpSync(source, join(isolated, "runtime"), {
      recursive: true,
      filter: (file) =>
        !/^(native|vendor|tests|native-src)([\\/]|$)/.test(
          relative(source, file)
        ),
    })
    const names =
      process.platform === "win32"
        ? ["PATH", "SystemRoot", "SystemDrive", "TEMP", "TMP", "COMSPEC"]
        : ["PATH"]
    const env = Object.fromEntries(
      names
        .filter((name) => process.env[name] !== undefined)
        .map((name) => [name, process.env[name]])
    )
    const result = spawnSync(
      process.execPath,
      [
        "-e",
        [
          'const { CapabilityRuntime } = require(process.argv[1]); if (typeof CapabilityRuntime !== "function") throw new Error("Missing capability host");',
          'const { ChannelRuntime } = require(process.argv[2]); if (typeof ChannelRuntime !== "function") throw new Error("Missing channel host");',
          'const { createEgressTunnelHost } = require(process.argv[3]); if (typeof createEgressTunnelHost !== "function") throw new Error("Missing egress tunnel host");',
          'const { LocalRuntime } = require(process.argv[4]); if (typeof LocalRuntime !== "function") throw new Error("Missing local runtime host");',
          'const { ComputerRelay } = require(process.argv[5]); if (typeof ComputerRelay !== "function") throw new Error("Missing computer relay");',
          'const { createSecurityKeyHost } = require(process.argv[6]); if (typeof createSecurityKeyHost !== "function") throw new Error("Missing security key host");',
          'const { parseChromeExtensionId } = require(process.argv[7]); if (typeof parseChromeExtensionId !== "function") throw new Error("Missing browser extensions bridge");',
        ].join(" "),
        join(isolated, "runtime/capability-host.cjs"),
        join(isolated, "runtime/channel-host.cjs"),
        join(isolated, "runtime/egress-tunnel-host.cjs"),
        join(isolated, "runtime/host.cjs"),
        join(isolated, "runtime/src/computer-relay.cjs"),
        join(isolated, "runtime/security-key-host.cjs"),
        join(isolated, "runtime/src/browser-extensions-bridge.cjs"),
      ],
      { cwd: isolated, env, encoding: "utf8" }
    )
    if (result.status !== 0)
      throw new Error(
        "Packaged native runtime closure failed: " +
          (result.error?.message || result.stderr)
      )
  } finally {
    rmSync(isolated, { recursive: true, force: true })
  }
}
