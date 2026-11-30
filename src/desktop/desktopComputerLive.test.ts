import { describe, expect, it } from "vitest"
import type {
  DesktopComputerLiveEvent,
  DittoDesktopComputerLiveAPI,
} from "@/types/desktop"
import { answerDesktopLiveTokens } from "./desktopLive"
import {
  desktopLiveActive,
  followComputerEnabled,
  followLiveActive,
  toggleDesktopLive,
} from "./liveLauncherState"

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function fakeBridge(overrides: Partial<DittoDesktopComputerLiveAPI> = {}) {
  let listener: ((event: DesktopComputerLiveEvent) => void) | null = null
  const replies: [string, unknown][] = []
  let stops = 0
  const bridge = {
    onEvent: (fn: (event: DesktopComputerLiveEvent) => void) => {
      listener = fn
      return () => {
        listener = null
      }
    },
    liveTokenReply: async (id: string, reply: unknown) => {
      replies.push([id, reply])
      return { ok: true as const, value: true }
    },
    liveStop: async () => {
      stops++
      return { ok: true as const, value: true }
    },
    liveStatus: async () => ({ ok: true as const, value: { active: false } }),
    liveToggle: async () => ({ ok: true as const, value: true }),
    ...overrides,
  } as unknown as DittoDesktopComputerLiveAPI
  return {
    bridge,
    replies,
    stops: () => stops,
    push: (event: DesktopComputerLiveEvent) => listener?.(event),
    listening: () => listener !== null,
  }
}

// Ported from ditto-desktop tests/live-aura.node-test.cjs@d30f753.
describe("desktop Live tokens", () => {
  it("answers token requests when signed in and refuses when signed out", async () => {
    const fake = fakeBridge()
    const stop = answerDesktopLiveTokens(null, fake.bridge)
    fake.push({ type: "live-token-request", id: "a" })
    stop()
    expect(fake.listening()).toBe(false)
    answerDesktopLiveTokens(
      { getIdToken: async () => "fixture-token" },
      fake.bridge
    )
    fake.push({ type: "live-token-request", id: "b" })
    // Other events are not token requests.
    fake.push({ type: "live-active", active: true })
    await settle()
    expect(fake.replies).toEqual([
      ["a", { error: "Sign in to Ditto Desktop before starting Live." }],
      ["b", { token: "fixture-token" }],
    ])
    expect(fake.stops()).toBe(1)
  })

  it("reports a failed token refresh without the error text", async () => {
    const fake = fakeBridge()
    answerDesktopLiveTokens(
      { getIdToken: () => Promise.reject(new Error("secret detail")) },
      fake.bridge
    )
    fake.push({ type: "live-token-request", id: "c" })
    await settle()
    expect(fake.replies).toEqual([
      ["c", { error: "Ditto could not refresh your sign-in." }],
    ])
  })

  it("does nothing outside Ditto Desktop", () => {
    expect(answerDesktopLiveTokens(null, undefined)).toBeTypeOf("function")
  })
})

// Ported from ditto-desktop tests/live-launcher.node-test.cjs@d30f753.
describe("desktop Live launcher state", () => {
  it("follows main's live state from every entry point", async () => {
    let resolveStatus: (value: unknown) => void = () => {}
    const fake = fakeBridge({
      liveStatus: () =>
        new Promise((resolve) => {
          resolveStatus = resolve as (value: unknown) => void
        }) as ReturnType<DittoDesktopComputerLiveAPI["liveStatus"]>,
    })
    const seen: boolean[] = []
    const stop = followLiveActive(fake.bridge, (active) => seen.push(active))
    // Started from Cmd+Shift+L before the initial status returned.
    fake.push({ type: "live-active", active: true })
    resolveStatus({ ok: true, value: { active: false } })
    await settle()
    expect(seen).toEqual([true])
    fake.push({ type: "live-active", active: false })
    expect(seen).toEqual([true, false])
    stop()
    expect(fake.listening()).toBe(false)

    const quiet: boolean[] = []
    followLiveActive(
      fakeBridge({
        liveStatus: async () => ({ ok: true, value: { active: true } }),
      }).bridge,
      (active) => quiet.push(active)
    )
    await settle()
    expect(quiet).toEqual([true])
  })

  it("treats a refused toggle as not running", async () => {
    expect(
      await toggleDesktopLive(
        fakeBridge({
          liveToggle: async () => ({ ok: false, code: "unavailable" }),
        }).bridge
      )
    ).toBe(false)
    expect(desktopLiveActive()).toBe(false)
    expect(await toggleDesktopLive(fakeBridge().bridge)).toBe(true)
    expect(desktopLiveActive()).toBe(true)
    expect(await toggleDesktopLive(undefined)).toBe(false)
  })

  it("follows main's computer-enabled consent transitions without late status clobbering", async () => {
    let resolveStatus: (value: unknown) => void = () => {}
    const fake = fakeBridge({
      status: () =>
        new Promise((resolve) => {
          resolveStatus = resolve as (value: unknown) => void
        }) as ReturnType<DittoDesktopComputerLiveAPI["status"]>,
    })
    const seen: boolean[] = []
    const stop = followComputerEnabled(fake.bridge, (enabled) =>
      seen.push(enabled)
    )
    fake.push({ type: "computer-enabled", enabled: true })
    resolveStatus({
      ok: true,
      value: {
        available: true,
        computer: {
          enabled: false,
          running: false,
          accessibility: false,
          screenRecording: false,
        },
        live: { active: false },
      },
    })
    await settle()
    expect(seen).toEqual([true])
    fake.push({ type: "computer-enabled", enabled: false })
    expect(seen).toEqual([true, false])
    stop()
    expect(fake.listening()).toBe(false)
  })
})
