/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import { AgentActivityNote } from "./AgentActivityNote"

afterEach(cleanup)

const LONG_PROMPT =
  "Search my Telegram chats read-only for every message about the launch and summarise the open questions."

describe("AgentActivityNote", () => {
  it("rests as one line and keeps the full exchange out of the feed", () => {
    render(() => (
      <AgentActivityNote
        kind="exchange"
        label="Agent message via MCP"
        preview="Search my Telegram chats read-only…"
        pairId="pair-1"
      >
        {() => <p data-testid="full-exchange">{LONG_PROMPT}</p>}
      </AgentActivityNote>
    ))
    const trigger = screen.getByTestId("agent-activity-note-trigger")
    expect(trigger.textContent).toContain("Agent message via MCP")
    expect(trigger.textContent).toContain("View exchange")
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog")
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByTestId("full-exchange")).toBeNull()
    expect(document.body.textContent).not.toContain(LONG_PROMPT)
  })

  it("opens the full exchange in a modal on click", async () => {
    render(() => (
      <AgentActivityNote
        kind="exchange"
        label="Agent message via MCP"
        preview="Search…"
        pairId="pair-1"
      >
        {() => <p data-testid="full-exchange">{LONG_PROMPT}</p>}
      </AgentActivityNote>
    ))
    fireEvent.click(screen.getByTestId("agent-activity-note-trigger"))
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent("Agent message via MCP")
    expect(await screen.findByTestId("full-exchange")).toHaveTextContent(
      LONG_PROMPT
    )
    expect(screen.getByTestId("agent-activity-note-trigger")).toHaveAttribute(
      "aria-expanded",
      "true"
    )
  })

  it("names a saved memory as a memory, not an exchange", () => {
    render(() => (
      <AgentActivityNote
        kind="saved"
        label="Saved to memory by Codex"
        preview="Completed hourly triage"
        pairId="pair-2"
      >
        {() => <p>saved</p>}
      </AgentActivityNote>
    ))
    const trigger = screen.getByTestId("agent-activity-note-trigger")
    expect(trigger.textContent).toContain("View memory")
    // The accessible name carries the visible label, preview and action.
    expect(trigger.getAttribute("aria-label")).toBe(
      "Saved to memory by Codex. Completed hourly triage. View memory"
    )
  })
})
