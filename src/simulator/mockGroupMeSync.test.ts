import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { ConnectOutcomeSchema } from "@/api/connectors"
import { FeaturesResponseSchema } from "@/api/features"

let simulator: typeof import("./mockFetchDittoAPI")
const originalURL = window.location.href
const network = vi.fn(() => {
  throw new Error("Synthetic GroupMe requests must not reach the network")
})
beforeAll(async () => {
  window.history.replaceState({}, "", "/?groupmeQA=1")
  vi.stubGlobal("fetch", network)
  simulator = await import("./mockFetchDittoAPI")
})
afterAll(() => {
  window.history.replaceState({}, "", originalURL)
  expect(network).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

describe("GroupMe shared-account simulator contract", () => {
  it("connects an owned account directly, matching ConnectForUser", async () => {
    const result = await simulator.fetchDittoAPI(
      "/api/v5/users/synthetic-owner/connectors/groupme/connect",
      ConnectOutcomeSchema,
      {
        method: "POST",
        body: { nativeConnectionID: "groupme-native-synthetic" },
      }
    )
    expect(result.err).toBeUndefined()
    expect(result.ok?.connection?.provider).toBe("groupme")
    expect(result.ok?.challenge).toBeUndefined()
  })

  it("still rejects another account reference", async () => {
    const result = await simulator.fetchDittoAPI(
      "/api/v5/users/synthetic-owner/connectors/groupme/connect",
      ConnectOutcomeSchema,
      { method: "POST", body: { nativeConnectionID: "another-account" } }
    )
    expect(result.err).toBeDefined()
    expect(result.ok).toBeUndefined()
  })

  it("provides the account chooser only when the account is unspecified", async () => {
    const result = await simulator.fetchDittoAPI(
      "/api/v5/users/synthetic-owner/connectors/groupme/connect",
      ConnectOutcomeSchema,
      { method: "POST", body: {} }
    )
    expect(result.ok?.challenge?.options?.[0]?.id).toBe(
      "groupme-native-synthetic"
    )
  })

  it("can pause history sync independently of the personal-account flag", async () => {
    const enabled = await simulator.fetchDittoAPI(
      "/api/v5/features",
      FeaturesResponseSchema
    )
    expect(enabled.ok?.features.groupme_history_sync).toBe(true)
    window.history.replaceState({}, "", "/?groupmeQA=1&groupmeSyncPaused=1")
    const paused = await simulator.fetchDittoAPI(
      "/api/v5/features",
      FeaturesResponseSchema
    )
    expect(paused.ok?.features.groupme_history_sync).toBe(false)
    expect(paused.ok?.features.groupme_integration).toBe(true)
  })
})
