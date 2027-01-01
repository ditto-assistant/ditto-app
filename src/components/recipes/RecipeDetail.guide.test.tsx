/// <reference lib="dom" />
import { runSettingsEscapeStep } from "@/lib/settingsEscapeStep"
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Recipe } from "@/api/recipes"
import type { Automation } from "@/api/automations"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"

// A guide's page reads as a guide because the workflow IS one (runsInChat),
// not because its instructions happen to be loaded.

const mocks = vi.hoisted(() => ({
  detail: undefined as unknown,
  detailFailed: false,
  refetch: vi.fn(),
  notifyError: vi.fn(),
  runs: [] as unknown[],
  runsState: "success" as "success" | "pending" | "error",
  editorProps: undefined as unknown,
}))

vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string) => text,
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
  Plural: () => null,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useAutomations", () => ({
  useAutomationTools: () => ({ isSuccess: false, isRefetchError: false }),
}))
// Its own tests are in RecipeDetail.schedules.test.tsx.
vi.mock("@/components/workflows/WorkflowSchedules", () => ({
  WorkflowSchedules: () => null,
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    alias: "main",
    kgID: "",
    ready: true,
    canWrite: true,
  }),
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
    refetch: () => mocks.refetch(),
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
  useRunRecipeNow: () => ({ isPending: false, mutate: vi.fn() }),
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
vi.mock("@/components/workflows/WorkflowEditor", () => ({
  WorkflowEditor: (props: unknown) => {
    mocks.editorProps = props
    return <div data-testid="workflow-editor" />
  },
}))
vi.mock("./RecipeIssues", () => ({ RecipeIssues: () => null }))
vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  notifyError: mocks.notifyError,
}))
vi.mock("./RecipeCanvas", () => ({
  RecipeCanvas: () => null,
  recipeToCanvasEdges: () => [],
  recipeToCanvasNodes: () => [],
}))

import { RecipeDetail } from "./RecipeDetail"
import type { JSX } from "@solidjs/web"

vi.mock("@/hooks/usePlanCost")

const at = { createdAt: "2026-10-06", updatedAt: "2026-10-06" }
// What the list hands the page: the workflow without its steps.
const row = (over: Record<string, unknown> = {}) =>
  ({
    id: "r1",
    name: "Plan a trip",
    description: "",
    status: "active",
    runsInChat: true,
    inputSchema: [],
    ...at,
    ...over,
  }) as unknown as Recipe
const loaded = (goal: string) => ({
  ...row(),
  edges: [],
  steps: [
    {
      id: "s1",
      recipeId: "r1",
      position: 0,
      name: "Guide",
      kind: "agentic",
      goal,
      ...at,
    },
  ],
})
const run = {
  id: "run-1",
  recipeId: "r1",
  status: "completed",
  trigger: "manual",
  startedAt: "2026-10-01T10:00:00Z",
  ...at,
}

const show = (
  recipe = row(),
  schedules: Automation[] | undefined = [],
  onRefreshSchedules?: () => Promise<Automation[] | undefined>
) =>
  render(() => (
    <ConfirmationDialogProvider>
      <RecipeDetail
        recipe={recipe}
        schedules={schedules}
        onRefreshSchedules={onRefreshSchedules}
        onBack={() => {}}
        onSelectRun={() => {}}
        onDeleted={() => {}}
      />
    </ConfirmationDialogProvider>
  ))
const section = (title: string) =>
  screen.getByText(title).closest("section") as HTMLElement

beforeEach(() => {
  mocks.notifyError.mockReset()
  mocks.refetch
    .mockReset()
    .mockImplementation(async () => ({ data: mocks.detail, isError: false }))
})

// DITTO-4315: Cancel and Save go away with the editor.
it("puts focus back on Edit when the editor closes", async () => {
  mocks.detail = loaded("Ask where they want to go.")
  show()
  const edit = screen.getByRole("button", { name: "Edit" })
  edit.focus()
  fireEvent.click(edit)
  await screen.findByTestId("workflow-editor")
  expect(document.activeElement).toBe(document.body)

  ;(mocks.editorProps as { onDone: () => void }).onDone()
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Edit" })
    )
  )
})

it("closes the editor on Escape, back to the workflow's page (DITTO-4480)", async () => {
  mocks.detail = loaded("Ask where they want to go.")
  show()
  expect(runSettingsEscapeStep()).toBe(false)
  fireEvent.click(screen.getByRole("button", { name: "Edit" }))
  await screen.findByTestId("workflow-editor")

  expect(runSettingsEscapeStep()).toBe(true)
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Edit" })
    )
  )
  expect(screen.queryByTestId("workflow-editor")).toBeNull()
  expect(runSettingsEscapeStep()).toBe(false)
})

describe("a guide's page", () => {
  beforeEach(() => {
    mocks.detail = undefined
    mocks.detailFailed = false
    mocks.runs = []
    mocks.runsState = "success"
    mocks.editorProps = undefined
  })

  it("reads as a guide while only the list row is loaded", () => {
    show()
    expect(screen.getByTestId("guide-instructions")).toBeTruthy()
    expect(section("Steps").classList.contains("hidden")).toBe(true)
    expect(section("Run history").classList.contains("hidden")).toBe(true)
  })

  it("shows the instructions once loaded, and says there are no runs to list", () => {
    mocks.detail = loaded("Ask where they want to go.")
    show()
    expect(
      within(screen.getByTestId("guide-instructions")).getByText(
        "Ask where they want to go."
      )
    ).toBeTruthy()
    expect(screen.getByText(/no runs to list here/)).toBeTruthy()
    expect(section("Run history").classList.contains("hidden")).toBe(true)
  })

  it("stays a guide's page when its instructions are empty", () => {
    mocks.detail = loaded("")
    show()
    expect(section("Steps").classList.contains("hidden")).toBe(true)
  })

  // It was an ordinary workflow before: those runs are still its history.
  it("keeps the run history it already had", () => {
    mocks.detail = loaded("Ask where they want to go.")
    mocks.runs = [run]
    show()
    expect(section("Run history").classList.contains("hidden")).toBe(false)
    expect(screen.queryByText(/no runs to list here/)).toBeNull()
    expect(screen.getByText(/It runs as a conversation\./)).toBeTruthy()
  })

  // An empty list while the runs load is not "no runs".
  it("does not say there are no runs before that is known", () => {
    mocks.detail = loaded("Ask where they want to go.")
    mocks.runsState = "pending"
    show()
    expect(screen.queryByText(/no runs to list here/)).toBeNull()
    expect(screen.getByText(/It runs as a conversation\./)).toBeTruthy()
    expect(section("Run history").classList.contains("hidden")).toBe(true)
  })

  it("says so when the run history could not be loaded", () => {
    mocks.detail = loaded("Ask where they want to go.")
    mocks.runsState = "error"
    show()
    expect(screen.queryByText(/no runs to list here/)).toBeNull()
    expect(section("Run history").classList.contains("hidden")).toBe(false)
    expect(screen.getByText("Couldn't load run history.")).toBeTruthy()
  })

  it("says so when the instructions could not be loaded", () => {
    mocks.detailFailed = true
    show()
    expect(
      screen.getByText("Couldn't load this guide's instructions.")
    ).toBeTruthy()
    expect(screen.queryByText("Loading…")).toBeNull()
  })

  it("leaves an ordinary workflow's page as it was", () => {
    show(row({ runsInChat: false }))
    expect(screen.queryByTestId("guide-instructions")).toBeNull()
    expect(section("Steps").classList.contains("hidden")).toBe(false)
    expect(section("Run history").classList.contains("hidden")).toBe(false)
  })

  // DITTO-5237: the name on the page comes from the list, which is read more
  // often than the workflow itself.
  it("edits the workflow as it is now, not as it was last read", async () => {
    mocks.detail = { ...loaded("Old goal"), runsInChat: false }
    const latest = {
      ...loaded("Goal saved elsewhere"),
      name: "Renamed elsewhere",
      runsInChat: false,
    }
    mocks.refetch.mockResolvedValue({ data: latest, isError: false })
    show(row({ name: "Renamed elsewhere", runsInChat: false }))
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    await screen.findByTestId("workflow-editor")
    expect(mocks.editorProps).toMatchObject({
      seedName: "Renamed elsewhere",
      seedSteps: [{ goal: "Goal saved elsewhere" }],
      existing: { openedFrom: latest },
    })
  })

  it("does not edit an old copy when the workflow can't be read again", async () => {
    mocks.detail = { ...loaded("Old goal"), runsInChat: false }
    mocks.refetch.mockResolvedValue({
      data: mocks.detail,
      isError: true,
      error: new Error("offline"),
    })
    show(row({ runsInChat: false }))
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1))
    expect(mocks.editorProps).toBeUndefined()
  })

  it("opens the prompt-capable editor with the full saved workflow", async () => {
    mocks.detail = { ...loaded("Read my email"), runsInChat: false }
    show(row({ runsInChat: false }))
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    expect(await screen.findByTestId("workflow-editor")).toBeTruthy()
    expect(mocks.editorProps).toMatchObject({
      existing: { recipeId: "r1" },
      seedSteps: [{ backendId: "s1", goal: "Read my email" }],
      seedSchedule: { runMode: "manual" },
    })
  })

  it("keeps the linked schedule and its settings when editing a recipe", async () => {
    mocks.detail = { ...loaded("Read my email"), runsInChat: false }
    const schedule = {
      id: "a1",
      name: "Reminders",
      recipeId: "r1",
      executionMode: "recipe",
      triggerType: "cron",
      cronExpr: "0 9 * * *",
      timezone: "America/New_York",
      maxRuns: 10,
      timeoutSeconds: 600,
    } as Automation
    show(row({ runsInChat: false }), [schedule])
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    await screen.findByTestId("workflow-editor")
    expect(mocks.editorProps).toMatchObject({
      existing: {
        recipeId: "r1",
        automationId: "a1",
        keepAutomation: { maxRuns: 10, timeoutSeconds: 600 },
      },
      seedSchedule: {
        runMode: "cron",
        cronExpr: "0 9 * * *",
        timezone: "America/New_York",
      },
    })
  })

  it("seeds the edit from a fresh read when the cached list is empty", async () => {
    mocks.detail = { ...loaded("Read my email"), runsInChat: false }
    const schedule = {
      id: "a1",
      name: "Reminders",
      recipeId: "r1",
      executionMode: "recipe",
      triggerType: "cron",
      cronExpr: "0 9 * * *",
      timezone: "UTC",
    } as Automation
    const refresh = vi.fn(async () => [schedule])
    show(row({ runsInChat: false }), [], refresh)
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    await waitFor(() =>
      expect(mocks.editorProps).toMatchObject({
        existing: { automationId: "a1" },
      })
    )
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it("does not open the editor when the schedules cannot be read fresh", async () => {
    mocks.detail = { ...loaded("Read my email"), runsInChat: false }
    show(row({ runsInChat: false }), [], async () => undefined)
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.editorProps).toBeUndefined()
  })

  it("does not open the editor for a workflow selected during the read", async () => {
    mocks.detail = { ...loaded("Read my email"), runsInChat: false }
    let finish: (fresh: Automation[] | undefined) => void = () => {}
    const refresh = vi.fn(
      () =>
        new Promise<Automation[] | undefined>((resolve) => {
          finish = resolve
        })
    )
    const [recipe, setRecipe] = createSignal<Recipe>(row({ runsInChat: false }))
    render(() => (
      <ConfirmationDialogProvider>
        <RecipeDetail
          recipe={recipe()}
          schedules={[]}
          onRefreshSchedules={refresh}
          onBack={() => {}}
          onSelectRun={() => {}}
          onDeleted={() => {}}
        />
      </ConfirmationDialogProvider>
    ))
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    setRecipe(row({ id: "r2", runsInChat: false }))
    flush()
    finish([])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.editorProps).toBeUndefined()
  })

  it("lets a fresh read clear a stale count of several schedules", async () => {
    mocks.detail = { ...loaded("Read my email"), runsInChat: false }
    const schedule = {
      id: "a1",
      name: "Reminders",
      recipeId: "r1",
      executionMode: "recipe",
      triggerType: "cron",
      cronExpr: "0 9 * * *",
      timezone: "UTC",
    } as Automation
    const refresh = vi.fn(async () => [schedule])
    show(
      row({ runsInChat: false }),
      [{ id: "a1" }, { id: "a2" }] as Automation[],
      refresh
    )
    const edit = screen.getByRole("button", {
      name: "Edit",
    }) as HTMLButtonElement
    expect(edit.disabled).toBe(false)
    fireEvent.click(edit)
    await waitFor(() =>
      expect(mocks.editorProps).toMatchObject({
        existing: { automationId: "a1" },
      })
    )
  })

  it("starts one Edit read when Edit is clicked twice", () => {
    mocks.detail = { ...loaded("Read my email"), runsInChat: false }
    const refresh = vi.fn(() => new Promise<Automation[] | undefined>(() => {}))
    show(row({ runsInChat: false }), [], refresh)
    const edit = screen.getByRole("button", { name: "Edit" })
    fireEvent.click(edit)
    fireEvent.click(edit)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it("says so once a fresh read still finds several schedules", async () => {
    mocks.detail = { ...loaded("Read my email"), runsInChat: false }
    const refresh = vi.fn(
      async () => [{ id: "a1" }, { id: "a2" }] as Automation[]
    )
    show(
      row({ runsInChat: false }),
      [{ id: "a1" }, { id: "a2" }] as Automation[],
      refresh
    )
    expect(screen.queryByText(/multiple schedules/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    await waitFor(() =>
      expect(screen.getByText(/multiple schedules/)).toBeTruthy()
    )
    expect(mocks.editorProps).toBeUndefined()
  })

  it("says so when a fresh read finds several schedules the cache missed", async () => {
    mocks.detail = { ...loaded("Read my email"), runsInChat: false }
    const refresh = vi.fn(
      async () => [{ id: "a1" }, { id: "a2" }] as Automation[]
    )
    show(row({ runsInChat: false }), [], refresh)
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    await waitFor(() =>
      expect(screen.getByText(/multiple schedules/)).toBeTruthy()
    )
    expect(mocks.editorProps).toBeUndefined()
  })

  it("does not carry a several-schedules answer over to another workflow", async () => {
    mocks.detail = { ...loaded("Read my email"), runsInChat: false }
    const refresh = vi.fn(
      async () => [{ id: "a1" }, { id: "a2" }] as Automation[]
    )
    const [recipe, setRecipe] = createSignal<Recipe>(row({ runsInChat: false }))
    render(() => (
      <ConfirmationDialogProvider>
        <RecipeDetail
          recipe={recipe()}
          schedules={[{ id: "a1" }, { id: "a2" }] as Automation[]}
          onRefreshSchedules={refresh}
          onBack={() => {}}
          onSelectRun={() => {}}
          onDeleted={() => {}}
        />
      </ConfirmationDialogProvider>
    ))
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    await waitFor(() =>
      expect(screen.getByText(/multiple schedules/)).toBeTruthy()
    )
    setRecipe(row({ id: "r2", runsInChat: false }))
    flush()
    expect(screen.queryByText(/multiple schedules/)).toBeNull()
  })

  it("does not guess which schedule to change when more than one exists", () => {
    mocks.detail = { ...loaded("Read my email"), runsInChat: false }
    show(row({ runsInChat: false }), [
      { id: "a1" },
      { id: "a2" },
    ] as Automation[])
    expect(
      (screen.getByRole("button", { name: "Edit" }) as HTMLButtonElement)
        .disabled
    ).toBe(true)
    expect(screen.getByText(/multiple schedules/)).toBeTruthy()
  })
})
