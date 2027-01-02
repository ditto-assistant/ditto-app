/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import { forgetTodoDrafts } from "@/lib/todoDrafts"
import Todos from "./Todos"

// The real hooks run against this board, and its loads can be held: words typed
// during one must be saved like any others (DITTO-5374).
type Row = {
  id: string
  title: string
  key: string
  status: string
  position: number
}
const server = vi.hoisted(() => ({
  issue: undefined as string | undefined,
  rows: [] as Row[],
  sent: [] as unknown[],
  loads: 0,
  gate: undefined as Promise<void> | undefined,
}))

vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/fetchDittoAPI")>()),
  fetchDittoAPIOrThrow: async (
    url: string,
    schema: { parse: (value: unknown) => unknown },
    init?: { method?: string; body?: Record<string, unknown> }
  ) => {
    if ((init?.method ?? "GET") !== "GET") {
      server.sent.push(init?.body)
      if (init?.method === "POST" && /\/todos$/.test(url)) {
        const position = server.rows.length
        const row = {
          id: `n${position}`,
          key: `LIFE-${position + 1}`,
          title: String(init.body?.title),
          status: "open",
          position,
        }
        server.rows = [...server.rows, row]
      }
      return schema.parse(server.rows[0])
    }
    server.loads++
    await server.gate
    if (url.endsWith("/history"))
      return schema.parse({
        events: [
          {
            at: "2026-12-04",
            field: "comment",
            to: "First post",
            actorUid: "alice",
            commentId: "c1",
          },
        ],
      })
    if (/todos\/[^/?]+/.test(url)) return schema.parse(server.rows[0])
    return schema.parse({ items: server.rows })
  },
}))
vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  notifyError: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "alice" }),
    isAuthLoading: () => false,
  }),
}))
vi.mock("@solidjs/router", () => ({
  useSearchParams: () => [{ issue: server.issue }, vi.fn()],
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    status: "main",
    kgID: "",
    alias: "main",
  }),
}))
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({
    viewMemoryBySourcePairID: vi.fn(),
    isSourcePairLoading: () => false,
  }),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({
    isSuccess: true,
    data: { knowledgeGraphs: [] },
  }),
}))

let client: QueryClient
let release = () => {}

async function open() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(() => (
    <QueryClientProvider client={client}>
      <ConfirmationDialogProvider>
        <Todos />
      </ConfirmationDialogProvider>
    </QueryClientProvider>
  ))
  await screen.findByText("Renew passport")
}
const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 20))
  flush()
}
/** Starts a reload of everything on the page and leaves it waiting. */
async function reload() {
  server.gate = new Promise((resolve) => {
    release = resolve
  })
  const before = server.loads
  void client.invalidateQueries()
  await waitFor(() => expect(server.loads).toBeGreaterThan(before))
  await settle()
}
async function type(field: HTMLElement, value: string) {
  fireEvent.input(field, { target: { value } })
  await settle()
}
async function pick(menu: string, value: string) {
  fireEvent.change(screen.getByLabelText(menu), { target: { value } })
  await settle()
}
async function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }))
  await settle()
}

beforeEach(() => {
  server.issue = undefined
  server.rows = [
    {
      id: "x1",
      title: "Renew passport",
      key: "LIFE-1",
      status: "open",
      position: 0,
    },
  ]
  server.sent = []
  server.gate = undefined
})
afterEach(() => {
  release()
  cleanup()
  forgetTodoDrafts("alice")
})

it("adds a to-do with the words typed during a reload", async () => {
  await open()
  const box = screen.getByLabelText("New to-do")
  await type(box, "milk")
  await reload()
  await type(box, "milk and eggs")
  await click("Add")
  expect(server.sent).toEqual([
    expect.objectContaining({ title: "milk and eggs" }),
  ])
  expect(box).toHaveValue("")
})

it("adds several to-dos typed during a reload, from an empty box", async () => {
  await open()
  const box = screen.getByLabelText("New to-do")
  await reload()
  for (const title of ["one", "two", "three"]) {
    await type(box, title)
    await click("Add")
    expect(box).toHaveValue("")
  }
  release()
  await waitFor(() =>
    expect(server.sent).toEqual(
      ["one", "two", "three"].map((title) => expect.objectContaining({ title }))
    )
  )
})

it("adds a to-do under an epic with the words typed during a reload", async () => {
  await open()
  const box = screen.getByLabelText("New to-do")
  await pick("Parent epic", "x1")
  await type(box, "milk")
  await reload()
  await type(box, "milk and eggs")
  await click("Add")
  expect(server.sent).toEqual([
    expect.objectContaining({ title: "milk and eggs", parentId: "x1" }),
  ])
  expect(box).toHaveValue("")
})

it("adds a to-do under an epic from a box that was empty", async () => {
  await open()
  const box = screen.getByLabelText("New to-do")
  await pick("Parent epic", "x1")
  await reload()
  await type(box, "milk")
  await click("Add")
  expect(server.sent).toEqual([
    expect.objectContaining({ title: "milk", parentId: "x1" }),
  ])
  expect(box).toHaveValue("")
})

it("adds a to-do to the new project named during a reload", async () => {
  await open()
  await pick("Project", "+")
  await reload()
  await type(screen.getByLabelText("Project key"), "HOME")
  await type(screen.getByLabelText("New to-do"), "milk")
  await click("Add")
  expect(server.sent).toEqual([
    expect.objectContaining({ title: "milk", projectKey: "HOME" }),
  ])
})

it("adds a to-do under the epic chosen during a reload", async () => {
  await open()
  await reload()
  await pick("Parent epic", "x1")
  await type(screen.getByLabelText("New to-do"), "milk")
  await click("Add")
  expect(server.sent).toEqual([
    expect.objectContaining({ title: "milk", parentId: "x1" }),
  ])
})

it("adds a to-do typed during a reload while searching", async () => {
  await open()
  const box = screen.getByLabelText("New to-do")
  await type(screen.getByRole("searchbox"), "passport")
  await type(box, "milk")
  await reload()
  await type(box, "milk and eggs")
  await click("Add")
  expect(server.sent).toEqual([
    expect.objectContaining({ title: "milk and eggs" }),
  ])
  expect(box).toHaveValue("")
})

// Adding clears the search, so cards it had hidden are drawn again.
for (const reloading of [false, true])
  it(`draws hidden cards again after adding from a search${reloading ? " during a reload" : ""}`, async () => {
    server.rows = [
      ...server.rows,
      { ...server.rows[0]!, id: "x2", key: "LIFE-2", title: "Book the venue" },
    ]
    await open()
    await type(screen.getByRole("searchbox"), "passport")
    expect(screen.queryByText("Book the venue")).toBeNull()
    if (reloading) await reload()
    await type(screen.getByLabelText("New to-do"), "milk")
    await click("Add")
    release()
    await screen.findByText("Book the venue")
    await screen.findByText("milk")
  })

it("draws hidden cards again while typed words wait for a reload", async () => {
  server.rows = [
    ...server.rows,
    { ...server.rows[0]!, id: "x2", key: "LIFE-2", title: "Book the venue" },
  ]
  await open()
  const search = screen.getByRole("searchbox")
  await type(search, "passport")
  await click("Details for Renew passport")
  await screen.findByText("First post")
  await click("Edit Renew passport")
  await reload()
  await type(screen.getByLabelText("To-do title"), "Renew passport this week")
  await type(search, "")
  release()
  await screen.findByText("Book the venue")
  await click("Details for Book the venue")
  await click("Edit Book the venue")
  expect(
    screen
      .getAllByLabelText<HTMLTextAreaElement>("To-do title")
      .map((field) => field.value)
  ).toEqual(
    expect.arrayContaining(["Renew passport this week", "Book the venue"])
  )
})

for (const [where, issue] of [
  ["on the board", undefined],
  ["on its own page", "LIFE-1"],
] as const) {
  const openDetails = async () => {
    server.issue = issue
    await open()
    if (!issue) await click("Details for Renew passport")
    await screen.findByText("First post")
  }

  it(`saves a title edited during a reload ${where}`, async () => {
    await openDetails()
    await click("Edit Renew passport")
    const title = screen.getByLabelText("To-do title")
    await reload()
    await type(title, "Renew passport this week")
    await click("Save changes")
    expect(server.sent).toEqual([{ title: "Renew passport this week" }])
  })

  it(`posts a comment typed during a reload ${where}`, async () => {
    await openDetails()
    const field = screen.getByLabelText("Comment")
    await reload()
    await type(field, "Call the bank before Friday")
    await click("Comment")
    expect(server.sent).toEqual([{ body: "Call the bank before Friday" }])
  })

  it(`saves a comment edited during a reload ${where}`, async () => {
    await openDetails()
    await click("Edit comment")
    const field = screen.getByRole("textbox", { name: "Edit comment" })
    await reload()
    await type(field, "First post, corrected")
    await click("Save")
    expect(server.sent).toEqual([{ body: "First post, corrected" }])
  })

  it(`adds a link typed during a reload ${where}`, async () => {
    await openDetails()
    await click("Add link to Renew passport")
    const field = screen.getByLabelText("Link URL")
    await reload()
    await type(field, "example.com/page")
    await click("Link")
    expect(server.sent).toEqual([{ url: "https://example.com/page" }])
  })
}
