import { describe, expect, it } from "vitest"
import { isConnectorBatchPair } from "./connectorChat"

describe("connector private timeline", () => {
  it("excludes imported context in both current and legacy formats", () => {
    for (const input of [
      'Telegram Conversation="Ditto x Bitsec" 2026-09-22 21:06; conversation_id="123"',
      "[slack · #frontend · 2026-08-06 21:44]",
    ]) {
      expect(
        isConnectorBatchPair({ input: [{ type: "text", content: input }] })
      ).toBe(true)
    }
    expect(isConnectorBatchPair({ source: "chat:telegram", input: [] })).toBe(
      true
    )
  })

  it("preserves ordinary private prompts, attachments, and bracketed prose", () => {
    for (const input of [
      "What did we decide?",
      "[ok] summarize this",
      "Telegram is down?",
    ]) {
      expect(
        isConnectorBatchPair({ input: [{ type: "text", content: input }] })
      ).toBe(false)
    }
    expect(
      isConnectorBatchPair({ input: [{ type: "image", content: "image.png" }] })
    ).toBe(false)
  })
})
