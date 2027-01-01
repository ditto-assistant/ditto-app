import { createSignal, flush } from "solid-js"
import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"

import type { OutlineBlock } from "@/api/recipes"
import {
  blockSentence,
  type UnsentEdits,
  WorkflowOutline,
} from "./WorkflowOutline"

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

  describe("when another change writes the outline again", () => {
    // New objects every time, as the server sends them.
    const fresh = (blocks: OutlineBlock[]): OutlineBlock[] =>
      JSON.parse(JSON.stringify(blocks))
    const mount = () => {
      const [blocks, setBlocks] = createSignal(fresh(planned))
      const [editable, setEditable] = createSignal(true)
      const onEdit = vi.fn()
      const unsent: UnsentEdits = new Set()
      render(() => (
        <WorkflowOutline
          blocks={blocks()}
          onEdit={editable() ? onEdit : undefined}
          unsent={unsent}
        />
      ))
      flush()
      return {
        onEdit,
        setEditable,
        waiting: () => [...unsent].flatMap((read) => read()?.text ?? []),
        rewrite: (next: OutlineBlock[]) => {
          setBlocks(fresh(next))
          flush()
        },
      }
    }
    const openChip = (name: string) => {
      fireEvent.click(screen.getByRole("button", { name }))
      flush()
      return screen.getByRole("textbox")
    }
    const type = (box: HTMLElement, value: string) => {
      fireEvent.input(box, { target: { value } })
      flush()
    }

    it("keeps the words typed on a step, even one that moved", () => {
      const { onEdit, rewrite, waiting } = mount()
      type(openChip("Change Google Calendar"), "Outlook")
      // A step was put before it, and takes its id.
      rewrite([
        block({ id: "get1", kind: "get", parts: [{ text: "Mail", slot: "" }] }),
        { ...planned[0], id: "get2" },
        planned[1],
      ])
      expect(screen.getByRole("textbox")).toHaveValue("Outlook")
      expect(waiting()).toEqual(["Outlook"])
      fireEvent.click(screen.getByRole("button", { name: "Change it" }))
      flush()
      expect(onEdit).toHaveBeenCalledWith({
        block: "get2",
        change: "Outlook",
        about: 'Get events from Google Calendar (the part "Google Calendar")',
      })
    })

    it("keeps a typed instruction when the step's sentence changes", () => {
      const { onEdit, rewrite } = mount()
      type(openChip("Change Write the agenda"), "List only meetings.")
      rewrite([
        planned[0],
        {
          ...planned[1],
          parts: [{ text: "Write a short agenda", slot: "instruction" }],
          detail: "List today's events briefly.",
        },
      ])
      expect(screen.getByRole("textbox")).toHaveValue("List only meetings.")
      // Its chip is a new button: closing the box still leads back to it.
      fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" })
      flush()
      expect(
        screen.getByRole("button", { name: "Change Write a short agenda" })
      ).toHaveFocus()
      expect(onEdit).not.toHaveBeenCalled()
    })

    it("closes a box nobody typed in, so it can't bring old words back", () => {
      const { rewrite } = mount()
      openChip("Change Write the agenda")
      rewrite([planned[0], { ...planned[1], detail: "Something else." }])
      expect(screen.queryByRole("textbox")).toBeNull()
    })

    it("keeps typed words when the outline can no longer be changed", () => {
      const { setEditable, waiting } = mount()
      type(openChip("Change Google Calendar"), "Outlook")
      setEditable(false)
      flush()
      expect(screen.getByRole("textbox")).toHaveValue("Outlook")
      expect(waiting()).toEqual(["Outlook"])
      expect(screen.getByRole("button", { name: "Change it" })).toBeDisabled()
    })
  })

  it("shows chips as plain text when nothing can be changed", () => {
    render(() => <WorkflowOutline blocks={planned} />)

    flush()
    expect(screen.queryByRole("button", { name: /^Change / })).toBeNull()
  })

  it("asks what a choice should be instead and sends it with the sentence it is in", async () => {
    const onEdit = vi.fn()
    render(() => <WorkflowOutline blocks={planned} onEdit={onEdit} />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Change Google Calendar" })
    )
    flush()

    const box = screen.getByRole("textbox")

    flush()
    expect(box).toHaveValue("")

    await fireEvent.input(box, { target: { value: "my work calendar only" } })
    flush()

    await fireEvent.click(screen.getByRole("button", { name: "Change it" }))
    flush()

    flush()
    expect(onEdit).toHaveBeenCalledWith({
      block: "get1",
      change: "my work calendar only",
      about: 'Get events from Google Calendar (the part "Google Calendar")',
    })

    flush()
    expect(screen.queryByTestId("workflow-outline-edit")).toBeNull()
  })

  it("opens what Ditto is told on the words themselves and sends them as typed", async () => {
    const onEdit = vi.fn()
    render(() => <WorkflowOutline blocks={planned} onEdit={onEdit} />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Change Write the agenda" })
    )
    flush()

    const box = screen.getByRole("textbox")

    flush()
    expect(box).toHaveValue("List today's events in order.")

    await fireEvent.input(box, {
      target: { value: "List only meetings with other people." },
    })
    flush()

    await fireEvent.click(screen.getByRole("button", { name: "Change it" }))
    flush()

    flush()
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
    flush()

    flush()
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
    flush()

    const box = screen.getByRole("textbox")

    await fireEvent.input(box, { target: { value: "my work calendar" } })
    flush()

    await fireEvent.keyDown(box, { key: "Enter" })
    flush()

    flush()
    expect(onEdit).toHaveBeenCalledTimes(1)

    flush()
    expect(pageKeys).not.toHaveBeenCalled()
    // Focus goes back to the chip the change was opened from.

    flush()
    expect(
      screen.getByRole("button", { name: "Change Google Calendar" })
    ).toHaveFocus()
  })

  it("leaves Enter on Change it and Cancel to press the button", async () => {
    render(() => <WorkflowOutline blocks={planned} onEdit={vi.fn()} />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Change Google Calendar" })
    )
    flush()

    const event = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    })
    screen.getByRole("button", { name: "Cancel" }).dispatchEvent(event)

    flush()
    expect(event.defaultPrevented).toBe(false)
  })

  it("keeps Enter as a new line in the longer box", async () => {
    const onEdit = vi.fn()
    render(() => <WorkflowOutline blocks={planned} onEdit={onEdit} />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Change Write the agenda" })
    )
    flush()

    const box = screen.getByRole("textbox")

    await fireEvent.keyDown(box, { key: "Enter" })
    flush()

    flush()
    expect(onEdit).not.toHaveBeenCalled()

    await fireEvent.keyDown(box, { key: "Enter", metaKey: true })
    flush()

    flush()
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
    flush()

    const event = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    })
    screen.getByRole("textbox").dispatchEvent(event)

    flush()
    expect(screen.queryByTestId("workflow-outline-edit")).toBeNull()

    flush()
    expect(event.defaultPrevented).toBe(true)

    flush()
    expect(pageKeys).not.toHaveBeenCalled()

    flush()
    expect(chip).toHaveFocus()
  })

  it("says on the block that it is being changed, and then that it was", () => {
    const { unmount } = render(() => (
      <WorkflowOutline blocks={planned} onEdit={vi.fn()} busy pending="get1" />
    ))

    const first = () => screen.getAllByTestId("workflow-outline-block")[0]

    flush()
    expect(
      within(first()).getByTestId("workflow-outline-pending")
    ).toHaveTextContent("Changing this…")
    unmount()
    render(() => (
      <WorkflowOutline blocks={planned} onEdit={vi.fn()} changed="get1" />
    ))

    flush()
    expect(
      within(first()).getByTestId("workflow-outline-changed")
    ).toHaveTextContent("Changed")

    flush()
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
    flush()

    flush()
    expect(screen.getByRole("button", { name: "Change it" })).toBeDisabled()

    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()

    flush()
    expect(screen.queryByTestId("workflow-outline-edit")).toBeNull()
    unmount()
    render(() => <WorkflowOutline blocks={planned} onEdit={onEdit} busy />)
    const busyChip = screen.getByRole("button", {
      name: "Change Google Calendar",
    })

    flush()
    expect(busyChip).toHaveAttribute("aria-disabled", "true")

    await fireEvent.click(busyChip)
    flush()

    flush()
    expect(screen.queryByTestId("workflow-outline-edit")).toBeNull()

    flush()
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

    flush()
    expect(results.map((r) => r.dataset.tone)).toEqual([
      "found",
      "failed",
      "held",
    ])

    flush()
    expect(results[0]).toHaveTextContent("Last try: 3 found")

    flush()
    expect(results[1]).toHaveTextContent("Didn't work")

    flush()
    expect(results[2]).toHaveTextContent("Held back in a try")
  })

  it("shows nothing before a try", () => {
    render(() => <WorkflowOutline blocks={outline} />)

    flush()
    expect(screen.queryByTestId("workflow-outline-result")).toBeNull()
  })
})

describe("WorkflowOutline", () => {
  it("reads each block as one sentence, in order", () => {
    render(() => <WorkflowOutline blocks={outline} />)
    const blocks = screen.getAllByTestId("workflow-outline-block")

    flush()
    expect(blocks.map((b) => b.dataset.kind)).toEqual([
      "get",
      "decide",
      "when",
      "do",
    ])

    flush()
    expect(blockSentence(outline[0])).toBe("Get events from Google Calendar")

    flush()
    expect(blocks[0]).toHaveTextContent("Get events from Google Calendar")
  })

  it("sets the person's choices apart from the rest of the sentence", () => {
    render(() => <WorkflowOutline blocks={outline} />)

    const first = screen.getAllByTestId("workflow-outline-block")[0]
    const chips = first.querySelectorAll("[data-slot]")

    flush()
    expect([...chips].map((c) => c.textContent)).toEqual([
      "events",
      "Google Calendar",
    ])
  })

  it("puts what a condition applies to inside it", () => {
    render(() => <WorkflowOutline blocks={outline} />)
    const when = screen.getAllByTestId("workflow-outline-block")[2]

    flush()
    expect(within(when).getByText(/Send it to you, using/)).toBeInTheDocument()
  })

  it("keeps an AI step's full instruction one tap away", async () => {
    render(() => <WorkflowOutline blocks={outline} />)

    flush()
    expect(screen.queryByText(/Look at today's events/)).toBeNull()
    const toggle = screen.getByRole("button", { name: "What Ditto is told" })

    flush()
    expect(toggle).toHaveAttribute("aria-expanded", "false")

    await fireEvent.click(toggle)
    flush()

    flush()
    expect(screen.getByText(/Look at today's events/)).toBeInTheDocument()

    flush()
    expect(toggle).toHaveAttribute("aria-expanded", "true")
  })
})
