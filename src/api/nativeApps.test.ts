import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  connectNativeApp,
  disconnectNativeApp,
  getNativeAppConnectAttempt,
  nativeAppConnectAccess,
  NativeAppConnectionSchema,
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
  it("requests editing only when the selected provider advertises it", async () => {
    const provider = { id: "native", authModel: "user_oauth", canConnect: true }
    expect(nativeAppConnectAccess(provider)).toEqual({})
    expect(
      nativeAppConnectAccess({ ...provider, supportedAccess: ["read"] })
    ).toEqual({})
    expect(
      nativeAppConnectAccess({
        ...provider,
        supportedAccess: ["read", "read_write"],
      })
    ).toEqual({ access: "read_write" })
    expect(
      nativeAppConnectAccess(
        { ...provider, supportedAccess: ["read", "read_write"] },
        false
      )
    ).toEqual({ access: "read" })
    expect(nativeAppConnectAccess(provider, false)).toEqual({})
    state.response = { authorizationUrl: "https://provider.example/authorize" }
    const user = { uid: "owner" } as import("firebase/auth").User
    await connectNativeApp("owned", "native", {
      user,
      connectionId: "account-a",
      access: "read_write",
    })
    expect(state.fetch.mock.calls[0][2].body).toEqual({
      connectionId: "account-a",
      access: "read_write",
    })
    expect(state.fetch.mock.calls[0][2].user).toBe(user)
    await connectNativeApp("owned", "native")
    expect(state.fetch.mock.calls[1][2].body).toEqual({})
  })
  it("never infers editing permission from an old connected account", () => {
    const old = {
      id: "account",
      provider: "native",
      status: "connected",
      label: "Pilot",
      isDefault: true,
    }
    expect(NativeAppConnectionSchema.parse(old).access).toBeUndefined()
    expect(
      NativeAppConnectionSchema.parse({
        ...old,
        access: "read",
        canEnableEditing: true,
      }).access
    ).toBe("read")
    expect(
      NativeAppConnectionSchema.safeParse({ ...old, access: "admin" }).success
    ).toBe(false)
  })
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

it("reads only the explicit app/provider/attempt with the captured principal and no browser cache", async () => {
  const user = { uid: "owner" } as import("firebase/auth").User
  const signal = new AbortController().signal
  state.response = {
    status: "connected",
    connectionId: "same-existing-account",
  }
  await expect(
    getNativeAppConnectAttempt("owned app", "native/provider", "attempt/a", {
      user,
      signal,
    })
  ).resolves.toEqual(state.response)
  expect(state.fetch.mock.calls[0][0]).toBe(
    "/api/v5/connected-apps/owned%20app/providers/native%2Fprovider/connect-attempts/attempt%2Fa"
  )
  expect(state.fetch.mock.calls[0][2]).toEqual({
    user,
    signal,
    cache: "no-store",
  })
  state.response = { status: "connected" }
  await expect(
    getNativeAppConnectAttempt("owned", "native", "a")
  ).rejects.toThrow()
  state.response = { status: "pretend-connected", connectionId: "x" }
  await expect(
    getNativeAppConnectAttempt("owned", "native", "a")
  ).rejects.toThrow()
})
it("preserves a nonempty completion receipt without exposing extra OAuth fields", async () => {
  const user = { uid: "owner" } as import("firebase/auth").User
  state.response = {
    authorizationUrl: "https://provider.example/authorize",
    attemptId: "opaque-attempt",
    state: "secret",
    token: "secret",
  }
  expect(await connectNativeApp("owned", "native", { user })).toEqual({
    authorizationUrl: "https://provider.example/authorize",
    attemptId: "opaque-attempt",
  })
  expect(state.fetch.mock.calls[0][2].user).toBe(user)
  state.response = {
    authorizationUrl: "https://provider.example/authorize",
    attemptId: "",
  }
  await expect(connectNativeApp("owned", "native")).rejects.toThrow()
})
