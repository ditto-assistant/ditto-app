/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import type { AgentActivityGroup } from "@/lib/agentActivityGroups"
import { AgentActivityGroupRow } from "./AgentActivityGroup"

afterEach(cleanup)

const group = (over: Partial<AgentActivityGroup> = {}): AgentActivityGroup => ({
  id: "memory:a",
  memberKeys: ["memory:a", "compaction:c", "memory:b"],
  senders: ["Claude", "Gmail Desk", "Codex", "Cursor", "Grok Bot"],
  messages: 12,
  compactions: 3,
  ...over,
})

describe("AgentActivityGroupRow", () => {
  it("summarizes senders, messages and compactions on one row", () => {
    render(() => (
      <AgentActivityGroupRow
        group={group()}
        expanded={false}
        onToggle={() => {}}
      />
    ))
    const trigger = screen.getByTestId("agent-activity-group-trigger")
    expect(trigger.textContent).toContain("Claude, Gmail Desk +3")
    expect(trigger.textContent).toContain("12 messages · 3 compactions")
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(trigger.getAttribute("aria-label")).toBe(
      "Show agent activity: Claude, Gmail Desk +3, 12 messages · 3 compactions"
    )
    expect(trigger.querySelector(".agent-activity-row-chevron")).not.toBeNull()
    expect(trigger.textContent).not.toMatch(/View exchange|View memory/)
  })

  it("omits compactions it does not have and never invents a sender", () => {
    render(() => (
      <AgentActivityGroupRow
        group={group({ senders: [], messages: 2, compactions: 0 })}
        expanded={false}
        onToggle={() => {}}
      />
    ))
    const trigger = screen.getByTestId("agent-activity-group-trigger")
    expect(trigger.textContent).toContain("Agents")
    expect(trigger.textContent).toContain("2 messages")
    expect(trigger.textContent).not.toContain("compaction")
  })

  it("says 1 message, not 1 messages, in the text and the label", () => {
    render(() => (
      <AgentActivityGroupRow
        group={group({ senders: ["Claude"], messages: 1, compactions: 1 })}
        expanded={false}
        onToggle={() => {}}
      />
    ))
    const trigger = screen.getByTestId("agent-activity-group-trigger")
    expect(trigger.textContent).toContain("1 message · 1 compaction")
    expect(trigger.textContent).not.toContain("1 messages")
    expect(trigger.getAttribute("aria-label")).toBe(
      "Show agent activity: Claude, 1 message · 1 compaction"
    )
  })

  it("toggles open and closed from the whole row", async () => {
    const [open, setOpen] = createSignal(false)
    render(() => (
      <AgentActivityGroupRow
        group={group({ compactions: 1 })}
        expanded={open()}
        onToggle={() => setOpen(!open())}
      />
    ))
    const trigger = screen.getByTestId("agent-activity-group-trigger")
    expect(trigger.textContent).toContain("1 compaction")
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
})
