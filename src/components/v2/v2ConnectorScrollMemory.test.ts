import { afterEach, describe, expect, it } from "vitest"
import {
  connectorReaderKey,
  connectorScrollAnchor,
  forgetConnectorScrollAnchors,
  rememberConnectorScrollAnchor,
} from "./v2ConnectorScrollMemory"

afterEach(() => forgetConnectorScrollAnchors())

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
