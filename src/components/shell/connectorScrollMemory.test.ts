import { afterEach, describe, expect, it, vi } from "vitest"
import {
  captureConnectorPagingAnchor,
  captureConnectorScrollAnchor,
  connectorReaderKey,
  connectorScrollAnchor,
  forgetConnectorScrollAnchors,
  rememberConnectorScrollAnchor,
} from "./connectorScrollMemory"

afterEach(() => forgetConnectorScrollAnchors())

describe("captureConnectorPagingAnchor", () => {
  it("captures the visible private fallback and provider row in one traversal", () => {
    const scroller = document.createElement("div")
    const hidden = document.createElement("div")
    const privateRow = document.createElement("div")
    const provider = document.createElement("div")
    hidden.dataset.messageId = "hidden"
    privateRow.dataset.testid = "connector-private-pair"
    provider.dataset.messageId = "visible"
    scroller.append(hidden, privateRow, provider)
    Object.defineProperties(scroller, {
      scrollHeight: { value: 2000 },
      clientHeight: { value: 500 },
      scrollTop: { value: 500 },
    })
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue({
      top: 100,
    } as DOMRect)
    vi.spyOn(hidden, "getBoundingClientRect").mockReturnValue({
      top: 0,
      bottom: 90,
      height: 90,
    } as DOMRect)
    vi.spyOn(privateRow, "getBoundingClientRect").mockReturnValue({
      top: 80,
      bottom: 140,
      height: 60,
    } as DOMRect)
    const measureProvider = vi
      .spyOn(provider, "getBoundingClientRect")
      .mockReturnValue({ top: 140, bottom: 200, height: 60 } as DOMRect)
    expect(captureConnectorPagingAnchor(scroller, 48)).toEqual({
      row: { messageId: "visible", offset: -40 },
      fallback: { node: privateRow, top: 80 },
    })
    expect(measureProvider).toHaveBeenCalledTimes(1)
  })
})

describe("captureConnectorScrollAnchor", () => {
  const scrollerWith = (
    rows: Array<{ id: string; isPrivate?: boolean; top: number }>
  ): HTMLElement => {
    const scroller = document.createElement("div")
    Object.defineProperties(scroller, {
      scrollHeight: { value: 2000 },
      clientHeight: { value: 500 },
      scrollTop: { value: 500 },
    })
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue({
      top: 100,
    } as DOMRect)
    for (const { id, isPrivate, top } of rows) {
      const row = document.createElement("div")
      row.dataset.messageId = id
      vi.spyOn(row, "getBoundingClientRect").mockReturnValue({
        top,
        bottom: top + 60,
        height: 60,
      } as DOMRect)
      if (isPrivate) {
        const pair = document.createElement("div")
        pair.dataset.testid = "connector-private-pair"
        pair.append(row)
        scroller.append(pair)
      } else scroller.append(row)
    }
    return scroller
  }

  it("remembers the message below a private exchange, which may not reload", () => {
    const scroller = scrollerWith([
      { id: "private", isPrivate: true, top: 80 },
      { id: "message", top: 140 },
    ])
    expect(captureConnectorScrollAnchor(scroller, 48)).toEqual({
      messageId: "message",
      offset: -40,
    })
  })

  it("falls back to a private exchange when no message follows it", () => {
    const scroller = scrollerWith([
      { id: "message", top: 0 },
      { id: "private", isPrivate: true, top: 80 },
    ])
    expect(captureConnectorScrollAnchor(scroller, 48)).toEqual({
      messageId: "private",
      offset: 20,
    })
  })

  it("picks the last of several private exchanges, the one sure to reload", () => {
    const scroller = scrollerWith([
      { id: "older-private", isPrivate: true, top: 80 },
      { id: "newest-private", isPrivate: true, top: 140 },
    ])
    expect(captureConnectorScrollAnchor(scroller, 48)).toEqual({
      messageId: "newest-private",
      offset: -40,
    })
  })
})

describe("connectorReaderKey", () => {
  it("keeps two accounts' places in the same thread apart", () => {
    const thread = "external:telegram-chat-1"
    const alice = connectorReaderKey({
      accountVersion: 0,
      uid: "alice",
      sessionID: thread,
    })
    const bob = connectorReaderKey({
      accountVersion: 0,
      uid: "bob",
      sessionID: thread,
    })
    rememberConnectorScrollAnchor(alice, { messageId: "m-40", offset: 12 })
    expect(connectorScrollAnchor(bob)).toBeUndefined()
    expect(connectorScrollAnchor(alice)).toEqual({
      messageId: "m-40",
      offset: 12,
    })
  })

  it("starts clean after the account-scoped state rolls (sign out / in)", () => {
    const before = connectorReaderKey({
      accountVersion: 3,
      uid: "alice",
      sessionID: "external:telegram-chat-1",
    })
    const after = connectorReaderKey({
      accountVersion: 4,
      uid: "alice",
      sessionID: "external:telegram-chat-1",
    })
    rememberConnectorScrollAnchor(before, { messageId: "m-2", offset: 0 })
    expect(connectorScrollAnchor(after)).toBeUndefined()
  })

  it("is empty — and remembers nothing — without a signed-in user", () => {
    const key = connectorReaderKey({
      accountVersion: 0,
      uid: "",
      sessionID: "external:telegram-chat-1",
    })
    expect(key).toBe("")
    rememberConnectorScrollAnchor(key, { messageId: "m-1", offset: 0 })
    expect(connectorScrollAnchor(key)).toBeUndefined()
  })

  it("forgets a thread's place when the reader returns to the bottom", () => {
    const key = connectorReaderKey({
      accountVersion: 0,
      uid: "alice",
      sessionID: "external:telegram-chat-1",
    })
    rememberConnectorScrollAnchor(key, { messageId: "m-9", offset: 3 })
    rememberConnectorScrollAnchor(key, null)
    expect(connectorScrollAnchor(key)).toBeUndefined()
  })
})
