import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { NativeApp } from "@/api/nativeApps"
import type { SimulatorRoute } from "./router"
let nativeAppRoutes: SimulatorRoute[]
beforeEach(async () => {
  vi.resetModules()
  nativeAppRoutes = (await import("./connectionsNativeApps")).nativeAppRoutes
})
const invoke = (
  pattern: string,
  params: Record<string, string> = {},
  body: Record<string, unknown> = {}
) =>
  nativeAppRoutes
    .find((route) => route.pattern === pattern)!
    .handler({
      params,
      query: new URLSearchParams(),
      body,
      method: "GET",
      path: pattern,
    })
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  window.history.replaceState(null, "", "/")
})
describe("native connection simulator fixture", () => {
  it.each(["write-upgrade", "write-denied"])(
    "keeps the same account/default through %s",
    async (mode) => {
      vi.useFakeTimers()
      window.history.replaceState(null, "", `/?nativeState=${mode}`)
      const get = () =>
        (invoke("/api/v5/connected-apps") as { apps: NativeApp[] }).apps[0]
      expect(get().connections[0]).toMatchObject({
        id: "synthetic-a",
        access: "read",
        status: "connected",
        isDefault: true,
      })
      const attempt = invoke(
        "/api/v5/connected-apps/:app/providers/:provider/connect",
        { app: "teamsnap", provider: "teamsnap-native" },
        { connectionId: "synthetic-a", access: "read_write" }
      ) as { attemptId: string }
      expect(get().connections[0].access).toBe("read")
      await vi.advanceTimersByTimeAsync(800)
      const result = invoke(
        "/api/v5/connected-apps/:app/providers/:provider/connect-attempts/:attempt",
        {
          app: "teamsnap",
          provider: "teamsnap-native",
          attempt: attempt.attemptId,
        }
      )
      expect(result).toEqual(
        mode === "write-denied"
          ? { status: "failed" }
          : { status: "connected", connectionId: "synthetic-a" }
      )
      expect(get().connections).toHaveLength(2)
      expect(get().connections[0]).toMatchObject({
        id: "synthetic-a",
        access: mode === "write-denied" ? "read" : "read_write",
        status: "connected",
        isDefault: true,
      })
      expect(get().connections[1].access).toBe("read")
    }
  )
  it.each(["read", "read_write"])(
    "initial single grant records exactly the requested %s access",
    async (access) => {
      vi.useFakeTimers()
      window.history.replaceState(null, "", "/?nativeState=write-available")
      const get = () =>
        (invoke("/api/v5/connected-apps") as { apps: NativeApp[] }).apps[0]
      expect(get().connections).toHaveLength(0)
      invoke(
        "/api/v5/connected-apps/:app/providers/:provider/connect",
        { app: "teamsnap", provider: "teamsnap-native" },
        { access }
      )
      await vi.advanceTimersByTimeAsync(800)
      expect(get().connections).toHaveLength(1)
      expect(get().connections[0]).toMatchObject({
        access,
        canEnableEditing: access === "read",
      })
    }
  )
  it("keeps repeated connections unique and targets default/delete to one account", async () => {
    vi.useFakeTimers()
    window.history.replaceState(null, "", "/?nativeState=available")
    const connect = "/api/v5/connected-apps/:app/providers/:provider/connect",
      base = "/api/v5/connected-apps/:app/providers/:provider/connections/:id"
    const attemptA = invoke(connect, {
      app: "teamsnap",
      provider: "teamsnap-native",
    }) as { attemptId: string }
    const attemptB = invoke(connect, {
      app: "teamsnap",
      provider: "teamsnap-native",
    }) as { attemptId: string }
    expect(attemptA.attemptId).not.toBe(attemptB.attemptId)
    const receipt = (id: string) =>
      invoke(
        "/api/v5/connected-apps/:app/providers/:provider/connect-attempts/:attempt",
        { app: "teamsnap", provider: "teamsnap-native", attempt: id }
      )
    expect(receipt(attemptA.attemptId)).toEqual({ status: "pending" })
    await vi.advanceTimersByTimeAsync(800)
    const accounts = () =>
      (invoke("/api/v5/connected-apps") as { apps: NativeApp[] }).apps[0]
        .connections
    expect(accounts()).toHaveLength(2)
    expect(new Set(accounts().map((a) => a.id)).size).toBe(2)
    const [first, second] = accounts()
    expect(receipt(attemptA.attemptId)).toEqual({
      status: "connected",
      connectionId: first.id,
    })
    expect(receipt(attemptB.attemptId)).toEqual({
      status: "connected",
      connectionId: second.id,
    })
    invoke(base + "/default", { id: second.id })
    expect(
      accounts()
        .filter((a) => a.isDefault)
        .map((a) => a.id)
    ).toEqual([second.id])
    invoke(base, { id: second.id })
    expect(accounts().map((a) => a.id)).toEqual([first.id])
    expect(receipt(attemptB.attemptId)).toEqual({ status: "failed" })
    await vi.advanceTimersByTimeAsync(600_000)
    expect(receipt(attemptA.attemptId)).toEqual({ status: "expired" })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(receipt(attemptA.attemptId)).toMatchObject({ status: 404 })
  })
})
