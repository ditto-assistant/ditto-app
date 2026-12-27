import { generateKeyPairSync, sign } from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import { publicKeyOf, signPauseFile } from "../scripts/desktop-feature-pause"
import {
  createFeaturePauses,
  FEATURE_PAUSE_PUBLIC_KEY,
  isOlder,
  SIGNATURE_CONTEXT,
} from "./featurePause"

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.parse("2027-01-10T12:00:00.000Z")
const newKey = () =>
  generateKeyPairSync("ed25519")
    .privateKey.export({ format: "der", type: "pkcs8" })
    .toString("base64")
const privateKey = newKey()
const publicKey = publicKeyOf(privateKey)
const feature = "local-chat-cloud-engines"

const pause = (over: Partial<Parameters<typeof signPauseFile>[0]> = {}) =>
  signPauseFile({
    privateKey,
    publicKey,
    feature,
    minVersion: "3.500.0",
    days: 14,
    now: NOW,
    ...over,
  })
const withdraw = (now: number) =>
  signPauseFile({ privateKey, publicKey, days: 30, now })
/** Signs anything, as someone holding the key could. */
const signRaw = (value: unknown, context = SIGNATURE_CONTEXT) => {
  const payload = JSON.stringify(value)
  return JSON.stringify({
    payload,
    signature: sign(null, Buffer.from(context + payload), {
      key: Buffer.from(privateKey, "base64"),
      format: "der",
      type: "pkcs8",
    }).toString("base64"),
  })
}
const raw = (over: Record<string, unknown> = {}) => ({
  version: 1,
  issuedAt: new Date(NOW).toISOString(),
  expiresAt: new Date(NOW + DAY).toISOString(),
  pauses: [{ feature, platform: "darwin-arm64", minVersion: "3.500.0" }],
  ...over,
})

function setup(over: Record<string, unknown> = {}) {
  const world = {
    file: null as string | null,
    latest: "3.500.0" as string | null,
    saved: null as string | null,
    now: NOW,
    online: true,
    ...over,
  }
  const fetchFile = vi.fn(async () => {
    if (!world.online) throw new Error("offline")
    return world.file
  })
  const start = (options: Record<string, unknown> = {}) =>
    createFeaturePauses({
      publicKey,
      platform: "darwin-arm64",
      currentVersion: "3.490.0",
      fetchFile,
      latestVersion: async () => {
        if (!world.online) throw new Error("offline")
        return world.latest
      },
      readSaved: () => world.saved,
      writeSaved: (text) => {
        world.saved = text
      },
      logError: () => {},
      now: () => world.now,
      ...options,
    })
  return { world, start, fetchFile }
}

describe("feature pause", () => {
  it("ships switched off and then requests nothing", async () => {
    expect(FEATURE_PAUSE_PUBLIC_KEY).toBe("")
    const { world, start, fetchFile } = setup({ file: pause() })
    world.saved = pause()
    const pauses = start({ publicKey: FEATURE_PAUSE_PUBLIC_KEY })
    await pauses.check()
    expect(fetchFile).not.toHaveBeenCalled()
    expect(pauses.paused()).toEqual([])
  })

  it("pauses only the named feature, in older versions", async () => {
    const { start } = setup({ file: pause() })
    const old = start()
    await old.check()
    expect(old.paused()).toEqual([feature])
    for (const currentVersion of ["3.500.0", "3.500.1", "4.0.0"]) {
      const updated = start({ currentVersion })
      await updated.check()
      expect(updated.paused()).toEqual([])
    }
  })

  it("does nothing on Windows", async () => {
    const { start, fetchFile } = setup({ file: pause() })
    const pauses = start({ platform: "win32-x64" })
    await pauses.check()
    expect(pauses.paused()).toEqual([])
    expect(fetchFile).not.toHaveBeenCalled()
  })

  it("ignores features and platforms it does not know", async () => {
    for (const change of [
      { feature: "app" },
      { feature: "*" },
      { platform: "*" },
    ]) {
      const { start } = setup({
        file: signRaw(raw({ pauses: [{ ...raw().pauses[0], ...change }] })),
      })
      const pauses = start()
      await pauses.check()
      expect(pauses.paused()).toEqual([])
    }
  })

  it("refuses a wrong, missing or misplaced signature", async () => {
    const good = JSON.parse(pause())
    const other = newKey()
    for (const file of [
      pause({ privateKey: other, publicKey: publicKeyOf(other) }),
      JSON.stringify({ ...good, signature: "" }),
      JSON.stringify({ payload: good.payload }),
      JSON.stringify({
        ...good,
        payload: good.payload.replace("3.500.0", "3.499.0"),
      }),
      signRaw(raw(), ""),
      signRaw(raw(), "another purpose\n"),
      `${pause()}${" ".repeat(20_000)}`,
      "<html>",
      "",
      "null",
      "[]",
    ]) {
      const { world, start } = setup({ file })
      const pauses = start()
      await pauses.check()
      expect(pauses.paused()).toEqual([])
      expect(world.saved).toBeNull()
    }
  })

  it("refuses signed files that break the rules", async () => {
    for (const over of [
      { version: 2 },
      { expiresAt: undefined },
      { expiresAt: new Date(NOW + 31 * DAY).toISOString() },
      { expiresAt: new Date(NOW).toISOString() },
      { expiresAt: "never" },
      { issuedAt: "2027-01-10" },
      { pauses: "all" },
      { pauses: Array(9).fill(raw().pauses[0]) },
      { pauses: [{ ...raw().pauses[0], minVersion: "99" }] },
      { pauses: [null] },
    ]) {
      const { start } = setup({ file: signRaw(raw(over)) })
      const pauses = start()
      await pauses.check()
      expect(pauses.paused()).toEqual([])
    }
  })

  it("ends by itself, also offline and without a restart", async () => {
    const { world, start } = setup({ file: pause({ days: 2 }) })
    const pauses = start()
    await pauses.check()
    world.online = false
    world.now = NOW + 2 * DAY - 1
    expect(pauses.paused()).toEqual([feature])
    world.now = NOW + 2 * DAY
    expect(pauses.paused()).toEqual([])
    expect(start().paused()).toEqual([])
  })

  it("ignores a file from the future", async () => {
    const { start } = setup({ file: pause({ now: NOW + DAY }) })
    const pauses = start()
    await pauses.check()
    expect(pauses.paused()).toEqual([])
  })

  it("still applies offline after a restart", async () => {
    const { world, start } = setup({ file: pause() })
    await start().check()
    world.online = false
    const pauses = start()
    await pauses.check()
    expect(pauses.paused()).toEqual([feature])
  })

  it("does not trust an edited saved copy", () => {
    const { start } = setup({
      saved: pause().replace("3.500.0", "9.0.0"),
    })
    expect(start().paused()).toEqual([])
  })

  it("does not bring a withdrawn pause back from a replayed file", async () => {
    const { world, start } = setup({ file: pause() })
    const pauses = start()
    await pauses.check()
    world.now = NOW + DAY
    world.file = withdraw(world.now)
    await pauses.check()
    expect(pauses.paused()).toEqual([])
    world.file = pause()
    await pauses.check()
    expect(pauses.paused()).toEqual([])
    const restarted = start()
    await restarted.check()
    expect(restarted.paused()).toEqual([])
  })

  it("does not let a replayed withdrawal end a newer pause", async () => {
    const { world, start } = setup({ file: pause() })
    const pauses = start()
    await pauses.check()
    world.file = withdraw(NOW - DAY)
    await pauses.check()
    expect(pauses.paused()).toEqual([feature])
  })

  it("keeps a pause when the file disappears", async () => {
    const { world, start } = setup({ file: pause() })
    const pauses = start()
    await pauses.check()
    world.file = null
    await pauses.check()
    expect(pauses.paused()).toEqual([feature])
  })

  it("never asks for a version that cannot be downloaded", async () => {
    for (const latest of ["3.499.0", null]) {
      const { world, start } = setup({ file: pause(), latest })
      const pauses = start()
      await pauses.check()
      expect(pauses.paused()).toEqual([])
      // Not kept, so it cannot start applying offline.
      expect(world.saved).toBeNull()
      world.latest = "3.500.0"
      await pauses.check()
      expect(pauses.paused()).toEqual([feature])
      // The release was taken down again.
      world.latest = latest
      await pauses.check()
      expect(pauses.paused()).toEqual([])
    }
  })

  it("stays quiet when the version check or saving fails", async () => {
    const { start } = setup({ file: pause() })
    const noLatest = start({
      latestVersion: async () => {
        throw new Error("limit")
      },
    })
    await noLatest.check()
    expect(noLatest.paused()).toEqual([])
    const unreadable = start({
      readSaved: () => {
        throw new Error("disk")
      },
    })
    expect(unreadable.paused()).toEqual([])
  })

  it("compares versions as numbers", () => {
    expect(isOlder("3.99.0", "3.100.0")).toBe(true)
    expect(isOlder("3.100.0", "3.99.9")).toBe(false)
    expect(isOlder("3.1.0", "3.1.0")).toBe(false)
    expect(isOlder("bad", "3.1.0")).toBe(false)
  })

  it("ends a pause even if the release lookup fails or the clock is slow", async () => {
    for (const change of [{ latest: "fail" }, { now: NOW - 5 * DAY }]) {
      const { world, start } = setup({ file: pause() })
      await start().check()
      const pauses = start({
        latestVersion: async () => {
          throw new Error("limit")
        },
        now: () => change.now ?? NOW,
      })
      world.file = withdraw(NOW + 1000)
      await pauses.check()
      expect(pauses.paused()).toEqual([])
      expect(start().paused()).toEqual([])
    }
  })

  it("does not let a withdrawal dated far ahead block later pauses", async () => {
    const far = withdraw(NOW + 3650 * DAY)
    for (const first of [null, pause()]) {
      const { world, start } = setup({ file: first })
      const pauses = start()
      await pauses.check()
      world.file = far
      await pauses.check()
      expect(pauses.paused()).toEqual(first ? [feature] : [])
      world.file = pause({ now: NOW + 1000 })
      await pauses.check()
      expect(pauses.paused()).toEqual([feature])
    }
  })

  it("refuses a payload too long to save", async () => {
    const { world, start } = setup({
      file: signRaw(raw({ note: "x".repeat(5000) })),
    })
    const pauses = start()
    await pauses.check()
    expect(pauses.paused()).toEqual([])
    expect(world.saved).toBeNull()
  })

  it("lets overlapping checks share one, so an older file cannot win", async () => {
    const { world, start, fetchFile } = setup({ file: pause() })
    let release = () => {}
    const slow = new Promise<void>((resolve) => {
      release = resolve
    })
    const pauses = start({
      latestVersion: async () => {
        await slow
        return "3.500.0"
      },
    })
    const first = pauses.check()
    world.file = withdraw(NOW + 1000)
    const second = pauses.check()
    release()
    await Promise.all([first, second])
    expect(fetchFile).toHaveBeenCalledTimes(1)
    await pauses.check()
    expect(pauses.paused()).toEqual([])
    expect(start().paused()).toEqual([])
  })

  it("remembers offline that the update was taken down", async () => {
    const { world, start } = setup({ file: pause() })
    const pauses = start()
    await pauses.check()
    world.latest = null
    await pauses.check()
    world.online = false
    expect(start().paused()).toEqual([])
    world.online = true
    world.latest = "3.500.0"
    const back = start()
    await back.check()
    expect(back.paused()).toEqual([feature])
  })

  it("does not take a wrong clock for a missing update", async () => {
    const { world, start } = setup({ file: pause() })
    const pauses = start()
    await pauses.check()
    world.now = NOW - DAY
    await pauses.check()
    world.now = NOW
    expect(pauses.paused()).toEqual([feature])
  })

  it("accepts a signature in one spelling only", async () => {
    const good = JSON.parse(pause())
    const { start } = setup({
      file: JSON.stringify({ ...good, signature: `${good.signature}\n!` }),
    })
    const pauses = start()
    await pauses.check()
    expect(pauses.paused()).toEqual([])
  })
})

describe("signing script", () => {
  it("refuses unknown features, long pauses, bad versions and other keys", () => {
    expect(() => pause({ feature: "app" })).toThrow("Unknown feature")
    expect(() => pause({ days: 31 })).toThrow("30 days")
    expect(() => pause({ days: Number.NaN })).toThrow("30 days")
    expect(() => pause({ minVersion: "latest" })).toThrow("Not a valid pause")
    expect(() => pause({ minVersion: undefined })).toThrow("Not a valid pause")
    expect(() => pause({ publicKey: publicKeyOf(newKey()) })).toThrow(
      "would not accept"
    )
    expect(() => pause({ publicKey: "" })).toThrow("would not accept")
  })

  it("always dates a file after the published one", () => {
    const current = pause({ now: NOW + 60_000 })
    const next = JSON.parse(
      JSON.parse(
        signPauseFile({ privateKey, publicKey, days: 30, now: NOW, current })
      ).payload
    )
    expect(Date.parse(next.issuedAt)).toBe(NOW + 60_001)
    expect(() => pause({ current: pause({ now: NOW + DAY }) })).toThrow(
      "future"
    )
  })
})
