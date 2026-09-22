import { describe, expect, it } from "vitest"
import {
  connectorPrivateOutcome,
  type ConnectorPrivateResult,
} from "./connectorPrivateOutcome"

const exchange = (
  overrides: Partial<ConnectorPrivateResult> = {}
): ConnectorPrivateResult => ({
  id: "pair",
  prompt: "Question",
  response: "",
  sentAt: new Date(),
  ...overrides,
})

describe("connectorPrivateOutcome", () => {
  it("requires explicit live pending state before showing thinking", () => {
    expect(connectorPrivateOutcome(exchange({ pending: true }))).toBe(
      "streaming"
    )
    expect(connectorPrivateOutcome(exchange())).toBe("unavailable")
  })
  it("distinguishes known empty completion from incomplete historical evidence", () => {
    expect(
      connectorPrivateOutcome(exchange({ outcome: "empty", response: "  " }))
    ).toBe("empty")
    expect(connectorPrivateOutcome(exchange({ pending: false }))).toBe(
      "unavailable"
    )
  })
  it("preserves the failed outcome even when partial prose exists", () => {
    expect(
      connectorPrivateOutcome(
        exchange({ outcome: "failed", response: "Partial finding" })
      )
    ).toBe("failed")
  })
  it("recognizes readable saved prose without inventing additional execution status", () => {
    expect(connectorPrivateOutcome(exchange({ response: "Answer" }))).toBe(
      "answer"
    )
  })
})
