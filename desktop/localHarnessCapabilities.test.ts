import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { resolve } from "node:path"

const require = createRequire(import.meta.url)
const {
  LocalHarness,
  LOCAL_HARNESS_RELAY_ACTIONS,
  assertLoopbackUrl,
} = require("./runtime/src/local-harness.cjs")

describe("local harness desktop capability policy", () => {
  it("registers only explicit localHarness IPC verbs in capabilities.ts and capabilitiesPreload.ts", () => {
    const capabilitiesSrc = readFileSync(
      resolve(process.cwd(), "desktop/capabilities.ts"),
      "utf8"
    )
    const preloadSrc = readFileSync(
      resolve(process.cwd(), "desktop/capabilitiesPreload.ts"),
      "utf8"
    )
    for (const verb of [
      "localHarness.status",
      "localHarness.set-enabled",
      "localHarness.search",
      "localHarness.run",
      "localHarness.link",
      "localHarness.unlink",
    ]) {
      expect(capabilitiesSrc).toContain(`"${verb}"`)
      expect(preloadSrc).toContain(`"${verb}"`)
    }
  })

  it("enforces loopback-only endpoints and allowlisted relay actions", async () => {
    expect(LOCAL_HARNESS_RELAY_ACTIONS).toEqual([
      "local_harness_status",
      "local_memory_search",
      "local_model_run",
    ])
    expect(assertLoopbackUrl("http://127.0.0.1:11434")).toBe(
      "http://127.0.0.1:11434"
    )
    expect(() => assertLoopbackUrl("https://api.openai.com/v1")).toThrow(
      /loopback/i
    )
    expect(() =>
      assertLoopbackUrl("http://169.254.169.254/latest/meta-data")
    ).toThrow(/loopback/i)

    const adapter = new LocalHarness({
      dbPath: "/tmp/nonexistent-ditto-vitest.sqlite",
      bindingPath: "/tmp/nonexistent-ditto-vitest.node",
      fetchImpl: async () => {
        throw new Error("offline")
      },
    })
    await expect(
      adapter.dispatchRelayAction(
        "local_model_run",
        { prompt: "hi" },
        {
          allowModelRun: false,
        }
      )
    ).rejects.toThrow(/not enabled/i)
    await expect(
      adapter.dispatchRelayAction("arbitrary_exec", {})
    ).rejects.toThrow(/Unsupported/i)
  })
})
