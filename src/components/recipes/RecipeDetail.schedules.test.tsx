/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import type { JSX } from "@solidjs/web"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type Automation, AutomationSchema } from "@/api/automations"
import type { Recipe } from "@/api/recipes"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import { toast } from "@/lib/toast"

// DITTO-5047: a scheduled workflow's page is the workflow's page, so it has to
// hold what the schedule's own page had.

const mocks = vi.hoisted(() => ({
  detail: undefined as unknown,
  scheduleRuns: [] as unknown[],
  setEnabled: vi.fn(),
  editorProps: undefined as undefined | Record<string, unknown>,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ alias: "main", kgID: "", ready: true }),
}))
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string, vars?: Record<string, unknown>) =>
    text.replace(/\{\{(\w+)\}\}/g, (_, key) => String(vars?.[key])),
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
  Plural: () => null,
}))
vi.mock("@/hooks/useAutomations", () => ({
  useAutomationTools: () => ({ isSuccess: false, isRefetchError: false }),
  useAutomationRuns: () => ({
    isSuccess: true,
    isPending: false,
    isError: false,
    isRefetchError: false,
    get data() {
      return { runs: mocks.scheduleRuns }
    },
  }),
  useSetAutomationEnabled: () => ({
    isPending: false,
    mutate: mocks.setEnabled,
  }),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useRecipe: () => ({
    isSuccess: true,
    isPending: false,
    isError: false,
    get data() {
      return mocks.detail
    },
    refetch: async () => ({ data: mocks.detail, isError: false }),
  }),
  useRecipeRuns: () => ({
    isSuccess: true,
    isPending: false,
    isError: false,
    data: { runs: [] },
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
vi.mock("@/components/workflows/WorkflowEditor", () => ({
  WorkflowEditor: (props: Record<string, unknown>) => {
    mocks.editorProps = { existing: props.existing, onDone: props.onDone }
    return <p>Editor</p>
  },
}))
vi.mock("@/components/automations/EventTriggersPanel", () => ({
  EventTriggersPanel: () => <p>Event triggers</p>,
}))
vi.mock("@/components/MarkdownRenderer", () => ({ default: () => null }))
vi.mock("./RecipeIssues", () => ({ RecipeIssues: () => null }))
vi.mock("./RecipeCanvas", () => ({
  RecipeCanvas: () => null,
  recipeToCanvasEdges: () => [],
  recipeToCanvasNodes: () => [],
}))

import { RecipeDetail } from "./RecipeDetail"

vi.mock("@/hooks/usePlanCost")

const recipe = {
  id: "r1",
  userId: "user-1",
  name: "Weekly digest",
  description: "",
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
} as unknown as Recipe

const schedule = (over: Record<string, unknown> = {}) =>
  AutomationSchema.parse({
    id: "a1",
    userId: "user-1",
    name: "Weekly digest",
    enabled: true,
    status: "active",
    triggerType: "cron",
    cronExpr: "0 9 * * *",
    timezone: "UTC",
    executionMode: "recipe",
    recipeId: "r1",
    allowedTools: [],
    autoApproveTools: [],
    createdAt: "2026-12-10T00:00:00Z",
    updatedAt: "2026-12-10T00:00:00Z",
    ...over,
  })

function show(
  schedules: Automation[],
  over: { archived?: boolean; fresh?: Automation[] } = {}
) {
  const shown = over.archived
    ? { ...recipe, archivedAt: "2026-12-14T10:00:00Z" }
    : recipe
  mocks.detail = shown
  const spies = {
    onSelectRun: vi.fn(),
    onSelectScheduleRun: vi.fn(),
    onRemoveSchedule: vi.fn(),
    onPageChange: vi.fn(),
  }
  render(() => (
    <ConfirmationDialogProvider>
      <RecipeDetail
        recipe={shown}
        schedules={schedules}
        onRefreshSchedules={async () => over.fresh ?? schedules}
        onBack={() => {}}
        onDeleted={() => {}}
        {...spies}
      />
    </ConfirmationDialogProvider>
  ))
  flush()
  return spies
}
const section = () => within(screen.getByTestId("workflow-schedules"))

beforeEach(() => {
  mocks.scheduleRuns = []
  mocks.editorProps = undefined
  mocks.setEnabled.mockReset().mockResolvedValue({})
})
afterEach(() => cleanup())

describe("a workflow page's schedule", () => {
  it("has no section without a schedule", () => {
    show([])
    expect(screen.queryByTestId("workflow-schedules")).toBeNull()
  })

  it("pauses, and resumes in words, without a claim about its last run", () => {
    show([schedule()])
    expect(section().queryByText("Last run")).toBeNull()
    fireEvent.click(section().getByRole("button", { name: "Pause" }))
    expect(mocks.setEnabled).toHaveBeenCalledWith({ id: "a1", enabled: false })
    // The page's own Edit and Delete cover the only schedule.
    expect(section().queryByRole("button", { name: "Edit" })).toBeNull()
    cleanup()

    show([schedule({ enabled: false })])
    const resume = section().getByRole("button", { name: "Resume" })
    expect(resume).toHaveTextContent("Resume")
    expect(resume.querySelector("svg")).toBeNull()
    fireEvent.click(resume)
    expect(mocks.setEnabled).toHaveBeenLastCalledWith({
      id: "a1",
      enabled: true,
    })
  })

  it("says a one-time schedule that ran is finished, not paused", () => {
    const once = {
      triggerType: "once",
      enabled: false,
      runAt: "2026-12-31T13:44:00Z",
    }
    show([schedule({ ...once, lastRunAt: "2026-12-31T13:44:02Z" })])
    expect(section().getByText("Finished")).toBeTruthy()
    expect(section().getByText("Next run").nextSibling).toHaveTextContent(
      "none"
    )
    expect(section().queryByText("paused")).toBeNull()
    // The short form other times on the page have: no seconds.
    expect(section().getByText(/^Once at /).textContent).not.toMatch(
      /:44:00|12\/31/
    )
    cleanup()

    show([schedule(once)])
    expect(section().queryByText("Finished")).toBeNull()
    expect(section().getAllByText("paused")).toHaveLength(2)
  })

  it("edits and removes the one picked of several", async () => {
    const second = schedule({ id: "a2", cronExpr: "0 18 * * *" })
    const { onRemoveSchedule } = show([schedule(), second])
    const evening = within(section().getByRole("group", { name: /6:00 PM/ }))
    fireEvent.click(evening.getByRole("button", { name: "Remove schedule" }))
    expect(onRemoveSchedule.mock.calls[0][0].id).toBe("a2")

    fireEvent.click(evening.getByRole("button", { name: "Edit" }))
    await waitFor(() =>
      expect(mocks.editorProps).toMatchObject({
        existing: { recipeId: "r1", automationId: "a2" },
      })
    )
  })

  it("starts at the top when the editor opens and when it closes", async () => {
    const { onPageChange } = show([schedule()])
    expect(onPageChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    await screen.findByText("Editor")
    expect(onPageChange).toHaveBeenCalledOnce()
    ;(mocks.editorProps!.onDone as () => void)()
    flush()
    expect(screen.queryByText("Editor")).toBeNull()
    expect(onPageChange).toHaveBeenCalledTimes(2)
  })

  it("lists only the limits that a workflow's schedule applies", () => {
    show([
      schedule({
        maxRuns: 10,
        runCount: 3,
        disableOnFailureCount: 2,
        expiresAt: "2027-02-01T09:00:00Z",
      }),
    ])
    const value = (label: string) =>
      section().getByText(label).nextSibling?.textContent
    expect(value("If the last run isn't finished")).toBe("skip the next one")
    expect(value("Runs so far")).toBe("3 of 10")
    expect(value("Cost so far")).toMatch(/ \(no limit\)$/)
    expect(value("Pauses itself after")).toBe("2 failed runs in a row")
    expect(value("Ends on")).toMatch(/2027/)
    // Never applied to a workflow's steps.
    for (const label of [
      "Time limit per run",
      "Most tool calls per run",
      "Most AI turns per run",
      "Cost limit per run",
      "Tools it can use",
    ])
      expect(section().queryByText(label)).toBeNull()
  })

  it("says so when the schedule to edit was removed elsewhere", async () => {
    const first = schedule()
    const second = schedule({ id: "a2", cronExpr: "0 18 * * *" })
    show([first, second], { fresh: [first] })
    const evening = within(section().getByRole("group", { name: /6:00 PM/ }))
    fireEvent.click(evening.getByRole("button", { name: "Edit" }))
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(
        "This schedule was already removed."
      )
    )
    expect(mocks.editorProps).toBeUndefined()
  })

  it("lists only the scheduled runs that never started the workflow", () => {
    const run = (id: string, status: string, recipeRunId = "") => ({
      id,
      status,
      recipeRunId,
      createdAt: "2026-12-20T09:00:00Z",
    })
    mocks.scheduleRuns = [
      run("s1", "failed", "run-1"),
      run("s2", "failed"),
      run("s3", "completed", "run-3"),
    ]
    const { onSelectScheduleRun } = show([schedule()])
    const list = within(screen.getByTestId("schedule-not-started"))
    fireEvent.click(list.getByRole("button"))
    expect(onSelectScheduleRun).toHaveBeenCalledExactlyOnceWith("a1", "s2")
  })

  it("opens the final run of a finished schedule, which can't be paused", () => {
    const { onSelectRun } = show([
      schedule({
        status: "completed_by_limit",
        enabled: false,
        maxRuns: 2,
        finalRecipeRunId: "run-2",
      }),
    ])
    expect(section().queryByRole("button", { name: "Resume" })).toBeNull()
    fireEvent.click(section().getByRole("button", { name: "View final run" }))
    expect(onSelectRun).toHaveBeenCalledWith("run-2")
  })

  it("shows an event schedule's triggers", () => {
    show([schedule({ triggerType: "event", cronExpr: "" })])
    expect(section().getByText("Event triggers")).toBeVisible()
  })

  it("offers nothing on a schedule that waits for its creator", () => {
    show([schedule({ enabled: false, attention: "paused_creator_inactive" })])
    for (const name of ["Run now", "Edit", "Archive", "Resume"])
      expect(screen.queryByRole("button", { name })).toBeNull()
    expect(section().getByRole("status")).toHaveTextContent(
      "that person isn't active right now"
    )
  })

  it("still pauses and removes a schedule beside one that waits", () => {
    show([
      schedule({ enabled: false, attention: "paused_creator_inactive" }),
      schedule({ id: "a2", cronExpr: "0 18 * * *" }),
    ])
    const names = (group: RegExp) =>
      within(section().getByRole("group", { name: group }))
        .queryAllByRole("button")
        .map((b) => b.getAttribute("aria-label") ?? b.textContent)
    expect(names(/6:00 PM/)).toEqual(["Pause", "Remove schedule"])
    expect(names(/9:00 AM/)).not.toContain("Remove schedule")
  })

  it("can't be resumed while the workflow is archived", () => {
    show([schedule({ enabled: false })], { archived: true })
    expect(section().queryByRole("button", { name: "Resume" })).toBeNull()
    expect(screen.getByRole("button", { name: "Restore" })).toBeVisible()
  })
})
