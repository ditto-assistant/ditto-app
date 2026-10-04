import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import type { OutlineBlock } from "@/api/recipes"
import { blockSentence, WorkflowOutline } from "./WorkflowOutline"

const block = (over: Partial<OutlineBlock>): OutlineBlock => ({
  id: "b",
  kind: "do",
  parts: [],
  detail: "",
  step: "",
  children: [],
  ...over,
})

const outline: OutlineBlock[] = [
  block({
    id: "get1",
    kind: "get",
    parts: [
      { text: "Get ", slot: "" },
      { text: "events", slot: "what" },
      { text: " from ", slot: "" },
      { text: "Google Calendar", slot: "source" },
    ],
  }),
  block({
    id: "reason",
    kind: "decide",
    parts: [
      { text: "Check: ", slot: "" },
      { text: "a meeting starts before 9am", slot: "condition" },
    ],
    detail: "Look at today's events and decide.",
  }),
  block({
    id: "when",
    kind: "when",
    parts: [{ text: "If so", slot: "" }],
    children: [
      block({
        id: "do1",
        parts: [
          { text: "Send it to you, using ", slot: "" },
          { text: "an alert in Ditto", slot: "destination" },
        ],
      }),
    ],
  }),
]

describe("WorkflowOutline", () => {
  it("reads each block as one sentence, in order", () => {
    render(() => <WorkflowOutline blocks={outline} />)
    const blocks = screen.getAllByTestId("workflow-outline-block")
    expect(blocks.map((b) => b.dataset.kind)).toEqual([
      "get",
      "decide",
      "when",
      "do",
    ])
    expect(blockSentence(outline[0])).toBe("Get events from Google Calendar")
    expect(blocks[0]).toHaveTextContent("Get events from Google Calendar")
  })

  it("sets the person's choices apart from the rest of the sentence", () => {
    render(() => <WorkflowOutline blocks={outline} />)
    const first = screen.getAllByTestId("workflow-outline-block")[0]
    const chips = first.querySelectorAll("[data-slot]")
    expect([...chips].map((c) => c.textContent)).toEqual([
      "events",
      "Google Calendar",
    ])
  })

  it("puts what a condition applies to inside it", () => {
    render(() => <WorkflowOutline blocks={outline} />)
    const when = screen.getAllByTestId("workflow-outline-block")[2]
    expect(within(when).getByText(/Send it to you, using/)).toBeInTheDocument()
  })

  it("keeps an AI step's full instruction one tap away", async () => {
    render(() => <WorkflowOutline blocks={outline} />)
    expect(screen.queryByText(/Look at today's events/)).toBeNull()
    const toggle = screen.getByRole("button", { name: "What Ditto is told" })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    await fireEvent.click(toggle)
    expect(screen.getByText(/Look at today's events/)).toBeInTheDocument()
    expect(toggle).toHaveAttribute("aria-expanded", "true")
  })
})
