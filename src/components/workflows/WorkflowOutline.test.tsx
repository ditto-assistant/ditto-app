import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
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

describe("changing a workflow on its outline", () => {
  const planned: OutlineBlock[] = [
    outline[0],
    block({
      id: "reason",
      kind: "think",
      step: "reason",
      parts: [{ text: "Write the agenda", slot: "instruction" }],
      detail: "List today's events in order.",
    }),
  ]

  it("shows chips as plain text when nothing can be changed", () => {
    render(() => <WorkflowOutline blocks={planned} />)
    expect(screen.queryByRole("button", { name: /^Change / })).toBeNull()
  })

  it("asks what a choice should be instead and sends it with the sentence it is in", async () => {
    const onEdit = vi.fn()
    render(() => <WorkflowOutline blocks={planned} onEdit={onEdit} />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Change Google Calendar" })
    )
    const box = screen.getByRole("textbox")
    expect(box).toHaveValue("")
    await fireEvent.input(box, { target: { value: "my work calendar only" } })
    await fireEvent.click(screen.getByRole("button", { name: "Change it" }))
    expect(onEdit).toHaveBeenCalledWith({
      block: "get1",
      change: "my work calendar only",
      about: 'Get events from Google Calendar (the part "Google Calendar")',
    })
    expect(screen.queryByTestId("workflow-outline-edit")).toBeNull()
  })

  it("opens what Ditto is told on the words themselves and sends them as typed", async () => {
    const onEdit = vi.fn()
    render(() => <WorkflowOutline blocks={planned} onEdit={onEdit} />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Change Write the agenda" })
    )
    const box = screen.getByRole("textbox")
    expect(box).toHaveValue("List today's events in order.")
    await fireEvent.input(box, {
      target: { value: "List only meetings with other people." },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Change it" }))
    expect(onEdit).toHaveBeenCalledWith({
      block: "reason",
      words: { reason: "List only meetings with other people." },
    })
  })

  it("opens the same box from What Ditto is told, so the words are read and changed in one place", async () => {
    render(() => <WorkflowOutline blocks={planned} onEdit={vi.fn()} />)
    await fireEvent.click(
      screen.getByRole("button", { name: "What Ditto is told" })
    )
    expect(screen.getByRole("textbox")).toHaveValue(
      "List today's events in order."
    )
  })

  it("sends a one-line answer on Enter, and keeps Enter from the page's form", async () => {
    const onEdit = vi.fn()
    const pageKeys = vi.fn()
    render(() => (
      // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
      <div onKeyDown={pageKeys}>
        <WorkflowOutline blocks={planned} onEdit={onEdit} />
      </div>
    ))
    await fireEvent.click(
      screen.getByRole("button", { name: "Change Google Calendar" })
    )
    const box = screen.getByRole("textbox")
    await fireEvent.input(box, { target: { value: "my work calendar" } })
    await fireEvent.keyDown(box, { key: "Enter" })
    expect(onEdit).toHaveBeenCalledTimes(1)
    expect(pageKeys).not.toHaveBeenCalled()
    // Focus goes back to the chip the change was opened from.
    expect(
      screen.getByRole("button", { name: "Change Google Calendar" })
    ).toHaveFocus()
  })

  it("leaves Enter on Change it and Cancel to press the button", async () => {
    render(() => <WorkflowOutline blocks={planned} onEdit={vi.fn()} />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Change Google Calendar" })
    )
    const event = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    })
    screen.getByRole("button", { name: "Cancel" }).dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  })

  it("keeps Enter as a new line in the longer box", async () => {
    const onEdit = vi.fn()
    render(() => <WorkflowOutline blocks={planned} onEdit={onEdit} />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Change Write the agenda" })
    )
    const box = screen.getByRole("textbox")
    await fireEvent.keyDown(box, { key: "Enter" })
    expect(onEdit).not.toHaveBeenCalled()
    await fireEvent.keyDown(box, { key: "Enter", metaKey: true })
    expect(onEdit).toHaveBeenCalledTimes(1)
  })

  it("puts the change away on Escape without the page hearing it, and gives focus back", async () => {
    const pageKeys = vi.fn()
    render(() => (
      // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
      <div onKeyDown={pageKeys}>
        <WorkflowOutline blocks={planned} onEdit={vi.fn()} />
      </div>
    ))
    const chip = screen.getByRole("button", { name: "Change Google Calendar" })
    await fireEvent.click(chip)
    const event = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    })
    screen.getByRole("textbox").dispatchEvent(event)
    expect(screen.queryByTestId("workflow-outline-edit")).toBeNull()
    expect(event.defaultPrevented).toBe(true)
    expect(pageKeys).not.toHaveBeenCalled()
    expect(chip).toHaveFocus()
  })

  it("says on the block that it is being changed, and then that it was", () => {
    const { unmount } = render(() => (
      <WorkflowOutline blocks={planned} onEdit={vi.fn()} busy pending="get1" />
    ))
    const first = () => screen.getAllByTestId("workflow-outline-block")[0]
    expect(
      within(first()).getByTestId("workflow-outline-pending")
    ).toHaveTextContent("Changing this…")
    unmount()
    render(() => (
      <WorkflowOutline blocks={planned} onEdit={vi.fn()} changed="get1" />
    ))
    expect(
      within(first()).getByTestId("workflow-outline-changed")
    ).toHaveTextContent("Changed")
    expect(screen.getAllByTestId("workflow-outline-changed")).toHaveLength(1)
  })

  it("sends nothing for an empty change, and nothing while Ditto is busy", async () => {
    const onEdit = vi.fn()
    const { unmount } = render(() => (
      <WorkflowOutline blocks={planned} onEdit={onEdit} />
    ))
    await fireEvent.click(
      screen.getByRole("button", { name: "Change Google Calendar" })
    )
    expect(screen.getByRole("button", { name: "Change it" })).toBeDisabled()
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(screen.queryByTestId("workflow-outline-edit")).toBeNull()
    unmount()
    render(() => <WorkflowOutline blocks={planned} onEdit={onEdit} busy />)
    const busyChip = screen.getByRole("button", {
      name: "Change Google Calendar",
    })
    expect(busyChip).toHaveAttribute("aria-disabled", "true")
    await fireEvent.click(busyChip)
    expect(screen.queryByTestId("workflow-outline-edit")).toBeNull()
    expect(onEdit).not.toHaveBeenCalled()
  })
})

describe("results on the outline", () => {
  it("shows what each block came back with in the last try", () => {
    render(() => (
      <WorkflowOutline
        blocks={outline}
        resultFor={(b) =>
          b.id === "get1"
            ? { tone: "found", text: "3 found" }
            : b.id === "do1"
              ? { tone: "held", text: "" }
              : b.id === "reason"
                ? { tone: "failed", text: "" }
                : undefined
        }
      />
    ))
    const results = screen.getAllByTestId("workflow-outline-result")
    expect(results.map((r) => r.dataset.tone)).toEqual([
      "found",
      "failed",
      "held",
    ])
    expect(results[0]).toHaveTextContent("Last try: 3 found")
    expect(results[1]).toHaveTextContent("Didn't work")
    expect(results[2]).toHaveTextContent("Held back in a try")
  })

  it("shows nothing before a try", () => {
    render(() => <WorkflowOutline blocks={outline} />)
    expect(screen.queryByTestId("workflow-outline-result")).toBeNull()
  })
})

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
