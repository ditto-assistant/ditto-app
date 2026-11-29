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

test("the packaged capability host loads without workspace dependencies", async () => {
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
    const relay = join(app, "desktop/runtime/src/omnisynth-relay.cjs")
    const bundled = readFileSync(relay)
    writeFileSync(
      relay,
      readFileSync("desktop/runtime/src/omnisynth-relay.cjs")
    )
    assert.throws(
      () => verifyNativeRuntime(app),
      /Cannot find module 'ws'/,
      "The unbundled regression must be detected"
    )
    writeFileSync(relay, bundled)
  } finally {
    rmSync(app, { recursive: true, force: true })
  }
})
