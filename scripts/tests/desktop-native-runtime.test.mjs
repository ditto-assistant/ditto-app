import assert from "node:assert/strict"
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, relative, resolve } from "node:path"
import test from "node:test"
import {
  bundleNativeRuntime,
  verifyNativeRuntime,
} from "../desktop-native-runtime.mjs"

test("the packaged native runtime hosts load without workspace dependencies", async () => {
  const app = mkdtempSync(join(tmpdir(), "desktop-capability-package-"))
  try {
    const source = resolve("desktop/runtime")
    cpSync(source, join(app, "desktop/runtime"), {
      recursive: true,
      filter: (file) =>
        !/^(native|vendor|tests|native-src)(\/|$)/.test(relative(source, file)),
    })
    await bundleNativeRuntime(process.cwd(), app)
    verifyNativeRuntime(app)
    for (const rel of [
      "desktop/runtime/src/omnisynth-relay.cjs",
      "desktop/runtime/src/local-harness-relay.cjs",
      "desktop/runtime/src/channel-relay.cjs",
      "desktop/runtime/src/egress-tunnel.cjs",
      "desktop/runtime/src/computer-relay.cjs",
    ]) {
      const target = join(app, rel)
      const bundled = readFileSync(target)
      writeFileSync(target, readFileSync(rel))
      assert.throws(
        () => verifyNativeRuntime(app),
        /Cannot find module 'ws'/,
        `Unbundled ${rel} regression must be detected`
      )
      writeFileSync(target, bundled)
    }
    // LocalRuntime loads CLIProxy detection, whose TOML parser is inlined.
    const cliproxy = join(app, "desktop/runtime/src/cliproxy.cjs")
    const bundledCliproxy = readFileSync(cliproxy)
    writeFileSync(cliproxy, readFileSync("desktop/runtime/src/cliproxy.cjs"))
    assert.throws(
      () => verifyNativeRuntime(app),
      /Cannot find module 'smol-toml'/,
      "Unbundled cliproxy.cjs regression must be detected"
    )
    writeFileSync(cliproxy, bundledCliproxy)
    assert.match(
      readFileSync(
        join(app, "desktop/runtime/licenses/smol-toml-LICENSE"),
        "utf8"
      ),
      /Squirrel Chat/
    )
  } finally {
    rmSync(app, { recursive: true, force: true })
  }
})
