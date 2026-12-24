/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import type { AgentActivityGroup } from "@/lib/agentActivityGroups"
import { AgentActivityGroupRow } from "./AgentActivityGroup"

afterEach(cleanup)

const group = (over: Partial<AgentActivityGroup> = {}): AgentActivityGroup => ({
  id: "memory:a",
  memberKeys: ["memory:a", "memory:b"],
  senders: ["Claude", "Gmail Desk", "Codex", "Cursor", "Grok Bot"],
  messages: 12,
  ...over,
})

describe("AgentActivityGroupRow", () => {
  it("summarizes senders and messages on one row", () => {
    render(() => (
      <AgentActivityGroupRow
        group={group()}
        expanded={false}
        onToggle={() => {}}
      />
    ))
    const trigger = screen.getByTestId("agent-activity-group-trigger")
    expect(trigger.textContent).toContain("Claude, Gmail Desk +3")
    expect(trigger.textContent).toContain("12 messages")
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(trigger.getAttribute("aria-label")).toBe(
      "Show agent activity: Claude, Gmail Desk +3, 12 messages"
    )
    expect(trigger.querySelector(".agent-activity-row-chevron")).not.toBeNull()
    expect(trigger.textContent).not.toMatch(/View exchange|View memory/)
  })

  it("never invents a sender", () => {
    render(() => (
      <AgentActivityGroupRow
        group={group({ senders: [], messages: 2 })}
        expanded={false}
        onToggle={() => {}}
      />
    ))
    const trigger = screen.getByTestId("agent-activity-group-trigger")
    expect(trigger.textContent).toContain("Agents")
    expect(trigger.textContent).toContain("2 messages")
  })

  it("says 1 message, not 1 messages, in the text and the label", () => {
    render(() => (
      <AgentActivityGroupRow
        group={group({ senders: ["Claude"], messages: 1 })}
        expanded={false}
        onToggle={() => {}}
      />
    ))
    const trigger = screen.getByTestId("agent-activity-group-trigger")
    expect(trigger.textContent).toContain("1 message")
    expect(trigger.textContent).not.toContain("1 messages")
    expect(trigger.getAttribute("aria-label")).toBe(
      "Show agent activity: Claude, 1 message"
    )
  })

  it("toggles open and closed from the whole row", async () => {
    const [open, setOpen] = createSignal(false)
    render(() => (
      <AgentActivityGroupRow
        group={group()}
        expanded={open()}
        onToggle={() => setOpen(!open())}
      />
    ))
    const trigger = screen.getByTestId("agent-activity-group-trigger")
    fireEvent.click(trigger)
    flush()
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByTestId("agent-activity-group")).toHaveAttribute(
      "data-expanded",
      "true"
    )
    fireEvent.click(trigger)
    flush()
    expect(trigger).toHaveAttribute("aria-expanded", "false")
  })

  it("counts a run of Discord events and says where they came from", () => {
    render(() => (
      <AgentActivityGroupRow
        group={group({
          senders: ["Discord"],
          messages: 4,
          discordSources: ["SN118 #118"],
        })}
        expanded={false}
        onToggle={() => {}}
      />
    ))
    const trigger = screen.getByTestId("agent-activity-group-trigger")
    expect(trigger.textContent).toContain("4 Discord events")
    expect(trigger.textContent).toContain("SN118 #118")
    expect(trigger.getAttribute("aria-label")).toBe(
      "Show agent activity: 4 Discord events, SN118 #118"
    )
    expect(screen.getByTestId("agent-activity-discord-mark")).toBeTruthy()
  })

  it("leaves out the place when no event names one", () => {
    render(() => (
      <AgentActivityGroupRow
        group={group({ messages: 2, discordSources: [] })}
        expanded
        onToggle={() => {}}
      />
    ))
    const trigger = screen.getByTestId("agent-activity-group-trigger")
    expect(trigger.textContent!.trim()).toBe("2 Discord events")
    expect(trigger.getAttribute("aria-label")).toBe(
      "Hide agent activity: 2 Discord events"
    )
  })
})
