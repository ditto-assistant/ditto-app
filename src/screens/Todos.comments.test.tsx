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
import { notifyError } from "@/lib/errors"
import { forgetTodoDrafts } from "@/lib/todoDrafts"
import Todos from "./Todos"

// Editing and deleting your own comments (DITTO-4339), with the real hooks
// against this history.
type Entry = Record<string, unknown> & { commentId?: string; to?: string }
const server = vi.hoisted(() => ({
  events: [] as Entry[],
  calls: [] as { method: string; url: string; body?: unknown }[],
  fail: false,
  gate: undefined as Promise<void> | undefined,
  kgID: "",
}))
let client: QueryClient

vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/fetchDittoAPI")>()),
  fetchDittoAPIOrThrow: async (
    url: string,
    schema: { parse: (value: unknown) => unknown },
    init?: { method?: string; body?: { body: string } }
  ) => {
    const method = init?.method ?? "GET"
    if (method === "GET") {
      return schema.parse(
        url.endsWith("/history")
          ? { events: server.events }
          : { items: [{ id: "a", title: "Alpha", status: "open" }] }
      )
    }
    server.calls.push({ method, url, body: init?.body })
    await server.gate
    if (server.fail) throw new Error("refused")
    const id = url.split("/comments/")[1]
    if (method === "DELETE") {
      server.events = server.events.filter((e) => e.commentId !== id)
      return schema.parse({ ok: true })
    }
    if (method === "PATCH") {
      server.events = server.events.map((e) =>
        e.commentId === id
          ? { ...e, to: init?.body?.body, editedAt: "2026-12-05T10:00:00Z" }
          : e
      )
      return schema.parse(server.events.find((e) => e.commentId === id))
    }
    const added = comment("new", "alice", init?.body?.body ?? "")
    server.events = [...server.events, added]
    return schema.parse(added)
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
vi.mock("@solidjs/router", () => ({ useSearchParams: () => [{}, vi.fn()] }))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () =>
    server.kgID
      ? { status: "ready", kgID: server.kgID, alias: "eng" }
      : { status: "main", kgID: "", alias: "main" },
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
    data: {
      knowledgeGraphs: [
        { name: "Eng", kgID: "app_eng_org", canRead: true, canWrite: false },
      ],
    },
  }),
}))

const comment = (commentId: string | undefined, uid: string, to: string) => ({
  at: "2026-12-04T10:00:00Z",
  field: "comment",
  actorUid: uid,
  to,
  ...(commentId ? { commentId } : {}),
})
const row = (text: string) => screen.getByText(text).closest("li")!
const press = (scope: HTMLElement, name: string) => {
  const control = within(scope).getByRole("button", { name })
  control.focus()
  fireEvent.click(control)
  flush()
}
const type = (field: HTMLElement, value: string) => {
  fireEvent.input(field, { target: { value } })
  flush()
}
const show = () => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(() => (
    <QueryClientProvider client={client}>
      <ConfirmationDialogProvider>
        <Todos />
      </ConfirmationDialogProvider>
    </QueryClientProvider>
  ))
}
const open = async () => {
  show()
  await screen.findByText("Alpha")
  press(document.body, "Details for Alpha")
  await screen.findByText("Mine")
}

beforeEach(() => {
  server.kgID = ""
  server.fail = false
  server.gate = undefined
  server.calls = []
  server.events = [
    comment("m", "alice", "Mine"),
    comment("t", "sam", "Theirs"),
    comment(undefined, "alice", "From an older server"),
  ]
  vi.mocked(notifyError).mockClear()
})
afterEach(() => {
  cleanup()
  forgetTodoDrafts("alice")
})

it("offers Edit and Delete only on your own comments", async () => {
  await open()
  expect(within(row("Mine")).getAllByRole("button")).toHaveLength(2)
  expect(within(row("Theirs")).queryAllByRole("button")).toHaveLength(0)
  expect(
    within(row("From an older server")).queryAllByRole("button")
  ).toHaveLength(0)
})

it("offers neither when you can only read the board", async () => {
  server.kgID = "app_eng_org"
  await open()
  expect(within(row("Mine")).queryAllByRole("button")).toHaveLength(0)
})

it("lets you delete, but not edit, an imported comment", async () => {
  server.kgID = ""
  server.events.push({
    ...comment("i", "alice", "Imported words"),
    source: {
      provider: "github",
      id: "1",
      url: "https://github.com/a/b/issues/1",
    },
  })
  await open()
  const buttons = within(row("Imported words")).getAllByRole("button")
  expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
    "Delete comment",
  ])
})

it("saves an edit, marks it Edited and returns focus to Edit", async () => {
  await open()
  press(row("Mine"), "Edit comment")
  const field = screen.getByRole<HTMLTextAreaElement>("textbox", {
    name: "Edit comment",
  })
  expect(field.value).toBe("Mine")
  await waitFor(() => expect(document.activeElement).toBe(field))
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" })
  expect(save.disabled).toBe(true)
  type(field, "   ")
  expect(save.disabled).toBe(true)
  type(field, "Fixed")
  expect(
    fireEvent.keyDown(field, { key: "Enter", metaKey: true, keyCode: 229 })
  ).toBe(true)
  expect(server.calls).toEqual([])
  fireEvent.keyDown(field, { key: "Enter", metaKey: true })
  await screen.findByText("Fixed")
  expect(server.calls).toEqual([
    {
      method: "PATCH",
      url: "/api/v5/todos/a/comments/m",
      body: { body: "Fixed" },
    },
  ])
  expect(screen.queryByText("Mine")).toBeNull()
  expect(row("Fixed").textContent).toContain("Edited")
  await waitFor(() =>
    expect(document.activeElement).toBe(
      within(row("Fixed")).getByRole("button", { name: "Edit comment" })
    )
  )
})

it("keeps an unsaved edit through a refetch, and Cancel drops it", async () => {
  await open()
  press(row("Mine"), "Edit comment")
  const field = screen.getByRole<HTMLTextAreaElement>("textbox", {
    name: "Edit comment",
  })
  type(field, "Half typed")
  server.events = [...server.events, comment("z", "sam", "Arrived meanwhile")]
  await client.refetchQueries()
  await screen.findByText("Arrived meanwhile")
  expect(field.isConnected).toBe(true)
  expect(field.value).toBe("Half typed")
  press(field.closest("li")!, "Cancel")
  expect(await screen.findByText("Mine")).toBeTruthy()
  expect(server.calls).toEqual([])
})

it("keeps the text when saving fails", async () => {
  await open()
  press(row("Mine"), "Edit comment")
  const field = screen.getByRole<HTMLTextAreaElement>("textbox", {
    name: "Edit comment",
  })
  type(field, "Fixed")
  server.fail = true
  press(field.closest("li")!, "Save")
  await waitFor(() => expect(notifyError).toHaveBeenCalled())
  expect(field.isConnected).toBe(true)
  expect(field.value).toBe("Fixed")
})

it("deletes only after confirming, then focuses the activity", async () => {
  await open()
  press(row("Mine"), "Delete comment")
  const dialog = await screen.findByRole("dialog", {
    name: "Delete this comment?",
  })
  expect(server.calls).toEqual([])
  press(dialog, "Delete")
  await waitFor(() => expect(screen.queryByText("Mine")).toBeNull())
  expect(server.calls).toEqual([
    { method: "DELETE", url: "/api/v5/todos/a/comments/m", body: undefined },
  ])
  expect(screen.getByText("Theirs")).toBeTruthy()
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("list", { name: "Activity" })
    )
  )
})

it("sends a comment with Ctrl+Enter, and Enter alone doesn't", async () => {
  await open()
  const field = screen.getByRole("textbox", { name: "Comment" })
  type(field, "Quick note")
  fireEvent.keyDown(field, { key: "Enter" })
  fireEvent.keyDown(field, { key: "Enter", ctrlKey: true, isComposing: true })
  expect(
    fireEvent.keyDown(field, { key: "Enter", ctrlKey: true, keyCode: 229 })
  ).toBe(true)
  expect(server.calls).toEqual([])
  fireEvent.keyDown(field, { key: "Enter", ctrlKey: true })
  await waitFor(() => expect(row("Quick note")).toBeTruthy())
  expect(server.calls).toHaveLength(1)
})

// Leaving a to-do used to throw away everything typed in it (DITTO-5073).
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name)

it("brings back everything unsent after leaving the to-do", async () => {
  await open()
  type(field("New to-do"), "Next one")
  type(field("Comment"), "Half a thought")
  press(row("Mine"), "Edit comment")
  type(screen.getAllByLabelText("Edit comment")[0]!, "Mine, longer")
  press(document.body, "Add link to Alpha")
  type(field("Link URL"), "https://example.com/1")
  press(document.body, "Edit Alpha")
  type(field("Description"), "Long description")
  cleanup()

  show()
  expect(await screen.findByDisplayValue("Mine, longer")).toBeTruthy()
  expect(field("New to-do").value).toBe("Next one")
  expect(field("Comment").value).toBe("Half a thought")
  expect(field("Link URL").value).toBe("https://example.com/1")
  expect(field("To-do title").value).toBe("Alpha")
  expect(field("Description").value).toBe("Long description")
  // Coming back isn't a press on Edit: it must not take focus or scroll.
  expect(document.activeElement).toBe(document.body)
  expect(server.calls).toEqual([])
})

it("doesn't reopen edits that changed nothing", async () => {
  await open()
  press(row("Mine"), "Edit comment")
  press(document.body, "Edit Alpha")
  cleanup()

  show()
  await screen.findByText("Alpha")
  expect(screen.queryByLabelText("Comment")).toBeNull()
  press(document.body, "Details for Alpha")
  await screen.findByText("Mine")
  expect(screen.queryByLabelText("To-do title")).toBeNull()
})

it.each([
  ["empties the box", "", ""],
  ["keeps what was typed since", "Another", "Another"],
])("when a comment is posted after leaving, %s", async (_, typed, left) => {
  await open()
  let release = () => {}
  server.gate = new Promise((resolve) => (release = resolve))
  type(field("Comment"), "Sent")
  fireEvent.submit(field("Comment").closest("form")!)
  flush()
  cleanup()

  show()
  flush()
  await screen.findByText("Mine")
  expect(field("Comment").value).toBe("Sent")
  if (typed) type(field("Comment"), typed)
  release()
  await waitFor(() => expect(server.events).toHaveLength(4))
  await waitFor(() => expect(field("Comment").value).toBe(left))
})

it("forgets a cancelled edit", async () => {
  await open()
  press(row("Mine"), "Edit comment")
  type(screen.getAllByLabelText("Edit comment")[0]!, "Mine, longer")
  press(document.body, "Edit Alpha")
  type(field("Description"), "Long description")
  for (const cancel of screen.getAllByRole("button", { name: "Cancel" }))
    fireEvent.click(cancel)
  flush()
  cleanup()

  show()
  await screen.findByText("Alpha")
  expect(screen.queryByLabelText("Comment")).toBeNull()
  expect(sessionStorage.getItem("ditto:todo-drafts:v1")).toBeNull()
})

// The second press used to end the focus hold first (DITTO-5409).
it("puts the cursor in the field on a fast double-click on Edit, and back on Cancel", async () => {
  await open()
  press(row("Mine"), "Edit comment")
  const field = screen.getByRole("textbox", { name: "Edit comment" })
  fireEvent.pointerDown(document.body)
  expect(document.activeElement).toBe(field)
  press(field.closest("li")!, "Cancel")
  fireEvent.pointerDown(document.body)
  expect(document.activeElement).toBe(
    within(row("Mine")).getByRole("button", { name: "Edit comment" })
  )
})
