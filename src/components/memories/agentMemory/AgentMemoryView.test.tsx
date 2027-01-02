import { readFileSync } from "node:fs"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AgentMemoryRow from "./AgentMemoryRow"
import AgentMemoryView from "./AgentMemoryView"

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  kgId: "" as string | undefined,
}))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: mocks.fetch }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }), isLoading: () => false }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kgId,
}))

const solar = { id: "s1", name: "Solar", description: "Roof array.", count: 60 }
const tariffs = { id: "s2", name: "Tariffs", description: "", count: 3 }
const warranty = { id: "s3", name: "Warranty", description: "", count: 1 }
const memory = {
  id: "m1",
  title: "Panel count",
  text: "Twelve panels fit.",
  timestamp: new Date("2026-04-01T12:00:00Z"),
  private: true,
}
let overview: object
let urls: string[]

beforeEach(() => {
  overview = {
    topics: [solar, tariffs, warranty],
    groups: [
      {
        name: "Solar",
        topicIds: ["s1", "s2"],
        links: [{ a: "s1", b: "s2", count: 3 }],
        count: 61,
      },
      { name: "", topicIds: ["s3"], links: [], count: 1 },
    ],
    total: 63,
    privateTotal: 4,
  }
  urls = []
  mocks.kgId = ""
  // The cloud needs a size to lay out in; jsdom reports none.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(360)
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(420)
  mocks.fetch.mockReset()
  mocks.fetch.mockImplementation(async (input: string | { url: unknown }) => {
    const url = typeof input === "string" ? input : String(input.url)
    urls.push(url)
    if (url.includes("/memory")) return overview
    if (url.endsWith("memories?subjectId=s2"))
      return {
        memories: [{ ...memory, id: "m2", title: "Night rate" }],
        partial: false,
      }
    if (url.includes("subjectId="))
      return { memories: [memory], partial: false }
    return {
      memories: url.includes("q=panel") ? [memory] : [],
      partial: false,
    }
  })
})
afterEach(() => vi.restoreAllMocks())

function mount(ui: () => ReturnType<typeof AgentMemoryRow>) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <Loading>{ui()}</Loading>
    </QueryClientProvider>
  ))
}
const onBack = vi.fn()
const mountView = (name = "Planner") =>
  mount(() => (
    <AgentMemoryView
      agentId="agent 1"
      name={name}
      color="#5CE1E6"
      onToggleExpanded={() => {}}
      onBack={onBack}
      onClose={() => {}}
    />
  ))

describe("AgentMemoryView", () => {
  it.each([false, true])(
    "wraps long agent labels in the overview (empty: %s)",
    async (empty) => {
      const style = document.createElement("style")
      style.textContent = readFileSync(
        "src/components/memories/agentMemory/AgentMemory.css",
        "utf8"
      )
      document.head.append(style)
      try {
        if (empty)
          overview = { topics: [], groups: [], total: 0, privateTotal: 0 }
        const name = "W".repeat(90) + " · search"
        mountView(name)
        const heading = await screen.findByRole("heading", {
          name: name + "'s memory",
        })
        expect(getComputedStyle(heading).whiteSpace).toBe("normal")
        expect(getComputedStyle(heading).overflowWrap).toBe("anywhere")
        if (empty) {
          const message = await screen.findByText(
            "What you tell " + name + " from now on shows up here."
          )
          expect(getComputedStyle(message).overflowWrap).toBe("anywhere")
        } else {
          fireEvent.click(
            await screen.findByRole("button", { name: /^Solar, 61/ })
          )
          const group = await screen.findByRole("heading", {
            level: 2,
            name: "Solar",
          })
          expect(getComputedStyle(group).whiteSpace).toBe("nowrap")
        }
      } finally {
        style.remove()
      }
    }
  )

  it("wraps long topic labels and descriptions in memory search", async () => {
    const style = document.createElement("style")
    style.textContent = readFileSync(
      "src/components/memories/agentMemory/AgentMemory.css",
      "utf8"
    )
    document.head.append(style)
    try {
      const name = "Solar" + "W".repeat(72)
      const description = "https://example.com/" + "w".repeat(80)
      overview = {
        ...overview,
        topics: [{ ...solar, name, description }, tariffs, warranty],
      }
      mountView()
      fireEvent.input(await screen.findByRole("searchbox"), {
        target: { value: "Solar" },
      })
      const chip = await screen.findByRole("button", { name })
      expect.soft(getComputedStyle(chip).overflowWrap).toBe("anywhere")
      fireEvent.click(chip)
      const text = await screen.findByText(description)
      expect(getComputedStyle(text).overflowWrap).toBe("anywhere")
    } finally {
      style.remove()
    }
  })

  it("blocks only repeated Enter outside composition on memory navigation buttons", async () => {
    mountView()
    mount(() => <AgentMemoryRow agentId="a" onOpen={() => {}} />)
    const buttons = [
      await screen.findByRole("button", { name: /^Solar, 61/ }),
      screen.getByRole("button", { name: "Back" }),
      await screen.findByRole("button", { name: /^Memory/ }),
    ]
    const held = { key: "Enter", repeat: true }
    for (const button of buttons) {
      expect.soft(await fireEvent.keyDown(button, held)).toBe(false)
      expect(
        await fireEvent.keyDown(button, { ...held, isComposing: true })
      ).toBe(true)
      expect(await fireEvent.keyDown(button, { key: "Enter" })).toBe(true)
      expect(await fireEvent.keyDown(button, { key: " ", repeat: true })).toBe(
        true
      )
    }
  })

  it("reads nothing until the active space is known", async () => {
    vi.useFakeTimers()
    try {
      mocks.kgId = undefined
      mountView()
      await vi.advanceTimersByTimeAsync(100)
      expect(urls).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it("ignores held Enter on expand, topic and memory toggles", async () => {
    mountView()
    fireEvent.click(await screen.findByRole("button", { name: /^Solar, 61/ }))
    const summary = (await screen.findByText("Panel count")).closest("summary")!
    const topic = screen.getByRole("button", { name: "Tariffs, 3 memories" })
    const expand = screen.getByRole("button", { name: "Expand" })
    const held = { key: "Enter", repeat: true }
    for (const toggle of [expand, topic, summary]) {
      expect.soft(fireEvent.keyDown(toggle, held)).toBe(false)
      expect(fireEvent.keyDown(toggle, { ...held, isComposing: true })).toBe(
        true
      )
      expect(fireEvent.keyDown(toggle, { key: "Enter" })).toBe(true)
      expect(fireEvent.keyDown(toggle, { key: " " })).toBe(true)
    }
  })

  it("opens a group, follows one topic in it and comes back", async () => {
    mountView()
    fireEvent.click(await screen.findByRole("button", { name: /^Solar, 61/ }))
    expect(await screen.findByText("Panel count")).toBeTruthy()
    expect(screen.getByText("Latest 1 of 61 memories")).toBeTruthy()
    expect(screen.getByText("Private")).toBeTruthy()
    expect(
      urls.some((url) =>
        url.includes("agent%201/memories?subjectId=s1&subjectId=s2")
      )
    ).toBe(true)

    const tariffsDot = screen.getByRole("button", {
      name: "Tariffs, 3 memories",
    })
    fireEvent.click(tariffsDot)
    expect(await screen.findByRole("heading", { name: "Tariffs" })).toBeTruthy()
    expect(tariffsDot.getAttribute("aria-pressed")).toBe("true")
    expect(await screen.findByText("Night rate")).toBeTruthy()
    expect(screen.queryByText("Panel count")).toBeNull()
    fireEvent.click(tariffsDot)
    expect(
      await screen.findByRole("heading", { name: "Memories" })
    ).toBeTruthy()
    expect(await screen.findByText("Panel count")).toBeTruthy()
    expect(screen.queryByText("Night rate")).toBeNull()

    // Leaving from a topic must not keep its list for the group.
    fireEvent.click(tariffsDot)
    expect(await screen.findByText("Night rate")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Back" }))
    fireEvent.click(await screen.findByRole("button", { name: /^Solar, 61/ }))
    expect(await screen.findByText("Panel count")).toBeTruthy()
    expect(screen.queryByText("Night rate")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Back" }))
    expect(
      await screen.findByRole("button", { name: /^Solar, 61/ })
    ).toBeTruthy()
    expect(onBack).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Back" }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it("opens a topic found by search inside its group", async () => {
    mountView()
    expect(
      await screen.findByRole("button", { name: "Other subjects, 1 memory" })
    ).toBeTruthy()
    fireEvent.input(screen.getByRole("searchbox"), {
      target: { value: "warr" },
    })
    fireEvent.click(await screen.findByRole("button", { name: "Warranty" }))
    expect(
      await screen.findByRole("heading", { name: "Other subjects" })
    ).toBeTruthy()
    expect(screen.getByRole("heading", { name: "Warranty" })).toBeTruthy()
  })

  it("keeps the search when coming back from a topic it found", async () => {
    mountView()
    const field = () => screen.findByRole<HTMLInputElement>("searchbox")
    fireEvent.input(await field(), { target: { value: "panel" } })
    await screen.findByText("Panel count")
    fireEvent.input(await field(), { target: { value: "ar" } })
    fireEvent.click(await screen.findByRole("button", { name: "Warranty" }))
    await screen.findByRole("heading", { name: "Warranty" })
    expect(screen.queryByRole("searchbox")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Back" }))
    expect((await field()).value).toBe("ar")
    const chip = screen.getByRole("button", { name: "Warranty" })
    expect(screen.getByRole("button", { name: "Solar" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^Solar, 61/ })).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(chip))

    // Emptying the field brings the groups back, and they open as before.
    fireEvent.input(await field(), { target: { value: "" } })
    fireEvent.click(await screen.findByRole("button", { name: /^Solar, 61/ }))
    await screen.findByRole("heading", { level: 2, name: "Solar" })
    fireEvent.click(screen.getByRole("button", { name: "Back" }))
    const bubble = await screen.findByRole("button", { name: /^Solar, 61/ })
    await waitFor(() => expect(document.activeElement).toBe(bubble))
  })

  it.each(["keyboard", "pointer", "moved"])(
    "keeps topic list retry focus predictable for %s",
    async (input) => {
      mountView()
      const group = await screen.findByRole("button", { name: /^Solar, 61/ })
      mocks.fetch.mockRejectedValueOnce(new Error("offline"))
      fireEvent.click(group)
      const retry = await screen.findByRole("button", { name: "Try again" })
      const heading = screen.getByRole("heading", {
        level: 3,
        name: "Memories",
      })
      const back = screen.getByRole("button", { name: "Back" })
      retry.focus()
      fireEvent.click(retry, { detail: input === "pointer" ? 1 : 0 })
      if (input === "moved") back.focus()
      await screen.findByText("Panel count")
      if (input === "moved") expect(back).toHaveFocus()
      else expect(document.activeElement === heading).toBe(input === "keyboard")
    }
  )

  it.each([0, 1])(
    "restores search only for keyboard retry (detail %i)",
    async (detail) => {
      mountView()
      const input = await screen.findByRole("searchbox")
      mocks.fetch.mockRejectedValueOnce(new Error("offline"))
      fireEvent.input(input, { target: { value: "panel" } })
      const retry = await screen.findByRole("button", { name: "Try again" })
      retry.focus()
      fireEvent.click(retry, { detail })
      await screen.findByText("Panel count")
      expect(document.activeElement === input).toBe(detail === 0)
    }
  )

  it("searches memories and says when there is nothing", async () => {
    mountView()
    const input = await screen.findByRole("searchbox")
    fireEvent.input(input, { target: { value: "panel" } })
    expect(await screen.findByText("Panel count")).toBeTruthy()
    fireEvent.input(input, { target: { value: "zebra" } })
    expect(
      await screen.findByText("Planner doesn't remember anything about that.")
    ).toBeTruthy()
    fireEvent.input(input, { target: { value: "" } })
    expect(
      await screen.findByRole("button", { name: /^Solar, 61/ })
    ).toBeTruthy()
  })

  it("explains an empty memory instead of drawing a cloud", async () => {
    overview = { topics: [], groups: [], total: 0, privateTotal: 0 }
    mountView()
    expect(await screen.findByText("Nothing here yet")).toBeTruthy()
    expect(screen.queryByRole("searchbox")).toBeNull()
  })

  it("offers another try when the overview fails", async () => {
    mocks.fetch.mockRejectedValueOnce(new Error("offline"))
    mountView()
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }))
    expect(
      await screen.findByRole("button", { name: /^Solar, 61/ })
    ).toBeTruthy()
  })
})

describe("AgentMemoryRow", () => {
  it("names the main topics and opens the memory", async () => {
    const onOpen = vi.fn()
    mount(() => <AgentMemoryRow agentId="a" onOpen={onOpen} />)
    expect(await screen.findByText("Solar")).toBeTruthy()
    fireEvent.click(screen.getByRole("button"))
    expect(onOpen).toHaveBeenCalledOnce()
  })

  it("stays out of the way when memory can't be read", async () => {
    mocks.fetch.mockRejectedValue(new Error("not found"))
    mount(() => <AgentMemoryRow agentId="a" onOpen={() => {}} />)
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByRole("button")).toBeNull())
  })
})
