/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Todo } from "@/api/todos"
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
  ...over,
})

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  update: vi.fn(() => Promise.resolve({})),
  remove: vi.fn(() => Promise.resolve({})),
  create: vi.fn(() => Promise.resolve({})),
  query: {
    isPending: false,
    isSuccess: true,
    isError: false,
    refetch: vi.fn(),
    data: { items: [] as unknown[], extractionEnabled: true },
  },
}))

vi.mock("@solidjs/router", () => ({ useNavigate: () => mocks.navigate }))
vi.mock("@/hooks/useTodos", () => ({
  useTodos: () => mocks.query,
  useCreateTodo: () => ({ mutate: mocks.create, isPending: false }),
  useUpdateTodo: () => ({ mutate: mocks.update, isPending: false }),
  useDeleteTodo: () => ({ mutate: mocks.remove, isPending: false }),
}))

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

describe("Todos", () => {
  beforeEach(() => {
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
          dueAt: "2026-11-06T12:00:00Z",
        }),
        todo({ id: "x2", title: "Book the venue", status: "doing" }),
        todo({ id: "x3", title: "Renew passport", status: "done" }),
        todo({ id: "x4", title: "Learn Rust", status: "dropped" }),
      ],
    }
  })
  afterEach(cleanup)

  it("groups by status, hides dropped, and shows where an extracted to-do came from", () => {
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
    expect(screen.getByText("Found by Ditto")).toBeTruthy()
    expect(screen.getByTestId("todo-source").textContent).toBe(
      "I need to send Dana the deck by Friday"
    )
    expect(screen.getByText("Due Nov 6")).toBeTruthy()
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

  it("adds a trimmed to-do and deletes one", async () => {
    render(() => <Todos />)
    const input = screen.getByLabelText("New to-do") as HTMLInputElement
    fireEvent.input(input, { target: { value: "  Call the dentist  " } })
    flush()
    fireEvent.submit(input.closest("form") as HTMLFormElement)
    expect(mocks.create).toHaveBeenCalledWith({ title: "Call the dentist" })
    fireEvent.click(
      screen.getByRole("button", { name: "Delete Book the venue" })
    )
    expect(mocks.remove).toHaveBeenCalledWith({ id: "x2" })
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
      expect(screen.getByText("Due Nov 20")).toBeTruthy()
    } finally {
      process.env.TZ = tz
    }
  })

  it("says so when there is nothing to do", () => {
    mocks.query.data = { extractionEnabled: false, items: [] }
    render(() => <Todos />)
    expect(screen.getByTestId("todos-empty")).toBeTruthy()
    expect(screen.queryByText(/Ditto adds to-dos/)).toBeNull()
  })
})
