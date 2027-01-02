/// <reference lib="dom" />
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { createSignal, flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { InputParam, Recipe } from "@/api/recipes"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"

// A workflow's run history is one list, newest first unless the person picks
// another order, and every row opens its run (DITTO-1983).

const mocks = vi.hoisted(() => ({
  detail: undefined as unknown,
  detailFailed: false,
  runs: [] as unknown[],
  runsState: "success" as "success" | "pending" | "error",
  runNow: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string) => text,
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
  Plural: () => null,
}))
vi.mock("@/hooks/useRecipes", () => ({
  useRecipe: () => ({
    get isSuccess() {
      return mocks.detail !== undefined
    },
    get isPending() {
      return mocks.detail === undefined && !mocks.detailFailed
    },
    get isError() {
      return mocks.detailFailed
    },
    get data() {
      return mocks.detail
    },
  }),
  useRecipeRuns: () => ({
    get isSuccess() {
      return mocks.runsState === "success"
    },
    get isPending() {
      return mocks.runsState === "pending"
    },
    get isError() {
      return mocks.runsState === "error"
    },
    get data() {
      return { runs: mocks.runs }
    },
  }),
  useRunRecipeNow: () => ({ isPending: false, mutate: mocks.runNow }),
  useWorkflowStatus: () => ({ isSuccess: false, data: undefined }),
  useDeleteRecipe: () => ({ isPending: false, mutate: vi.fn() }),
  useSetRecipeArchived: () => ({ isPending: false, mutate: vi.fn() }),
  usePreauthorizeRecipeStep: () => ({ isPending: false, mutate: vi.fn() }),
}))
vi.mock("@/components/workflows/startGuide", () => ({
  useStartGuide: () => vi.fn(),
}))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <div>{props.children}</div>,
}))
vi.mock("./RecipeForm", () => ({ RecipeForm: () => null }))
vi.mock("./RecipeIssues", () => ({ RecipeIssues: () => null }))
vi.mock("./RecipeCanvas", () => ({
  RecipeCanvas: () => null,
  recipeToCanvasEdges: () => [],
  recipeToCanvasNodes: () => [],
}))

import { RecipeDetail } from "./RecipeDetail"
import type { JSX } from "@solidjs/web"
import type { ComponentProps } from "solid-js"

const at = { createdAt: "2026-10-06", updatedAt: "2026-10-06" }
const recipe = {
  id: "r1",
  name: "Weekly digest",
  description: "",
  status: "active",
  runsInChat: false,
  inputSchema: [],
  ...at,
} as unknown as Recipe
const run = (id: string, status: string, startedAt: string) => ({
  id,
  recipeId: "r1",
  status,
  trigger: "manual",
  startedAt,
  createdAt: startedAt,
  inputTokens: 10,
  outputTokens: 5,
  costMillicents: 0,
})

const show = (
  onSelectRun = vi.fn(),
  over: Partial<ComponentProps<typeof RecipeDetail>> = {}
) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <ConfirmationDialogProvider>
        <RecipeDetail
          recipe={recipe}
          onBack={() => {}}
          onSelectRun={onSelectRun}
          onDeleted={() => {}}
          {...over}
        />
      </ConfirmationDialogProvider>
    </QueryClientProvider>
  ))
  return onSelectRun
}
const rowIds = () =>
  within(screen.getByTestId("run-history-list"))
    .getAllByRole("button")
    .map((b) => b.getAttribute("data-run-id"))
const sortBy = (value: string) => {
  fireEvent.change(screen.getByTestId("run-history-sort"), {
    target: { value },
  })
  // Solid 2 defers signal writes to the next flush.
  flush()
}

describe("a workflow's run history", () => {
  beforeEach(() => {
    mocks.detail = undefined
    mocks.detailFailed = false
    mocks.runsState = "success"
    // Deliberately out of order: the page must not trust the API's order.
    mocks.runs = [
      run("mid-done", "completed", "2026-10-02T10:00:00Z"),
      run("old-failed", "failed", "2026-10-01T10:00:00Z"),
      run("new-done", "completed", "2026-10-04T10:00:00Z"),
      run("waiting", "awaiting_approval", "2026-10-03T10:00:00Z"),
    ]
  })

  it("is one list, one run per row, not a grid", () => {
    show()
    const list = screen.getByTestId("run-history-list")
    expect(list.tagName).toBe("UL")
    expect(list.className).not.toMatch(/grid/)
    expect(within(list).getAllByRole("listitem")).toHaveLength(4)
  })

  // DITTO-5355
  it("says which completed runs carried on past a failed step", () => {
    mocks.runs = [
      {
        ...run("carried-on", "completed", "2026-10-04T10:00:00Z"),
        failedSteps: 1,
      },
      run("clean", "completed", "2026-10-03T10:00:00Z"),
    ]
    show()
    const [carriedOn, clean] = within(
      screen.getByTestId("run-history-list")
    ).getAllByRole("button")
    expect(carriedOn).toHaveTextContent("Completed")
    expect(carriedOn).toHaveTextContent("1 step failed")
    expect(clean).not.toHaveTextContent("failed")
  })

  it("shows the newest run first by default", () => {
    show()
    expect(
      (screen.getByTestId("run-history-sort") as HTMLSelectElement).value
    ).toBe("newest")
    expect(rowIds()).toEqual(["new-done", "waiting", "mid-done", "old-failed"])
  })

  it("sorts oldest first", () => {
    show()
    sortBy("oldest")
    expect(rowIds()).toEqual(["old-failed", "mid-done", "waiting", "new-done"])
  })

  it("sorts by status, runs needing the person first, then newest first", () => {
    show()
    sortBy("status")
    expect(rowIds()).toEqual(["waiting", "old-failed", "new-done", "mid-done"])
  })

  it("opens the run a row shows, in any order", () => {
    const onSelectRun = show()
    sortBy("status")
    fireEvent.click(
      within(screen.getByTestId("run-history-list")).getAllByRole("button")[1]
    )
    expect(onSelectRun).toHaveBeenCalledWith("old-failed")
  })

  it("offers no sort for a single run", () => {
    mocks.runs = [run("only", "completed", "2026-10-04T10:00:00Z")]
    show()
    expect(screen.queryByTestId("run-history-sort")).toBeNull()
    expect(rowIds()).toEqual(["only"])
  })
})

// A run whose decision step is why it has nothing to show says what the
// decision did, not "found nothing" (DITTO-3804).
describe("a run history row for a decision", () => {
  beforeEach(() => {
    mocks.detail = undefined
    mocks.detailFailed = false
    mocks.runsState = "success"
  })

  it("tells no usable decision from a decision that nothing needed doing", () => {
    mocks.runs = [
      {
        ...run("unusable", "completed", "2026-10-02T10:00:00Z"),
        outcome: "empty",
        outcomeReason: "decision_unusable",
      },
      {
        ...run("no-action", "completed", "2026-10-03T10:00:00Z"),
        outcome: "empty",
        outcomeReason: "decision_no_action",
      },
      {
        ...run("empty", "completed", "2026-10-01T10:00:00Z"),
        outcome: "empty",
      },
    ]
    show()
    const row = (id: string) =>
      screen
        .getByTestId("run-history-list")
        .querySelector(`[data-run-id="${id}"]`)!
    expect(
      row("unusable").querySelector('[data-run-decision="unusable"]')
        ?.textContent
    ).toBe("No usable decision")
    expect(
      row("no-action").querySelector('[data-run-decision="no_action"]')
        ?.textContent
    ).toBe("Nothing needed doing")
    // Neither reads as found nothing, and neither shows a bare "Completed".
    for (const id of ["unusable", "no-action"]) {
      expect(row(id).querySelector('[data-run-outcome="empty"]')).toBeNull()
      expect(row(id).textContent).not.toMatch(/Completed|Found nothing/)
    }
    // A run with no decision reason keeps today's wording.
    expect(
      row("empty").querySelector('[data-run-outcome="empty"]')
    ).not.toBeNull()
  })
})

const city: InputParam = {
  name: "city",
  label: "City",
  type: "string",
  required: true,
  description: "",
}
const asksForCity = {
  ...recipe,
  kgId: "",
  steps: [],
  edges: [],
  inputSchema: [city],
} as unknown as Recipe

// DITTO-5128, DITTO-5130
describe("telling runs apart, and coming back to them", () => {
  beforeEach(() => {
    mocks.detail = undefined
    mocks.detailFailed = false
    mocks.runsState = "success"
    mocks.runs = [
      {
        ...run("boston", "failed", "2026-10-02T10:00:00Z"),
        context: { city: "Boston" },
      },
      {
        ...run("miami", "completed", "2026-10-01T10:00:00Z"),
        context: { inputs: { city: "Miami" }, merged: [] },
      },
      run("none", "completed", "2026-09-01T10:00:00Z"),
    ]
  })

  it("says in each row what the run was given", () => {
    show(undefined, { recipe: asksForCity })
    expect(
      screen.getAllByTestId("run-history-inputs").map((el) => el.textContent)
    ).toEqual(["City: Boston", "City: Miami"])
  })

  it("opens in the order it was left in, and reports a new one", () => {
    const onRunOrderChange = vi.fn()
    show(undefined, { initialRunOrder: "oldest", onRunOrderChange })
    expect(rowIds()).toEqual(["none", "miami", "boston"])
    sortBy("newest")
    expect(onRunOrderChange).toHaveBeenCalledExactlyOnceWith("newest")
  })
})

// The page can stay on screen while the workflow it shows changes.
it("does not carry one workflow's order over to the next", () => {
  mocks.detail = undefined
  mocks.runsState = "success"
  mocks.runs = [
    run("old", "completed", "2026-10-01T10:00:00Z"),
    run("new", "completed", "2026-10-02T10:00:00Z"),
  ]
  const [shown, setShown] = createSignal(recipe)
  show(undefined, {
    get recipe() {
      return shown()
    },
  })
  sortBy("oldest")
  expect(rowIds()).toEqual(["old", "new"])
  setShown({ ...recipe, id: "r2" })
  flush()
  expect(rowIds()).toEqual(["new", "old"])
})

// DITTO-5129: a run can cost credits.
describe("the Run now form", () => {
  beforeEach(() => {
    mocks.detail = undefined
    mocks.detailFailed = false
    mocks.runsState = "success"
    mocks.runs = []
    mocks.runNow.mockReset()
  })
  const openForm = () => {
    fireEvent.click(screen.getByRole("button", { name: "Run now" }))
    flush()
    const field = screen.getByLabelText<HTMLInputElement>(/City/)
    fireEvent.input(field, { target: { value: "Boston" } })
    flush()
    return field
  }

  it("starts one run when Return is pressed twice, and opens it", async () => {
    let started = (_: { id: string }) => {}
    mocks.runNow.mockReturnValue(new Promise((done) => (started = done)))
    const onSelectRun = show(undefined, { recipe: asksForCity })
    const form = openForm().form!
    fireEvent.submit(form)
    fireEvent.submit(form)
    expect(mocks.runNow).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ inputs: { city: "Boston" } })
    )
    started({ id: "run-9" })
    await waitFor(() =>
      expect(onSelectRun).toHaveBeenCalledExactlyOnceWith("run-9")
    )
  })

  it("keeps what was typed when the run can't start, to try again", async () => {
    mocks.runNow.mockRejectedValue(new Error("no"))
    show(undefined, { recipe: asksForCity })
    const field = openForm()
    fireEvent.submit(field.form!)
    await Promise.resolve()
    await waitFor(() => {
      fireEvent.submit(field.form!)
      expect(mocks.runNow).toHaveBeenCalledTimes(2)
    })
    expect(field).toBeVisible()
    expect(field.value).toBe("Boston")
  })
})

describe("opened by Run now on its row", () => {
  it("starts with the inputs form open and its first field focused", async () => {
    mocks.detail = undefined
    const onInputsClosed = vi.fn()
    show(vi.fn(), {
      askInputs: true,
      onInputsClosed,
      recipe: {
        ...recipe,
        inputSchema: [{ name: "city", type: "string", required: true }],
      } as unknown as Recipe,
    })
    flush()
    await waitFor(() => expect(screen.getByLabelText(/city/i)).toHaveFocus())
    expect(onInputsClosed).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()
    expect(screen.queryByLabelText(/city/i)).toBeNull()
    expect(onInputsClosed).toHaveBeenCalled()
  })
})

// Solid can hand this page's memos the selection from before the page opened,
// which is none. It showed up when a workflow that had run was opened again
// from cached data, and took the whole page down (DITTO-5361).
it("keeps showing its workflow when the selection reads as none", () => {
  mocks.runs = [run("first", "completed", "2026-10-06T10:00:00Z")]
  const [selected, setSelected] = createSignal<Recipe | null>(recipe)
  show(vi.fn(), {
    get recipe() {
      return selected() as Recipe
    },
  })

  setSelected(null)
  flush()

  expect(screen.getByRole("heading", { name: "Weekly digest" })).toBeVisible()
  expect(rowIds()).toEqual(["first"])
})
