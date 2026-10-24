import { afterEach, beforeEach, expect, it, vi } from "vitest"
import {
  beginConnectorDeleteIntent,
  retireConnectorDeleteIntent,
} from "./connectorDeleteIntents"

const scope = {
  uid: "owner",
  sessionID: "external:groupme-s",
  messageID: "message",
  forEveryone: true,
}
beforeEach(() => localStorage.clear())
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
it("persists only the scoped gesture ID and does not expire uncertainty with time", () => {
  const first = beginConnectorDeleteIntent(scope)
  const saved = localStorage.getItem(first.key)
  expect(JSON.parse(saved!)).toEqual({ actionId: first.actionId })
  expect(first.actionId).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  )
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 366 * 24 * 60 * 60 * 1000)
  expect(beginConnectorDeleteIntent(scope)).toEqual(first)
  expect(localStorage.length).toBe(1)
})
it("retires only the exact gesture and preserves another target and a newer same-target gesture", () => {
  const first = beginConnectorDeleteIntent(scope)
  const other = beginConnectorDeleteIntent({ ...scope, messageID: "other" })
  expect(retireConnectorDeleteIntent(first)).toBe(true)
  const next = beginConnectorDeleteIntent(scope)
  expect(next.actionId).not.toBe(first.actionId)
  expect(retireConnectorDeleteIntent(first)).toBe(false)
  expect(beginConnectorDeleteIntent(scope)).toEqual(next)
  expect(beginConnectorDeleteIntent({ ...scope, messageID: "other" })).toEqual(
    other
  )
})
it.each([
  "read denied",
  "write denied",
  "write ignored",
  "readback failed",
  "malformed prior",
])(
  "blocks admission without replacing an unreadable identity: %s",
  (failure) => {
    const stored = new Map<string, string>()
    let gets = 0
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => {
        gets++
        if (
          failure === "read denied" ||
          (failure === "readback failed" && gets > 1)
        )
          throw new Error("synthetic storage error")
        if (failure === "malformed prior") return "unreadable prior identity"
        return stored.get(key) ?? null
      },
      setItem: (key: string, value: string) => {
        if (failure === "write denied") throw new Error("synthetic quota")
        if (failure !== "write ignored") stored.set(key, value)
      },
    })
    expect(() => beginConnectorDeleteIntent(scope)).toThrow()
    expect(stored.size).toBe(failure === "readback failed" ? 1 : 0)
  }
)
it("does not evict another unresolved gesture when storage rejects a new admission", () => {
  const first = beginConnectorDeleteIntent(scope)
  const backing = localStorage
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => backing.getItem(key),
    setItem: () => {
      throw new Error("synthetic quota")
    },
  })
  expect(() =>
    beginConnectorDeleteIntent({ ...scope, messageID: "new" })
  ).toThrow()
  expect(beginConnectorDeleteIntent(scope)).toEqual(first)
  expect(backing.length).toBe(1)
})
it("keeps an old identity if retirement cannot access storage", () => {
  const first = beginConnectorDeleteIntent(scope)
  const backing = localStorage
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => backing.getItem(key),
    removeItem: () => {
      throw new Error("synthetic storage error")
    },
  })
  expect(retireConnectorDeleteIntent(first)).toBe(false)
  expect(beginConnectorDeleteIntent(scope)).toEqual(first)
})
