import { build } from "esbuild"
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join, relative, resolve } from "node:path"

export async function bundleNativeRuntime(root, app) {
  for (const module of [
    "channels",
    "memory",
    "devices",
    "ws",
    "omnisynth-relay",
    "obsidian-relay",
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
        'const {CapabilityRuntime}=require(process.argv[1]); if(typeof CapabilityRuntime!=="function") throw new Error("Missing capability host");',
        join(isolated, "runtime/capability-host.cjs"),
      ],
      { cwd: isolated, env, encoding: "utf8" }
    )
    if (result.status !== 0)
      throw new Error(
        "Packaged native capability closure failed: " +
          (result.error?.message || result.stderr)
      )
  } finally {
    rmSync(isolated, { recursive: true, force: true })
  }
}
