/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { forgetTodoDrafts } from "@/lib/todoDrafts"
import type { Todo } from "@/api/todos"
import { DittoBackendError, DittoHTTPError } from "@/types/errors"
import { requestTodoBoard } from "@/hooks/useHomeScreen"
import Todos, { groupTodos } from "./Todos"

const todo = (over: Partial<Todo>): Todo => ({
  id: "t",
  kgId: "",
  status: "open",
  origin: "user",
  title: "Untitled",
  notes: "",
  position: 0,
  createdAt: "",
  updatedAt: "",
  key: "LIFE-1",
  projectKey: "LIFE",
  number: 1,
  priority: 3,
  links: [],
  ...over,
})

const mocks = vi.hoisted(() => ({
  uid: "alice",
  setParams: vi.fn(),
  active: { status: "main", kgID: "", alias: "main" },
  update: vi.fn(() => Promise.resolve({})),
  remove: vi.fn((_vars: { id: string }) => Promise.resolve({})),
  space: "",
  issue: "",
  single: undefined as object | undefined,
  lookup: vi.fn(),
  pull: "",
  comment: vi.fn(() => Promise.resolve({})),
  create: vi.fn(() => Promise.resolve({})),
  addLink: vi.fn(() => Promise.resolve({})),
  removeLink: vi.fn(() => Promise.resolve({})),
  viewSource: vi.fn(() => Promise.resolve()),
  confirm: vi.fn(),
  toast: vi.fn(),
  query: {
    isPending: false,
    isSuccess: true,
    isError: false,
    refetch: vi.fn(),
    data: { items: [] as unknown[], extractionEnabled: true },
  },
}))

// Without a provider, Plural leaves "{n}" in the text; fill it in so tests can
// read the announced count.
vi.mock("@/i18n", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/i18n")>()),
  Plural: (props: { n: number; one: string; other: string }) => (
    <>
      {(props.n === 1 ? props.one : props.other).replace(
        "{n}",
        String(props.n)
      )}
    </>
  ),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid }) }),
}))
vi.mock("@solidjs/router", () => ({
  useSearchParams: () => [
    { space: mocks.space, issue: mocks.issue, pull: mocks.pull },
    mocks.setParams,
  ],
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => mocks.active,
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: mocks.confirm }),
}))
vi.mock("@/lib/toast", () => ({ toast: { success: mocks.toast } }))
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({
    viewMemoryBySourcePairID: mocks.viewSource,
    isSourcePairLoading: () => false,
  }),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({
    isSuccess: true,
    data: {
      knowledgeGraphs: [
        {
          name: "Engineering",
          kgID: "app_eng_org",
          canRead: true,
          canWrite: true,
        },
      ],
    },
  }),
}))
vi.mock("@/hooks/useTodos", () => ({
  useTodoHistory: () => ({
    isSuccess: true,
    data: {
      events: [
        { at: "2026-12-01", field: "created", to: "user", actorUid: "alice" },
        {
          at: "2026-12-02",
          field: "status",
          from: "open",
          to: "doing",
          actorUid: "uid-sam",
          actorName: "Sam Lee",
        },
        {
          at: "2026-12-03",
          field: "priority",
          from: "3",
          to: "1",
          actorUid: "uid-gone",
        },
        {
          at: "2026-12-04",
          field: "comment",
          to: "First post",
          actorUid: "alice",
          commentId: "c1",
        },
      ],
    },
  }),
  useCommentTodo: () => ({ mutate: mocks.comment, isPending: false }),
  useEditTodoComment: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteTodoComment: () => ({ mutate: vi.fn(), isPending: false }),
  useRecheckTodos: () => vi.fn(),
  useTodos: () => mocks.query,
  useTodoIssue: (_graph: string, issue: string) => {
    mocks.lookup(issue)
    return mocks.single ?? { isSuccess: true, data: mocks.query.data.items[0] }
  },
  useCreateTodo: () => ({ mutate: mocks.create, isPending: false }),
  useUpdateTodo: () => ({ mutate: mocks.update, isPending: false }),
  useDeleteTodo: (onDeleted?: () => void) => ({
    mutate: async (vars: { id: string }) => {
      await mocks.remove(vars)
      onDeleted?.()
    },
    isPending: false,
  }),
  useAddTodoLink: () => ({ mutate: mocks.addLink, isPending: false }),
  useRemoveTodoLink: () => ({ mutate: mocks.removeLink, isPending: false }),
}))

afterEach(() => {
  for (const uid of ["alice", "bob"]) forgetTodoDrafts(uid)
})

describe("groupTodos", () => {
  it("files every item under its status and an unknown status under open", () => {
    const g = groupTodos([
      todo({ id: "a", status: "done" }),
      todo({ id: "b", status: "archived-by-a-newer-backend" }),
      todo({ id: "c", status: "dropped" }),
    ])
    expect(g.done.map((t) => t.id)).toEqual(["a"])
    expect(g.open.map((t) => t.id)).toEqual(["b"])
    expect(g.dropped.map((t) => t.id)).toEqual(["c"])
  })
})

describe("groupTodos ordering", () => {
  it("puts the highest priority first within a column", () => {
    const g = groupTodos([
      todo({ id: "low", priority: 4, position: 1 }),
      todo({ id: "top", priority: 1, position: 3 }),
      todo({ id: "med", priority: 3, position: 2 }),
    ])
    expect(g.open.map((t) => t.id)).toEqual(["top", "med", "low"])
  })
})

function expand(title: string) {
  fireEvent.click(screen.getByRole("button", { name: "Details for " + title }))
  flush()
}

describe("Todos", () => {
  beforeEach(() => {
    mocks.space = ""
    mocks.update.mockClear()
    mocks.remove.mockClear()
    mocks.create.mockClear()
    mocks.query.data = {
      extractionEnabled: true,
      items: [
        todo({
          id: "x1",
          title: "Send Dana the deck",
          origin: "extracted",
          sourceText: "I need to send Dana the deck by Friday",
          sourcePairId: "pair-1",
          dueAt: "2026-11-06T12:00:00Z",
        }),
        todo({ id: "x2", title: "Book the venue", status: "doing" }),
        todo({ id: "x3", title: "Renew passport", status: "done" }),
        todo({ id: "x4", title: "Learn Rust", status: "dropped" }),
      ],
    }
  })
  afterEach(cleanup)

  it("groups by status, folds won't do away, and shows where an extracted to-do came from", () => {
    render(() => <Todos />)
    expect(screen.getByTestId("todos-section-open").textContent).toContain(
      "Send Dana the deck"
    )
    expect(screen.getByTestId("todos-section-doing").textContent).toContain(
      "Book the venue"
    )
    expect(screen.getByTestId("todos-section-done").textContent).toContain(
      "Renew passport"
    )
    expect(screen.queryByText("Learn Rust")).toBeNull()
    expect(
      screen.getByRole("button", { name: "Won’t do (1)" })
    ).toHaveAttribute("aria-expanded", "false")
    expand("Send Dana the deck")
    expect(screen.getByText("Found by Ditto")).toBeTruthy()
    expect(screen.getByTestId("todo-source").textContent).toBe(
      "I need to send Dana the deck by Friday"
    )
    expect(screen.getByText("Overdue · Nov 6, 2026")).toBeTruthy()
  })

  it("keeps the board quiet and exposes audit export through settings", () => {
    render(() => <Todos />)
    expect(screen.queryByText("Export audit log")).toBeNull()
    expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Delete Book the venue" })
    ).toBeNull()
    const gear = screen.getByRole("button", { name: "Board settings" })
    fireEvent.click(gear)
    flush()
    expect(gear.getAttribute("aria-expanded")).toBe("true")
    expect(
      screen.getByRole("button", { name: "Export audit log" })
    ).toBeTruthy()
    fireEvent.click(gear)
    flush()
    expect(screen.queryByText("Export audit log")).toBeNull()
    expand("Book the venue")
    expect(
      screen
        .getByRole("button", { name: "Edit Book the venue" })
        .querySelector("svg")
    ).toBeTruthy()
    expect(
      screen.getByText("Opens a draft for you to review and send.")
    ).toBeTruthy()
  })
  it("opens the source memory the way About you does", () => {
    mocks.viewSource.mockClear()
    render(() => <Todos />)
    expand("Send Dana the deck")
    fireEvent.click(screen.getByRole("button", { name: "See the memory" }))
    expect(mocks.viewSource).toHaveBeenCalledWith("pair-1")
  })

  it("checking a to-do marks it done, and unchecking reopens it", () => {
    render(() => <Todos />)
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Mark Send Dana the deck as done" })
    )
    expect(mocks.update).toHaveBeenCalledWith({
      id: "x1",
      patch: { status: "done" },
    })
    const done = screen.getByRole("checkbox", {
      name: "Mark Renew passport as not done",
    })
    expect(done.getAttribute("aria-checked")).toBe("true")
    fireEvent.click(done)
    expect(mocks.update).toHaveBeenCalledWith({
      id: "x3",
      patch: { status: "open" },
    })
  })

  describe("won't do", () => {
    const toggle = () => screen.getByRole("button", { name: /^Won’t do/ })
    const search = (value: string) => {
      fireEvent.input(screen.getByLabelText("Search to-dos"), {
        target: { value },
      })
      flush()
    }
    const onlyDropped = () => {
      mocks.query.data.items = [
        todo({ id: "x4", title: "Learn Rust", status: "dropped" }),
      ]
    }

    it("toggles only once when Enter is held", () => {
      render(() => <Todos />)
      const button = toggle()
      const enter = (repeat: boolean) => {
        if (fireEvent.keyDown(button, { key: "Enter", repeat }))
          fireEvent.click(button)
        flush()
      }
      enter(false)
      expect(button).toHaveAttribute("aria-expanded", "true")
      enter(true)
      expect(button).toHaveAttribute("aria-expanded", "true")
      fireEvent.keyUp(button, { key: "Enter" })
      enter(false)
      expect(button).toHaveAttribute("aria-expanded", "false")
    })

    it("opens to move a to-do back or delete it", () => {
      mocks.confirm.mockClear()
      render(() => <Todos />)
      fireEvent.click(toggle())
      flush()
      expect(toggle()).toHaveAttribute("aria-expanded", "true")
      fireEvent.click(
        screen.getByRole("button", { name: "Move Learn Rust back to To do" })
      )
      expect(mocks.update).toHaveBeenCalledWith({
        id: "x4",
        patch: { status: "open" },
      })
      expand("Learn Rust")
      expect(
        screen.queryByRole("button", { name: "Mark Learn Rust won't do" })
      ).toBeNull()
      fireEvent.click(screen.getByRole("button", { name: "Delete Learn Rust" }))
      expect(mocks.confirm).toHaveBeenCalled()
    })

    it("stays reachable when nothing else is left", () => {
      onlyDropped()
      render(() => <Todos />)
      expect(screen.getByTestId("todos-empty").textContent).toContain(
        "Nothing to do yet."
      )
      expect(toggle()).toBeTruthy()
    })

    it("keeps a comment draft when clearing a search folds the section", () => {
      onlyDropped()
      render(() => <Todos />)
      search("rust")
      expand("Learn Rust")
      const field = () => screen.getByRole("textbox", { name: "Comment" })
      fireEvent.input(field(), { target: { value: "Keep this" } })
      flush()
      search("")
      expect(screen.queryByRole("textbox", { name: "Comment" })).toBeNull()
      fireEvent.click(toggle())
      flush()
      expect(field()).toHaveValue("Keep this")
    })

    it("shows and counts what a search finds there", () => {
      render(() => <Todos />)
      search("rust")
      expect(screen.getByText("Learn Rust")).toBeTruthy()
      expect(screen.getByTestId("todos-result-count").textContent).toBe(
        "1 result"
      )
      expect(screen.queryByTestId("todos-empty")).toBeNull()
      // Folded for this search only.
      fireEvent.click(toggle())
      flush()
      expect(screen.queryByText("Learn Rust")).toBeNull()
      search("learn")
      expect(screen.getByText("Learn Rust")).toBeTruthy()
      search("")
      expect(screen.queryByText("Learn Rust")).toBeNull()
    })

    it("opens from a direct link", () => {
      onlyDropped()
      mocks.issue = "LIFE-1"
      try {
        render(() => <Todos />)
        expect(screen.queryByTestId("todo-missing")).toBeNull()
        expect(
          screen.getByRole("button", { name: "Move Learn Rust back to To do" })
        ).toBeTruthy()
      } finally {
        mocks.issue = ""
      }
    })
  })

  it.each([
    ["open", true],
    ["doing", true],
    ["done", false],
    ["dropped", false],
  ])("offers to ship a to-do that is %s: %s", (status, offered) => {
    mocks.query.data.items = [todo({ id: "s", title: "Fix login", status })]
    render(() => <Todos />)
    if (status === "dropped") {
      fireEvent.click(screen.getByRole("button", { name: /^Won’t do/ }))
      flush()
    }
    expand("Fix login")
    expect(screen.getByRole("textbox", { name: "Comment" })).toBeTruthy()
    expect(
      screen.queryAllByRole("button", { name: "Ship in Ditto Code" })
    ).toHaveLength(offered ? 1 : 0)
  })

  it("preserves long titles", () => {
    render(() => <Todos />)
    const input = screen.getByLabelText("New to-do") as HTMLInputElement
    const title = "  " + "Call the dentist ".repeat(50) + "  "
    expect(input.hasAttribute("maxlength")).toBe(false)
    fireEvent.input(input, { target: { value: title } })
    flush()
    fireEvent.submit(input.closest("form") as HTMLFormElement)
    expect(mocks.create).toHaveBeenCalledWith({
      title,
      expectedUserID: "alice",
    })
  })

  describe("deleting", () => {
    type Dialog = {
      title: string
      content: string
      onConfirm: () => Promise<void>
    }
    const askToDelete = (title: string): Dialog => {
      fireEvent.click(screen.getByRole("button", { name: "Delete " + title }))
      expect(mocks.confirm).toHaveBeenCalledOnce()
      return mocks.confirm.mock.calls[0][0]
    }
    beforeEach(() => {
      mocks.confirm.mockClear()
      mocks.toast.mockClear()
      mocks.setParams.mockClear()
    })
    afterEach(() => {
      mocks.issue = ""
    })

    it("asks first, then deletes and says so", async () => {
      render(() => <Todos />)
      expand("Book the venue")
      const dialog = askToDelete("Book the venue")
      expect(dialog.title).toBe("Delete this to-do?")
      expect(dialog.content).toContain("Book the venue")
      expect(mocks.remove).not.toHaveBeenCalled()

      await dialog.onConfirm()
      expect(mocks.remove).toHaveBeenCalledExactlyOnceWith({ id: "x2" })
      expect(mocks.toast).toHaveBeenCalledExactlyOnceWith("To-do deleted")
      expect(mocks.setParams).not.toHaveBeenCalled()
    })

    it("counts the to-dos under an epic on the board", () => {
      const epic = todo({ id: "e", title: "Plan the trip" })
      const child = (id: string, status = "open") =>
        todo({ id, title: `Child ${id}`, parentId: "e", status })
      const before = mocks.query.data.items
      const ask = (items: Todo[], title: string) => {
        cleanup()
        mocks.confirm.mockClear()
        mocks.query.data.items = items
        render(() => <Todos />)
        expand(title)
        return askToDelete(title).content
      }
      // A won't-do child is deleted too, so it counts.
      expect(
        ask([epic, child("a"), child("b", "dropped")], "Plan the trip")
      ).toContain("and the 2 to-dos under it")
      expect(ask([epic, child("a")], "Plan the trip")).toContain(
        "and the to-do under it"
      )
      expect(ask([epic, child("a")], "Child a")).not.toContain("under it")
      // A full page of the board may have left some of them out.
      const others = Array.from({ length: 199 }, (_, i) =>
        todo({ id: `o${i}`, title: `Other ${i}` })
      )
      expect(ask([epic, ...others], "Plan the trip")).toContain(
        "and any to-dos under it"
      )
      mocks.query.data.items = before
    })

    it("doesn't say it was deleted when the request fails", async () => {
      mocks.remove.mockRejectedValueOnce(new Error("offline"))
      mocks.issue = "LIFE-1"
      render(() => <Todos />)
      await askToDelete("Send Dana the deck").onConfirm()
      expect(mocks.toast).not.toHaveBeenCalled()
      expect(mocks.setParams).not.toHaveBeenCalled()
    })

    it("returns to the board after deleting the to-do a link opened", async () => {
      mocks.issue = "LIFE-1"
      render(() => <Todos />)
      await askToDelete("Send Dana the deck").onConfirm()
      expect(mocks.setParams).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ issue: undefined })
      )
    })
  })

  it("shows a due date on the user's own calendar day east of UTC", () => {
    // The backend stores "due the 20th" as midnight local; in Berlin that is
    // 23:00 UTC on the 19th, which a UTC formatter shows as Nov 19.
    const tz = process.env.TZ
    process.env.TZ = "Europe/Berlin"
    try {
      mocks.query.data = {
        extractionEnabled: true,
        items: [
          todo({
            id: "b1",
            title: "Renew the domain",
            dueAt: "2026-11-19T23:00:00Z",
          }),
        ],
      }
      render(() => <Todos />)
      expect(screen.getByText("Overdue · Nov 20, 2026")).toBeTruthy()
    } finally {
      process.env.TZ = tz
    }
  })

  it("shows the key, a non-default priority and issue links, and links and unlinks", async () => {
    mocks.addLink.mockClear()
    mocks.removeLink.mockClear()
    mocks.query.data = {
      extractionEnabled: true,
      items: [
        todo({
          id: "k1",
          key: "WORK-7",
          title: "Fix login",
          priority: 1,
          links: [
            {
              id: "l1",
              url: "https://linear.app/ditto/issue/ENG-12/fix-login",
              ref: "ENG-12",
              provider: "linear",
              kind: "issue",
              createdAt: "",
            },
            {
              id: "l2",
              url: "https://www.example.com/notes",
              ref: "",
              provider: "web",
              kind: "link",
              createdAt: "",
            },
          ],
        }),
      ],
    }
    render(() => <Todos />)
    expect(screen.getByTestId("todo-key").textContent).toBe("WORK-7")
    expect(screen.getByTestId("todo-priority").textContent).toContain("Highest")
    expand("Fix login")
    const chips = screen.getAllByTestId("todo-link")
    expect(chips.map((c) => c.textContent)).toEqual(["ENG-12", "example.com"])
    expect(chips[0].getAttribute("href")).toBe(
      "https://linear.app/ditto/issue/ENG-12/fix-login"
    )
    expect(chips[0].getAttribute("rel")).toContain("noopener")

    fireEvent.click(screen.getByRole("button", { name: "Remove link ENG-12" }))
    expect(mocks.removeLink).toHaveBeenCalledWith({ id: "k1", linkId: "l1" })

    fireEvent.click(
      screen.getByRole("button", { name: "Add link to Fix login" })
    )
    flush()
    const field = screen.getByLabelText("Link URL") as HTMLInputElement
    fireEvent.input(field, {
      target: { value: " https://github.com/o/r/issues/3 " },
    })
    flush()
    fireEvent.submit(field.closest("form") as HTMLFormElement)
    expect(mocks.addLink).toHaveBeenCalledWith({
      id: "k1",
      url: "https://github.com/o/r/issues/3",
    })
  })

  it("says on the field why a link was refused, until it is edited", async () => {
    mocks.query.data = {
      extractionEnabled: false,
      items: [todo({ id: "k1", key: "LIFE-1", title: "Fix login" })],
    }
    render(() => <Todos />)
    expand("Fix login")
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Add link to Fix login" })
    )
    flush()
    const field = screen.getByLabelText("Link URL") as HTMLInputElement
    const submit = async () => {
      fireEvent.submit(field.closest("form") as HTMLFormElement)
      await new Promise((resolve) => setTimeout(resolve))
      flush()
    }
    fireEvent.input(field, {
      target: { value: "https://app.heyditto.ai/chat" },
    })
    flush()

    // A failure that isn't about the link is reported by the hook instead.
    mocks.addLink.mockRejectedValueOnce(new Error("offline"))
    await submit()
    expect(field).not.toHaveAttribute("aria-invalid")

    mocks.addLink.mockRejectedValueOnce(
      new DittoBackendError({
        status: 400,
        code: "todo_link_unsupported",
        message: "internal detail",
      })
    )
    await submit()
    expect(field).toHaveAttribute("aria-invalid", "true")
    expect(field).toHaveValue("https://app.heyditto.ai/chat")
    expect(field).toHaveAccessibleDescription(
      /^Paste an issue, PR or to-do link This link can't be added\./
    )

    fireEvent.input(field, { target: { value: "https://example.com" } })
    flush()
    expect(field).not.toHaveAttribute("aria-invalid")
    expect(field).toHaveAccessibleDescription(
      /^Paste an issue, PR or to-do link\s*$/
    )
  })

  it("adds https:// to a link typed without it, and refuses other text", async () => {
    mocks.addLink.mockClear()
    mocks.query.data = {
      extractionEnabled: false,
      items: [todo({ id: "k2", key: "LIFE-2", title: "Fix signup" })],
    }
    render(() => <Todos />)
    expand("Fix signup")
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Add link to Fix signup" })
    )
    flush()
    const field = screen.getByLabelText("Link URL") as HTMLInputElement
    const form = field.closest("form") as HTMLFormElement
    // The browser must not stop the submit before the page can explain.
    expect(form.noValidate).toBe(true)
    const submit = async (text: string) => {
      fireEvent.input(field, { target: { value: text } })
      flush()
      fireEvent.submit(form)
      await new Promise((resolve) => setTimeout(resolve))
      flush()
    }

    for (const text of ["notalink", "me@example.com", "/todos", "https://"]) {
      await submit(text)
      expect(field).toHaveAttribute("aria-invalid", "true")
      expect(field).toHaveValue(text)
      expect(screen.getByRole("alert")).toHaveTextContent(
        "This isn't a web address. Try one like example.com/page."
      )
    }
    expect(mocks.addLink).not.toHaveBeenCalled()

    await submit("github.com/acme/app/issues/1")
    expect(mocks.addLink).toHaveBeenCalledExactlyOnceWith({
      id: "k2",
      url: "https://github.com/acme/app/issues/1",
    })
    expect(screen.queryByLabelText("Link URL")).toBeNull()
  })

  it("never makes a non-http link navigable", () => {
    mocks.query.data = {
      extractionEnabled: false,
      items: [
        todo({
          id: "s1",
          title: "Sketchy",
          links: [
            {
              id: "bad",
              url: "javascript:alert(1)",
              ref: "",
              provider: "web",
              kind: "link",
              createdAt: "",
            },
            {
              id: "data",
              url: "data:text/html,<script>alert(1)</script>",
              ref: "",
              provider: "web",
              kind: "link",
              createdAt: "",
            },
            {
              id: "ok",
              url: "https://example.com/a",
              ref: "",
              provider: "web",
              kind: "link",
              createdAt: "",
            },
          ],
        }),
      ],
    }
    render(() => <Todos />)
    expand("Sketchy")
    const chips = screen.getAllByTestId("todo-link")
    expect(chips).toHaveLength(3)
    expect(chips[0].hasAttribute("href")).toBe(false)
    expect(chips[1].hasAttribute("href")).toBe(false)
    expect(chips[2].getAttribute("href")).toBe("https://example.com/a")
  })

  it("tells two links to one site apart and removes the right one", () => {
    const link = (id: string, url: string) => ({
      id,
      url,
      ref: "",
      provider: "web",
      kind: "link",
      createdAt: "",
    })
    mocks.query.data = {
      extractionEnabled: true,
      items: [
        todo({
          id: "two",
          title: "Compare",
          links: [
            link("a", "https://example.com/a/long/path"),
            link("b", "https://example.com/other"),
          ],
        }),
      ],
    }
    render(() => <Todos />)
    expand("Compare")
    const chips = screen.getAllByTestId("todo-link")
    expect(chips.map((c) => c.textContent)).toEqual([
      "example.com/a/long/path",
      "example.com/other",
    ])
    fireEvent.click(
      screen.getByRole("button", { name: "Remove link example.com/other" })
    )
    expect(mocks.removeLink).toHaveBeenCalledWith({ id: "two", linkId: "b" })
  })

  it("hides Medium, the default priority", () => {
    mocks.query.data = {
      extractionEnabled: false,
      items: [todo({ id: "m", title: "Plain" })],
    }
    render(() => <Todos />)
    expect(screen.queryByTestId("todo-priority")).toBeNull()
  })

  it("renders an item cached before keys, priority and links existed", () => {
    // The query cache is persisted and rehydrated without the schema, so an
    // older shape can reach the board. QA on pr-3900 crashed on exactly this.
    const legacy = {
      id: "old",
      status: "open",
      origin: "user",
      title: "Old shape",
      notes: "",
    } as unknown as Todo
    mocks.query.data = { extractionEnabled: false, items: [legacy] }
    render(() => <Todos />)
    expect(screen.getByText("Old shape")).toBeTruthy()
    expect(screen.queryByTestId("todo-link")).toBeNull()
    expect(screen.queryByTestId("todo-priority")).toBeNull()
  })

  it("says so when there is nothing to do", () => {
    mocks.query.data = { extractionEnabled: false, items: [] }
    render(() => <Todos />)
    expect(screen.getByTestId("todos-empty")).toBeTruthy()
    expect(screen.queryByText(/Ditto adds to-dos/)).toBeNull()
  })

  it("only says nothing matches when something was searched", () => {
    mocks.query.data = { extractionEnabled: false, items: [] }
    render(() => <Todos />)
    const empty = () => screen.getByTestId("todos-empty").textContent
    fireEvent.change(screen.getByLabelText("Project"), {
      target: { value: "+" },
    })
    flush()
    expect(empty()).toBe("Nothing to do yet.")
    fireEvent.input(screen.getByLabelText("Search to-dos"), {
      target: { value: "deck" },
    })
    flush()
    expect(empty()).toContain("No matches.")
  })

  it("announces how many to-dos a search or project leaves", () => {
    mocks.query.data = {
      extractionEnabled: false,
      items: [
        todo({ id: "a", title: "Book flights" }),
        todo({ id: "b", title: "Book hotel" }),
        todo({ id: "c", title: "Ship it", key: "ENG-1", projectKey: "ENG" }),
      ],
    }
    render(() => <Todos />)
    // The same element throughout: a live region that mounts with its text may
    // not be announced.
    const status = screen.getByTestId("todos-result-count")
    expect(status.getAttribute("role")).toBe("status")
    expect(status.textContent).toBe("")

    const search = screen.getByLabelText("Search to-dos")
    const type = (value: string) => {
      fireEvent.input(search, { target: { value } })
      flush()
      expect(screen.getByTestId("todos-result-count")).toBe(status)
    }
    type("book")
    expect(status.textContent).toBe("2 results")
    type("hotel")
    expect(status.textContent).toBe("1 result")
    type("zzqx")
    expect(status.textContent).toBe("0 results")
    expect(screen.getByTestId("todos-empty")).toBeTruthy()
    type("")
    expect(status.textContent).toBe("")

    const pick = (value: string) => {
      fireEvent.change(screen.getByLabelText("Project"), { target: { value } })
      flush()
    }
    pick("ENG")
    expect(status.textContent).toBe("1 result")
    pick("+")
    expect(status.textContent).toBe("")
  })
})

describe("Space to-dos", () => {
  afterEach(() => {
    cleanup()
    mocks.space = ""
    mocks.issue = ""
    mocks.pull = ""
    mocks.single = undefined
  })

  const MISSING = "Couldn't open that to-do. It may have been moved or deleted."

  it("says a link's to-do couldn't be opened when the server has none", () => {
    mocks.issue = "QA-1"
    mocks.single = {
      isPending: false,
      isSuccess: false,
      isError: true,
      error: new DittoHTTPError(404, "HTTP 404"),
      refetch: vi.fn(),
    }
    render(() => <Todos />)
    expect(screen.getByText(MISSING)).toBeTruthy()
    // Trying again can't bring it back.
    expect(screen.queryByRole("alert")).toBeNull()
    // Named in view, since phones have another back arrow in the top bar.
    expect(
      screen.getByRole("button", { name: "Back to board" }).textContent
    ).toBe("Back to board")
  })

  it("says so for a key no to-do can have, without looking it up", () => {
    mocks.issue = "<script>"
    // A lookup without a key stays disabled, which reads as pending.
    mocks.single = { isPending: true, isSuccess: false, isError: false }
    mocks.lookup.mockClear()
    render(() => <Todos />)
    expect(screen.getByText(MISSING)).toBeTruthy()
    expect(screen.queryByText("Loading…")).toBeNull()
    expect(screen.queryByLabelText("New to-do")).toBeNull()
    expect(mocks.lookup).toHaveBeenCalledWith("")
  })

  it("still offers a retry when the lookup itself failed", () => {
    mocks.issue = "QA-1"
    mocks.single = {
      isPending: false,
      isSuccess: false,
      isError: true,
      error: new DittoHTTPError(503, "HTTP 503"),
      refetch: vi.fn(),
    }
    render(() => <Todos />)
    expect(screen.getByRole("alert")).toBeTruthy()
    expect(screen.queryByText(MISSING)).toBeNull()
  })
  it("shows the active Space's board when the link names none", () => {
    mocks.active = { status: "resolved", kgID: "app_eng_org", alias: "eng" }
    mocks.query.data.items = [todo({ key: "ENG-8", kgId: "app_eng_org" })]
    render(() => <Todos />)
    expect(screen.getByRole("combobox", { name: "Space" })).toHaveValue(
      "app_eng_org"
    )
    expect(screen.getByTestId("todo-key").getAttribute("href")).toBe(
      "/todos?space=app_eng_org&issue=ENG-8&graph=eng"
    )
    mocks.active = { status: "main", kgID: "", alias: "main" }
  })

  it.each(["issue", "pull"] as const)(
    "opens a personal %s link while another Space is active",
    (kind) => {
      mocks.active = { status: "resolved", kgID: "app_eng_org", alias: "eng" }
      mocks[kind] = kind === "issue" ? "LIFE-2" : "ditto/app/7"
      render(() => <Todos />)
      expect(screen.getByRole("combobox", { name: "Space" })).toHaveValue(
        "main"
      )
      mocks.active = { status: "main", kgID: "", alias: "main" }
      mocks[kind] = ""
    }
  )

  it("links an epic's page to the to-dos under it and counts them", () => {
    mocks.issue = "LIFE-1"
    const lookup = (extra: object) => {
      mocks.single = {
        isSuccess: true,
        data: { ...todo({ id: "e", title: "Plan the trip" }), ...extra },
      }
    }
    lookup({
      children: [
        { id: "a", key: "LIFE-2", title: "Book flights", status: "open" },
        { id: "b", key: "LIFE-3", title: "Pack", status: "dropped" },
      ],
    })
    render(() => <Todos />)
    expect(screen.getByText("Epic · 2")).toBeTruthy()
    expect(
      screen
        .getAllByTestId("todo-child")
        .map((link) => [link.getAttribute("href"), link.textContent])
    ).toEqual([
      ["/todos?issue=LIFE-2", "Book flights LIFE-2 · To do"],
      ["/todos?issue=LIFE-3", "Pack LIFE-3 · Won’t do"],
    ])
    const warning = () => {
      mocks.confirm.mockClear()
      fireEvent.click(
        screen.getByRole("button", { name: "Delete Plan the trip" })
      )
      return mocks.confirm.mock.calls[0][0].content
    }
    expect(warning()).toContain("and the 2 to-dos under it")

    // A backend that doesn't name them leaves the count unknown.
    cleanup()
    lookup({})
    render(() => <Todos />)
    expect(screen.queryByTestId("todo-child")).toBeNull()
    expect(warning()).toContain("and any to-dos under it")
  })

  it("links a to-do to its epic, on its own page and on the board", () => {
    const child = todo({ id: "a", key: "LIFE-2", parentId: "e" })
    mocks.issue = "LIFE-2"
    mocks.single = {
      isSuccess: true,
      data: {
        ...child,
        parent: { id: "e", key: "LIFE-1", title: "Plan", status: "open" },
        children: [],
      },
    }
    render(() => <Todos />)
    const link = () => screen.getByRole("link", { name: "Part of LIFE-1" })
    expect(link().getAttribute("href")).toBe("/todos?issue=LIFE-1")

    cleanup()
    mocks.issue = ""
    mocks.query.data.items = [todo({ id: "e", title: "Plan" }), child]
    render(() => <Todos />)
    expect(link().getAttribute("href")).toBe("/todos?issue=LIFE-1")
  })

  it("goes back to the board from an issue, in place or from the sidebar", () => {
    mocks.issue = "ENG-8"
    mocks.setParams.mockClear()
    render(() => <Todos />)
    fireEvent.click(screen.getByRole("button", { name: "Back to board" }))
    expect(mocks.setParams).toHaveBeenCalledWith({
      issue: undefined,
      pull: undefined,
    })
    requestTodoBoard()
    flush()
    expect(mocks.setParams).toHaveBeenLastCalledWith({
      space: undefined,
      issue: undefined,
      pull: undefined,
    })
  })

  it("keeps issue details in the selected Space and opens discussion", () => {
    mocks.space = "app_eng_org"
    mocks.issue = "ENG-8"
    mocks.query.data = {
      items: [
        todo({ title: "Space issue", key: "ENG-8", kgId: "app_eng_org" }),
      ],
      extractionEnabled: false,
    }
    render(() => <Todos />)
    expect(screen.getByText("Space issue")).toBeTruthy()
    expect(screen.getByText("First post")).toBeTruthy()
    expect(screen.queryByLabelText("New to-do")).toBeNull()
    expect(screen.getByTestId("todo-key").getAttribute("href")).toBe(
      "/todos?space=app_eng_org&issue=ENG-8"
    )
  })
  it("links to the original and keeps Jira formatting available on tracker-only boards", () => {
    mocks.space = "app_eng_org"
    mocks.issue = "ENG-8"
    const url = "https://example.atlassian.net/browse/ENG-14"
    mocks.query.data = {
      items: [
        todo({
          key: "ENG-8",
          kgId: "app_eng_org",
          source: { provider: "jira", id: "example/1", url, mode: "mirror" },
          notes: "Scope\n\nOriginal Jira document (ADF)\n{}",
        }),
      ],
      extractionEnabled: false,
    }
    render(() => <Todos />)
    expect(
      screen.getByText("Jira · ENG-14").closest("a")?.getAttribute("href")
    ).toBe(url)
    expect(screen.getByText("Status mirror")).toBeTruthy()
    expect(
      screen.getByText("Original Jira document").closest("details")?.open
    ).toBe(false)
  })
  it("never falls back to Personal for a missing Space", () => {
    mocks.space = "app_missing_org"
    render(() => <Todos />)
    expect(screen.queryByLabelText("New to-do")).toBeNull()
    expect(screen.queryByTestId("todo-row")).toBeNull()
  })
  it("prefills a review follow-up without submitting it", () => {
    mocks.pull = "team/repo/42"
    mocks.create.mockClear()
    render(() => <Todos />)
    expect(
      screen.getByText("https://github.com/team/repo/pull/42")
    ).toBeTruthy()
    expect(mocks.create).not.toHaveBeenCalled()
  })
  it("creates a project with its first issue in the selected space", () => {
    mocks.space = "app_eng_org"
    mocks.query.data = { items: [], extractionEnabled: true }
    render(() => <Todos />)
    fireEvent.change(screen.getByLabelText("Project"), {
      target: { value: "+" },
    })
    flush()
    fireEvent.input(screen.getByLabelText("Project key"), {
      target: { value: "eng" },
    })
    const title = screen.getByLabelText("New to-do")
    fireEvent.input(title, { target: { value: "Ship" } })
    flush()
    fireEvent.submit(title.closest("form")!)
    expect(mocks.create).toHaveBeenCalledWith({
      graph: "app_eng_org",
      title: "Ship",
      projectKey: "ENG",
      expectedUserID: "alice",
    })
  })
  it("clears an incompatible parent when editing a new project key", () => {
    mocks.query.data = {
      items: [todo({ id: "epic", projectKey: "" })],
      extractionEnabled: false,
    }
    render(() => <Todos />)
    fireEvent.change(screen.getByLabelText("Project"), {
      target: { value: "+" },
    })
    flush()
    const key = screen.getByLabelText("Project key")
    const parent = screen.getByLabelText("Parent epic")
    const title = screen.getByLabelText("New to-do")
    fireEvent.input(title, { target: { value: "Ship" } })
    fireEvent.change(parent, { target: { value: "epic" } })
    flush()
    for (const value of ["l", "li", "lif", " life "]) {
      fireEvent.input(key, { target: { value } })
      flush()
      expect(parent).toHaveValue("epic")
    }
    fireEvent.blur(key)
    flush()
    expect(parent).toHaveValue("epic")
    fireEvent.input(key, { target: { value: "WORK" } })
    flush()
    expect(parent).toHaveValue("")
    expect(screen.getByRole("button", { name: "Add" })).toBeEnabled()
    fireEvent.input(key, { target: { value: "LIFE" } })
    flush()
    fireEvent.submit(title.closest("form")!)
    expect(mocks.create).toHaveBeenCalledWith({
      title: "Ship",
      projectKey: "LIFE",
      expectedUserID: "alice",
    })
  })
  it("does not submit a partial match and clears it on project key blur", () => {
    mocks.create.mockClear()
    mocks.query.data = {
      items: [todo({ id: "epic", projectKey: "LIFE" })],
      extractionEnabled: false,
    }
    render(() => <Todos />)
    fireEvent.change(screen.getByLabelText("Project"), {
      target: { value: "+" },
    })
    flush()
    const key = screen.getByLabelText("Project key")
    const parent = screen.getByLabelText("Parent epic")
    const title = screen.getByLabelText("New to-do")
    fireEvent.input(title, { target: { value: "Ship" } })
    fireEvent.change(parent, { target: { value: "epic" } })
    flush()
    fireEvent.input(key, { target: { value: "LI" } })
    flush()
    expect(parent).toHaveValue("epic")
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled()
    fireEvent.submit(title.closest("form")!)
    expect(mocks.create).not.toHaveBeenCalled()
    fireEvent.blur(key)
    flush()
    expect(parent).toHaveValue("")
    expect(screen.getByRole("button", { name: "Add" })).toBeEnabled()
  })
  it("filters legacy empty project keys as LIFE and offers them as parents", () => {
    mocks.query.data = {
      items: [todo({ title: "Migrated", projectKey: "" })],
      extractionEnabled: false,
    }
    render(() => <Todos />)
    fireEvent.change(screen.getByLabelText("Project"), {
      target: { value: "LIFE" },
    })
    flush()
    expect(screen.getByText("Migrated")).toBeTruthy()
    expect(screen.getByLabelText("Parent epic").textContent).toContain(
      "Migrated"
    )
  })
  it("keeps an issue edit across collapse until it is saved or cancelled", async () => {
    mocks.query.data = {
      items: [todo({ id: "abc", title: "Planning", notes: "Before" })],
      extractionEnabled: false,
    }
    render(() => <Todos />)
    expand("Planning")
    const edit = () => {
      fireEvent.click(screen.getByRole("button", { name: "Edit Planning" }))
      flush()
    }
    const title = () => screen.getByLabelText("To-do title")
    const notes = () => screen.getByLabelText("Description")
    edit()
    fireEvent.input(title(), { target: { value: "Discard this" } })
    flush()
    expand("Planning")
    const collapsedBar = title().closest("[hidden]")
    expect(collapsedBar).toBeTruthy()
    expect(collapsedBar).not.toHaveClass("flex")
    expect(screen.queryByRole("textbox", { name: "To-do title" })).toBeNull()
    expect(screen.queryByLabelText("Comment")).toBeNull()
    expand("Planning")
    expect(title()).toHaveValue("Discard this")
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()
    edit()
    expect(title()).toHaveValue("Planning")
    const patch = { title: "Next steps", notes: "First line\nSecond line" }
    fireEvent.input(title(), { target: { value: patch.title } })
    fireEvent.input(notes(), { target: { value: patch.notes } })
    flush()
    expand("Planning")
    expand("Planning")
    expect(title()).toHaveValue(patch.title)
    expect(notes()).toHaveValue(patch.notes)
    expect(mocks.update).not.toHaveBeenCalled()
    fireEvent.submit(notes().closest("form")!)
    await Promise.resolve()
    flush()
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith({
      id: "abc",
      expectedUserID: "alice",
      patch,
    })
    expect(screen.queryByLabelText("To-do title")).toBeNull()
  })
  it("edits the full description without rewriting the title", () => {
    mocks.query.data = {
      items: [todo({ id: "abc", title: "Keep this", notes: "Before" })],
      extractionEnabled: false,
    }
    render(() => <Todos />)
    expand("Keep this")
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Edit Keep this" }))
    flush()
    const notes = screen.getByLabelText("Description") as HTMLTextAreaElement
    expect(notes.value).toBe("Before")
    const body = "  " + "Details 🌎\n".repeat(2000) + "  "
    fireEvent.input(notes, { target: { value: body } })
    flush()
    fireEvent.submit(notes.closest("form")!)
    expect(mocks.update).toHaveBeenCalledWith({
      id: "abc",
      expectedUserID: "alice",
      patch: { notes: body },
    })
  })
  describe("late to-dos", () => {
    const at = (day: number) => new Date(2027, 0, day, 12).toISOString()
    const tags = () =>
      screen.getAllByTestId("todo-due").map((tag) => tag.textContent)
    beforeEach(() => {
      vi.useFakeTimers({ now: new Date(2027, 0, 10, 23, 58) })
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it("says so on unfinished ones only", () => {
      mocks.query.data = {
        items: [
          todo({ id: "late", title: "Late", dueAt: at(9) }),
          todo({ id: "today", title: "Today", dueAt: at(10), status: "doing" }),
          todo({ id: "done", title: "Done", dueAt: at(9), status: "done" }),
        ],
        extractionEnabled: false,
      }
      render(() => <Todos />)
      expect(tags()).toEqual(["Overdue · Jan 9", "Due today", "Due Jan 9"])
    })

    it("changes when midnight passes on an open page", () => {
      mocks.query.data = {
        items: [
          todo({ id: "today", title: "Today", dueAt: at(10) }),
          todo({ id: "next", title: "Next", dueAt: at(11) }),
        ],
        extractionEnabled: false,
      }
      render(() => <Todos />)
      expect(tags()).toEqual(["Due today", "Due Jan 11"])
      vi.advanceTimersByTime(3 * 60_000)
      flush()
      expect(tags()).toEqual(["Overdue · Jan 10", "Due today"])
    })
  })
  describe("due date", () => {
    const open = (dueAt?: string) => {
      mocks.query.data = {
        items: [todo({ id: "abc", title: "Passport", dueAt })],
        extractionEnabled: false,
      }
      render(() => <Todos />)
      expand("Passport")
      fireEvent.click(screen.getByRole("button", { name: "Edit Passport" }))
      flush()
      return screen.getByLabelText("Due date")
    }
    const save = () =>
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    const saved = (dueAt: string | null) =>
      expect(mocks.update).toHaveBeenCalledExactlyOnceWith({
        id: "abc",
        expectedUserID: "alice",
        patch: { dueAt },
      })

    it("sets a date, and sends nothing else", () => {
      const field = open()
      expect(field).toHaveValue("")
      expect(
        screen.queryByRole("button", { name: "Remove due date" })
      ).toBeNull()
      fireEvent.input(field, { target: { value: "2027-03-20" } })
      flush()
      save()
      saved(new Date(2027, 2, 20, 12).toISOString())
    })
    it("removes the date and moves focus to the field", () => {
      const field = open(new Date(2027, 2, 15, 12).toISOString())
      expect(field).toHaveValue("2027-03-15")
      fireEvent.click(screen.getByRole("button", { name: "Remove due date" }))
      flush()
      expect(document.activeElement).toBe(field)
      expect(field).toHaveValue("")
      save()
      saved(null)
    })
    it("doesn't take a half-typed date for a removed one", () => {
      const field = open(new Date(2027, 2, 15, 12).toISOString())
      Object.defineProperty(field, "validity", { value: { badInput: true } })
      fireEvent.input(field, { target: { value: "" } })
      flush()
      expect(
        screen.getByRole("button", { name: "Save changes" })
      ).toBeDisabled()
    })
  })
  it("names who changed the to-do and never shows an account ID", () => {
    mocks.query.data = {
      items: [todo({ id: "abc" })],
      extractionEnabled: false,
    }
    const { container } = render(() => <Todos />)
    expand("Untitled")
    flush()
    const entries = [...container.querySelectorAll("ol li")].map(
      (li) => li.textContent ?? ""
    )
    expect(entries).toHaveLength(4)
    expect(entries[1]).toMatch(/^Someone · .*Changed priority from/)
    expect(entries[2]).toMatch(/^Sam Lee · .*Changed status from/)
    expect(entries[3]).toMatch(/^You · .*Created this to-do$/)
    expect(container.textContent).not.toMatch(/uid-|alice|→/)
  })
  it.each(["Comment", "Edit comment", "To-do title", "Link URL"])(
    "keeps an unsaved %s on its own card while filtering",
    (name) => {
      mocks.query.data = {
        items: [
          todo({ id: "a", title: "First task" }),
          todo({ id: "b", title: "Other task" }),
        ],
        extractionEnabled: false,
      }
      render(() => <Todos />)
      expand("First task")
      if (name !== "Comment") {
        const action =
          name === "Link URL"
            ? "Add link to First task"
            : name === "To-do title"
              ? "Edit First task"
              : name
        fireEvent.click(screen.getByRole("button", { name: action }))
        flush()
      }
      if (name === "To-do title") {
        fireEvent.input(screen.getByLabelText("Description"), {
          target: { value: "Draft notes" },
        })
      }
      const body =
        name === "Link URL"
          ? "https://example.invalid/draft"
          : "Draft\nsecond line"
      const field = () => screen.getByRole("textbox", { name })
      fireEvent.input(field(), { target: { value: body } })
      flush()
      const filter = (value: string) => {
        fireEvent.input(screen.getByLabelText("Search to-dos"), {
          target: { value },
        })
        flush()
      }
      filter("Other task")
      expect(screen.getByTestId("todos-result-count")).toHaveTextContent(
        "1 result"
      )
      expect(screen.queryByRole("textbox", { name })).toBeNull()
      expand("Other task")
      expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("")
      expand("Other task")
      filter("missing")
      expect(screen.getByTestId("todos-result-count")).toHaveTextContent(
        "0 results"
      )
      expect(
        screen.queryByRole("button", { name: "Details for First task" })
      ).toBeNull()
      filter("")
      expect(field()).toHaveValue(body)
      if (name === "To-do title")
        expect(screen.getByLabelText("Description")).toHaveValue("Draft notes")
      expect(mocks.comment).not.toHaveBeenCalled()
    }
  )
  it.each(["Comment", "Edit comment"])(
    "keeps the %s draft across collapse",
    (name) => {
      mocks.query.data = {
        items: [todo({ id: "abc" })],
        extractionEnabled: false,
      }
      render(() => <Todos />)
      expand("Untitled")
      if (name === "Edit comment") {
        fireEvent.click(screen.getByRole("button", { name }))
        flush()
      }
      const field = () => screen.getByRole("textbox", { name })
      const body = "Unsent\nsecond line"
      fireEvent.input(field(), { target: { value: body } })
      flush()
      expand("Untitled")
      expect(screen.queryByRole("textbox", { name })).toBeNull()
      expand("Untitled")
      expect(field()).toHaveValue(body)
      expect(mocks.comment).not.toHaveBeenCalled()
      if (name === "Edit comment") {
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
        flush()
        expect(screen.getByText("First post")).toBeTruthy()
      } else {
        fireEvent.input(field(), { target: { value: "" } })
        flush()
      }
      expand("Untitled")
      expect(screen.queryByLabelText("Comment")).toBeNull()
    }
  )
  it("shows comments and posts to the selected issue", () => {
    mocks.query.data = {
      items: [todo({ id: "abc" })],
      extractionEnabled: false,
    }
    render(() => <Todos />)
    expand("Untitled")
    flush()
    expect(screen.getByText("First post")).toBeTruthy()
    const comment = screen.getByLabelText("Comment")
    const body = "  " + "Hello 🌎\n".repeat(2000) + "  "
    expect(comment.hasAttribute("maxlength")).toBe(false)
    fireEvent.input(comment, { target: { value: body } })
    flush()
    mocks.uid = "bob"
    try {
      fireEvent.submit(comment.closest("form")!)
      expect(mocks.comment).not.toHaveBeenCalled()
    } finally {
      mocks.uid = "alice"
    }
    fireEvent.submit(comment.closest("form")!)
    expect(mocks.comment).toHaveBeenCalledWith({
      id: "abc",
      expectedUserID: "alice",
      body,
    })
  })
})
