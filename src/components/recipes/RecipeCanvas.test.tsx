/// <reference lib="dom" />
import { createSignal, flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  type CanvasEdgeVM,
  type CanvasNodeVM,
  RecipeCanvas,
} from "./RecipeCanvas"

const nodes: CanvasNodeVM[] = [
  { key: "a", kind: "agentic", name: "Step 1", outputKey: "step1" },
  { key: "b", kind: "agentic", name: "Step 2" },
]
const spine: CanvasEdgeVM = { from: "a", to: "b", kind: "seq" }
const loop: CanvasEdgeVM = {
  from: "b",
  to: "a",
  kind: "loop_back",
  guardLabel: "step1 is no or empty",
  maxIterations: 3,
}

// jsdom has no layout or pointer capture. Canvas points equal client points.
beforeEach(() => {
  HTMLElement.prototype.setPointerCapture = vi.fn()
  HTMLElement.prototype.releasePointerCapture = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const card = (key: string) =>
  document.querySelector<HTMLElement>(`[data-node-key="${key}"]`)!

// Drags step 2's bottom dot onto step 1.
function dragSecondOntoFirst(container: HTMLElement) {
  const dot = container.querySelectorAll(".cursor-crosshair")[1]
  fireEvent.pointerDown(dot, { pointerId: 1 })
  const target = {
    pointerId: 1,
    clientX: parseFloat(card("a").style.left) + 20,
    clientY: parseFloat(card("a").style.top) + 20,
  }
  fireEvent.pointerUp(window, target)
  flush()
}

function openLoopForm() {
  const onConnect = vi.fn()
  const { container } = render(() => (
    <RecipeCanvas
      nodes={nodes}
      edges={[]}
      contextKeys={["inputs.topic", "step1"]}
      onConnect={onConnect}
    />
  ))
  dragSecondOntoFirst(container)
  fireEvent.click(screen.getByRole("button", { name: /Loop back/ }))
  flush()
  return { onConnect, dialog: within(screen.getByRole("dialog")) }
}

describe("the loop form (DITTO-4935)", () => {
  it("takes focus and names the conditions in words", async () => {
    const { dialog } = openLoopForm()
    const key = dialog.getByLabelText("Step result or input to check")
    await waitFor(() => expect(document.activeElement).toBe(key))
    expect(key.getAttribute("placeholder")).toBe("e.g. inputs.topic")
    const options = within(dialog.getByLabelText("Condition"))
      .getAllByRole("option")
      .map((o) => o.textContent)
    expect(options).toContain("is greater than")
    expect(options.join(" ")).not.toMatch(/truthy|falsy|_|\bgt\b|\blt\b/)
  })

  it("warns about a key nothing provides, and still connects", async () => {
    const { dialog, onConnect } = openLoopForm()
    const key = dialog.getByLabelText("Step result or input to check")
    fireEvent.input(key, { target: { value: "ste" } })
    flush()
    expect(dialog.queryByText(/No step or input here/)).toBeNull()
    fireEvent.input(key, { target: { value: "nothing here" } })
    flush()
    expect(
      dialog.getByText(/No step or input here is called “nothing here”/)
    ).toBeTruthy()

    fireEvent.click(dialog.getByRole("button", { name: "Connect" }))
    flush()
    expect(onConnect).toHaveBeenCalledWith(
      "b",
      "a",
      "loop_back",
      { key: "nothing here", op: "truthy", value: "", otherwise: "skip" },
      3
    )
    await waitFor(() => expect(document.activeElement).toBe(card("b")))
  })

  it("closes the suggestions on the first Escape and the form on the second", () => {
    const { dialog } = openLoopForm()
    const key = dialog.getByLabelText("Step result or input to check")
    fireEvent.focus(key)
    fireEvent.input(key, { target: { value: "step" } })
    flush()
    fireEvent.keyDown(key, { key: "Escape" })
    flush()
    expect(screen.queryByRole("dialog")).toBeTruthy()
    fireEvent.keyDown(key, { key: "Escape" })
    flush()
    expect(screen.queryByRole("dialog")).toBeNull()
  })
})

describe("card and label layout (DITTO-4936)", () => {
  it("makes every card as tall as the tallest one's content", () => {
    let measure = () => {}
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          measure = cb
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    render(() => <RecipeCanvas nodes={nodes} edges={[]} />)
    const before = parseFloat(card("a").style.height)
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(
      before + 40
    )
    measure()
    flush()
    expect(parseFloat(card("a").style.height)).toBe(before + 42)
    expect(card("b").style.height).toBe(card("a").style.height)
  })

  it("moves the cards right to make room for a loop, and updates its label", () => {
    const [edges, setEdges] = createSignal<CanvasEdgeVM[]>([spine])
    render(() => (
      <RecipeCanvas nodes={nodes} edges={edges()} onRemoveEdge={vi.fn()} />
    ))
    const left = parseFloat(card("a").style.left)
    setEdges([spine, loop])
    flush()
    expect(parseFloat(card("a").style.left)).toBeGreaterThan(left)
    expect(screen.getByText(/≤3 step1 is no or empty/)).toBeTruthy()

    setEdges([spine, { ...loop, maxIterations: 5 }])
    flush()
    expect(screen.getByText(/≤5 step1 is no or empty/)).toBeTruthy()
  })

  it("puts a labelled connection's remove button beside its label", () => {
    const onRemoveEdge = vi.fn()
    render(() => (
      <RecipeCanvas
        nodes={nodes}
        edges={[spine, loop]}
        onRemoveEdge={onRemoveEdge}
      />
    ))
    const remove = screen.getByRole("button", {
      name: "Remove connection from Step 2 to Step 1",
    })
    expect(remove.className).toContain("right-full")
    expect(remove.parentElement?.textContent).toContain("≤3")
    fireEvent.click(remove)
    expect(onRemoveEdge).toHaveBeenCalledWith("b", "a")
    expect(screen.getAllByRole("button", { name: /^Remove/ })).toHaveLength(2)
  })
})

describe("branching from an ordinary step (DITTO-4945)", () => {
  it("explains the added step and asks for a value the check can use", () => {
    const onConnect = vi.fn()
    const { container } = render(() => (
      <RecipeCanvas
        nodes={nodes}
        edges={[]}
        contextKeys={["step1"]}
        onConnect={onConnect}
      />
    ))
    dragSecondOntoFirst(container)
    fireEvent.click(screen.getByRole("button", { name: /Branch if/ }))
    flush()
    const dialog = within(screen.getByRole("dialog"))
    expect(dialog.getByText(/A separate step does the choosing/)).toBeTruthy()
    const connect = dialog.getByRole<HTMLButtonElement>("button", {
      name: "Connect",
    })
    fireEvent.input(dialog.getByLabelText("Step result or input to check"), {
      target: { value: "step1" },
    })
    fireEvent.change(dialog.getByLabelText("Condition"), {
      target: { value: "gt" },
    })
    flush()
    expect(connect.disabled).toBe(true)
    expect(dialog.getByText("Enter a number to compare with.")).toBeTruthy()
    fireEvent.input(dialog.getByLabelText("Value"), {
      target: { value: "5" },
    })
    flush()
    expect(connect.disabled).toBe(false)
    fireEvent.click(connect)
    flush()
    expect(onConnect).toHaveBeenCalledWith(
      "b",
      "a",
      "branch",
      { key: "step1", op: "gt", value: "5", otherwise: "skip" },
      3
    )
  })
})

describe("picking a suggestion in the connection form (DITTO-4957)", () => {
  it.each([/Branch if/, /Loop back/])("keeps the form open: %s", (choice) => {
    const { container } = render(() => (
      <RecipeCanvas
        nodes={nodes}
        edges={[]}
        contextKeys={["step1", "step2"]}
        onConnect={vi.fn()}
      />
    ))
    dragSecondOntoFirst(container)
    fireEvent.click(screen.getByRole("button", { name: choice }))
    flush()
    const input = screen.getByLabelText<HTMLInputElement>(
      "Step result or input to check"
    )
    input.focus()
    flush()
    // A real press, with the list free to update between its events.
    const option = screen.getByRole("button", { name: "step1" })
    fireEvent.pointerDown(option)
    flush()
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect(option.isConnected).toBe(true)
    fireEvent.click(option)
    flush()
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect(input.value).toBe("step1")
    expect(document.activeElement).toBe(input)
    expect(screen.queryByRole("button", { name: "step2" })).toBeNull()
  })
})

describe("a connection that passes a step (DITTO-4946)", () => {
  const three: CanvasNodeVM[] = [
    ...nodes,
    { key: "c", kind: "agentic", name: "Step 3" },
  ]
  const edges: CanvasEdgeVM[] = [
    spine,
    { from: "b", to: "c", kind: "seq" },
    { from: "a", to: "c", kind: "branch", guardLabel: "step1 exists" },
  ]

  it("keeps its label beside the card, and opens when it is clicked", () => {
    const onSelectEdge = vi.fn()
    render(() => (
      <RecipeCanvas
        nodes={three}
        edges={edges}
        onRemoveEdge={vi.fn()}
        onSelectEdge={onSelectEdge}
      />
    ))
    const label = screen.getByText("step1 exists")
    const b = card("b").style
    expect(parseFloat(label.parentElement!.style.left)).toBeGreaterThan(
      parseFloat(b.left) + parseFloat(b.width)
    )
    fireEvent.click(label)
    expect(onSelectEdge).toHaveBeenCalledWith("a", "c")
  })
})

describe("adding a step in the list view (DITTO-5172)", () => {
  const listGap = () => {
    render(() => (
      <RecipeCanvas
        nodes={nodes}
        edges={[]}
        density="compact"
        onAddAfter={vi.fn()}
      />
    ))
    const px = (value: string) => parseFloat(value)
    const above = px(card("a").style.top) + px(card("a").style.height)
    const below = px(card("b").style.top)
    const button = screen.getByRole("button", { name: "Add a step here" })
    return { above, below, middle: px(button.style.top) }
  }

  it("puts the + between the two cards", () => {
    const { above, below, middle } = listGap()
    expect(middle).toBe((above + below) / 2)
    expect(below - above).toBeGreaterThanOrEqual(22)
  })

  it("leaves room for a 44px button on a phone", () => {
    const original = window.matchMedia
    vi.stubGlobal("matchMedia", (query: string) => ({
      ...original(query),
      matches: query.includes("max-width"),
    }))
    const { above, below, middle } = listGap()
    expect(middle).toBe((above + below) / 2)
    expect(below - above).toBeGreaterThanOrEqual(44)
  })
})
