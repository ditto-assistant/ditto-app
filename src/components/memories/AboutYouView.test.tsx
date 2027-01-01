import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  MemoryFact,
  MemoryFactList,
  MemoryFactPast,
} from "@/api/memoryFacts"
import AboutYouView from "./AboutYouView"
import type { ComponentProps } from "@solidjs/web"

const state = vi.hoisted(() => ({
  save: vi.fn(),
  remove: vi.fn(),
  undoRemove: vi.fn(),
  refetch: vi.fn(),
  viewSource: vi.fn(),
  notifyError: vi.fn(),
  toast: vi.fn(),
  track: vi.fn(),
  controller: undefined as unknown,
}))

vi.mock("@/hooks/useMemoryFacts", () => ({
  useMemoryFacts: () => state.controller,
}))
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({
    viewMemory: state.viewSource,
    isLoading: () => false,
  }),
}))
vi.mock("@/lib/analytics", () => ({ track: state.track }))
vi.mock("@/lib/errors", () => ({ notifyError: state.notifyError }))
vi.mock("@/lib/toast", () => ({ toast: state.toast }))
vi.mock("@/components/ui/button", () => ({
  Button: (props: ComponentProps<"button">) => <button {...props} />,
}))

const TOPICS = [
  { key: "name", label: "Names", multiple: false },
  { key: "home", label: "Home", multiple: false },
  { key: "health", label: "Health", multiple: true },
]

const fact = (extra: Partial<MemoryFact>): MemoryFact => ({
  id: "f1",
  topic: "home",
  entity: "self",
  value: "Denver",
  since: "2026-03-05T12:00:00Z",
  origin: "extracted",
  sourceMemoryId: "pair-1",
  ...extra,
})

function mount(
  facts: MemoryFact[],
  mode: "ready" | "loading" | "failed" | "off" = "ready",
  past: MemoryFactPast[] = []
) {
  const [list, setList] = createSignal<MemoryFactList | undefined>(
    mode === "ready" ? { topics: TOPICS, facts, past } : undefined
  )
  state.controller = {
    scope: () => "standard",
    sovereign: () => false,
    locked: () => false,
    enabled: () => mode !== "off",
    flagKnown: () => true,
    loading: () => mode === "loading",
    failed: () => mode === "failed",
    list,
    refetch: state.refetch,
    save: state.save,
    remove: state.remove,
    undoRemove: state.undoRemove,
  }
  return { ...render(() => <AboutYouView />), setList }
}

beforeEach(() => {
  for (const mock of [
    state.save,
    state.remove,
    state.undoRemove,
    state.refetch,
    state.viewSource,
    state.notifyError,
    state.toast,
    state.track,
  ])
    mock.mockReset()
  state.save.mockResolvedValue(fact({}))
  state.remove.mockResolvedValue("removal-1")
  state.undoRemove.mockResolvedValue(undefined)
})
afterEach(cleanup)

describe("AboutYouView", () => {
  it("groups facts by topic, labels who they are about and links the memory", () => {
    mount([
      fact({ id: "f1" }),
      fact({ id: "f2", topic: "name", entity: "baby", value: "Theo" }),
      fact({
        id: "f3",
        topic: "health",
        value: "asthma",
        origin: "user",
        sourceMemoryId: undefined,
      }),
    ])
    const names = screen.getByRole("region", { name: "Names" })
    expect(within(names).getByText("Baby")).toBeTruthy()
    expect(within(names).getByText("Theo")).toBeTruthy()

    const home = screen.getByRole("region", { name: "Home" })
    expect(within(home).getByText(/You said this on/)).toBeTruthy()
    fireEvent.click(
      within(home).getByRole("button", { name: "See the memory" })
    )
    flush()
    // By the memory's own id, in the main memory: the id the facts list
    // returns is not the one the source-pair route takes.
    expect(state.viewSource).toHaveBeenCalledWith("pair-1", "")

    const health = screen.getByRole("region", { name: "Health" })
    expect(within(health).getByText(/You added this on/)).toBeTruthy()
    expect(
      within(health).queryByRole("button", { name: "See the memory" })
    ).toBeNull()
  })

  it.each(["Add", "Correct", "Escape"])(
    "returns focus after canceling with %s",
    async (action) => {
      mount([
        fact({ id: "other", topic: "name", value: "Theo" }),
        fact({ id: "home" }),
      ])
      const trigger = () =>
        screen.getByRole("button", {
          name: action === "Add" ? "Add" : "Correct: Denver",
        })
      fireEvent.click(trigger())
      flush()
      await Promise.resolve()
      if (action === "Escape") {
        fireEvent.keyDown(screen.getByLabelText("Corrected value"), {
          key: "Escape",
        })
      } else {
        const cancel = screen.getByRole("button", { name: "Cancel" })
        cancel.focus()
        fireEvent.click(cancel)
      }
      flush()
      await waitFor(() => expect(trigger()).toHaveFocus())
      expect(fireEvent.keyDown(trigger(), { key: "Enter", repeat: true })).toBe(
        false
      )
      expect(fireEvent.keyDown(trigger(), { key: "Enter" })).toBe(true)
      expect(state.save).not.toHaveBeenCalled()
    }
  )

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    "keeps the correction draft when Escape belongs to the IME (%o)",
    (composition) => {
      mount([fact({})])
      fireEvent.click(screen.getByRole("button", { name: "Correct: Denver" }))
      flush()
      const input = screen.getByLabelText("Corrected value")
      fireEvent.input(input, { target: { value: "東京" } })
      fireEvent.keyDown(input, { key: "Escape", ...composition })
      flush()
      expect(screen.getByLabelText("Corrected value")).toHaveValue("東京")
      fireEvent.keyDown(input, { key: "Escape" })
      flush()
      expect(screen.queryByLabelText("Corrected value")).toBeNull()
      expect(state.save).not.toHaveBeenCalled()
    }
  )

  it("blocks only repeated Enter outside composition in a correction", () => {
    mount([fact({})])
    fireEvent.click(screen.getByRole("button", { name: "Correct: Denver" }))
    flush()
    const input = screen.getByLabelText("Corrected value")
    const held = { key: "Enter", repeat: true }
    expect(fireEvent.keyDown(input, held)).toBe(false)
    expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(true)
    expect(fireEvent.keyDown(input, { ...held, isComposing: true })).toBe(true)
    expect(fireEvent.keyDown(input, { ...held, keyCode: 229 })).toBe(true)
  })

  it.each(["Denver", " Denver "])(
    "returns focus after submitting an unchanged correction (%s)",
    async (value) => {
      mount([
        fact({ id: "other", topic: "name", value: "Theo" }),
        fact({ id: "home" }),
      ])
      const trigger = () =>
        screen.getByRole("button", { name: "Correct: Denver" })
      fireEvent.click(trigger())
      flush()
      await Promise.resolve()
      const input = screen.getByLabelText("Corrected value")
      fireEvent.input(input, { target: { value } })
      flush()
      fireEvent.submit(input.closest("form")!)
      flush()
      await waitFor(() => expect(trigger()).toHaveFocus())
      expect(state.save).not.toHaveBeenCalled()
      expect(state.remove).not.toHaveBeenCalled()
    }
  )

  it("corrects a fact in place", async () => {
    mount([fact({})])
    fireEvent.click(screen.getByRole("button", { name: "Correct: Denver" }))
    flush()
    const input = screen.getByLabelText("Corrected value") as HTMLInputElement
    expect(input.value).toBe("Denver")
    fireEvent.input(input, { target: { value: " Boulder " } })
    flush()
    fireEvent.submit(input.closest("form")!)
    flush()
    await waitFor(() =>
      expect(state.save).toHaveBeenCalledWith({
        topic: "home",
        entity: "self",
        value: "Boulder",
      })
    )
    expect(state.remove).not.toHaveBeenCalled()
  })

  it("correcting one of several values saves the new one before removing the old", async () => {
    mount([fact({ id: "h1", topic: "health", value: "astma" })])
    fireEvent.click(screen.getByRole("button", { name: "Correct: astma" }))
    flush()
    const input = screen.getByLabelText("Corrected value")
    fireEvent.input(input, { target: { value: "asthma" } })
    flush()
    fireEvent.submit(input.closest("form")!)
    flush()
    await waitFor(() => expect(state.remove).toHaveBeenCalledWith("h1"))
    expect(state.save.mock.invocationCallOrder[0]).toBeLessThan(
      state.remove.mock.invocationCallOrder[0]
    )
  })

  it("says so when the new value saved but the old one could not be removed", async () => {
    state.remove.mockRejectedValue(new Error("boom"))
    mount([fact({ id: "h1", topic: "health", value: "astma" })])
    fireEvent.click(screen.getByRole("button", { name: "Correct: astma" }))
    flush()
    const input = screen.getByLabelText("Corrected value")
    fireEvent.input(input, { target: { value: "asthma" } })
    flush()
    fireEvent.submit(input.closest("form")!)
    flush()
    await waitFor(() => expect(state.notifyError).toHaveBeenCalled())
    expect(state.save).toHaveBeenCalled()
    const [, , options] = state.notifyError.mock.calls[0] as [
      unknown,
      unknown,
      { operation: string },
    ]
    expect(options.operation).toMatch(/couldn't remove the old one/)
    // The edit is closed: the new value is saved.
    expect(screen.queryByLabelText("Corrected value")).toBeNull()
  })

  it("keeps drafts per fact until canceled or saved", async () => {
    mount([fact({}), fact({ id: "f2", topic: "name", value: "River" })])
    const open = (value: string) => {
      fireEvent.click(screen.getByRole("button", { name: `Correct: ${value}` }))
      flush()
      return screen.getByLabelText("Corrected value")
    }
    fireEvent.input(open("Denver"), { target: { value: "Boulder" } })
    flush()
    fireEvent.input(open("River"), { target: { value: "Sky" } })
    flush()
    const city = open("Denver")
    expect(city).toHaveValue("Boulder")
    fireEvent.keyDown(city, { key: "Escape" })
    flush()
    expect(open("Denver")).toHaveValue("Denver")
    expect(state.save).not.toHaveBeenCalled()
    const name = open("River")
    expect(name).toHaveValue("Sky")
    fireEvent.submit(name.closest("form")!)
    await waitFor(() =>
      expect(screen.queryByLabelText("Corrected value")).toBeNull()
    )
    // The mock still returns the old list after a successful save.
    expect(open("River")).toHaveValue("River")
  })

  it("keeps another correction from starting while a save is pending", async () => {
    const save = Promise.withResolvers<MemoryFact>()
    state.save.mockReturnValueOnce(save.promise)
    mount([fact({}), fact({ id: "f2", topic: "name", value: "River" })])
    fireEvent.click(screen.getByRole("button", { name: "Correct: Denver" }))
    flush()
    const input = screen.getByLabelText("Corrected value")
    fireEvent.input(input, { target: { value: "Boulder" } })
    flush()
    const form = input.closest("form")!
    fireEvent.submit(form)
    flush()
    const edit = screen.getByRole("button", { name: "Correct: River" })
    expect.soft(edit).toBeDisabled()
    expect
      .soft(screen.getByRole("button", { name: "Remove: River" }))
      .toBeDisabled()
    fireEvent.submit(form)
    flush()
    expect.soft(state.save).toHaveBeenCalledTimes(1)
    save.resolve(fact({ value: "Boulder" }))
    await waitFor(() => expect(edit).toBeEnabled())
    expect(screen.queryByLabelText("Corrected value")).toBeNull()
  })

  it("keeps the submitted correction available after Escape and a failed save", async () => {
    const save = Promise.withResolvers<MemoryFact>()
    state.save.mockReturnValueOnce(save.promise)
    mount([fact({})])
    fireEvent.click(screen.getByRole("button", { name: "Correct: Denver" }))
    flush()
    const input = screen.getByLabelText("Corrected value")
    fireEvent.input(input, { target: { value: "Boulder" } })
    flush()
    fireEvent.submit(input.closest("form")!)
    flush()
    expect.soft(input).toHaveAttribute("readonly")
    fireEvent.keyDown(input, { key: "Escape" })
    flush()
    save.reject(new Error("offline"))
    await waitFor(() => expect(state.notifyError).toHaveBeenCalled())
    expect(screen.getByLabelText("Corrected value")).toHaveValue("Boulder")
    expect(input).not.toHaveAttribute("readonly")
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled()
  })

  it("a failed correction leaves the old value in place", async () => {
    state.save.mockRejectedValue(new Error("boom"))
    mount([fact({ id: "h1", topic: "health", value: "astma" })])
    fireEvent.click(screen.getByRole("button", { name: "Correct: astma" }))
    flush()
    const input = screen.getByLabelText("Corrected value")
    fireEvent.input(input, { target: { value: "asthma" } })
    flush()
    fireEvent.submit(input.closest("form")!)
    flush()
    await waitFor(() => expect(state.notifyError).toHaveBeenCalled())
    expect(state.remove).not.toHaveBeenCalled()
  })

  it("removes a fact and offers to undo it", async () => {
    mount([fact({ id: "f2", topic: "name", entity: "baby", value: "Theo" })])
    fireEvent.click(screen.getByRole("button", { name: "Remove: Baby: Theo" }))
    flush()
    await waitFor(() => expect(state.remove).toHaveBeenCalledWith("f2"))
    await waitFor(() => expect(state.toast).toHaveBeenCalled())
    const [, options] = state.toast.mock.calls[0] as [
      string,
      { action: { label: string; onClick: () => void } },
    ]
    expect(options.action.label).toBe("Undo")
    options.action.onClick()
    await waitFor(() =>
      expect(state.undoRemove).toHaveBeenCalledWith("removal-1")
    )
    // Undo takes the removal back; it does not write a new fact.
    expect(state.save).not.toHaveBeenCalled()
  })

  it("adds a fact from the form", async () => {
    mount([])
    expect(screen.getByText(/Nothing here yet/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Add" }))
    flush()
    const form = screen.getByRole("form", { name: "Add something about you" })
    fireEvent.change(within(form).getByLabelText("Topic"), {
      target: { value: "home" },
    })
    flush()
    fireEvent.input(within(form).getByLabelText("What Ditto should know"), {
      target: { value: "Denver" },
    })
    flush()
    fireEvent.submit(form)
    flush()
    await waitFor(() =>
      expect(state.save).toHaveBeenCalledWith({
        topic: "home",
        entity: "",
        value: "Denver",
      })
    )
  })

  it.each([false, true])(
    "returns focus after Add unless focus moved while saving (moved: %s)",
    async (moved) => {
      const pending = Promise.withResolvers<MemoryFact>()
      state.save.mockReturnValueOnce(pending.promise)
      const { setList } = mount([fact({})])
      render(() => <button type="button">Back to agents</button>)
      fireEvent.click(screen.getByRole("button", { name: "Add" }))
      flush()
      await Promise.resolve()
      const form = screen.getByRole("form", { name: "Add something about you" })
      const value = within(form).getByLabelText("What Ditto should know")
      expect(value).toHaveFocus()
      fireEvent.input(value, { target: { value: "Boulder" } })
      flush()
      fireEvent.submit(form)
      flush()
      const other = screen.getByRole("button", { name: "Back to agents" })
      if (moved) other.focus()
      const saved = fact({ value: "Boulder" })
      setList(undefined)
      flush()
      setList({ topics: TOPICS, facts: [saved], past: [] })
      flush()
      await Promise.resolve()
      if (moved) expect(other).toHaveFocus()
      pending.resolve(saved)
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Add" })).toBeVisible()
      )
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve())
      )
      expect(
        moved ? other : screen.getByRole("button", { name: "Add" })
      ).toHaveFocus()
    }
  )

  it("protects every submitted Add field until the save settles and permits retry", async () => {
    const pending = Promise.withResolvers<MemoryFact>()
    state.save.mockReturnValueOnce(pending.promise)
    mount([fact({})])
    fireEvent.click(screen.getByRole("button", { name: "Add" }))
    flush()
    const form = screen.getByRole("form", { name: "Add something about you" })
    const topic = within(form).getByLabelText("Topic")
    const entity = within(form).getByLabelText("Who or what it's about")
    const value = within(form).getByLabelText("What Ditto should know")
    fireEvent.change(topic, { target: { value: "home" } })
    fireEvent.input(entity, { target: { value: "friend" } })
    fireEvent.input(value, { target: { value: "Boulder" } })
    flush()
    fireEvent.submit(form)
    flush()
    expect.soft(topic).toBeDisabled()
    expect.soft(entity).toHaveAttribute("readonly")
    expect.soft(value).toHaveAttribute("readonly")
    expect(within(form).getByRole("button", { name: "Cancel" })).toBeDisabled()
    fireEvent.submit(form)
    flush()
    expect(state.save).toHaveBeenCalledTimes(1)

    pending.reject(new Error("offline"))
    await waitFor(() =>
      expect(within(form).getByRole("button", { name: "Save" })).toBeEnabled()
    )
    expect(topic).toBeEnabled()
    expect(state.notifyError).toHaveBeenCalledOnce()
    expect(topic).toHaveValue("home")
    expect(entity).toHaveValue("friend")
    expect(value).toHaveValue("Boulder")
    expect(entity).not.toHaveAttribute("readonly")
    expect(value).not.toHaveAttribute("readonly")
    fireEvent.input(value, { target: { value: "Aurora" } })
    flush()
    fireEvent.submit(form)
    flush()
    await waitFor(() => expect(form).not.toBeInTheDocument())
    expect(state.save).toHaveBeenLastCalledWith({
      topic: "home",
      entity: "friend",
      value: "Aurora",
    })
  })

  it("reports a failed change and keeps the fact", async () => {
    state.remove.mockRejectedValue(new Error("boom"))
    mount([fact({})])
    fireEvent.click(screen.getByRole("button", { name: "Remove: Denver" }))
    flush()
    await waitFor(() => expect(state.notifyError).toHaveBeenCalled())
    expect(state.toast).not.toHaveBeenCalled()
    expect(screen.getByText("Denver")).toBeTruthy()
  })

  it("shows loading, an error with retry, and nothing when the flag is off", () => {
    mount([], "loading")
    expect(screen.getByRole("status")).toBeTruthy()
    cleanup()

    mount([], "failed")
    fireEvent.click(screen.getByRole("button", { name: /try again|retry/i }))
    flush()
    expect(state.refetch).toHaveBeenCalled()
    cleanup()

    mount([], "off")
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull()
  })

  it("does not say a name twice when the label carries it", () => {
    mount([
      fact({ id: "c1", topic: "name", entity: "cat nala", value: "Nala" }),
      fact({ id: "c2", topic: "name", entity: "wife", value: "Eileen" }),
    ])
    expect(
      screen.getByRole("button", { name: "Correct: Cat: Nala" })
    ).toBeTruthy()
    expect(
      screen.getByRole("button", { name: "Correct: Wife: Eileen" })
    ).toBeTruthy()
  })

  it("still shows a list saved before history existed", () => {
    // The persisted query cache hands back what an older app version saved,
    // without the fields added since.
    const saved = {
      topics: TOPICS,
      facts: [fact({})],
    } as unknown as MemoryFactList
    const [list] = createSignal<MemoryFactList | undefined>(saved)
    mount([fact({})])
    cleanup()
    state.controller = { ...(state.controller as object), list }
    render(() => <AboutYouView />)
    expect(screen.getByRole("region", { name: "Home" }).textContent).toContain(
      "Denver"
    )
    expect(screen.queryByTestId("about-you-past")).toBeNull()
  })

  it("says when a fact was first said, and shows what came before", () => {
    mount(
      [
        fact({
          id: "h1",
          value: "Manchester",
          since: "2026-08-01T12:00:00Z",
          firstSaid: "2026-06-01T12:00:00Z",
        }),
      ],
      "ready",
      [
        {
          topic: "home",
          entity: "self",
          value: "Leeds",
          from: "2026-01-15T12:00:00Z",
          until: "2026-06-01T12:00:00Z",
          how: "changed",
        },
        // A topic with nothing current still shows its history.
        {
          topic: "health",
          entity: "self",
          value: "asthma",
          from: "2025-03-15T12:00:00Z",
          until: "2026-02-15T12:00:00Z",
          how: "ended",
        },
      ]
    )
    const home = screen.getByRole("region", { name: "Home" })
    expect(home.textContent).toMatch(/first said this on/)
    const before = within(home).getByTestId("about-you-past")
    expect(before.textContent).toContain("Leeds")
    expect(before.textContent).toMatch(/then changed/)
    // History is never a fact you can correct or remove.
    expect(
      within(before).queryByRole("button", { name: /Correct|Remove/ })
    ).toBeNull()
    const health = screen.getByRole("region", { name: "Health" })
    expect(within(health).getByTestId("about-you-past").textContent).toMatch(
      /asthma.*then ended/
    )
  })

  it("says so while earlier conversations are still being read", () => {
    mount([fact({})])
    expect(screen.queryByTestId("about-you-history-pending")).toBeNull()
    cleanup()

    const [list] = createSignal<MemoryFactList | undefined>({
      topics: TOPICS,
      facts: [],
      past: [],
      historyPending: true,
    })
    state.controller = { ...(state.controller as object), list }
    render(() => <AboutYouView />)
    expect(screen.getByTestId("about-you-history-pending")).toBeTruthy()
  })

  it("offers topic shortcuts once the list is long, and not before", () => {
    const short = mount([fact({})])
    expect(
      screen.queryByRole("navigation", { name: "Jump to a topic" })
    ).toBeNull()
    short.unmount()

    const many: MemoryFact[] = []
    for (let i = 0; i < 6; i++) {
      many.push(
        fact({
          id: `n${i}`,
          topic: "name",
          entity: `friend ${i}`,
          value: `Name ${i}`,
        })
      )
      many.push(
        fact({
          id: `h${i}`,
          topic: "health",
          entity: "self",
          value: `Condition ${i}`,
        })
      )
    }
    for (let i = 0; i < 3; i++) {
      many.push(
        fact({
          id: `c${i}`,
          topic: "home",
          entity: `cousin ${i}`,
          value: `City ${i}`,
        })
      )
    }
    mount(many)
    const nav = screen.getByRole("navigation", { name: "Jump to a topic" })
    expect(
      within(nav)
        .getAllByRole("button")
        .map((b) => b.textContent)
    ).toEqual(["Names6", "Home3", "Health6"])

    const health = document.getElementById("about-you-topic-health")
    expect(health).not.toBeNull()
    const scrollIntoView = vi.fn()
    health!.scrollIntoView = scrollIntoView
    fireEvent.click(within(nav).getByRole("button", { name: /Health/ }))
    flush()
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
  })
})
