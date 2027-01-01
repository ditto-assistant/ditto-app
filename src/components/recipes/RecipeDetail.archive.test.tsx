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
import type { JSX } from "@solidjs/web"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Recipe } from "@/api/recipes"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"

const mocks = vi.hoisted(() => ({
  detail: undefined as Recipe | undefined,
  setArchived: vi.fn(),
  runNow: vi.fn(),
  del: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    alias: "main",
    kgID: "",
    ready: true,
    canWrite: true,
  }),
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
      return mocks.detail === undefined
    },
    get isError() {
      return false
    },
    get data() {
      return mocks.detail
    },
  }),
  useRecipeRuns: () => ({
    isSuccess: true,
    isPending: false,
    isError: false,
    data: { runs: [] },
  }),
  useRunRecipeNow: () => ({ isPending: false, mutate: mocks.runNow }),
  useWorkflowStatus: () => ({ isSuccess: false, data: undefined }),
  useDeleteRecipe: () => ({ isPending: false, mutate: mocks.del }),
  useSetRecipeArchived: () => ({ isPending: false, mutate: mocks.setArchived }),
  usePreauthorizeRecipeStep: () => ({ isPending: false, mutate: vi.fn() }),
}))
vi.mock("@/components/workflows/useWorkflowCallersWarning", () => ({
  useWorkflowCallersWarning: () => async () =>
    "A parent runs it as a step and will fail without it.",
}))
vi.mock("@/components/workflows/startGuide", () => ({
  useStartGuide: () => vi.fn(),
}))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <div>{props.children}</div>,
}))
vi.mock("./RecipeIssues", () => ({ RecipeIssues: () => null }))
vi.mock("./RecipeCanvas", () => ({
  RecipeCanvas: () => null,
  recipeToCanvasEdges: () => [],
  recipeToCanvasNodes: () => [],
}))

import { RecipeDetail } from "./RecipeDetail"

const baseRecipe = (over: Partial<Recipe> = {}): Recipe =>
  ({
    id: "r-archive",
    userId: "user-1",
    name: "Weekly digest",
    description: "Summarizes weekly notes",
    enabled: true,
    status: "active",
    runsInChat: false,
    inputSchema: [],
    steps: [],
    edges: [],
    pendingActionsCount: 0,
    issues: [],
    createdAt: "2026-12-10T00:00:00Z",
    updatedAt: "2026-12-10T00:00:00Z",
    ...over,
  }) as Recipe

function renderDetail(opts: {
  recipe: Recipe
  writable?: boolean
  onArchived?: () => void
}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <ConfirmationDialogProvider>
        <RecipeDetail
          recipe={opts.recipe}
          schedules={[]}
          writable={opts.writable}
          onBack={() => {}}
          onSelectRun={() => {}}
          onDeleted={() => {}}
          onArchived={opts.onArchived}
        />
      </ConfirmationDialogProvider>
    </QueryClientProvider>
  ))
}

afterEach(() => cleanup())

describe("RecipeDetail archive and restore", () => {
  beforeEach(() => {
    mocks.detail = undefined
    mocks.setArchived.mockReset().mockResolvedValue(baseRecipe())
    mocks.runNow.mockReset()
    mocks.del.mockReset()
  })

  // DITTO-5186
  it("says which workflows break without it before deleting it", async () => {
    const active = baseRecipe()
    mocks.detail = active
    renderDetail({ recipe: active })
    fireEvent.click(screen.getByRole("button", { name: "Delete workflow" }))
    expect(
      await screen.findByText(
        /A parent runs it as a step and will fail without it\./
      )
    ).toBeVisible()
    expect(mocks.del).not.toHaveBeenCalled()
  })

  it("archives an active workflow immediately without a confirmation dialog", async () => {
    const active = baseRecipe()
    mocks.detail = active
    const onArchived = vi.fn()
    renderDetail({ recipe: active, onArchived })

    expect(screen.queryByTestId("recipe-archived-badge")).toBeNull()
    expect(screen.getByRole("button", { name: "Run now" })).toBeTruthy()
    const archiveBtn = screen.getByRole("button", { name: "Archive" })

    fireEvent.click(archiveBtn)
    flush()

    // Archive is reversible and immediate: no confirmation modal is opened.
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(mocks.setArchived).toHaveBeenCalledWith({
      id: "r-archive",
      archived: true,
    })
    await waitFor(() => expect(onArchived).toHaveBeenCalledTimes(1))
  })

  it("shows archived badge and notice, hides Run now, and restores an archived workflow", () => {
    const archived = baseRecipe({
      enabled: false,
      archivedAt: "2026-12-14T10:00:00Z",
    })
    mocks.detail = archived
    renderDetail({ recipe: archived })

    expect(screen.getByTestId("recipe-archived-badge")).toHaveTextContent(
      "Archived"
    )
    expect(screen.getByTestId("recipe-archived-notice")).toHaveTextContent(
      /This workflow is archived/
    )
    expect(screen.queryByRole("button", { name: "Run now" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Archive" })).toBeNull()

    const restoreBtn = screen.getByRole("button", { name: "Restore" })
    fireEvent.click(restoreBtn)
    flush()

    expect(mocks.setArchived).toHaveBeenCalledWith({
      id: "r-archive",
      archived: false,
    })
  })

  it("hides archive, restore, edit, and delete actions on read-only workspaces", () => {
    const active = baseRecipe()
    mocks.detail = active
    const first = renderDetail({ recipe: active, writable: false })
    expect(screen.queryByRole("button", { name: "Archive" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Delete workflow" })).toBeNull()
    first.unmount()

    const archived = baseRecipe({
      enabled: false,
      archivedAt: "2026-12-14T10:00:00Z",
    })
    mocks.detail = archived
    renderDetail({ recipe: archived, writable: false })
    expect(screen.getByTestId("recipe-archived-badge")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Restore" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Delete workflow" })).toBeNull()
  })
})
