/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import { CrossAgentReplyPreview } from "./CrossAgentReplyPreview"

afterEach(cleanup)

const FULL_REPLY =
  "I checked your calendar and airline confirmation emails. Your outbound flight departs at 8:15 AM from Terminal 2 and your hotel check-in opens at 3:00 PM."

describe("CrossAgentReplyPreview", () => {
  it("collapses into a preview with an expand control and omits aria-controls until mounted", () => {
    render(() => (
      <CrossAgentReplyPreview
        agentName="Main Agent"
        triggeredByAgentName="Travel"
        preview="I checked your calendar and airline confirmation emails…"
        pairId="pair-cross-1"
        expanded={false}
        onToggle={() => {}}
      >
        {() => <p data-testid="full-cross-agent-reply">{FULL_REPLY}</p>}
      </CrossAgentReplyPreview>
    ))

    const root = screen.getByTestId("cross-agent-reply")
    const toggle = screen.getByTestId("cross-agent-reply-toggle")
    expect(root).toHaveAttribute("data-expanded", "false")
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(toggle).not.toHaveAttribute("aria-controls")
    expect(toggle.textContent).toContain("Main Agent")
    expect(toggle.textContent).toContain("mentioned by Travel")
    expect(toggle.textContent).toContain("Expand")
    expect(screen.getByTestId("cross-agent-reply-preview").textContent).toBe(
      "I checked your calendar and airline confirmation emails…"
    )
    expect(screen.queryByTestId("full-cross-agent-reply")).toBeNull()
    expect(document.body.textContent).not.toContain(FULL_REPLY)
    expect(toggle.textContent).not.toContain("\u2014")
    expect(toggle.getAttribute("aria-label") ?? "").not.toContain("\u2014")
    // DITTO-4220: the preview's own ellipsis ends it; no period is added.
    expect(toggle.getAttribute("aria-label")).toBe(
      "Main Agent, mentioned by Travel. I checked your calendar and airline confirmation emails… Expand message from Main Agent"
    )
  })

  it("expands inline with matching aria-controls to show the full text and collapses back on toggle", () => {
    const [expanded, setExpanded] = createSignal(false)
    render(() => (
      <CrossAgentReplyPreview
        agentName="Main Agent"
        triggeredByAgentName="Travel"
        preview="I checked your calendar…"
        pairId="pair-cross-2"
        expanded={expanded()}
        onToggle={() => setExpanded((open) => !open)}
      >
        {() => <p data-testid="full-cross-agent-reply">{FULL_REPLY}</p>}
      </CrossAgentReplyPreview>
    ))

    const toggle = screen.getByTestId("cross-agent-reply-toggle")
    expect(toggle).not.toHaveAttribute("aria-controls")

    fireEvent.click(toggle)
    flush()

    expect(screen.getByTestId("cross-agent-reply")).toHaveAttribute(
      "data-expanded",
      "true"
    )
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(toggle).toHaveAttribute(
      "aria-controls",
      "cross-agent-reply-body-pair-cross-2"
    )
    expect(screen.getByTestId("cross-agent-reply-body")).toHaveAttribute(
      "id",
      "cross-agent-reply-body-pair-cross-2"
    )
    expect(toggle.textContent).toContain("Collapse")
    expect(screen.queryByTestId("cross-agent-reply-preview")).toBeNull()
    expect(screen.getByTestId("full-cross-agent-reply")).toHaveTextContent(
      FULL_REPLY
    )

    fireEvent.click(toggle)
    flush()

    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(toggle).not.toHaveAttribute("aria-controls")
    expect(toggle.textContent).toContain("Expand")
    expect(screen.queryByTestId("full-cross-agent-reply")).toBeNull()
  })

  it("keeps hop-cap notice visible while collapsed and shows live indicator while streaming", () => {
    render(() => (
      <CrossAgentReplyPreview
        agentName="Main Agent"
        triggeredByAgentName="Travel"
        preview=""
        hopCapNotice="Mention chain paused at hop limit (3/3)"
        pairId="pair-cross-live"
        live
        expanded={false}
        onToggle={() => {}}
      >
        {() => <p>streaming</p>}
      </CrossAgentReplyPreview>
    ))

    const toggle = screen.getByTestId("cross-agent-reply-toggle")
    expect(toggle.textContent).toContain("Main Agent")
    expect(toggle.textContent).toContain("replying…")
    // FB-116: the live mark is the animated typing dots, not static text.
    const indicator = screen.getByTestId("agent-replying-indicator")
    expect(toggle.contains(indicator)).toBe(true)
    expect(indicator.querySelector(".chat-typing-dots")?.children).toHaveLength(
      3
    )
    expect(toggle.getAttribute("aria-label")).toBe(
      "Main Agent, mentioned by Travel. Ditto is replying. Expand message from Main Agent"
    )
    expect(toggle.textContent).toContain("Expand")
    expect(screen.getByTestId("mention-hop-cap-notice")).toHaveTextContent(
      "Mention chain paused at hop limit (3/3)"
    )
  })
})
