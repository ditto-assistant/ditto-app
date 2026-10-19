import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  connectNativeApp,
  disconnectNativeApp,
  setNativeAppDefault,
} from "./nativeApps"
const state = vi.hoisted(() => ({ response: {} as unknown, fetch: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: state.fetch }))
vi.mock("@/lib/apiBase", () => ({
  getAPIBaseURL: () => "https://api.example.com",
}))
beforeEach(() => {
  state.fetch.mockReset()
  state.fetch.mockImplementation(async (_url, schema) =>
    schema.parse(state.response)
  )
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})
describe("native app connection API", () => {
  it("keeps OAuth browser binding in the cookie flow and rejects active content redirects", async () => {
    state.response = { authorizationUrl: "https://provider.example/authorize" }
    await connectNativeApp("owned app", "native/provider")
    expect(state.fetch.mock.calls[0][0]).toBe(
      "/api/v5/connected-apps/owned%20app/providers/native%2Fprovider/connect"
    )
    expect(state.fetch.mock.calls[0][2].credentials).toBe("include")
    state.response = { authorizationUrl: "javascript:alert(1)" }
    await expect(connectNativeApp("owned", "native")).rejects.toThrow()
  })
  it("accepts successful local disconnect with remaining provider revocation warning", async () => {
    const connection = {
      id: "account/a",
      provider: "native",
      status: "connected" as const,
      label: "Pilot",
      isDefault: true,
    }
    state.response = {
      disconnected: true,
      warning: "Disconnected locally. Revoke at provider.",
      manageUrl: "https://provider.example/apps",
    }
    expect(await disconnectNativeApp("owned", connection)).toEqual(
      state.response
    )
    expect(state.fetch.mock.calls[0][0]).toBe(
      "/api/v5/connected-apps/owned/providers/native/connections/account%2Fa"
    )
    expect(state.fetch.mock.calls[0][2].method).toBe("DELETE")
    state.response = { warning: "failed" }
    await expect(disconnectNativeApp("owned", connection)).rejects.toThrow()
  })
  it("selects the explicit provider account instead of a global app identity", async () => {
    state.response = { success: true }
    await setNativeAppDefault("owned", {
      id: "second",
      provider: "native",
      label: "Second",
      status: "connected",
      isDefault: false,
    })
    expect(state.fetch.mock.calls[0][0]).toBe(
      "/api/v5/connected-apps/owned/providers/native/connections/second/default"
    )
    expect(state.fetch.mock.calls[0][2].method).toBe("PUT")
  })
  it("allows a same-origin LAN HTTP redirect only in an explicit simulator build", async () => {
    vi.stubGlobal("window", { location: new URL("http://192.168.1.5:5173") })
    state.response = {
      authorizationUrl: "http://192.168.1.5:5173/settings/apps",
    }
    vi.stubEnv("VITE_SIMULATOR", "")
    await expect(connectNativeApp("owned", "native")).rejects.toThrow()
    vi.stubEnv("VITE_SIMULATOR", "false")
    await expect(connectNativeApp("owned", "native")).rejects.toThrow()
    vi.stubEnv("VITE_SIMULATOR", "true")
    await expect(connectNativeApp("owned", "native")).resolves.toEqual(
      state.response
    )
    state.response = {
      authorizationUrl: "http://192.168.1.6:5173/settings/apps",
    }
    await expect(connectNativeApp("owned", "native")).rejects.toThrow()
  })
})
