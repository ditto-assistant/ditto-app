import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, Loading } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import DecisionsView from "./DecisionsView"

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  view: vi.fn(),
  kgId: "app_acme_u1" as string | undefined,
  missing: false,
  admin: false,
  setKgId: undefined as undefined | ((id: string) => void),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: mocks.fetch }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }), isLoading: () => false }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => {
    const [id, setId] = createSignal(mocks.kgId)
    mocks.setKgId = (next) => setId(next)
    return id
  },
  useActiveGraphState: () => () => ({
    status: mocks.missing ? "missing" : "ready",
    canAdminister: mocks.admin,
    canWrite: true,
  }),
}))
vi.mock("@/components/files/UnavailableSpaceState", () => ({
  default: () => <div>Unavailable Space</div>,
}))
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({ viewMemory: mocks.view, isLoading: () => false }),
}))

const report = {
  id: "m1",
  title: "Keep the Report message button",
  preview: "Google Play requires it.",
  timestamp: new Date("2026-04-01T12:00:00Z"),
  importance: 10,
  kind: "decision",
  repos: ["o/app"],
  agent: "Claude Code",
  harness: "",
  author: { uid: "u1", name: "Ada" },
  canEdit: true,
}
const rule = {
  ...report,
  id: "m2",
  title: "Never log message text",
  importance: 0,
  kind: "constraint",
  repos: [],
  agent: "",
  author: { uid: "u2", name: "Ben" },
  canEdit: false,
}
let requests: Array<{ url: string; method: string; body: unknown }>
let memories: object[]

beforeEach(() => {
  requests = []
  memories = [report, rule]
  mocks.kgId = "app_acme_u1"
  mocks.missing = false
  mocks.admin = false
  mocks.view.mockReset()
  mocks.fetch.mockReset()
  mocks.fetch.mockImplementation(
    async (
      input: string | ((uid: string) => string),
      _schema: unknown,
      options?: { method?: string; body?: unknown }
    ) => {
      const url = typeof input === "string" ? input : input("u1")
      requests.push({
        url,
        method: options?.method ?? "GET",
        body: options?.body,
      })
      return {
        memories,
        repos: [{ name: "o/app", count: 1 }],
        authors: [
          { uid: "u1", name: "Ada", count: 1 },
          { uid: "u2", name: "Ben", count: 1 },
        ],
        total: memories.length,
        partial: false,
      }
    }
  )
})

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <Loading>
        <DecisionsView />
      </Loading>
    </QueryClientProvider>
  ))
}
const lastUrl = () => requests.at(-1)?.url ?? ""

describe("DecisionsView", () => {
  it("shows each memory's importance, kind, person, agent and repository", async () => {
    mount()
    const open = await screen.findByRole("button", {
      name: /^Keep the Report message button/,
    })
    expect(screen.getByLabelText("Importance 10 of 10")).toBeTruthy()
    expect(screen.getByText("Ada with Claude Code")).toBeTruthy()
    expect(screen.getByText("Ben")).toBeTruthy()
    expect(screen.getByLabelText("No importance set")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Show only o/app" })).toBeTruthy()
    fireEvent.click(open)
    expect(mocks.view).toHaveBeenCalledWith("m1")
  })

  it("offers sharing by repository to a space admin only", async () => {
    mount()
    await screen.findByText("Keep the Report message button")
    const name = { name: "Share by repository" }
    expect(screen.queryByRole("button", name)).toBeNull()
    cleanup()
    mocks.admin = true
    mount()
    fireEvent.click(await screen.findByRole("button", name))
    await screen.findByRole("dialog", name)
  })

  it("filters by kind and by a repository tag", async () => {
    mount()
    fireEvent.click(
      await screen.findByRole("button", { name: "Show only o/app" })
    )
    fireEvent.click(screen.getByRole("button", { name: "Constraint" }))
    await waitFor(() => {
      expect(lastUrl()).toContain("repo=o%2Fapp")
      expect(lastUrl()).toContain("kind=constraint")
      expect(lastUrl()).toContain("graph=app_acme_u1")
    })
  })

  it("offers to clear filters that match nothing", async () => {
    mount()
    await screen.findByText("Keep the Report message button")
    memories = []
    fireEvent.click(screen.getByRole("button", { name: "Planned work" }))
    const clear = await screen.findByRole("button", { name: "Clear filters" })
    memories = [report]
    fireEvent.click(clear)
    await screen.findByText("Keep the Report message button")
  })

  it("explains an empty space", async () => {
    memories = []
    mount()
    expect(await screen.findByText("No decisions yet")).toBeTruthy()
  })

  it("lets only an allowed person edit, and saves the change", async () => {
    mount()
    const edit = await screen.findByRole("button", {
      name: "Edit labels for Keep the Report message button",
    })
    expect(
      screen.queryByRole("button", {
        name: "Edit labels for Never log message text",
      })
    ).toBeNull()
    fireEvent.click(edit)
    // Solid applies the typed value after the event, before a real click.
    await fireEvent.input(
      await screen.findByLabelText("Repositories, as owner/name"),
      { target: { value: "o/app, o/api" } }
    )
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() =>
      expect(requests.find((r) => r.method === "PATCH")).toEqual({
        url: "/api/v5/structured-memories/m1?graph=app_acme_u1",
        method: "PATCH",
        body: { repos: ["o/app", "o/api"] },
      })
    )
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
    )
  })

  it("closes without saving when nothing changed", async () => {
    mount()
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Edit labels for Keep the Report message button",
      })
    )
    fireEvent.click(await screen.findByRole("button", { name: "Save" }))
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
    )
    expect(requests.some((r) => r.method === "PATCH")).toBe(false)
  })

  it("starts the filters over in another space", async () => {
    mount()
    fireEvent.click(
      await screen.findByRole("button", { name: "Show only o/app" })
    )
    await waitFor(() => expect(lastUrl()).toContain("repo="))
    mocks.setKgId?.("app_other_u1")
    await waitFor(() =>
      expect(lastUrl()).toBe("/api/v5/structured-memories?graph=app_other_u1")
    )
  })

  it("says when the space is not available", async () => {
    mocks.kgId = undefined
    mocks.missing = true
    mount()
    expect(await screen.findByText("Unavailable Space")).toBeTruthy()
    expect(requests).toHaveLength(0)
  })

  it("does not ask before the space is known", () => {
    mocks.kgId = undefined
    mount()
    expect(requests).toHaveLength(0)
  })
})
