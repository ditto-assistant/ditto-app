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
    "local-harness-relay",
    // Inlines smol-toml for LocalRuntime's coding jobs (host → coding-jobs).
    "cliproxy",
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
  const require = createRequire(
    resolve(root, "desktop/runtime/src/omnisynth-relay.cjs")
  )
  const license = join(dirname(require.resolve("ws/package.json")), "LICENSE")
  mkdirSync(join(app, "desktop/runtime/licenses"), { recursive: true })
  cpSync(license, join(app, "desktop/runtime/licenses/ws-LICENSE"))
  // smol-toml exports only its entry point (dist/index.cjs); LICENSE sits one
  // level up. BSD-3-Clause requires the notice beside binary redistributions.
  cpSync(
    join(dirname(require.resolve("smol-toml")), "..", "LICENSE"),
    join(app, "desktop/runtime/licenses/smol-toml-LICENSE")
  )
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
        ].join(" "),
        join(isolated, "runtime/capability-host.cjs"),
        join(isolated, "runtime/channel-host.cjs"),
        join(isolated, "runtime/egress-tunnel-host.cjs"),
        join(isolated, "runtime/host.cjs"),
        join(isolated, "runtime/src/computer-relay.cjs"),
        join(isolated, "runtime/security-key-host.cjs"),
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
