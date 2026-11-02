/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  AgentExchangeCollapse,
  AgentExchangeSummary,
} from "./AgentExchangeToggle"

afterEach(cleanup)

describe("AgentExchangeSummary", () => {
  it("keeps the provenance label and the first line of the ask visible", () => {
    render(() => (
      <AgentExchangeSummary
        preview="Morning! It's Halloween"
        onOpen={() => {}}
      />
    ))
    const row = screen.getByTestId("agent-exchange-summary")
    expect(row.textContent).toContain("Agent message")
    expect(row.textContent).toContain("via MCP")
    expect(row.textContent).toContain("Morning! It's Halloween")
    expect(row.getAttribute("aria-expanded")).toBe("false")
  })

  it("opens the exchange from one press", () => {
    const onOpen = vi.fn()
    render(() => <AgentExchangeSummary preview="ask" onOpen={onOpen} />)
    fireEvent.click(screen.getByTestId("agent-exchange-summary"))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })
})

describe("AgentExchangeCollapse", () => {
  it("returns an opened exchange to its resting state", () => {
    const onClose = vi.fn()
    render(() => <AgentExchangeCollapse onClose={onClose} />)
    const button = screen.getByTestId("agent-exchange-collapse")
    expect(button.getAttribute("aria-expanded")).toBe("true")
    fireEvent.click(button)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
