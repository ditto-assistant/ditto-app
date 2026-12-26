/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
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
    // DITTO-2489: no "View exchange" link and no eye icon; the row itself is
    // the control, and a chevron says it opens.
    expect(trigger.textContent).not.toContain("View exchange")
    expect(trigger.querySelector(".agent-activity-note-action")).toBeNull()
    expect(trigger.querySelector(".agent-activity-row-chevron")).not.toBeNull()
    expect(trigger.classList.contains("agent-activity-row")).toBe(true)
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

  it("opens with focus on the dialog, not on a message action (DITTO-4349)", async () => {
    render(() => (
      <AgentActivityNote
        kind="saved"
        label="Saved to memory by notification"
        preview="A file was shared"
        pairId="pair-1"
      >
        {() => <button type="button">Copy message</button>}
      </AgentActivityNote>
    ))
    fireEvent.click(screen.getByTestId("agent-activity-note-trigger"))
    const dialog = await screen.findByRole("dialog")
    await waitFor(() => expect(dialog).toHaveFocus())
    // A notification is not an agent, so the description names neither.
    expect(dialog).not.toHaveTextContent("An agent saved this")
  })

  it("presents a notice as a notification, not a saved memory (DITTO-4461)", async () => {
    render(() => (
      <AgentActivityNote
        kind="saved"
        notice
        label="Notification from Ditto"
        preview="Digest — Failed"
        pairId="pair-3"
      >
        {() => <p>report</p>}
      </AgentActivityNote>
    ))
    const trigger = screen.getByTestId("agent-activity-note-trigger")
    expect(trigger).toHaveAttribute(
      "aria-label",
      "Notification from Ditto. Digest — Failed. Open the notification"
    )
    fireEvent.click(trigger)
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent("Ditto posted this to let you know.")
    expect(dialog).not.toHaveTextContent("saved to memory")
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
    expect(trigger.textContent).not.toContain("View memory")
    // The accessible name carries the visible label and preview, and says
    // what pressing the row does, since no link is drawn.
    expect(trigger.getAttribute("aria-label")).toBe(
      "Saved to memory by Codex. Completed hourly triage. Open the saved memory"
    )
  })

  // DITTO-4220: the preview often ends in its own mark, and a share
  // notification opens with a decorative paperclip.
  it.each([
    [
      '📎 Sam Example shared "report.html" with you.',
      'Sam Example shared "report.html" with you.',
    ],
    ["Did the nightly run finish?", "Did the nightly run finish?"],
  ])(
    "reads %s with one mark and leaves the row as written",
    (preview, spoken) => {
      render(() => (
        <AgentActivityNote
          kind="saved"
          label="Saved to memory by notification"
          preview={preview}
          pairId="pair-share"
        >
          {() => <p>saved</p>}
        </AgentActivityNote>
      ))
      const trigger = screen.getByTestId("agent-activity-note-trigger")
      expect(trigger.getAttribute("aria-label")).toBe(
        `Saved to memory by notification. ${spoken} Open the saved memory`
      )
      expect(trigger.textContent).toContain(preview)
    }
  )

  // FB-116: a reply Ditto is writing to another agent rests folded in this
  // note, so its body (and the feed's typing dots) never reach the screen.
  // The note itself has to look alive while the turn streams, and stop the
  // moment it finishes.
  it("animates while Ditto replies to an agent and stops when the turn ends", () => {
    const [live, setLive] = createSignal(true)
    render(() => (
      <AgentActivityNote
        kind="exchange"
        label="Message from Claude Code via MCP"
        preview="Summarise the launch thread"
        pairId="pair-live"
        live={live()}
      >
        {() => <p>reply</p>}
      </AgentActivityNote>
    ))
    const trigger = screen.getByTestId("agent-activity-note-trigger")
    const indicator = screen.getByTestId("agent-replying-indicator")
    expect(trigger.contains(indicator)).toBe(true)
    const dots = indicator.querySelector(".chat-typing-dots")
    expect(dots).not.toBeNull()
    expect(dots?.children).toHaveLength(3)
    expect(indicator.textContent).toContain("replying…")
    expect(indicator).toHaveAttribute("aria-hidden", "true")
    expect(trigger.getAttribute("aria-label")).toBe(
      "Message from Claude Code via MCP. Ditto is replying. Summarise the launch thread. Open the exchange"
    )
    expect(trigger).toHaveAttribute("aria-busy", "true")

    setLive(false)
    flush()
    expect(screen.queryByTestId("agent-replying-indicator")).toBeNull()
    expect(trigger.querySelector(".chat-typing-dots")).toBeNull()
    expect(trigger).not.toHaveAttribute("aria-busy")
    expect(trigger.getAttribute("aria-label")).toBe(
      "Message from Claude Code via MCP. Summarise the launch thread. Open the exchange"
    )
  })

  it("draws a Discord event under Discord's mark, with its cues", async () => {
    render(() => (
      <AgentActivityNote
        kind="exchange"
        label="Discord · SN118 #118"
        preview="Alice: how do I submit a security report?"
        pairId="pair-discord"
        discord={{
          description: "1 message in #118 · Mentioned @SN118 Agent",
          mentioned: true,
          replied: true,
        }}
      >
        {() => <p>event</p>}
      </AgentActivityNote>
    ))
    const trigger = screen.getByTestId("agent-activity-note-trigger")
    expect(
      trigger.querySelector('[data-testid="agent-activity-discord-mark"] svg')
    ).not.toBeNull()
    expect(
      screen.getByTestId("agent-activity-note-mention").textContent
    ).toContain("@mention")
    expect(screen.getByTestId("agent-activity-note-replied").textContent).toBe(
      "Replied"
    )
    expect(trigger.getAttribute("aria-label")).toBe(
      "Discord · SN118 #118. Mentioned your agent. Alice: how do I submit a security report? Posted to Discord. Open the Discord event"
    )
    fireEvent.click(trigger)
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveAccessibleName("Discord · SN118 #118")
    expect(dialog).toHaveTextContent(
      "1 message in #118 · Mentioned @SN118 Agent"
    )
    expect(dialog).not.toHaveTextContent("over MCP")
  })

  it("draws no Discord mark or cue on other traffic", () => {
    render(() => (
      <AgentActivityNote
        kind="exchange"
        label="Message from Codex via MCP"
        preview="hi"
        pairId="pair-mcp"
      >
        {() => <p>exchange</p>}
      </AgentActivityNote>
    ))
    expect(screen.queryByTestId("agent-activity-discord-mark")).toBeNull()
    expect(screen.queryByTestId("agent-activity-note-mention")).toBeNull()
    expect(screen.queryByTestId("agent-activity-note-replied")).toBeNull()
  })
})
