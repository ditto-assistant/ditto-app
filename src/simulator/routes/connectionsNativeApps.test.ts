import { afterEach, describe, expect, it, vi } from "vitest"
import type { NativeApp } from "@/api/nativeApps"
import { nativeAppRoutes } from "./connectionsNativeApps"
const invoke = (pattern: string, params: Record<string, string> = {}) =>
  nativeAppRoutes
    .find((route) => route.pattern === pattern)!
    .handler({
      params,
      query: new URLSearchParams(),
      body: {},
      method: "GET",
      path: pattern,
    })
afterEach(() => {
  vi.useRealTimers()
  window.history.replaceState(null, "", "/")
})
describe("native connection simulator fixture", () => {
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
