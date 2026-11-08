import { createSignal } from "solid-js"
import type { HomeSection } from "@/lib/homeLayout"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { HomePanelsResult } from "@/lib/homePanels"
import { HomeChatWorkspace } from "./HomeChatWorkspace"

const mocks = vi.hoisted(() => ({
  fail: false,
  memory: false,
  photo: false,
  open: vi.fn(),
  filter: vi.fn(),
  hidden: vi.fn(),
  focus: vi.fn(),
  reset: vi.fn(),
  restored: null as null | {
    result: HomePanelsResult | null
    question: string | null
    interrupted: string | null
  },
}))
vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: () => <span aria-hidden="true" />,
}))
vi.mock("@/components/live/LiveModeDock", () => ({
  LiveModeButton: () => <button type="button" aria-label="Start live mode" />,
}))
vi.mock("@/api/homeMemorySearch", () => ({
  searchHomeMemories: async () => ({
    sources: [],
    memories: [],
    query: "garden plans",
  }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "alice" }) }),
}))
vi.mock("@/hooks/useHomePanels", async () => {
  const { createSignal } = await import("solid-js")
  return {
    useHomePanels: () => {
      const restored = mocks.restored
      const [result, setResult] = createSignal<HomePanelsResult | null>(
        restored?.result ?? null
      )
      const [error, setError] = createSignal<string | null>(null)
      return {
        result,
        error,
        busy: () => false,
        messages: () =>
          restored?.question
            ? [{ id: "q", role: "user" as const, content: restored.question }]
            : [],
        restored: () => !!restored,
        interrupted: () => restored?.interrupted ?? null,
        stop: vi.fn(),
        reset: () => {
          mocks.reset()
          setResult(null)
        },
        submit: async () => {
          if (mocks.fail) {
            setError("Home could not respond. Try again.")
            return null
          }
          const plan: HomePanelsResult = {
            datasets: [],
            requests: [],
            message: "One conversation to return to.",
            filter: { sourceIds: ["conversation:c1"] },
            panels: [
              {
                id: "result",
                title: "Weekend plans",
                layout: "list",
                sourceIds: ["conversation:c1"],
              },
            ],
          }
          if (mocks.memory) {
            plan.panels[0].sourceIds = ["memory:m1"]
            plan.panels[0].body = "Private retrieved summary"
            plan.memorySearch = {
              query: "garden plans",
              sources: [
                {
                  id: "memory:m1",
                  kind: "memory",
                  title: "Garden evidence",
                  excerpt:
                    "2026-11-05 · Human summary.\nprovider_user_id=internal raw message envelope",
                },
              ],
              memories: [],
            }
          }
          if (mocks.photo) {
            plan.filter = null
            plan.panels = [
              {
                id: "photos",
                title: "Your photos",
                layout: "gallery",
                sourceIds: ["memory:buddy:image:1"],
              },
            ]
            plan.memorySearch = {
              query: "Buddy dog",
              media: "images",
              sources: [
                {
                  id: "memory:buddy:image:1",
                  kind: "image",
                  title: "Buddy outdoors",
                  excerpt: "2024-10-26",
                },
              ],
              images: [
                {
                  sourceId: "memory:buddy:image:1",
                  memoryId: "buddy",
                  url: "https://photos.test/buddy.jpg",
                },
              ],
              memories: [],
            }
          }
          setResult(plan)
          return plan
        },
      }
    },
  }
})
const sources = [
  {
    id: "conversation:c1",
    kind: "conversation" as const,
    title: "Plan a garden",
    excerpt: "Seed planning",
    open: mocks.open,
  },
]
const mount = (scope = "alice:personal") =>
  render(() => {
    const [hidden, setHidden] = createSignal<HomeSection[]>([])
    const [filter, setFilter] = createSignal<string[] | null>(null)
    return (
      <div
        data-hidden={hidden().join(",")}
        data-filter={filter()?.join(",") ?? "all"}
      >
        <HomeChatWorkspace
          scope={scope}
          graphId=""
          sources={sources}
          loading={false}
          onFocusChange={mocks.focus}
          onFilter={(ids) => {
            setFilter(ids)
            mocks.filter(ids)
          }}
          onHidden={(sections) => {
            setHidden(sections)
            mocks.hidden(sections)
          }}
        />
      </div>
    )
  })
async function send() {
  await fireEvent.input(
    screen.getByRole("textbox", { name: "Ask Ditto about your Home" }),
    { target: { value: "Show my plans" } }
  )
  await fireEvent.click(screen.getByRole("button", { name: "Send to Home" }))
  await waitFor(() =>
    expect(
      screen.getByText("One conversation to return to.")
    ).toBeInTheDocument()
  )
}
beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  mocks.fail = false
  mocks.memory = false
  mocks.photo = false
  mocks.restored = null
})
afterEach(cleanup)
describe("Home conversation UI", () => {
  it("filters in place, opens a real source, then restores the unfiltered Home", async () => {
    mount()
    await send()
    expect(mocks.filter).toHaveBeenLastCalledWith(["conversation:c1"])
    await fireEvent.click(screen.getByRole("button", { name: /Plan a garden/ }))
    expect(mocks.open).toHaveBeenCalledOnce()
    await fireEvent.click(
      screen.getByRole("button", { name: "Show everything" })
    )
    expect(mocks.filter).toHaveBeenLastCalledWith(null)
  })
  it("keeps the same composer through focus view and returns Home with an empty prompt", async () => {
    mount()
    const input = screen.getByRole("textbox")
    input.focus()
    await send()
    expect(screen.getByRole("textbox")).toBe(input)
    expect(input).toHaveValue("Show my plans")
    expect(mocks.focus).toHaveBeenLastCalledWith(true)
    await fireEvent.click(screen.getByRole("button", { name: "Back to Home" }))
    expect(screen.getByRole("textbox")).toBe(input)
    expect(input).toHaveValue("")
    expect(mocks.focus).toHaveBeenLastCalledWith(false)
    expect(mocks.filter).toHaveBeenLastCalledWith(null)
    expect(
      screen.queryByRole("region", { name: "Home response" })
    ).not.toBeInTheDocument()
    await waitFor(() => expect(input).toHaveFocus())
  })
  it("returns Home with Escape without replacing the input", async () => {
    mount()
    const input = screen.getByRole("textbox")
    await send()
    await fireEvent.keyDown(input, { key: "Escape" })
    expect(screen.getByRole("textbox")).toBe(input)
    expect(input).toHaveValue("")
    expect(mocks.focus).toHaveBeenLastCalledWith(false)
    expect(
      screen.queryByRole("button", { name: "Back to Home" })
    ).not.toBeInTheDocument()
  })
  it("keeps a typed draft when suggestion buttons are present", async () => {
    mount()
    await fireEvent.input(screen.getByRole("textbox"), {
      target: { value: "My unfinished question" },
    })
    expect(
      screen.getByRole("button", { name: "Show my photos" })
    ).toBeDisabled()
    expect(screen.getByRole("textbox")).toHaveValue("My unfinished question")
  })
  it("clearing a response restores filters and returns keyboard focus", async () => {
    mount()
    await send()
    await fireEvent.click(
      screen.getByRole("button", { name: "Clear Home response and filters" })
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Home response" })
      ).not.toBeInTheDocument()
    )
    expect(mocks.filter).toHaveBeenLastCalledWith(null)
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveFocus())
  })
  it("pins and reloads a result only for the original scope", async () => {
    const view = mount()
    await send()
    await fireEvent.click(
      screen.getByRole("button", { name: "Pin Weekend plans" })
    )
    await fireEvent.click(screen.getByRole("button", { name: "Back to Home" }))
    await waitFor(() =>
      expect(
        screen.getByRole("region", { name: "Pinned to your Home" })
      ).toBeInTheDocument()
    )
    view.unmount()
    mount()
    expect(
      screen.getByRole("button", { name: "Unpin Weekend plans" })
    ).toBeInTheDocument()
    cleanup()
    mount("bob:personal")
    expect(
      screen.queryByRole("region", { name: "Pinned to your Home" })
    ).not.toBeInTheDocument()
  })
  it("retains the request when inference fails", async () => {
    mocks.fail = true
    mount()
    await fireEvent.input(screen.getByRole("textbox"), {
      target: { value: "Make a brief" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Send to Home" }))
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Try again")
    )
    expect(screen.getByRole("textbox")).toHaveValue("Make a brief")
  })
  it("saves section visibility and restores it on reload", async () => {
    const view = mount()
    await fireEvent.click(screen.getByRole("checkbox", { name: "Photos" }))
    await waitFor(() =>
      expect(mocks.hidden).toHaveBeenLastCalledWith(["image"])
    )
    view.unmount()
    mount()
    expect(screen.getByRole("checkbox", { name: "Photos" })).not.toBeChecked()
  })
})

it("pins retrieved memory recipes once without persisting retrieved summaries", async () => {
  mocks.memory = true
  mount()
  await send()
  await fireEvent.click(
    screen.getByRole("button", { name: "Pin Weekend plans" })
  )
  expect(
    screen.getByRole("button", { name: "Pinned Weekend plans" })
  ).toBeDisabled()
  const saved = localStorage.getItem("ditto:home-layout:v1:alice:personal")
  expect(saved).toContain("garden plans")
  expect(saved).not.toContain("Private retrieved summary")
})

it("shows human memory summaries without the provider envelope", async () => {
  mocks.memory = true
  mount()
  await send()
  expect(screen.getByText("2026-11-05 · Human summary.")).toBeInTheDocument()
  expect(screen.queryByText(/provider_user_id/)).not.toBeInTheDocument()
})

it("renders retrieved photos and pins only the photo search recipe", async () => {
  mocks.photo = true
  mount()
  await fireEvent.input(
    screen.getByRole("textbox", { name: "Ask Ditto about your Home" }),
    { target: { value: "Photos of Buddy" } }
  )
  await fireEvent.click(screen.getByRole("button", { name: "Send to Home" }))
  await waitFor(() =>
    expect(screen.getByAltText("Buddy outdoors").getAttribute("src")).toBe(
      "https://photos.test/buddy.jpg"
    )
  )
  await fireEvent.click(screen.getByRole("button", { name: "Pin Your photos" }))
  await waitFor(() =>
    expect(
      localStorage.getItem("ditto:home-layout:v1:alice:personal")
    ).toContain("images")
  )
  expect(
    localStorage.getItem("ditto:home-layout:v1:alice:personal")
  ).not.toContain("https://photos.test")
})

describe("Home after a reload (DITTO-2146)", () => {
  const answer: HomePanelsResult = {
    datasets: [],
    requests: [],
    message: "PONG1608",
    filter: null,
    panels: [
      {
        id: "home-answer",
        title: "Ditto",
        layout: "brief",
        body: "PONG1608",
        sourceIds: [],
      },
    ],
  }

  it("opens on the restored answer with its question in the box", async () => {
    mocks.restored = {
      result: answer,
      question: "QA usability 1608 ping, reply PONG1608",
      interrupted: null,
    }
    mount()
    expect(screen.getByRole("textbox")).toHaveValue(
      "QA usability 1608 ping, reply PONG1608"
    )
    expect(
      screen.getByRole("region", { name: "Home response" })
    ).toBeInTheDocument()
    expect(screen.getAllByText("PONG1608").length).toBeGreaterThan(0)
    expect(
      screen.getByRole("button", { name: "Back to Home" })
    ).toBeInTheDocument()
    expect(mocks.focus).toHaveBeenCalledWith(true)
  })

  it("puts an interrupted question back in the box, unsent", () => {
    mocks.restored = {
      result: null,
      question: null,
      interrupted: "Make me a catch-up brief",
    }
    mount()
    expect(screen.getByRole("textbox")).toHaveValue("Make me a catch-up brief")
    expect(screen.queryByRole("region", { name: "Home response" })).toBeNull()
  })

  it("forgets the restored answer on Show everything, so a reload cannot refilter", async () => {
    mocks.restored = {
      result: {
        datasets: [],
        requests: [],
        message: "One conversation to return to.",
        filter: { sourceIds: ["conversation:c1"] },
        panels: [
          {
            id: "result",
            title: "Weekend plans",
            layout: "list",
            sourceIds: ["conversation:c1"],
          },
        ],
      },
      question: "Show my plans",
      interrupted: null,
    }
    mount()
    await waitFor(() =>
      expect(mocks.filter).toHaveBeenLastCalledWith(["conversation:c1"])
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Show everything" })
    )
    // reset() is the hook call that clears the saved session.
    expect(mocks.reset).toHaveBeenCalledOnce()
    expect(mocks.filter).toHaveBeenLastCalledWith(null)
  })

  it("opens the ordinary empty Home when nothing was saved", () => {
    mount()
    expect(screen.getByRole("textbox")).toHaveValue("")
    expect(screen.queryByRole("button", { name: "Back to Home" })).toBeNull()
  })
})
