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
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import { notifyError } from "@/lib/errors"
import { forgetTodoDrafts } from "@/lib/todoDrafts"
import Todos from "./Todos"

// The real hooks run against this board, so cards are refetched and redrawn as
// they are in the app (DITTO-4311).
type Row = {
  id: string
  title: string
  status: string
  position: number
  key?: string
  projectKey?: string
  links?: { id: string; url: string; provider: string }[]
}
const server = vi.hoisted(() => ({
  rows: [] as Row[],
  fail: false,
  patches: [] as (string | undefined)[],
  deletes: [] as string[],
  // Holds writes until released, to look at the page while one is pending.
  gate: undefined as Promise<void> | undefined,
}))

vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/fetchDittoAPI")>()),
  fetchDittoAPIOrThrow: async (
    url: string,
    schema: { parse: (value: unknown) => unknown },
    init?: { method?: string; body?: Partial<Row> }
  ) => {
    const method = init?.method ?? "GET"
    const id = /todos\/([^/?]+)/.exec(url)?.[1]
    if (method === "DELETE") server.deletes.push(url)
    if (method !== "GET") {
      await server.gate
      if (server.fail) throw new Error("refused")
    }
    if (url.endsWith("/history")) return schema.parse({ events: [] })
    if (method === "GET" && id)
      return schema.parse(server.rows.find((row) => row.key === id))
    if (method === "GET") return schema.parse({ items: server.rows })
    const linkId = /links\/([^/?]+)/.exec(url)?.[1]
    if (method === "DELETE" && linkId) {
      server.rows = server.rows.map((row) => ({
        ...row,
        links: row.links?.filter((link) => link.id !== linkId),
      }))
      return schema.parse({})
    }
    if (method === "DELETE") {
      server.rows = server.rows.filter((row) => row.id !== id)
      return schema.parse({})
    }
    if (method === "PATCH") {
      server.patches.push(init?.body?.status)
      server.rows = server.rows.map((row) =>
        row.id === id ? { ...row, ...init?.body } : row
      )
      return schema.parse(server.rows.find((row) => row.id === id))
    }
    const position = server.rows.length
    const row = {
      status: "open",
      title: "",
      ...init?.body,
      id: `n${position}`,
      position,
    }
    server.rows = [...server.rows, row]
    return schema.parse(row)
  },
}))
vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  notifyError: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: uid() }),
    isAuthLoading: () => false,
  }),
}))
vi.mock("@solidjs/router", () => ({
  useSearchParams: () => [
    {
      get issue() {
        return issue()
      },
    },
    (next: { issue?: string }) => setIssue(next.issue),
  ],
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

const [uid, setUid] = createSignal("alice")
const [issue, setIssue] = createSignal<string | undefined>()
const focusedName = () => document.activeElement?.getAttribute("aria-label")
const press = (role: string, name: string) => {
  const control = screen.getByRole(role, { name })
  control.focus()
  fireEvent.click(control)
  flush()
}
const deleteCard = async (title: string) => {
  press("button", `Details for ${title}`)
  press("button", `Delete ${title}`)
  const confirm = await screen.findByRole("button", { name: "Delete" })
  confirm.focus()
  fireEvent.click(confirm)
  await waitFor(() => expect(screen.queryByText(title)).toBeNull())
}
const type = (field: HTMLElement, value: string) => {
  fireEvent.input(field, { target: { value } })
  flush()
}

const show = async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <ConfirmationDialogProvider>
        <Todos />
      </ConfirmationDialogProvider>
    </QueryClientProvider>
  ))
  await screen.findByText("Alpha")
}

beforeEach(async () => {
  vi.mocked(notifyError).mockClear()
  setUid("alice")
  setIssue(undefined)
  flush()
  server.fail = false
  server.patches = []
  server.deletes = []
  server.gate = undefined
  server.rows = [
    { id: "a", title: "Alpha", status: "open", position: 0 },
    { id: "b", title: "Bravo", status: "open", position: 1 },
    { id: "c", title: "Charlie", status: "done", position: 2 },
  ]
  await show()
})
afterEach(() => {
  cleanup()
  forgetTodoDrafts("alice")
  forgetTodoDrafts("bob")
})

const submit = (title: string) => {
  const box = screen.getByLabelText<HTMLInputElement>("New to-do")
  type(box, title)
  fireEvent.submit(box.closest("form")!)
  flush()
  return box
}
const holdWrites = () => {
  let release = () => {}
  server.gate = new Promise((resolve) => (release = resolve))
  return () => release()
}
const added = () => server.rows.slice(3).map((row) => row.title)

it("takes the next to-do while the last one saves (DITTO-4462)", async () => {
  const release = holdWrites()
  screen.getByLabelText("New to-do").focus()
  const box = submit("Delta")
  expect(box.value).toBe("")
  expect(box.readOnly).toBe(false)
  expect(box.disabled).toBe(false)
  // Enter again on the emptied box adds nothing.
  fireEvent.submit(box.closest("form")!)
  submit("Echo")
  type(box, "Fox")
  release()
  await screen.findByText("Echo")
  expect(added()).toEqual(["Delta", "Echo"])
  expect(box.isConnected).toBe(true)
  expect(box.value).toBe("Fox")
  expect(document.activeElement === box).toBe(true)
})

it("puts a to-do that couldn't be added back in the box", async () => {
  server.fail = true
  const box = submit("Delta")
  await waitFor(() => expect(box.value).toBe("Delta"))
  expect(screen.queryByText("Not added")).toBeNull()
})

it.each(["Try again Delta", "Remove “Delta”"])(
  "does not submit the next draft when Enter is held on %s",
  async (action) => {
    const release = holdWrites()
    server.fail = true
    const box = submit("Delta")
    type(box, "Echo")
    release()
    const button = await screen.findByRole("button", { name: action })
    server.fail = false
    button.focus()
    fireEvent.click(button)
    expect(box).toHaveFocus()
    expect(box.value).toBe("Echo")
    const held = { key: "Enter", repeat: true }
    expect(fireEvent.keyDown(box, held)).toBe(false)
    expect(fireEvent.keyDown(box, { ...held, isComposing: true })).toBe(true)
    expect(fireEvent.keyDown(box, { ...held, keyCode: 229 })).toBe(true)
    expect(fireEvent.keyDown(box, { key: "Enter" })).toBe(true)
    expect(fireEvent.keyDown(box, { key: " ", repeat: true })).toBe(true)
  }
)

it("keeps a failed to-do beside the one being typed", async () => {
  const release = holdWrites()
  server.fail = true
  const box = submit("Delta")
  type(box, "Echo")
  release()
  const retry = await screen.findByRole("button", { name: "Try again Delta" })
  expect(box.value).toBe("Echo")

  server.fail = false
  fireEvent.click(retry)
  await waitFor(() => expect(added()).toEqual(["Delta"]))
  await waitFor(() => expect(screen.queryByText("Not added")).toBeNull())
  expect(box.value).toBe("Echo")
  expect(document.activeElement === box).toBe(true)
})

it("removes a failed to-do that is no longer wanted", async () => {
  const release = holdWrites()
  server.fail = true
  const box = submit("Delta")
  type(box, "Echo")
  release()
  await screen.findByText("Not added")
  press("button", "Remove “Delta”")
  expect(screen.queryByText("Not added")).toBeNull()
  expect(box.value).toBe("Echo")
  expect(added()).toEqual([])
})

it("keeps failed to-dos while the board is left (DITTO-5304)", async () => {
  const release = holdWrites()
  server.fail = true
  submit("Delta")
  type(submit("Echo"), "Fox")
  // Left before either is refused.
  cleanup()
  release()
  await waitFor(() => expect(notifyError).toHaveBeenCalledTimes(2))
  await show()
  expect(screen.getByLabelText<HTMLInputElement>("New to-do").value).toBe("Fox")
  expect(screen.getByText("Delta")).toBeTruthy()

  server.fail = false
  press("button", "Try again Echo")
  await waitFor(() => expect(added()).toEqual(["Echo"]))
  press("button", "Remove “Delta”")
  cleanup()
  await show()
  expect(screen.queryByText("Not added")).toBeNull()
})

it("doesn't keep a to-do refused after its account signed out", async () => {
  const release = holdWrites()
  server.fail = true
  type(submit("Delta"), "Echo")
  setUid("bob")
  flush()
  forgetTodoDrafts("alice")
  release()
  await waitFor(() => expect(notifyError).toHaveBeenCalled())
  setUid("alice")
  flush()
  await screen.findByText("Alpha")
  expect(screen.queryByText("Not added")).toBeNull()
  expect(screen.getByLabelText<HTMLInputElement>("New to-do").value).toBe("")
})

it("doesn't show one account's unsent to-dos to the next", async () => {
  const release = holdWrites()
  server.fail = true
  type(submit("Delta"), "Echo")
  release()
  await screen.findByText("Not added")
  setUid("bob")
  flush()
  await screen.findByText("Alpha")
  expect(screen.queryByText("Not added")).toBeNull()
  expect(screen.getByLabelText<HTMLInputElement>("New to-do").value).toBe("")
})

it("moves focus from the Add button to the box", async () => {
  type(screen.getByLabelText("New to-do"), "Delta")
  const add = screen.getByRole("button", { name: "Add" })
  add.focus()
  fireEvent.submit(add.closest("form")!)
  await screen.findByText("Delta")
  expect(document.activeElement?.id).toBe("todo-new")
})

it("follows a card to its new column", async () => {
  press("checkbox", "Mark Alpha as done")
  await waitFor(() => expect(focusedName()).toBe("Mark Alpha as not done"))
})

it("does not undo completion when Enter follows the moved card", async () => {
  press("checkbox", "Mark Alpha as done")
  const moved = await screen.findByRole("checkbox", {
    name: "Mark Alpha as not done",
  })
  await waitFor(() => expect(document.activeElement === moved).toBe(true))
  const held = { key: "Enter", repeat: true }
  expect(fireEvent.keyDown(moved, held)).toBe(false)
  expect(fireEvent.keyDown(moved, { ...held, isComposing: true })).toBe(true)
  expect(fireEvent.keyDown(moved, { key: "Enter" })).toBe(true)
  expect(fireEvent.keyDown(moved, { key: " ", repeat: true })).toBe(true)
})

it("moves to the next card, then the previous one, then any, then the heading", async () => {
  for (const [title, next] of [
    ["Alpha", "Mark Bravo as done"],
    ["Bravo", "Mark Charlie as not done"],
  ]) {
    await deleteCard(title)
    await waitFor(() => expect(focusedName()).toBe(next))
  }
  await deleteCard("Charlie")
  await waitFor(() =>
    expect(document.activeElement?.textContent).toBe("To-dos")
  )
  expect(document.activeElement?.tagName).toBe("H1")
})

it("moves to a neighbour when a card leaves the board as won't do", async () => {
  press("button", "Details for Bravo")
  press("button", "Mark Bravo won't do")
  await waitFor(() => expect(focusedName()).toBe("Mark Alpha as done"))
})

it("follows a card moved back from won't do", async () => {
  press("button", "Details for Bravo")
  press("button", "Mark Bravo won't do")
  await screen.findByRole("button", { name: "Won’t do (1)" })
  press("button", "Won’t do (1)")
  press("button", "Move Bravo back to To do")
  await waitFor(() => expect(focusedName()).toBe("Mark Bravo as done"))
  expect(screen.queryByRole("button", { name: /^Won’t do/ })).toBeNull()
})

it("keeps a card open or closed when its status changes (DITTO-5383)", async () => {
  const isOpen = (title: string) =>
    screen
      .getByRole("button", { name: `Details for ${title}` })
      .getAttribute("aria-expanded")
  const column = (status: string, title: string) =>
    waitFor(() =>
      within(screen.getByTestId(`todos-section-${status}`)).getByText(title)
    )
  press("button", "Details for Alpha")
  press("button", "Start Alpha")
  await column("doing", "Alpha")
  expect(isOpen("Alpha")).toBe("true")
  press("button", "Move Alpha back to To do")
  await column("open", "Alpha")
  expect(isOpen("Alpha")).toBe("true")
  press("checkbox", "Mark Alpha as done")
  await column("done", "Alpha")
  expect(isOpen("Alpha")).toBe("true")
  press("checkbox", "Mark Alpha as not done")
  await column("open", "Alpha")
  press("button", "Mark Alpha won't do")
  await screen.findByRole("button", { name: "Won’t do (1)" })
  press("button", "Won’t do (1)")
  expect(isOpen("Alpha")).toBe("true")

  // One that was closed again, or never opened, stays closed.
  press("button", "Details for Alpha")
  press("button", "Move Alpha back to To do")
  await column("open", "Alpha")
  expect(isOpen("Alpha")).toBe("false")
  press("checkbox", "Mark Bravo as done")
  await column("done", "Bravo")
  expect(isOpen("Bravo")).toBe("false")
})

it("ignores held Enter on Details but allows fresh Enter and Space", () => {
  const details = screen.getByRole("button", { name: "Details for Alpha" })
  expect(fireEvent.keyDown(details, { key: "Enter" })).toBe(true)
  expect(fireEvent.keyDown(details, { key: " ", repeat: true })).toBe(true)
  expect(fireEvent.keyDown(details, { key: "Enter", repeat: true })).toBe(false)
})

it("blocks Enter carried over from Edit but allows typing line breaks", async () => {
  press("button", "Details for Alpha")
  press("button", "Edit Alpha")
  const title = screen.getByLabelText("To-do title")
  await waitFor(() => expect(document.activeElement === title).toBe(true))
  const held = { key: "Enter", repeat: true }
  expect(fireEvent.keyDown(title, held)).toBe(false)
  expect(fireEvent.keyDown(title, held)).toBe(false)
  expect(fireEvent.keyDown(title, { ...held, isComposing: true })).toBe(true)
  expect(fireEvent.keyDown(title, { ...held, keyCode: 229 })).toBe(true)
  expect(fireEvent.keyDown(title, { key: "Enter" })).toBe(true)
  expect(fireEvent.keyDown(title, held)).toBe(true)
})

it("focuses the title to edit, and the edit button after saving or cancelling", async () => {
  press("button", "Details for Alpha")
  const edit = async () => {
    press("button", "Edit Alpha")
    const title = screen.getByLabelText("To-do title")
    await waitFor(() => expect(document.activeElement === title).toBe(true))
    return title
  }
  await edit()
  press("button", "Cancel")
  await waitFor(() => expect(focusedName()).toBe("Edit Alpha"))

  // Cancel can return focus before Enter is released.
  const trigger = screen.getByRole("button", { name: "Edit Alpha" })
  expect(fireEvent.keyDown(trigger, { key: "Enter", repeat: true })).toBe(false)

  type(await edit(), "Alpha two")
  const save = screen.getByRole("button", { name: "Save changes" })
  save.focus()
  fireEvent.submit(save.closest("form")!)
  await waitFor(() => expect(focusedName()).toBe("Edit Alpha two"))
  expect(screen.getByText("Alpha two")).toBeTruthy()
})

it("keeps Edit in place, so pressing it twice only edits", () => {
  press("button", "Details for Alpha")
  press("button", "Edit Alpha")
  const title = screen.getByLabelText("To-do title")
  expect(document.activeElement === title).toBe(true)
  type(title, "Alpha draft")
  const edit = screen.getByRole("button", { name: "Edit Alpha" })
  expect(edit.getAttribute("aria-expanded")).toBe("true")
  press("button", "Edit Alpha")
  expect(document.activeElement === title).toBe(true)
  expect((title as HTMLTextAreaElement).value).toBe("Alpha draft")
  expect(screen.queryByLabelText("Link URL")).toBeNull()
})

it("opens the link field focused, and Escape or the icon closes it", () => {
  const icon = "Add link to Alpha"
  press("button", "Details for Alpha")
  press("button", icon)
  const field = screen.getByLabelText("Link URL")
  expect(document.activeElement === field).toBe(true)

  // Escape that ends an input method's composition isn't for the form.
  fireEvent.keyDown(field, { key: "Escape", isComposing: true })
  fireEvent.keyDown(field, { key: "Escape", keyCode: 229 })
  flush()
  expect(screen.queryByLabelText("Link URL")).toBeTruthy()

  fireEvent.keyDown(field, { key: "Escape" })
  flush()
  expect(screen.queryByLabelText("Link URL")).toBeNull()
  expect(focusedName()).toBe(icon)

  press("button", icon)
  const reopened = screen.getByLabelText("Link URL")
  expect(document.activeElement === reopened).toBe(true)
  press("button", icon)
  expect(screen.queryByLabelText("Link URL")).toBeNull()
  expect(focusedName()).toBe(icon)
})

it("leaves focus alone when the person has moved on", async () => {
  press("checkbox", "Mark Alpha as done")
  const search = screen.getByLabelText("Search to-dos")
  search.focus()
  await screen.findByRole("checkbox", { name: "Mark Alpha as not done" })
  expect(document.activeElement === search).toBe(true)
})

it("stays on the pressed control when the change fails", async () => {
  server.fail = true
  press("checkbox", "Mark Alpha as done")
  await waitFor(() => expect(notifyError).toHaveBeenCalled())
  expect(focusedName()).toBe("Mark Alpha as done")
})

const inColumn = (status: string, title: string) =>
  screen.getByTestId(`todos-section-${status}`).textContent?.includes(title)

it("shows each tick before its save is answered (DITTO-5188)", async () => {
  const release = holdWrites()
  press("checkbox", "Mark Alpha as done")
  press("checkbox", "Mark Bravo as done")
  for (const title of ["Alpha", "Bravo"]) {
    const box = screen.getByRole("checkbox", {
      name: `Mark ${title} as not done`,
    })
    expect(box.getAttribute("aria-checked")).toBe("true")
    // It moves once saved, so a double-click can't press the next card.
    expect(inColumn("open", title)).toBe(true)
  }
  release()
  await waitFor(() => {
    expect(inColumn("done", "Alpha")).toBe(true)
    expect(inColumn("done", "Bravo")).toBe(true)
  })
  expect(server.rows.map((row) => row.status)).toEqual(["done", "done", "done"])
})

it("takes the tick back when the save fails", async () => {
  const release = holdWrites()
  server.fail = true
  vi.mocked(notifyError).mockClear()
  press("checkbox", "Mark Alpha as done")
  expect(focusedName()).toBe("Mark Alpha as not done")
  release()
  await waitFor(() => expect(focusedName()).toBe("Mark Alpha as done"))
  expect(notifyError).toHaveBeenCalledTimes(1)
  expect(inColumn("open", "Alpha")).toBe(true)
})

it("ends on the last press when the circle is pressed twice", async () => {
  const release = holdWrites()
  press("checkbox", "Mark Alpha as done")
  press("checkbox", "Mark Alpha as not done")
  expect(focusedName()).toBe("Mark Alpha as done")
  release()
  // Saved as done, then as open again.
  await waitFor(() => expect(server.patches).toEqual(["done", "open"]))
  await waitFor(() => expect(focusedName()).toBe("Mark Alpha as done"))
  expect(inColumn("open", "Alpha")).toBe(true)
})

it("finds a to-do by its words in any order", async () => {
  submit("QA test 0101 alpha")
  await screen.findByText("QA test 0101 alpha")
  const search = screen.getByLabelText("Search to-dos")
  const card = () => screen.getByText("QA test 0101 alpha").closest("li")
  type(search, " ALPHA  0101 ")
  expect(card()?.hidden).toBe(false)
  expect(screen.queryByText("Bravo")).toBeNull()
  type(search, "alpha 0102")
  expect(screen.queryByText("QA test 0101 alpha")).toBeNull()
})

it("deletes once when Delete is double-clicked, and shows it is working (DITTO-5396)", async () => {
  press("button", "Details for Alpha")
  press("button", "Delete Alpha")
  const confirm = await screen.findByRole("button", { name: "Delete" })
  const release = holdWrites()
  // Both clicks land before the page has had a turn to update.
  fireEvent.click(confirm)
  fireEvent.click(confirm)
  const dialog = screen.getByRole("dialog")
  expect(
    within(dialog).getByRole("button", { name: "Deleting…" })
  ).toBeDisabled()
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled()
  release()
  await waitFor(() => expect(screen.queryByText("Alpha")).toBeNull())
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(server.deletes).toEqual(["/api/v5/todos/a"])
  expect(notifyError).not.toHaveBeenCalled()
})

const removeLink = { name: "Remove link example.com" }
const openLinkedCard = async () => {
  cleanup()
  server.rows[0].links = [
    { id: "l1", url: "https://example.com", provider: "web" },
  ]
  await show()
  press("button", "Details for Alpha")
  const remove = screen.getByRole("button", removeLink)
  remove.focus()
  return remove
}

it("removes a link once when its X is double-clicked, and fades it at once (DITTO-5397)", async () => {
  const remove = await openLinkedCard()
  const release = holdWrites()
  fireEvent.click(remove)
  fireEvent.click(remove)
  expect(remove).toHaveAttribute("aria-disabled", "true")
  expect(remove).toHaveFocus()
  release()
  await waitFor(() =>
    expect(screen.queryByRole("button", removeLink)).toBeNull()
  )
  await waitFor(() => expect(focusedName()).toBe("Add link to Alpha"))
  expect(server.deletes).toEqual(["/api/v5/todos/a/links/l1"])
  expect(notifyError).not.toHaveBeenCalled()
})

it("can remove a link again after a failure", async () => {
  const remove = await openLinkedCard()
  server.fail = true
  fireEvent.click(remove)
  await waitFor(() => expect(notifyError).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(remove).not.toHaveAttribute("aria-disabled"))
  expect(remove).toHaveFocus()
  server.fail = false
  fireEvent.click(remove)
  await waitFor(() =>
    expect(screen.queryByRole("button", removeLink)).toBeNull()
  )
})

it("shortens a long title on its card and in the delete dialog", async () => {
  const title = "many words in one title ".repeat(80).trim()
  submit(title)
  const text = await screen.findByText(title)
  expect(text.className).toContain("line-clamp-6")
  press("button", `Details for ${title}`)
  expect(text.className).not.toContain("line-clamp-6")
  press("button", `Delete ${title}`)
  const quoted = await screen.findByText(/will be permanently deleted/)
  expect(quoted.textContent).toMatch(/^“many words .*…” will be/)
  expect(quoted.textContent!.length).toBeLessThan(220)
})

const parentMenu = () => screen.getByLabelText<HTMLSelectElement>("Parent epic")
const pickParent = (id: string) => {
  fireEvent.change(parentMenu(), { target: { value: id } })
  flush()
  expect(parentMenu().value).toBe(id)
}
const addTodo = (title: string) => {
  const box = screen.getByLabelText<HTMLInputElement>("New to-do")
  fireEvent.input(box, { target: { value: title } })
  flush()
  expect(screen.getByRole("button", { name: "Add" })).toBeEnabled()
  fireEvent.submit(box.closest("form")!)
}

it.each([
  ["deleted", () => deleteCard("Alpha")],
  [
    "done",
    async () => {
      press("checkbox", "Mark Alpha as done")
      await waitFor(() => expect(inColumn("done", "Alpha")).toBe(true))
    },
  ],
  [
    "marked Won't do",
    async () => {
      press("button", "Details for Alpha")
      press("button", "Mark Alpha won't do")
      await screen.findByRole("button", { name: "Won’t do (1)" })
    },
  ],
])("adds a to-do after its chosen epic is %s", async (_name, leave) => {
  pickParent("a")
  await leave()
  await waitFor(() => expect(parentMenu().value).toBe(""))
  addTodo("Next one")
  await screen.findByText("Next one")
  expect(server.rows.at(-1)).not.toHaveProperty("parentId")
})

it("offers only unfinished to-dos as parent epics (DITTO-5360)", async () => {
  const offered = (id: string) =>
    [...parentMenu().options].some((option) => option.value === id)
  expect(offered("a")).toBe(true)
  press("checkbox", "Mark Alpha as done")
  await waitFor(() => expect(offered("a")).toBe(false))
  press("checkbox", "Mark Alpha as not done")
  await waitFor(() => expect(offered("a")).toBe(true))
  press("button", "Details for Alpha")
  press("button", "Start Alpha")
  await waitFor(() => expect(inColumn("doing", "Alpha")).toBe(true))
  expect(offered("a")).toBe(true)
})

const paste = (text: string, joined: string) => {
  const box = screen.getByLabelText<HTMLInputElement>("New to-do")
  box.focus()
  fireEvent.paste(box, { clipboardData: { getData: () => text } })
  // A one-line box gets the lines joined, as the browser does it.
  type(box, joined)
  return box
}

it("offers the lines of a pasted list as separate to-dos (DITTO-5240)", async () => {
  const box = paste("- milk\n- eggs\n- bread\n", "- milk - eggs - bread ")
  expect(added()).toEqual([])
  press("button", "Add 3 to-dos")
  expect(box.value).toBe("")
  expect(document.activeElement === box).toBe(true)
  // Newest is on top, so the last line goes first.
  await waitFor(() => expect(added()).toEqual(["bread", "eggs", "milk"]))
  expect(screen.queryByRole("button", { name: /^Add \d/ })).toBeNull()
})

it("still adds a pasted list as one to-do", async () => {
  const box = paste("milk\neggs", "milk eggs")
  expect(screen.getByText(/^You pasted 2 lines/)).toBeTruthy()
  fireEvent.submit(box.closest("form")!)
  flush()
  await waitFor(() => expect(added()).toEqual(["milk eggs"]))
  expect(screen.queryByRole("button", { name: /^Add \d/ })).toBeNull()
})

it("drops the offer once the pasted text is edited", () => {
  const box = paste("milk\neggs", "milk eggs")
  type(box, "milk eggs and bread")
  expect(screen.queryByRole("button", { name: /^Add \d/ })).toBeNull()
  paste("one line", "one line")
  expect(screen.queryByRole("button", { name: /^Add \d/ })).toBeNull()
})

it.each(["typing", "pasting"])(
  "does not revive an old list when %s the joined title as one line",
  (method) => {
    const box = paste("milk\neggs", "milk eggs")
    expect(screen.getByText(/^You pasted 2 lines/)).toBeTruthy()
    type(box, "")
    if (method === "typing") type(box, "milk eggs")
    else paste("milk eggs", "milk eggs")
    expect(screen.queryByRole("button", { name: /^Add \d/ })).toBeNull()
  }
)

it("keeps text already in the box with the first line", async () => {
  const box = screen.getByLabelText<HTMLInputElement>("New to-do")
  type(box, "Buy ")
  box.setSelectionRange(4, 4)
  paste("milk\neggs", "Buy milk eggs")
  press("button", "Add 2 to-dos")
  await waitFor(() => expect(added()).toEqual(["eggs", "Buy milk"]))
})

it("links addresses in a title without opening the card (DITTO-5241)", async () => {
  submit("Read https://example.com/a and www.example.org")
  const link = await screen.findByRole("link", { name: "www.example.org" })
  expect(link.getAttribute("href")).toBe("https://www.example.org")
  expect(link.getAttribute("target")).toBe("_blank")
  expect(
    screen.getByRole("link", { name: "https://example.com/a" })
  ).toBeTruthy()
  const details = screen.getByRole("button", { name: /^Details for Read/ })
  fireEvent.click(link)
  flush()
  expect(details.getAttribute("aria-expanded")).toBe("false")
})

const placeAt = (title: string, top: number) => {
  const original = HTMLElement.prototype.getBoundingClientRect
  return vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      return this.getAttribute("aria-label")?.includes(title)
        ? new DOMRect(0, top, 24, 24)
        : original.call(this)
    })
}

it("stays in the list when the ticked card goes out of view (DITTO-5257)", async () => {
  const spy = placeAt("Alpha", -1000)
  try {
    press("checkbox", "Mark Alpha as done")
    await waitFor(() => expect(focusedName()).toBe("Mark Bravo as done"))
  } finally {
    spy.mockRestore()
  }
})

it("stays on an open card when only its top goes out of view (DITTO-5383)", async () => {
  press("button", "Details for Alpha")
  const spy = placeAt("Alpha", -600)
  const placed = spy.getMockImplementation()!
  spy.mockImplementation(function (this: HTMLElement) {
    return this.dataset.testid === "todo-row"
      ? new DOMRect(0, -610, 200, 900)
      : placed.call(this)
  })
  try {
    press("button", "Start Alpha")
    await waitFor(() => expect(focusedName()).toBe("Mark Alpha as done"))
  } finally {
    spy.mockRestore()
  }
})

it("follows the last card of a column out of view", async () => {
  server.rows = server.rows.filter((row) => row.id !== "b")
  submit("Delta")
  await screen.findByText("Delta")
  await deleteCard("Delta")
  const spy = placeAt("Alpha", -1000)
  try {
    press("checkbox", "Mark Alpha as done")
    await waitFor(() => expect(focusedName()).toBe("Mark Alpha as not done"))
  } finally {
    spy.mockRestore()
  }
})

const openIssue = async (key: string) => {
  screen.getByRole("link", { name: key }).focus()
  setIssue(key)
  flush()
  await screen.findByRole("button", { name: "Back to board" })
  await screen.findByRole("link", { name: key })
}
const searchBox = () => screen.getByRole<HTMLInputElement>("searchbox")
const withKeys = async () => {
  server.rows = server.rows.map((row, at) => ({
    ...row,
    key: `LIFE-${at + 1}`,
  }))
  // Adding one loads the board again.
  submit("Delta")
  await screen.findByRole("link", { name: "LIFE-2" })
}

it("comes back to the board as it was left (DITTO-5256)", async () => {
  await withKeys()
  type(searchBox(), "bravo")
  fireEvent.change(screen.getByLabelText("Project"), {
    target: { value: "LIFE" },
  })
  press("button", "Details for Bravo")
  await openIssue("LIFE-2")

  press("button", "Back to board")
  const link = await screen.findByRole("link", { name: "LIFE-2" })
  expect(searchBox().value).toBe("bravo")
  expect(screen.getByLabelText<HTMLSelectElement>("Project").value).toBe("LIFE")
  expect(screen.queryByText("Alpha")).toBeNull()
  expect(
    screen
      .getByRole("button", { name: "Details for Bravo" })
      .getAttribute("aria-expanded")
  ).toBe("true")
  await waitFor(() => expect(document.activeElement === link).toBe(true))
})

it("focuses a card in view when the opened to-do is gone", async () => {
  await withKeys()
  await openIssue("LIFE-2")
  server.rows = server.rows.filter((row) => row.id !== "b")
  press("button", "Back to board")
  await screen.findByText("Alpha")
  await waitFor(() => expect(focusedName()).toBe("Mark Alpha as done"))
})

it("doesn't show one person's search to the next", async () => {
  await withKeys()
  type(searchBox(), "bravo")
  await openIssue("LIFE-2")
  setUid("bob")
  setIssue(undefined)
  flush()
  await screen.findByText("Alpha")
  expect(searchBox().value).toBe("")
})

const projectMenu = () => screen.getByLabelText<HTMLSelectElement>("Project")
const pickProject = (value: string) => {
  fireEvent.change(projectMenu(), { target: { value } })
  flush()
}
const startProject = async (key: string, title: string) => {
  pickProject("+")
  type(screen.getByLabelText("Project key"), key)
  submit(title)
  await screen.findByText(title)
  await waitFor(() => expect(projectMenu().value).toBe(key))
}

it("shows all projects once the chosen one has no to-dos (DITTO-5322)", async () => {
  await startProject("QAT", "Delta")
  expect(screen.queryByText("Alpha")).toBeNull()

  await deleteCard("Delta")
  await screen.findByText("Alpha")
  expect(projectMenu().value).toBe("")
  expect(screen.queryByRole("option", { name: "QAT" })).toBeNull()

  submit("Echo")
  await screen.findByText("Echo")
  expect(
    server.rows.find((row) => row.title === "Echo")?.projectKey
  ).toBeUndefined()
})

it("shows all projects when the chosen one ended on a to-do's own page", async () => {
  await startProject("QAT", "Delta")
  server.rows = server.rows.map((row) =>
    row.title === "Delta" ? { ...row, key: "QAT-1" } : row
  )
  submit("Echo")
  await screen.findByRole("link", { name: "QAT-1" })
  await openIssue("QAT-1")
  server.rows = server.rows.filter((row) => row.projectKey !== "QAT")
  press("button", "Back to board")
  await screen.findByText("Alpha")
  expect(projectMenu().value).toBe("")
})

it("keeps the chosen project while it has to-dos", async () => {
  await startProject("QAT", "Delta")
  submit("Echo")
  await screen.findByText("Echo")
  await deleteCard("Delta")
  expect(projectMenu().value).toBe("QAT")
  expect(screen.queryByText("Alpha")).toBeNull()
})

it("starts each new project with an empty key (DITTO-5322)", async () => {
  await startProject("QAT", "Delta")
  pickProject("+")
  expect(screen.getByLabelText<HTMLInputElement>("Project key").value).toBe("")
})

// The second click used to close the field again (DITTO-5409).
it("keeps Add link open on a double-click", () => {
  press("button", "Details for Alpha")
  const add = screen.getByRole("button", { name: "Add link to Alpha" })
  fireEvent.click(add, { detail: 1 })
  fireEvent.click(add, { detail: 2 })
  flush()
  expect(screen.getByLabelText("Link URL")).toHaveFocus()
})

// The page scrolls to the title, so Ship can be under the pointer by then.
it("presses nothing else on a double-click on Edit", async () => {
  server.rows = [
    { id: "a", title: "Alpha", status: "open", position: 0, key: "LIFE-1" },
  ]
  cleanup()
  await show()
  await screen.findByText("Alpha")
  press("button", "Details for Alpha")
  const ship = screen.getByRole("button", { name: /Ship in Ditto Code/ })
  const shipped = vi.fn()
  ship.addEventListener("click", shipped)
  fireEvent.click(screen.getByRole("button", { name: "Edit Alpha" }), {
    detail: 1,
  })
  flush()
  fireEvent.click(ship, { detail: 2 })
  expect(shipped).not.toHaveBeenCalled()
  expect(screen.getByLabelText("To-do title")).toHaveFocus()
})
