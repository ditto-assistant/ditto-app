/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import { copyTextToClipboard } from "@/lib/clipboard"
import { notifyError } from "@/lib/errors"
import { forgetTodoDrafts, typedTodoDraft } from "@/lib/todoDrafts"
import { DittoHTTPError } from "@/types/errors"
import Todos from "./Todos"

// To-dos deleted in another tab, on another device or by an agent while this
// page still shows them (DITTO-5432), with the real hooks.
type Row = { id: string; title: string; key: string; status: string }
const server = vi.hoisted(() => ({
  issue: undefined as string | undefined,
  /** What exists, and what the board's first page holds of it. */
  rows: [] as Row[],
  page: undefined as Row[] | undefined,
}))

vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/fetchDittoAPI")>()),
  fetchDittoAPIOrThrow: async (
    url: string,
    schema: { parse: (value: unknown) => unknown },
    init?: { method?: string }
  ) => {
    const id = url.match(/todos\/([^/?]+)/)?.[1]
    if (!id) return schema.parse({ items: server.page ?? server.rows })
    const row = server.rows.find((row) => row.id === id || row.key === id)
    if (!row) throw gone()
    if (url.endsWith("/history")) return schema.parse({ events: [] })
    if (init?.method === "DELETE")
      server.rows = server.rows.filter((other) => other !== row)
    return schema.parse(row)
  },
}))
vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  notifyError: vi.fn(),
}))
vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: vi.fn(() => Promise.resolve(true)),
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

const gone = () => new DittoHTTPError(404, "HTTP 404")
const row = (n: number, title: string): Row => ({
  id: `t${n}`,
  key: `LIFE-${n}`,
  title,
  status: "open",
})
let client: QueryClient
const show = async () => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(() => (
    <QueryClientProvider client={client}>
      <ConfirmationDialogProvider>
        <Todos />
      </ConfirmationDialogProvider>
    </QueryClientProvider>
  ))
}
const press = (name: string) => {
  const control = screen.getByRole("button", { name })
  control.focus()
  fireEvent.click(control)
  flush()
}
const type = (label: string, value: string) => {
  const field = screen.getByLabelText<HTMLTextAreaElement>(label)
  field.focus()
  fireEvent.input(field, { target: { value } })
  flush()
}
const openAlpha = async () => {
  await show()
  await screen.findByText("Alpha")
  press("Details for Alpha")
  await screen.findByLabelText("Comment")
}
const deleteAlphaElsewhere = () => {
  server.rows = server.rows.filter((row) => row.title !== "Alpha")
}
const kept = () => screen.findByTestId("todo-deleted")
const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 50))
  flush()
}

beforeEach(() => {
  server.issue = undefined
  server.page = undefined
  server.rows = [row(1, "Alpha"), row(2, "Beta")]
  vi.mocked(notifyError).mockClear()
  vi.mocked(copyTextToClipboard).mockClear()
})
afterEach(() => {
  cleanup()
  forgetTodoDrafts("alice")
})

it("hands back a comment that couldn't be posted", async () => {
  await openAlpha()
  type("Comment", "Ask about the visa")
  deleteAlphaElsewhere()
  press("Comment")

  const card = await kept()
  expect(card.textContent).toContain("Alpha")
  expect(card.textContent).toContain("This to-do was deleted.")
  expect(card.textContent).toContain("Ask about the visa")
  expect(screen.queryByRole("button", { name: "Delete Alpha" })).toBeNull()
  // In its column, which no longer counts it.
  const column = screen.getByTestId("todos-section-open")
  expect(column.contains(card)).toBe(true)
  expect(column.textContent).toContain("To do (1)")
  const copy = within(card).getByRole("button", { name: "Copy" })
  await waitFor(() => expect(document.activeElement).toBe(copy))

  fireEvent.click(copy)
  expect(copyTextToClipboard).toHaveBeenCalledWith("Ask about the visa")
  press("Dismiss")
  await waitFor(() => expect(screen.queryByTestId("todo-deleted")).toBeNull())
  expect(typedTodoDraft("alice", "t1")).toEqual({})
  await waitFor(() =>
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Mark Beta as done"
    )
  )
})

it("hands back every unsent text when the list refreshes", async () => {
  await openAlpha()
  type("Comment", "A comment")
  press("Edit Alpha")
  type("Description", "A long description")
  deleteAlphaElsewhere()
  await client.refetchQueries()

  const card = await kept()
  expect(card.textContent).not.toContain("To-do title")
  fireEvent.click(within(card).getByRole("button", { name: "Copy" }))
  expect(copyTextToClipboard).toHaveBeenCalledWith(
    "A long description\n\nA comment"
  )
  expect(notifyError).not.toHaveBeenCalled()
})

it("hands the text back on a board opened after the deletion", async () => {
  await openAlpha()
  type("Comment", "Typed before leaving")
  cleanup()
  deleteAlphaElsewhere()
  await show()
  expect((await kept()).textContent).toContain("Typed before leaving")
  await settle()
  // Nobody was using the card, so it doesn't take focus.
  expect(document.activeElement).toBe(document.body)
})

it("hands the text back on the to-do's own page", async () => {
  server.issue = "LIFE-1"
  await show()
  await screen.findByLabelText("Comment")
  type("Comment", "On its page")
  deleteAlphaElsewhere()
  press("Comment")
  expect((await kept()).textContent).toContain("On its page")
  expect(screen.queryByTestId("todo-missing")).toBeNull()
  press("Dismiss")
  await screen.findByTestId("todo-missing")
})

it("takes the card away when there is nothing unsent", async () => {
  await openAlpha()
  press("Edit Alpha")
  deleteAlphaElsewhere()
  const circle = screen.getByRole("checkbox", { name: "Mark Alpha as done" })
  circle.focus()
  fireEvent.click(circle)
  await waitFor(() => expect(screen.queryByText("Alpha")).toBeNull())
  expect(screen.queryByTestId("todo-deleted")).toBeNull()
  expect(notifyError).toHaveBeenCalledTimes(1)
  await waitFor(() =>
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Mark Beta as done"
    )
  )
})

it.each([true, false])(
  "deletes with its unsent text; already gone: %s",
  async (already) => {
    await openAlpha()
    type("Comment", "Not needed")
    if (already) deleteAlphaElsewhere()
    press("Delete Alpha")
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }))
    await waitFor(() => expect(screen.queryByText("Alpha")).toBeNull())
    await settle()
    expect(screen.queryByTestId("todo-deleted")).toBeNull()
    expect(notifyError).not.toHaveBeenCalled()
  }
)

it("says nothing of a to-do that moved to the board's next page", async () => {
  await openAlpha()
  type("Comment", "Still there")
  const others = Array.from({ length: 200 }, (_, n) => row(n + 10, `N${n}`))
  server.rows = [...others, ...server.rows]
  server.page = others
  await client.refetchQueries()
  await screen.findByText("N0")
  await settle()
  expect(screen.queryByTestId("todo-deleted")).toBeNull()

  // Until it is deleted.
  cleanup()
  deleteAlphaElsewhere()
  await show()
  expect((await kept()).textContent).toContain("Still there")
})
