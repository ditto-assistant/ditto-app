import { beforeEach, describe, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"

vi.mock("@capacitor/core", () => ({
  registerPlugin: vi.fn(() => ({ read: vi.fn() })),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPI: vi.fn() }))
vi.mock("@/lib/analytics", () => ({ isAnalyticsSuppressed: () => false }))
vi.mock("@/lib/platform", () => ({ isNativeAndroidPlatform: () => false }))

import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import {
  defaultPlayReferrerDeps,
  PLAY_REFERRER_DONE_KEY,
  type PlayReferrerDeps,
  reportPlayInstallReferrer,
  resetPlayInstallReferrerForTest,
} from "./playInstallReferrer"

const NOW = Date.parse("2026-12-16T18:00:00Z")
const match = { status: "match" as const, utmCampaign: "dec26-x-brief-01" }

function user(createdAgoMs = 60_000): User {
  return {
    uid: "u1",
    metadata: { creationTime: new Date(NOW - createdAgoMs).toUTCString() },
  } as unknown as User
}

function deps(over: Partial<PlayReferrerDeps> = {}) {
  const store = new Map<string, string>()
  const d: PlayReferrerDeps = {
    isAndroid: () => true,
    suppressed: () => false,
    read: vi.fn(async () => match),
    ask: vi.fn(async () => true),
    currentUid: () => "u1",
    post: vi.fn(async () => ({ ok: true, definitive: true })),
    storage: () => ({
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
    }),
    now: () => NOW,
    wait: vi.fn(async () => {}),
    ...over,
  }
  return { d, store }
}

describe("reportPlayInstallReferrer", () => {
  beforeEach(() => resetPlayInstallReferrerForTest())

  it("asks first, then sends only the campaign label once", async () => {
    const { d, store } = deps()
    expect(await reportPlayInstallReferrer(user(), d)).toBe("sent")
    expect(d.ask).toHaveBeenCalledTimes(1)
    expect(d.post).toHaveBeenCalledWith(
      { utmCampaign: "dec26-x-brief-01", consent: true },
      expect.anything()
    )
    expect(store.get(PLAY_REFERRER_DONE_KEY)).toBe("1")
    resetPlayInstallReferrerForTest()
    expect(await reportPlayInstallReferrer(user(), d)).toBe("done")
    expect(d.read).toHaveBeenCalledTimes(1)
  })

  it("reports a definitive rejection as rejected, not sent, and never retries it", async () => {
    const { d, store } = deps({
      post: vi.fn(async () => ({ ok: false, definitive: true })),
    })
    expect(await reportPlayInstallReferrer(user(), d)).toBe("rejected")
    expect(d.post).toHaveBeenCalledTimes(1)
    expect(d.wait).not.toHaveBeenCalled()
    expect(store.get(PLAY_REFERRER_DONE_KEY)).toBe("1")
  })

  it("sends nothing when the person says no, and never asks again", async () => {
    const { d, store } = deps({ ask: vi.fn(async () => false) })
    expect(await reportPlayInstallReferrer(user(), d)).toBe("declined")
    expect(d.post).not.toHaveBeenCalled()
    expect(store.get(PLAY_REFERRER_DONE_KEY)).toBe("1")
  })

  it("does nothing outside the flight horizon and survives blocked storage", async () => {
    const before = deps({ now: () => Date.parse("2026-12-16T16:03:59Z") })
    expect(await reportPlayInstallReferrer(user(), before.d)).toBe("skipped")
    const after = deps({ now: () => Date.parse("2026-12-21T16:04:00Z") })
    expect(await reportPlayInstallReferrer(user(), after.d)).toBe("skipped")
    expect(before.d.read).not.toHaveBeenCalled()
    expect(after.d.read).not.toHaveBeenCalled()
    const blocked = deps({
      storage: () => {
        throw new Error("SecurityError")
      },
    })
    expect(await reportPlayInstallReferrer(user(), blocked.d)).toBe(
      "retry_later"
    )
    expect(blocked.d.read).not.toHaveBeenCalled()
  })

  it("does nothing off Android or when analytics is suppressed", async () => {
    const web = deps({ isAndroid: () => false })
    expect(await reportPlayInstallReferrer(user(), web.d)).toBe("skipped")
    const optedOut = deps({ suppressed: () => true })
    expect(await reportPlayInstallReferrer(user(), optedOut.d)).toBe("skipped")
    expect(web.d.read).not.toHaveBeenCalled()
    expect(optedOut.d.read).not.toHaveBeenCalled()
    expect(optedOut.d.ask).not.toHaveBeenCalled()
  })

  it("re-checks consent and the account after reading and after asking", async () => {
    let calls = 0
    const optOut = deps({ suppressed: () => calls++ > 1 })
    expect(await reportPlayInstallReferrer(user(), optOut.d)).toBe("skipped")
    expect(optOut.d.ask).toHaveBeenCalledTimes(1)
    expect(optOut.d.post).not.toHaveBeenCalled()

    resetPlayInstallReferrerForTest()
    let uid = "u1"
    const switched = deps({
      currentUid: () => uid,
      ask: vi.fn(async () => {
        uid = "u2"
        return true
      }),
    })
    expect(await reportPlayInstallReferrer(user(), switched.d)).toBe("skipped")
    expect(switched.d.post).not.toHaveBeenCalled()
    // The answer was given: it is never asked again on this install.
    expect(switched.store.get(PLAY_REFERRER_DONE_KEY)).toBe("1")
  })

  it("re-checks the horizon and account age after the read and after the answer", async () => {
    // The read takes long enough for the account to pass 24 hours.
    let now = NOW
    const aged = deps({
      now: () => now,
      read: vi.fn(async () => {
        now = NOW + 24 * 3600_000
        return match
      }),
    })
    expect(await reportPlayInstallReferrer(user(), aged.d)).toBe("skipped")
    expect(aged.d.ask).not.toHaveBeenCalled()

    // The flight horizon closes while the dialog is open.
    resetPlayInstallReferrerForTest()
    let later = NOW
    const closed = deps({
      now: () => later,
      ask: vi.fn(async () => {
        later = Date.parse("2026-12-21T16:04:00Z")
        return true
      }),
    })
    expect(await reportPlayInstallReferrer(user(), closed.d)).toBe("skipped")
    expect(closed.d.post).not.toHaveBeenCalled()
  })

  it("ignores an account created in the future beyond clock skew", async () => {
    const { d, store } = deps()
    expect(await reportPlayInstallReferrer(user(-6 * 60_000), d)).toBe(
      "skipped"
    )
    expect(d.read).not.toHaveBeenCalled()
    expect(store.has(PLAY_REFERRER_DONE_KEY)).toBe(false)
    resetPlayInstallReferrerForTest()
    expect(await reportPlayInstallReferrer(user(-4 * 60_000), d)).toBe("sent")
  })

  it("never reads the referrer for an existing account", async () => {
    const { d, store } = deps()
    expect(await reportPlayInstallReferrer(user(25 * 3600_000), d)).toBe("done")
    expect(d.read).not.toHaveBeenCalled()
    expect(d.ask).not.toHaveBeenCalled()
    expect(store.get(PLAY_REFERRER_DONE_KEY)).toBe("1")
  })

  it("stops for a non-qualifying referrer without asking and retries an unavailable one later", async () => {
    const none = deps({
      read: vi.fn(async () => ({ status: "none" as const })),
    })
    expect(await reportPlayInstallReferrer(user(), none.d)).toBe("none")
    expect(none.d.ask).not.toHaveBeenCalled()
    expect(none.store.get(PLAY_REFERRER_DONE_KEY)).toBe("1")

    resetPlayInstallReferrerForTest()
    const down = deps({
      read: vi.fn(async () => ({ status: "unavailable" as const })),
    })
    expect(await reportPlayInstallReferrer(user(), down.d)).toBe("retry_later")
    expect(down.store.has(PLAY_REFERRER_DONE_KEY)).toBe(false)
    // At most one attempt per launch.
    expect(await reportPlayInstallReferrer(user(), down.d)).toBe("skipped")
    expect(down.d.read).toHaveBeenCalledTimes(1)
  })

  it("retries a transient send a bounded number of times in the same launch and never asks again", async () => {
    const flaky = deps({
      post: vi.fn(async () => ({ ok: false, definitive: false })),
    })
    expect(await reportPlayInstallReferrer(user(), flaky.d)).toBe("send_failed")
    expect(flaky.d.post).toHaveBeenCalledTimes(3)
    expect(flaky.d.wait).toHaveBeenCalledTimes(2)
    expect(flaky.d.ask).toHaveBeenCalledTimes(1)
    // Saved before sending: a later launch neither asks nor sends.
    expect(flaky.store.get(PLAY_REFERRER_DONE_KEY)).toBe("1")
    resetPlayInstallReferrerForTest()
    expect(await reportPlayInstallReferrer(user(), flaky.d)).toBe("done")
    expect(flaky.d.ask).toHaveBeenCalledTimes(1)
    expect(JSON.stringify([...flaky.store])).not.toContain("dec26")
    expect(JSON.stringify([...flaky.store])).not.toContain("u1")

    // A second try succeeds; eligibility is re-checked before each try.
    resetPlayInstallReferrerForTest()
    const once = vi
      .fn<PlayReferrerDeps["post"]>()
      .mockResolvedValueOnce({ ok: false, definitive: false })
      .mockResolvedValue({ ok: true, definitive: true })
    const recovers = deps({ post: once })
    expect(await reportPlayInstallReferrer(user(), recovers.d)).toBe("sent")
    expect(once).toHaveBeenCalledTimes(2)

    resetPlayInstallReferrerForTest()
    let optedOut = false
    const stops = deps({
      suppressed: () => optedOut,
      post: vi.fn(async () => ({ ok: false, definitive: false })),
      wait: vi.fn(async () => {
        optedOut = true
      }),
    })
    expect(await reportPlayInstallReferrer(user(), stops.d)).toBe("skipped")
    expect(stops.d.post).toHaveBeenCalledTimes(1)

    resetPlayInstallReferrerForTest()
    const broken = deps({
      read: vi.fn(async () => {
        throw new Error("binder died")
      }),
    })
    expect(await reportPlayInstallReferrer(user(), broken.d)).toBe(
      "retry_later"
    )
  })

  it("gives a rejected request the same bounded, rechecked retries", async () => {
    const failing = deps({
      post: vi.fn(async () => {
        throw new Error("network down")
      }),
    })
    expect(await reportPlayInstallReferrer(user(), failing.d)).toBe(
      "send_failed"
    )
    expect(failing.d.post).toHaveBeenCalledTimes(3)
    expect(failing.d.wait).toHaveBeenCalledTimes(2)

    resetPlayInstallReferrerForTest()
    const once = vi
      .fn<PlayReferrerDeps["post"]>()
      .mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValue({ ok: true, definitive: true })
    expect(
      await reportPlayInstallReferrer(user(), deps({ post: once }).d)
    ).toBe("sent")

    // Opting out between tries stops the retries, even after a rejection.
    resetPlayInstallReferrerForTest()
    let optedOut = false
    const stops = deps({
      suppressed: () => optedOut,
      post: vi.fn(async () => {
        throw new Error("network down")
      }),
      wait: vi.fn(async () => {
        optedOut = true
      }),
    })
    expect(await reportPlayInstallReferrer(user(), stops.d)).toBe("skipped")
    expect(stops.d.post).toHaveBeenCalledTimes(1)
  })

  it("maps a thrown request in the default sender to a transient failure", async () => {
    vi.mocked(fetchDittoAPI).mockRejectedValueOnce(new Error("offline"))
    await expect(
      defaultPlayReferrerDeps.post(
        { utmCampaign: "dec26-x-brief-01", consent: true },
        user()
      )
    ).resolves.toEqual({ ok: false, definitive: false })
  })

  it("never asks when it cannot remember having asked", async () => {
    const store = new Map<string, string>()
    const full = deps({
      storage: () => ({
        getItem: (k) => store.get(k) ?? null,
        setItem: () => {
          throw new Error("QuotaExceededError")
        },
      }),
    })
    expect(await reportPlayInstallReferrer(user(), full.d)).toBe("retry_later")
    expect(full.d.read).toHaveBeenCalledTimes(1)
    expect(full.d.ask).not.toHaveBeenCalled()
    expect(full.d.post).not.toHaveBeenCalled()
  })

  it("marks the install asked before the question, so a failed dialog is not repeated", async () => {
    const { d, store } = deps({
      ask: vi.fn(async () => {
        expect(store.get(PLAY_REFERRER_DONE_KEY)).toBe("1")
        throw new Error("dialog failed")
      }),
    })
    expect(await reportPlayInstallReferrer(user(), d)).toBe("retry_later")
    expect(d.post).not.toHaveBeenCalled()
    resetPlayInstallReferrerForTest()
    expect(await reportPlayInstallReferrer(user(), d)).toBe("done")
    expect(d.ask).toHaveBeenCalledTimes(1)
  })
})
