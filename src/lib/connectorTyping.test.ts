import { flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import type { ConnectorTypingNotice } from "@/api/connectors"
import {
  activeTypingEntries,
  applyTypingNotices,
  type ConnectorTypingEntry,
  connectorTypingFor,
  connectorTypingLabel,
  recordConnectorTyping,
  resetConnectorTyping,
} from "./connectorTyping"

afterEach(() => resetConnectorTyping())

const notice = (
  overrides: Partial<ConnectorTypingNotice> = {}
): ConnectorTypingNotice => ({
  sessionId: "external:telegram-1",
  senderId: "11",
  senderName: "Maya Chen",
  action: "typing",
  expiresInMs: 6000,
  ...overrides,
})

const entry = (
  overrides: Partial<ConnectorTypingEntry> = {}
): ConnectorTypingEntry => ({
  senderId: "11",
  senderName: "Maya Chen",
  action: "typing",
  expiresAt: 10_000,
  ...overrides,
})

describe("applyTypingNotices", () => {
  it("adds a typer and refreshes them on the next ping", () => {
    const first = applyTypingNotices([], [notice()], 1000)
    expect(first).toHaveLength(1)
    expect(first[0].expiresAt).toBe(7000)

    // The repeat that arrives while they keep typing extends the same entry
    // rather than adding a second one — that is what stops the flicker.
    const second = applyTypingNotices(first, [notice()], 4000)
    expect(second).toHaveLength(1)
    expect(second[0].expiresAt).toBe(10_000)
  })

  it("removes someone who stopped", () => {
    const typing = applyTypingNotices([], [notice()], 1000)
    const stopped = applyTypingNotices(
      typing,
      [notice({ action: "cancel" })],
      2000
    )
    expect(stopped).toEqual([])
  })

  it("drops entries that ran out on the way through", () => {
    const stale = [entry({ expiresAt: 500 })]
    expect(applyTypingNotices(stale, [], 1000)).toEqual([])
    // A different person typing does not resurrect the expired one.
    const fresh = applyTypingNotices(
      stale,
      [notice({ senderId: "22", senderName: "Brian" })],
      1000
    )
    expect(fresh.map((e) => e.senderId)).toEqual(["22"])
  })

  it("keeps several typers apart", () => {
    const both = applyTypingNotices(
      [],
      [notice(), notice({ senderId: "22", senderName: "Brian White" })],
      1000
    )
    expect(both.map((e) => e.senderName)).toEqual(["Maya Chen", "Brian White"])
  })

  it("caps how long a notice can last, whatever the server says", () => {
    // A bad (or hostile) expiry must not pin the indicator to the screen.
    const forever = applyTypingNotices(
      [],
      [notice({ expiresInMs: 60 * 60 * 1000 })],
      1000
    )
    expect(forever[0].expiresAt).toBeLessThanOrEqual(1000 + 30_000)
  })

  it("ignores a notice with no sender", () => {
    expect(applyTypingNotices([], [notice({ senderId: "" })], 1000)).toEqual([])
  })
})

describe("activeTypingEntries", () => {
  it("keeps only what is still true", () => {
    const entries = [entry({ expiresAt: 500 }), entry({ senderId: "22" })]
    expect(activeTypingEntries(entries, 1000).map((e) => e.senderId)).toEqual([
      "22",
    ])
  })
})

describe("connectorTypingLabel", () => {
  it("says nothing when nobody is typing", () => {
    expect(connectorTypingLabel([])).toBe("")
  })

  it("names one person and what they are actually doing", () => {
    expect(connectorTypingLabel([entry()])).toBe("Maya Chen is typing…")
    expect(connectorTypingLabel([entry({ action: "voice" })])).toBe(
      "Maya Chen is recording a voice message…"
    )
    expect(connectorTypingLabel([entry({ action: "photo" })])).toBe(
      "Maya Chen is sending a photo…"
    )
  })

  it("falls back to Someone for an account the mirror has not seen", () => {
    expect(connectorTypingLabel([entry({ senderName: "" })])).toBe(
      "Someone is typing…"
    )
  })

  it("collapses a crowd instead of enumerating it", () => {
    const two = [entry(), entry({ senderId: "22", senderName: "Brian" })]
    expect(connectorTypingLabel(two)).toBe("Maya Chen and Brian are typing…")

    const many = [...two, entry({ senderId: "33", senderName: "Riley" })]
    expect(connectorTypingLabel(many)).toBe("3 people are typing…")
  })
})

describe("the typing store", () => {
  it("keeps threads separate", () => {
    recordConnectorTyping(
      [notice(), notice({ sessionId: "external:telegram-2", senderId: "22" })],
      1000
    )
    flush()
    expect(connectorTypingFor("external:telegram-1")).toHaveLength(1)
    expect(connectorTypingFor("external:telegram-2")).toHaveLength(1)
    expect(connectorTypingFor("external:telegram-3")).toEqual([])
    expect(connectorTypingFor(null)).toEqual([])
  })

  it("forgets a thread once its last typer stops", () => {
    recordConnectorTyping([notice()], 1000)
    recordConnectorTyping([notice({ action: "cancel" })], 1500)
    flush()
    expect(connectorTypingFor("external:telegram-1")).toEqual([])
  })

  it("ignores an empty push", () => {
    recordConnectorTyping([], 1000)
    flush()
    expect(connectorTypingFor("external:telegram-1")).toEqual([])
  })
})
