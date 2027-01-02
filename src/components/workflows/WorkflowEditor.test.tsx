import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal, flush, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { setTestFlags, WORKFLOW_FLAGS_ON } from "@/test/featureFlags"
import { setShowTechnicalDetails } from "./technicalDetails"
import { toLocalInput, workflowEditSeed } from "./workflowEditSeed"
import { WorkflowEditor } from "./WorkflowEditor"
import {
  type InputParam,
  type Recipe,
  RecipeSchema,
  type RecipeWriteSpec,
} from "@/api/recipes"
import { type Automation, AutomationSchema } from "@/api/automations"
import { DittoHTTPError } from "@/types/errors"
import * as home from "@/hooks/useHomeScreen"
import { setErrorActionHandlers } from "@/lib/errors"
import {
  hasBlockingSurfaceLeaveGuard,
  hasPendingSurfaceLeaveTransaction,
  runAfterSurfaceLeave,
} from "@/lib/surfaceLeaveGuard"
import type { JSX } from "@solidjs/web"

vi.mock("@/hooks/usePlanCost")

const state = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  promote: vi.fn(),
  // The workflow and its schedule, read again before a save.
  read: vi.fn(),
  readSchedule: vi.fn(),
  outline: (): Promise<unknown> => Promise.resolve({ ok: [] }),
  synthesize: vi.fn(),
  brief: vi.fn(),
  check: vi.fn(),
  replan: vi.fn(),
  confirm: vi.fn(),
  graphReady: undefined as ((handle: unknown) => void) | undefined,
  // The spec the graph editor was last opened with.
  graphSpec: undefined as RecipeWriteSpec | undefined,
  // The schedule (automation) writes, and the hook options they were made with.
  createSchedule: vi.fn(),
  updateSchedule: vi.fn(),
  deleteSchedule: vi.fn(),
  updateHookOptions: undefined as unknown,
  scheduleHookOptions: [] as unknown[],
  // The person's tool catalog (undefined: not loaded).
  toolCatalog: undefined as { name: string }[] | undefined,
  track: vi.fn(),
  saveHookOptions: [] as unknown[],
  synthesizeFromThread: vi.fn(),
  uid: "workflow-user",
  copied: [] as string[],
  // Credits left to draft with (undefined: not known).
  draftCredits: undefined as number | undefined,
  graph: { alias: "main", kgID: "", ready: true, canWrite: true },
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ requestConfirmation: state.confirm }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: state.uid }) }),
}))
vi.mock("@/hooks/useDraftCredits", () => ({
  LOW_DRAFT_CREDITS: 300_000_000,
  useDraftCredits: () => () => state.draftCredits,
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => state.graph,
}))
vi.mock("@/hooks/useChatAgents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useChatAgents")>()),
  useChatAgents: () => ({ isSuccess: true, data: { agents: [] } }),
  useArtifactOwnerAgents: () => ({ isSuccess: true, data: [] }),
}))
vi.mock("@tanstack/solid-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
vi.mock("@/api/recipes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/recipes")>()),
  // The outline is a reading aid with its own tests (WorkflowOutline.test.tsx).
  outlineRecipe: () => state.outline(),
  createRecipe: (...args: unknown[]) => state.create(...args),
  updateRecipe: (...args: unknown[]) => state.update(...args),
  getRecipe: (...args: unknown[]) => state.read(...args),
  synthesizeRecipe: (...args: unknown[]) => state.synthesize(...args),
  briefRecipe: (...args: unknown[]) => state.brief(...args),
  checkRecipe: (...args: unknown[]) => state.check(...args),
  replanRecipe: (...args: unknown[]) => state.replan(...args),
  synthesizeRecipeFromThread: (...args: unknown[]) =>
    state.synthesizeFromThread(...args),
}))
vi.mock("@/api/automations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/automations")>()),
  getAutomation: (...args: unknown[]) => state.readSchedule(...args),
}))
// Trying a draft once has its own tests (WorkflowEditor.rehearsal.test.tsx).
vi.mock("@/hooks/useWorkflowRehearsal", () => ({
  useWorkflowRehearsal: () => ({
    phase: () => "idle",
    result: () => undefined,
    triedKey: () => null,
    start: vi.fn(),
    adopt: vi.fn(),
    cancel: vi.fn(),
  }),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useRecipeRuns: () => ({ isSuccess: false, data: undefined }),
  useCreateRecipe: (opts: unknown) => {
    state.saveHookOptions.push(opts)
    return { isPending: false, mutate: state.promote }
  },
  useUpdateRecipe: (opts: unknown) => {
    state.saveHookOptions.push(opts)
    return { isPending: false, mutate: state.promote }
  },
}))
vi.mock("@/hooks/useAutomations", () => ({
  useCreateAutomation: (opts: unknown) => {
    state.scheduleHookOptions.push(opts)
    return { isPending: false, mutate: state.createSchedule }
  },
  useUpdateAutomation: (opts: unknown) => {
    state.updateHookOptions = opts
    return { isPending: false, mutate: state.updateSchedule }
  },
  useDeleteAutomation: () => ({
    isPending: false,
    mutate: state.deleteSchedule,
  }),
  useAutomationTools: () => ({
    get isSuccess() {
      return !!state.toolCatalog
    },
    dataUpdatedAt: 1,
    get data() {
      return state.toolCatalog ? { tools: state.toolCatalog } : undefined
    },
  }),
}))
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/lib/analytics", () => ({ track: state.track }))
// The connect flow has its own surface; here it is the link the editor shows.
vi.mock("./ConnectAppButton", () => ({
  ConnectAppButton: (props: { requirement: { app: string } }) => (
    <button type="button">Connect {props.requirement.app}</button>
  ),
}))
vi.mock("@/components/automations/CronBuilder", async (original) => ({
  ...(await original<typeof import("@/components/automations/CronBuilder")>()),
  CronBuilder: () => null,
}))
vi.mock("@/components/recipes/RecipeForm", () => ({
  RecipeForm: (props: {
    onReady?: (handle: unknown) => void
    initialSpec?: RecipeWriteSpec
  }) => {
    state.graphReady = props.onReady
    state.graphSpec = props.initialSpec
    return null
  },
}))
vi.mock("@/lib/chat/scrollController", () => ({
  rememberChatSurfaceDeparture: vi.fn(),
}))
vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: (text: string) => {
    state.copied.push(text)
    return Promise.resolve(true)
  },
}))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn() } }))
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string, vars?: Record<string, unknown>) =>
    text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? "")),
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
}))

beforeEach(() => {
  state.uid = "workflow-user"
  state.draftCredits = undefined
  state.create.mockReset().mockResolvedValue({ ok: { id: "draft-1" } })
  state.update.mockReset().mockResolvedValue({ ok: { id: "draft-1" } })
  state.promote.mockReset().mockResolvedValue({ id: "draft-1" })
  state.synthesize.mockReset()
  state.confirm.mockReset().mockResolvedValue(true)
  // No plan endpoint unless a test gives one: the editor goes straight to the
  // steps, as it does against a backend that has no plans.
  state.brief.mockReset().mockResolvedValue({ err: new Error("no plan") })
  // Likewise no check: the draft Ditto built is the one shown.
  state.check.mockReset().mockResolvedValue({ err: new Error("no check") })
  state.synthesizeFromThread.mockReset()
  state.saveHookOptions = []
  state.copied = []
  state.createSchedule.mockReset().mockResolvedValue({ id: "schedule-1" })
  state.updateSchedule.mockReset().mockResolvedValue({ id: "schedule-1" })
  state.deleteSchedule.mockReset().mockResolvedValue(undefined)
  state.scheduleHookOptions = []
  state.toolCatalog = undefined
  state.track.mockReset()
  setTestFlags(WORKFLOW_FLAGS_ON)
  flush()
})
afterEach(() => {
  cleanup()
  // The plain view is what a person starts with.
  setShowTechnicalDetails(false)
  flush()
})

function renderEditor(existing?: { recipeId: string; draft?: boolean }) {
  const closed = vi.fn()
  render(() => {
    const [open, setOpen] = createSignal(true)
    return (
      <Show when={open()} fallback={<p>Workflow list</p>}>
        <WorkflowEditor
          existing={existing}
          seedName="Research"
          seedSteps={[{ type: "agentic", goal: "Original goal" }]}
          onDone={() => {
            closed()
            setOpen(false)
            flush()
          }}
        />
      </Show>
    )
  })
  return closed
}

function editGoal(value: string) {
  fireEvent.input(screen.getByDisplayValue("Original goal"), {
    target: { value },
  })
  flush()
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe("workflow draft exits", () => {
  it("persists the final edit before leaving unmounts the editor", async () => {
    const closed = renderEditor()
    editGoal("Original goal, with the final sentence")
    fireEvent.click(
      screen.getAllByRole("button", { name: "Save draft and close" })[0]
    )
    flush()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.create).toHaveBeenCalledTimes(1)
    expect(state.create.mock.calls[0][1]).toMatchObject({
      status: "draft",
      steps: [{ goal: "Original goal, with the final sentence" }],
    })
  })

  it("keeps the editor and final text after a failed exit, then retries the same draft", async () => {
    state.create.mockResolvedValueOnce({ err: new Error("Offline") })
    const closed = renderEditor()
    editGoal("Final offline edit")
    fireEvent.click(
      screen.getAllByRole("button", { name: "Save draft and close" })[0]
    )
    flush()
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't save your draft"
    )
    expect(closed).not.toHaveBeenCalled()
    expect(screen.getByDisplayValue("Final offline edit")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Retry saving draft" }))
    flush()
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
    fireEvent.click(
      screen.getAllByRole("button", { name: "Save draft and close" })[0]
    )
    flush()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.create).toHaveBeenCalledTimes(2)
  })

  const workflowLimit = (code: string) => ({
    err: new DittoHTTPError(402, "limit", {
      payload: { code, action: "upgrade" },
    }),
  })

  it("says the plan is full when a draft can't be saved, and lets the person leave", async () => {
    state.create.mockResolvedValue(
      workflowLimit("saved_workflow_limit_reached")
    )
    const openWindow = vi.spyOn(window, "open").mockReturnValue(null)
    const closed = renderEditor()
    editGoal("A sixth workflow")
    fireEvent.click(
      screen.getAllByRole("button", { name: "Save draft and close" })[0]
    )
    flush()
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("You've reached your saved workflow limit")
    expect(alert).not.toHaveTextContent("Couldn't save your draft")
    // Leaving on its own still waits: the text would be lost unasked.
    expect(closed).not.toHaveBeenCalled()

    // The plans open beside the editor, which keeps what was typed.
    fireEvent.click(within(alert).getByRole("button", { name: "See plans" }))
    expect(openWindow).toHaveBeenCalledWith(
      "/settings/usage",
      "_blank",
      "noopener,noreferrer"
    )
    expect(screen.getByDisplayValue("A sixth workflow")).toBeVisible()

    fireEvent.click(
      within(alert).getByRole("button", { name: "Leave without saving" })
    )
    flush()
    expect(closed).toHaveBeenCalledTimes(1)
    openWindow.mockRestore()
  })

  it("doesn't offer to leave without saving while a save is on its way", async () => {
    state.create.mockResolvedValueOnce(
      workflowLimit("saved_workflow_limit_reached")
    )
    renderEditor()
    editGoal("Waiting for room")
    fireEvent.click(
      screen.getAllByRole("button", { name: "Save draft and close" })[0]
    )
    flush()
    const leave = await screen.findByRole("button", {
      name: "Leave without saving",
    })
    await waitFor(() => expect(leave).toBeEnabled())

    let refuse = (_: ReturnType<typeof workflowLimit>) => {}
    state.create.mockReturnValueOnce(
      new Promise((resolve) => {
        refuse = resolve
      })
    )
    fireEvent.click(screen.getByRole("button", { name: "Retry saving draft" }))
    flush()
    await waitFor(() => expect(leave).toBeDisabled())
    refuse(workflowLimit("saved_workflow_limit_reached"))
    await waitFor(() => expect(leave).toBeEnabled())
  })

  it("saves the kept draft once the plan has room again", async () => {
    state.create.mockResolvedValueOnce(
      workflowLimit("saved_workflow_limit_reached")
    )
    renderEditor()
    editGoal("Waiting for room")
    fireEvent.click(
      screen.getAllByRole("button", { name: "Save draft and close" })[0]
    )
    flush()
    await screen.findByText("You've reached your saved workflow limit")
    // The button is far below the reason, so a refused exit goes to it.
    await waitFor(() => expect(screen.getByRole("alert")).toHaveFocus())
    fireEvent.click(screen.getByRole("button", { name: "Retry saving draft" }))
    flush()
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
    expect(state.create.mock.calls[1][1].steps[0].goal).toBe("Waiting for room")
  })

  it("keeps the ordinary retry message, without plans, for other failures", async () => {
    state.create.mockResolvedValue({ err: new Error("Offline") })
    renderEditor()
    editGoal("Offline edit")
    fireEvent.click(
      screen.getAllByRole("button", { name: "Save draft and close" })[0]
    )
    flush()
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Couldn't save your draft")
    expect(
      within(alert).queryByRole("button", { name: "See plans" })
    ).toBeNull()
  })

  it("offers the plans when creating hits the active workflow limit", async () => {
    state.promote.mockRejectedValue(
      workflowLimit("active_workflow_limit_reached").err
    )
    renderEditor()
    editGoal("One more schedule")
    fireEvent.submit(
      screen.getByRole("button", { name: "Create workflow" }).closest("form")!
    )
    flush()
    const failure = await screen.findByTestId("workflow-save-failure")
    expect(failure).toHaveTextContent(
      "You've reached your active workflow limit"
    )
    expect(
      within(failure).getByRole("button", { name: "See plans" })
    ).toBeVisible()
  })

  it("waits for one draft save and follows the most recent destination", async () => {
    const pending = deferred<{ ok: { id: string } }>()
    state.create.mockReturnValueOnce(pending.promise)
    home.requestSettings("workflows")
    render(() => (
      <Show
        when={
          home.mainSurface() === "settings" &&
          home.settingsSurfaceTab() === "workflows"
        }
        fallback={
          <p>
            Destination: {home.mainSurface()} {home.settingsSurfaceTab()}
          </p>
        }
      >
        <WorkflowEditor
          seedName="Research"
          seedSteps={[{ type: "agentic", goal: "Original goal" }]}
          onDone={() => home.requestSettings("models")}
        />
      </Show>
    ))
    editGoal("Last edit before destination navigation")
    home.requestFiles({ view: "projects" })
    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(1))
    expect(
      screen.getByDisplayValue("Last edit before destination navigation")
    ).toBeVisible()
    expect(home.mainSurface()).toBe("settings")
    home.requestSettings("models")
    pending.resolve({ ok: { id: "draft-1" } })
    await waitFor(() => expect(home.settingsSurfaceTab()).toBe("models"))
    expect(home.mainSurface()).toBe("settings")
    expect(state.create).toHaveBeenCalledTimes(1)
    expect(state.create.mock.calls[0][1].steps[0].goal).toBe(
      "Last edit before destination navigation"
    )
  })

  it("does not resume an old destination after an account changes", async () => {
    const pending = deferred<{ ok: { id: string } }>()
    state.create.mockReturnValueOnce(pending.promise)
    const closed = renderEditor()
    editGoal("Old account draft")
    fireEvent.click(
      screen.getAllByRole("button", { name: "Save draft and close" })[0]
    )
    flush()
    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(1))
    state.uid = "different-account"
    pending.resolve({ ok: { id: "draft-1" } })
    await pending.promise
    await new Promise((done) => setTimeout(done, 0))
    expect(closed).not.toHaveBeenCalled()
    expect(state.update).not.toHaveBeenCalled()
    expect(state.create.mock.calls[0][0]).toBe("workflow-user")
  })

  it("promotes the freshly flushed draft on explicit Create", async () => {
    const closed = renderEditor()
    editGoal("Final goal before create")
    fireEvent.submit(
      screen.getByRole("button", { name: "Create workflow" }).closest("form")!
    )
    flush()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.create).toHaveBeenCalledTimes(1)
    expect(state.promote).toHaveBeenCalledWith({
      id: "draft-1",
      spec: expect.objectContaining({
        status: "active",
        steps: [expect.objectContaining({ goal: "Final goal before create" })],
      }),
    })
  })

  it("says leaving saves the draft once there is something to save", async () => {
    const closed = renderEditor()
    expect(screen.getAllByRole("button", { name: "Cancel" })).toHaveLength(2)
    editGoal("Something worth keeping")
    flush()
    const leave = screen.getAllByRole("button", {
      name: "Save draft and close",
    })
    expect(leave).toHaveLength(2)
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull()
    fireEvent.click(leave[1])
    flush()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.create.mock.calls[0][1]).toMatchObject({ status: "draft" })
  })

  it("closes an unchanged new workflow without saving a draft", async () => {
    const closed = renderEditor()
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[1])
    flush()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.create).not.toHaveBeenCalled()
  })

  it("keeps existing active edits explicit and does not autosave them on Cancel", async () => {
    const closed = renderEditor({ recipeId: "active-recipe" })
    editGoal("Unsubmitted active edit")
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0])
    flush()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.confirm).toHaveBeenCalledTimes(1)
    expect(state.create).not.toHaveBeenCalled()
    expect(state.update).not.toHaveBeenCalled()
    expect(state.promote).not.toHaveBeenCalled()
  })

  it("keeps saving a draft opened again, and leaves without asking", async () => {
    const closed = renderEditor({ recipeId: "draft-9", draft: true })
    // It is kept already, and opening it writes nothing.
    await screen.findByText("Draft saved.")
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull()
    await new Promise((done) => setTimeout(done, 1_000))
    expect(state.update).not.toHaveBeenCalled()

    editGoal("Second sitting")
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1), {
      timeout: 3_000,
    })
    expect(state.update.mock.calls[0]).toEqual([
      "workflow-user",
      "draft-9",
      expect.objectContaining({
        status: "draft",
        steps: [expect.objectContaining({ goal: "Second sitting" })],
      }),
    ])

    // Taking the change back is a change to the draft too.
    fireEvent.input(screen.getByDisplayValue("Second sitting"), {
      target: { value: "Original goal" },
    })
    flush()
    fireEvent.click(
      screen.getAllByRole("button", { name: "Save draft and close" })[0]
    )
    flush()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.update).toHaveBeenCalledTimes(2)
    expect(state.update.mock.calls[1][2].steps[0].goal).toBe("Original goal")
    expect(state.confirm).not.toHaveBeenCalled()
    expect(state.create).not.toHaveBeenCalled()
  })

  it("says what a reopened draft can't keep before leaving it", async () => {
    state.confirm.mockResolvedValue(false)
    const closed = renderEditor({ recipeId: "draft-9", draft: true })
    editGoal("Second sitting")
    fireEvent.click(screen.getByRole("radio", { name: "On a schedule" }))
    flush()
    const leave = () =>
      fireEvent.click(
        screen.getAllByRole("button", { name: "Save draft and close" })[0]
      )
    leave()
    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1))
    expect(state.confirm.mock.calls[0][0]).toMatchObject({
      title: "Some changes won't be kept",
    })
    await waitFor(() => expect(hasPendingSurfaceLeaveTransaction()).toBe(false))
    expect(closed).not.toHaveBeenCalled()

    // Agreeing still saves the steps.
    state.confirm.mockResolvedValue(true)
    leave()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.update.mock.calls.at(-1)?.[2].steps[0].goal).toBe(
      "Second sitting"
    )
  })

  it("never turns a reopened draft back into a draft once it is created", async () => {
    state.promote.mockResolvedValue({ id: "draft-9" })
    state.createSchedule.mockRejectedValueOnce(new Error("down"))
    const closed = renderEditor({ recipeId: "draft-9", draft: true })
    editGoal("Ready to create")
    fireEvent.click(screen.getByRole("radio", { name: "On a schedule" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Create workflow" }))
    flush()
    // The waiting autosave lands before the create, and none after it.
    await screen.findByText(/its schedule wasn't saved/)
    expect(state.promote).toHaveBeenCalledWith({
      id: "draft-9",
      spec: expect.objectContaining({ status: "active" }),
    })
    const saves = state.update.mock.calls.length
    expect(state.update.mock.invocationCallOrder.at(-1)).toBeLessThan(
      state.promote.mock.invocationCallOrder[0]
    )
    fireEvent.input(screen.getByDisplayValue("Ready to create"), {
      target: { value: "Edited after creating" },
    })
    flush()
    await new Promise((done) => setTimeout(done, 1_000))
    expect(state.update).toHaveBeenCalledTimes(saves)

    // So leaving now would lose that edit and the schedule: it asks.
    state.confirm.mockResolvedValue(false)
    const elsewhere = vi.fn()
    runAfterSurfaceLeave(elsewhere)
    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1))
    expect(state.confirm.mock.calls[0][0]).toMatchObject({
      title: "Discard unsaved changes?",
    })
    await waitFor(() => expect(hasPendingSurfaceLeaveTransaction()).toBe(false))
    expect(elsewhere).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Save schedule" }))
    flush()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.promote.mock.calls.at(-1)?.[0]).toMatchObject({
      id: "draft-9",
      spec: { status: "active" },
    })
    expect(state.confirm).toHaveBeenCalledTimes(1)
    // It became a workflow once, and is counted once.
    expect(
      state.track.mock.calls.filter(
        ([, props]) => props.action === "workflow_created"
      )
    ).toHaveLength(1)
  })

  // The draft is open in another tab too, which created the workflow.
  const alreadyCreated = () =>
    new DittoHTTPError(409, "created", {
      payload: { code: "workflow_already_created" },
    })

  it("stops saving a draft that another tab created, and keeps the text", async () => {
    state.update.mockResolvedValue({ err: alreadyCreated() })
    const closed = renderEditor({ recipeId: "draft-9", draft: true })
    editGoal("Typed too late")
    const alert = await screen.findByRole("alert", {}, { timeout: 3_000 })
    expect(alert).toHaveTextContent("This workflow was already created")
    expect(alert).not.toHaveTextContent("Couldn't save your draft")
    expect(screen.queryByText("Draft saved.")).toBeNull()
    expect(screen.getByDisplayValue("Typed too late")).toBeVisible()

    // Nothing here is kept as a draft any more, so nothing says it is.
    fireEvent.input(screen.getByDisplayValue("Typed too late"), {
      target: { value: "Typed later still" },
    })
    flush()
    await new Promise((done) => setTimeout(done, 1_000))
    expect(state.update).toHaveBeenCalledTimes(1)
    expect(
      screen.queryByRole("button", { name: "Save draft and close" })
    ).toBeNull()
    expect(screen.queryByRole("button", { name: "Create workflow" })).toBeNull()

    // Opening the live workflow drops the text, so it asks.
    state.confirm.mockResolvedValue(false)
    fireEvent.click(screen.getByRole("button", { name: "Open workflow" }))
    flush()
    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1))
    expect(state.confirm.mock.calls[0][0]).toMatchObject({
      title: "Discard unsaved changes?",
    })
    await waitFor(() => expect(hasPendingSurfaceLeaveTransaction()).toBe(false))
    expect(closed).not.toHaveBeenCalled()
    expect(screen.getByDisplayValue("Typed later still")).toBeVisible()

    state.confirm.mockResolvedValue(true)
    fireEvent.click(screen.getByRole("button", { name: "Open workflow" }))
    flush()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.promote).not.toHaveBeenCalled()
  })

  it("doesn't create over a workflow whose draft another tab created", async () => {
    // The last edit is still waiting to be saved when Create is pressed.
    state.update.mockResolvedValue({ err: alreadyCreated() })
    renderEditor({ recipeId: "draft-9", draft: true })
    editGoal("Typed too late")
    fireEvent.click(screen.getByRole("button", { name: "Create workflow" }))
    flush()
    await screen.findByTestId("workflow-created-elsewhere")
    expect(state.promote).not.toHaveBeenCalled()
    expect(state.createSchedule).not.toHaveBeenCalled()
    cleanup()

    // Nothing was changed here, so only Create itself can find out.
    state.promote.mockRejectedValue(alreadyCreated())
    const closed = renderEditor({ recipeId: "draft-9", draft: true })
    fireEvent.click(screen.getByRole("button", { name: "Create workflow" }))
    flush()
    const notice = await screen.findByTestId("workflow-created-elsewhere")
    await waitFor(() => expect(notice).toHaveFocus())
    expect(state.promote).toHaveBeenCalledWith({
      id: "draft-9",
      spec: expect.objectContaining({ status: "active", onlyIfDraft: true }),
    })
    expect(screen.queryByTestId("workflow-save-failure")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Open workflow" }))
    flush()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.confirm).not.toHaveBeenCalled()
  })

  it("finishes a Create whose answer never came back", async () => {
    state.promote.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    const closed = renderEditor({ recipeId: "draft-9", draft: true })
    fireEvent.click(screen.getByRole("button", { name: "Create workflow" }))
    flush()
    await screen.findByTestId("workflow-save-failure")
    fireEvent.click(screen.getByRole("button", { name: "Create workflow" }))
    flush()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    // It may be live already, from the press that got no answer.
    expect(state.promote.mock.calls[0][0].spec.onlyIfDraft).toBe(true)
    expect(state.promote.mock.calls[1][0].spec.onlyIfDraft).toBeUndefined()
  })

  it("stays on an edited workflow until the person agrees to discard", async () => {
    state.confirm.mockResolvedValue(false)
    const closed = renderEditor({ recipeId: "active-recipe" })
    editGoal("Not saved yet")
    const elsewhere = vi.fn()
    runAfterSurfaceLeave(elsewhere)
    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1))
    expect(state.confirm.mock.calls[0][0]).toMatchObject({
      title: "Discard unsaved changes?",
      confirmLabel: "Discard changes",
      cancelLabel: "Keep editing",
    })
    await waitFor(() => expect(hasPendingSurfaceLeaveTransaction()).toBe(false))
    expect(elsewhere).not.toHaveBeenCalled()
    expect(closed).not.toHaveBeenCalled()
    expect(screen.getByDisplayValue("Not saved yet")).toBeInTheDocument()

    state.confirm.mockResolvedValue(true)
    runAfterSurfaceLeave(elsewhere)
    await waitFor(() => expect(elsewhere).toHaveBeenCalledTimes(1))
  })

  it("leaves a workflow with nothing to lose without asking", () => {
    const closed = renderEditor({ recipeId: "active-recipe" })
    editGoal("Changed my mind")
    fireEvent.input(screen.getByDisplayValue("Changed my mind"), {
      target: { value: "Original goal" },
    })
    flush()
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0])
    flush()
    expect(closed).toHaveBeenCalledTimes(1)
    expect(state.confirm).not.toHaveBeenCalled()
  })

  it("asks about graph changes, not about opening the graph", async () => {
    state.confirm.mockResolvedValue(false)
    let goal = "Original goal"
    let model = "a-manual-model"
    setShowTechnicalDetails(true)
    flush()
    renderEditor({ recipeId: "active-recipe" })
    fireEvent.click(
      screen.getByRole("button", { name: /Open the graph editor/ })
    )
    flush()
    state.graphReady!({
      spec: () => ({ name: "", steps: [{ key: "graph-key", goal, model }] }),
      content: () => ({ name: "", steps: [{ key: "graph-key", goal }] }),
      validationError: () => null,
      hasContent: () => true,
      load: vi.fn(),
    })
    flush()
    expect(hasBlockingSurfaceLeaveGuard()).toBe(false)
    // Plan limits load later and take the model out; nobody edited anything.
    model = ""
    expect(hasBlockingSurfaceLeaveGuard()).toBe(false)
    goal = "Changed in the graph"
    expect(hasBlockingSurfaceLeaveGuard()).toBe(true)
    // Its work goes into the simple list, so it still counts there.
    fireEvent.click(screen.getByRole("button", { name: /Back to simple/ }))
    flush()
    expect(hasBlockingSurfaceLeaveGuard()).toBe(true)
  })

  // The graph editor with `spec` in it, as if the person had built it there.
  const holdInGraph = (spec: () => Partial<RecipeWriteSpec>) => {
    const content = () => ({ name: "", steps: [], edges: [], ...spec() })
    state.graphReady!({
      spec: content,
      content,
      validationError: () => null,
      hasContent: () => true,
      load: vi.fn(),
    })
    flush()
  }
  const press = (name: RegExp) => {
    fireEvent.click(screen.getByRole("button", { name }))
    flush()
  }
  const graphStep = (key: string, goal: string) => ({
    key,
    name: key,
    kind: "agentic" as const,
    goal,
  })
  const openGraphWith = (changed: Partial<RecipeWriteSpec>) => {
    press(/Open the graph editor/)
    let spec: Partial<RecipeWriteSpec> = {
      steps: [graphStep("a", "Original goal")],
    }
    holdInGraph(() => spec)
    spec = changed
  }

  it("brings the graph's steps into the simple list, and the list's into the graph", async () => {
    setShowTechnicalDetails(true)
    flush()
    renderEditor()
    openGraphWith({
      steps: [graphStep("a", "Original goal"), graphStep("b", "Say done")],
      edges: [{ from: "a", to: "b", kind: "seq" }],
    })
    press(/Back to simple/)
    expect(screen.getByLabelText("Goal for step 2")).toHaveValue("Say done")
    expect(state.confirm).not.toHaveBeenCalled()

    fireEvent.input(screen.getByLabelText("Goal for step 1"), {
      target: { value: "Changed in the list" },
    })
    flush()
    press(/Open the graph editor/)
    expect(state.graphSpec?.steps.map((s) => s.goal)).toEqual([
      "Changed in the list",
      "Say done",
    ])
  })

  it("asks before a loop is lost, and keeps the steps either way", async () => {
    setShowTechnicalDetails(true)
    flush()
    renderEditor()
    openGraphWith({
      steps: [graphStep("a", "Original goal"), graphStep("b", "Say done")],
      edges: [
        { from: "a", to: "b", kind: "seq" },
        { from: "b", to: "a", kind: "loop_back", maxIterations: 3 },
      ],
    })
    state.confirm.mockResolvedValueOnce(false)
    press(/Back to simple/)
    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1))
    expect(state.confirm.mock.calls[0][0]).toMatchObject({
      title: "Go back to simple steps?",
      cancelLabel: "Stay in the graph editor",
    })
    await new Promise((done) => setTimeout(done, 0))
    flush()
    expect(screen.getByRole("button", { name: /Back to simple/ })).toBeVisible()

    press(/Back to simple/)
    await waitFor(() =>
      expect(screen.getByLabelText("Goal for step 2")).toHaveValue("Say done")
    )
    expect(screen.queryByRole("button", { name: /Back to simple/ })).toBeNull()
  })

  it("names the steps only the graph can hold", async () => {
    state.confirm.mockResolvedValue(false)
    setShowTechnicalDetails(true)
    flush()
    renderEditor()
    openGraphWith({
      steps: [
        graphStep("a", "Original goal"),
        { key: "r", name: "Which way", kind: "router" },
      ],
      edges: [{ from: "a", to: "r", kind: "seq" }],
    })
    press(/Back to simple/)
    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1))
    expect(state.confirm.mock.calls[0][0].content).toContain("Which way")
  })

  it("shows a saved graph workflow as a list without calling that an edit", () => {
    const steps = [graphStep("a", "First"), graphStep("b", "Second")]
    const edges = [{ from: "a", to: "b", kind: "seq" as const }]
    const seed = { name: "Saved", description: "What it is", steps, edges }
    render(() => (
      <WorkflowEditor
        existing={{ recipeId: "active-recipe" }}
        seedName="Saved"
        seedAdvancedSpec={seed}
        onDone={() => {}}
      />
    ))
    flush()
    holdInGraph(() => seed)
    press(/Back to simple/)
    expect(screen.getByLabelText("Goal for step 1")).toHaveValue("First")
    expect(screen.getByLabelText("Goal for step 2")).toHaveValue("Second")
    expect(hasBlockingSurfaceLeaveGuard()).toBe(false)
    fireEvent.input(screen.getByLabelText("Goal for step 2"), {
      target: { value: "Second, changed" },
    })
    flush()
    expect(hasBlockingSurfaceLeaveGuard()).toBe(true)
  })

  it("has the browser ask before an edited workflow's tab closes", () => {
    renderEditor({ recipeId: "active-recipe" })
    const closeTab = () => {
      const event = new Event("beforeunload", { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(closeTab()).toBe(false)
    editGoal("Not saved yet")
    expect(closeTab()).toBe(true)
  })
})

const draftReply = (over: Record<string, unknown>) => ({
  ok: {
    outline: [],
    name: "",
    description: "",
    steps: [],
    edges: [],
    inputSchema: [],
    issues: [],
    unmet: [],
    question: "",
    ok: true,
    ...over,
  },
})

function renderBlankEditor() {
  render(() => <WorkflowEditor onDone={() => {}} />)
}

function describeIt(label: string, button: string, value: string) {
  fireEvent.input(screen.getByLabelText(label), { target: { value } })
  flush()
  fireEvent.click(screen.getByRole("button", { name: button }))
  flush()
}

describe("describing a workflow", () => {
  it("shows Ditto's question and sends the answer with the original request", async () => {
    state.synthesize
      .mockResolvedValueOnce(
        draftReply({ question: "What should I keep track of for you?" })
      )
      .mockResolvedValueOnce(
        draftReply({
          name: "Open tasks",
          steps: [
            { key: "tasks", kind: "agentic", goal: "List my open tasks" },
          ],
        })
      )
    renderBlankEditor()
    describeIt("Describe it, and Ditto drafts it", "Draft it", "Do the usual")
    expect(await screen.findByTestId("workflow-question")).toHaveTextContent(
      "What should I keep track of for you?"
    )
    describeIt("Your answer", "Answer", "My open tasks")
    expect(await screen.findByDisplayValue("List my open tasks")).toBeVisible()
    expect(state.synthesize.mock.calls[1][1]).toBe("Do the usual")
    expect(state.synthesize.mock.calls[1][2]).toMatchObject({
      clarifications: [
        {
          question: "What should I keep track of for you?",
          answer: "My open tasks",
        },
      ],
    })
    expect(screen.queryByTestId("workflow-question")).toBeNull()
  })

  it("says how many credits a draft used, and only for that draft", async () => {
    state.synthesize
      .mockResolvedValueOnce(
        draftReply({
          chargedCredits: 153_400_000,
          steps: [{ key: "a", kind: "agentic", goal: "Say hello" }],
        })
      )
      .mockResolvedValueOnce(
        draftReply({
          steps: [{ key: "a", kind: "agentic", goal: "Say goodbye" }],
        })
      )
    renderBlankEditor()
    expect(screen.getByTestId("workflow-draft-cost")).toHaveTextContent(
      "Drafting can use credits."
    )
    describeIt("Describe it, and Ditto drafts it", "Draft it", "Say hello")
    expect(await screen.findByDisplayValue("Say hello")).toBeVisible()
    expect(
      await screen.findByText("Ditto used 153.4M credits to draft this.")
    ).toBeVisible()
    describeIt(
      "Describe a change, and Ditto makes it",
      "Change it",
      "Say goodbye"
    )
    expect(await screen.findByDisplayValue("Say goodbye")).toBeVisible()
    expect(await screen.findByText("Drafting can use credits.")).toBeVisible()
  })

  it("warns before drafting when one draft can take the balance below zero", () => {
    state.draftCredits = 119_400_000
    renderBlankEditor()
    expect(screen.getByTestId("workflow-draft-low")).toHaveTextContent(
      "You have 119.4M credits left. A draft can cost more than that and take your balance below zero."
    )
    expect(screen.getByRole("button", { name: "Draft it" })).toBeVisible()
  })

  it("says so before drafting when there are no credits left", () => {
    state.draftCredits = -34_600_000
    renderBlankEditor()
    const note = screen.getByTestId("workflow-draft-low")
    expect(note).toHaveTextContent("You're out of credits")
    expect(note).not.toHaveTextContent("-34.6M")
  })

  it("says nothing about the balance when it covers a draft or isn't known", () => {
    state.draftCredits = 300_000_000
    renderBlankEditor()
    expect(screen.queryByTestId("workflow-draft-low")).toBeNull()
    cleanup()
    state.draftCredits = undefined
    renderBlankEditor()
    expect(screen.queryByTestId("workflow-draft-low")).toBeNull()
  })

  it("offers credits, not rewording, when a draft is refused for lack of them", async () => {
    const addCredits = vi.fn()
    const unregister = setErrorActionHandlers({ add_credits: addCredits })
    state.synthesize.mockResolvedValueOnce({
      err: new DittoHTTPError(402, "You're out of credits.", {
        payload: { code: "wallet_funds_exhausted", action: "add_credits" },
      }),
    })
    renderBlankEditor()
    describeIt("Describe it, and Ditto drafts it", "Draft it", "Say hello")
    expect(
      await screen.findByText(
        "You're out of credits. Add credits, then try drafting again."
      )
    ).toBeVisible()
    expect(screen.queryByText(/try rephrasing/)).toBeNull()
    // The request stays in the box for after they have added some.
    expect(screen.getByDisplayValue("Say hello")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Add credits" }))
    expect(addCredits).toHaveBeenCalledOnce()
    unregister()
  })

  it("saves no draft for a name only the plan filled in when the draft is refused", async () => {
    const steps = deferred<{ err: Error }>()
    state.brief.mockResolvedValueOnce(
      planReply({ name: "Lighthouse haiku", task: "Write a haiku." })
    )
    state.synthesize.mockReturnValueOnce(steps.promise)
    renderBlankEditor()
    describeIt("Describe it, and Ditto drafts it", "Draft it", "A haiku")
    await waitFor(() => expect(state.synthesize).toHaveBeenCalledOnce())
    expect(screen.getByDisplayValue("Lighthouse haiku")).toBeInTheDocument()
    // Longer than autosave waits.
    await new Promise((done) => setTimeout(done, 1000))
    steps.resolve({
      err: new DittoHTTPError(402, "You're out of credits.", {
        payload: { code: "wallet_funds_exhausted", action: "add_credits" },
      }),
    })
    await screen.findByText(/You're out of credits/)
    expect(screen.queryByDisplayValue("Lighthouse haiku")).toBeNull()
    await new Promise((done) => setTimeout(done, 1000))
    expect(state.create).not.toHaveBeenCalled()
    expect(screen.queryByText("Draft saved.")).toBeNull()

    // A name the person types is still saved.
    fireEvent.input(screen.getByLabelText("Name"), {
      target: { value: "My haiku" },
    })
    flush()
    await waitFor(() => expect(state.create).toHaveBeenCalledOnce(), {
      timeout: 2000,
    })
    expect(state.create.mock.calls[0][1]).toMatchObject({ name: "My haiku" })
  })

  it("says what is missing instead of drafting, and keeps the request to reword", async () => {
    state.synthesize.mockResolvedValueOnce(
      draftReply({
        unmet: [
          {
            need: "read your email",
            kind: "connect_app",
            app: "Gmail",
            instead: "",
          },
        ],
      })
    )
    renderBlankEditor()
    describeIt(
      "Describe it, and Ditto drafts it",
      "Draft it",
      "Check my email each morning"
    )
    const notice = await screen.findByTestId("workflow-unmet")
    expect(notice).toHaveTextContent("Ditto can't build this yet")
    expect(notice).toHaveTextContent("To read your email, connect Gmail first.")
    expect(
      screen.getByRole("button", { name: "Open Connectors" })
    ).toBeVisible()
    expect(
      screen.getByDisplayValue("Check my email each morning")
    ).toBeVisible()
  })

  it("says so when Ditto could not finish the draft", async () => {
    state.synthesize.mockResolvedValueOnce(
      draftReply({
        ok: false,
        steps: [{ key: "a", kind: "agentic", goal: "Half a plan" }],
      })
    )
    renderBlankEditor()
    describeIt("Describe it, and Ditto drafts it", "Draft it", "Something hard")
    expect(await screen.findByTestId("workflow-unfinished")).toBeVisible()
  })

  it("drops what the last request was missing when the next one fails", async () => {
    state.synthesize
      .mockResolvedValueOnce(
        draftReply({
          unmet: [
            {
              need: "read your email",
              kind: "connect_app",
              app: "Gmail",
              instead: "",
            },
          ],
        })
      )
      .mockResolvedValueOnce({ err: new Error("boom") })
    renderBlankEditor()
    describeIt(
      "Describe it, and Ditto drafts it",
      "Draft it",
      "Check my email each morning"
    )
    expect(await screen.findByTestId("workflow-unmet")).toBeVisible()
    describeIt(
      "Describe it, and Ditto drafts it",
      "Draft it",
      "Recap my notes each morning"
    )
    expect(
      await screen.findByText("Couldn't draft a workflow — try rephrasing.")
    ).toBeVisible()
    expect(screen.queryByTestId("workflow-unmet")).toBeNull()
  })

  it("sends the workflow in the editor when a change is described", async () => {
    state.synthesize.mockResolvedValueOnce(
      draftReply({
        steps: [
          { key: "step1", kind: "agentic", goal: "Original goal" },
          { key: "new", kind: "agentic", goal: "Then post it to Slack" },
        ],
      })
    )
    renderEditor({ recipeId: "recipe-1" })
    describeIt(
      "Describe a change, and Ditto makes it",
      "Change it",
      "Also post it to Slack"
    )
    expect(
      await screen.findByDisplayValue("Then post it to Slack")
    ).toBeVisible()
    expect(state.synthesize.mock.calls[0][2]).toMatchObject({
      current: { steps: [{ goal: "Original goal", key: "step1" }] },
    })
  })

  it("preserves a kept step's execution limits after a described change", async () => {
    const limits = {
      timeoutSeconds: 600,
      maxToolCalls: 12,
      maxTurns: 9,
      budgetMillicents: 5000,
    }
    state.synthesize.mockResolvedValueOnce(
      draftReply({
        steps: [{ key: "step1", kind: "agentic", goal: "A shorter recap" }],
      })
    )
    const closed = vi.fn()
    render(() => (
      <WorkflowEditor
        existing={{ recipeId: "r-1" }}
        seedName="Research"
        seedSteps={[
          {
            type: "agentic",
            goal: "Original goal",
            backendId: "step-1",
            outputKey: "step1",
            limits,
          },
        ]}
        onDone={closed}
      />
    ))
    describeIt(
      "Describe a change, and Ditto makes it",
      "Change it",
      "Make the recap shorter"
    )
    expect(await screen.findByDisplayValue("A shorter recap")).toBeVisible()
    fireEvent.submit(
      screen.getByRole("button", { name: "Save workflow" }).closest("form")!
    )
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.promote.mock.calls[0][0].spec.steps[0]).toMatchObject({
      id: "step-1",
      ...limits,
    })
  })
})

const planReply = (over: Record<string, unknown>) => ({
  ok: {
    outcome: "build",
    name: "",
    task: "",
    gatherName: "",
    reasonName: "",
    deliverName: "",
    delivery: "",
    window: "",
    cron: "",
    unmet: [],
    question: "",
    ...over,
  },
})

describe("a description typed before backing out", () => {
  it("is put back in the box and reported as it changes", () => {
    const onDescription = vi.fn()
    render(() => (
      <WorkflowEditor
        seedPrompt="Email me on Mondays"
        onDescription={onDescription}
        onDone={() => {}}
      />
    ))
    flush()
    const box = screen.getByLabelText<HTMLTextAreaElement>(
      "Describe it, and Ditto drafts it"
    )
    expect(box.value).toBe("Email me on Mondays")
    expect(onDescription).toHaveBeenLastCalledWith("Email me on Mondays")

    fireEvent.input(box, { target: { value: "Email me on Fridays" } })
    flush()
    expect(onDescription).toHaveBeenLastCalledWith("Email me on Fridays")
  })
})

describe("the plan comes first", () => {
  it("shows the plan and fills in the schedule while the steps are written", async () => {
    const steps = deferred<unknown>()
    state.brief.mockResolvedValueOnce(
      planReply({
        name: "Morning calendar",
        task: "What's on your calendar today.",
        gatherName: "Check your calendar",
        reasonName: "Write today's agenda",
        deliverName: "Send it to you",
        cron: "0 8 * * *",
      })
    )
    state.synthesize.mockReturnValueOnce(steps.promise)
    renderBlankEditor()
    describeIt(
      "Describe it, and Ditto drafts it",
      "Draft it",
      "Every morning, tell me what's on my calendar"
    )
    const plan = await screen.findByTestId("workflow-plan")
    expect(plan).toHaveTextContent("The plan")
    expect(plan).toHaveTextContent("Check your calendar")
    expect(screen.getByDisplayValue("Morning calendar")).toBeVisible()
    expect(screen.getByLabelText("On a schedule")).toBeChecked()
    steps.resolve(
      draftReply({
        steps: [{ key: "a", kind: "agentic", goal: "Write today's agenda" }],
      })
    )
    expect(
      await screen.findByDisplayValue("Write today's agenda")
    ).toBeVisible()
    expect(screen.getByTestId("workflow-plan")).toHaveTextContent(
      "Here's what it does"
    )
  })

  it("takes the plan away when the steps could not be written", async () => {
    const steps = deferred<unknown>()
    state.brief.mockResolvedValueOnce(
      planReply({
        name: "Morning calendar",
        task: "What's on your calendar today.",
        cron: "0 8 * * *",
      })
    )
    state.synthesize.mockReturnValueOnce(steps.promise)
    renderBlankEditor()
    describeIt(
      "Describe it, and Ditto drafts it",
      "Draft it",
      "Tell me what's on my calendar"
    )
    expect(await screen.findByTestId("workflow-plan")).toBeVisible()
    expect(screen.getByDisplayValue("Morning calendar")).toBeVisible()
    expect(screen.getByLabelText("On a schedule")).toBeChecked()
    steps.resolve({ err: new Error("boom") })
    expect(
      await screen.findByText("Couldn't draft a workflow — try rephrasing.")
    ).toBeVisible()
    expect(screen.queryByTestId("workflow-plan")).toBeNull()
    // The name and schedule the plan filled in go with it.
    expect(screen.queryByDisplayValue("Morning calendar")).toBeNull()
    expect(screen.getByLabelText("On a schedule")).not.toBeChecked()
  })

  it("takes the plan away when writing the steps ends in a question", async () => {
    const steps = deferred<unknown>()
    state.brief.mockResolvedValueOnce(
      planReply({ task: "Keep track of things for you." })
    )
    state.synthesize.mockReturnValueOnce(steps.promise)
    renderBlankEditor()
    describeIt("Describe it, and Ditto drafts it", "Draft it", "Do the usual")
    expect(await screen.findByTestId("workflow-plan")).toBeVisible()
    steps.resolve(draftReply({ question: "What should I keep track of?" }))
    expect(await screen.findByTestId("workflow-question")).toBeVisible()
    expect(screen.queryByTestId("workflow-plan")).toBeNull()
  })

  it("leaves the schedule alone when the plan's schedule is not a real one", async () => {
    state.brief.mockResolvedValueOnce(
      planReply({ task: "Recap the day.", cron: "every morning" })
    )
    state.synthesize.mockResolvedValueOnce(
      draftReply({
        ok: true,
        steps: [{ key: "a", kind: "agentic", goal: "Recap the day" }],
      })
    )
    renderBlankEditor()
    describeIt(
      "Describe it, and Ditto drafts it",
      "Draft it",
      "Every morning, recap my day"
    )
    expect(await screen.findByDisplayValue("Recap the day")).toBeVisible()
    expect(screen.getByLabelText("On a schedule")).not.toBeChecked()
  })

  it("shows the outline and folds the steps away behind More options", async () => {
    state.brief.mockResolvedValueOnce(planReply({ task: "Recap the day." }))
    state.synthesize.mockResolvedValueOnce(
      draftReply({
        ok: true,
        steps: [{ key: "a", kind: "agentic", goal: "Recap the day" }],
        outline: [
          {
            id: "a",
            kind: "think",
            parts: [{ text: "Write the recap", slot: "instruction" }],
            detail: "",
            step: "a",
            children: [],
          },
        ],
      })
    )
    renderBlankEditor()
    describeIt(
      "Describe it, and Ditto drafts it",
      "Draft it",
      "Every morning, recap my day"
    )
    expect(await screen.findByText("Write the recap")).toBeVisible()
    const toggle = screen.getByRole("button", { name: "More options" })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    const body = document.getElementById("wf-steps-body")
    expect(body).toHaveClass("hidden")
    // Folded, not gone: the step Ditto wrote is still in the editor.
    expect(screen.getByDisplayValue("Recap the day")).toBeInTheDocument()
    fireEvent.click(toggle)
    flush()
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(body).not.toHaveClass("hidden")
  })

  it("saves an assembled draft with the plan it was assembled from", async () => {
    const plan = {
      outcome: "build",
      pattern: "gather_reason_deliver",
      reason: "Recap the day.",
      outline: [],
    }
    state.brief.mockResolvedValueOnce(planReply({ task: "Recap the day." }))
    state.synthesize.mockResolvedValueOnce(
      draftReply({
        ok: true,
        assembled: true,
        brief: plan,
        outline: [],
        steps: [{ key: "a", kind: "agentic", goal: "Recap the day" }],
      })
    )
    renderBlankEditor()
    describeIt(
      "Describe it, and Ditto drafts it",
      "Draft it",
      "Every morning, recap my day"
    )
    expect(await screen.findByDisplayValue("Recap the day")).toBeVisible()
    // The draft autosaves; the plan travels with it, with the schedule
    // chosen in the editor ("" for "Only when I start it") so reopening the
    // draft restores that choice.
    await waitFor(() => expect(state.create).toHaveBeenCalled())
    expect(state.create.mock.calls.at(-1)?.[1].plan).toEqual({
      ...plan,
      cron: "",
    })
  })

  it("sends no plan for steps Ditto wrote without one", async () => {
    state.brief.mockResolvedValueOnce(planReply({ task: "Recap the day." }))
    state.synthesize.mockResolvedValueOnce(
      draftReply({
        ok: true,
        outline: [],
        steps: [{ key: "a", kind: "agentic", goal: "Recap the day" }],
      })
    )
    renderBlankEditor()
    describeIt(
      "Describe it, and Ditto drafts it",
      "Draft it",
      "Every morning, recap my day"
    )
    expect(await screen.findByDisplayValue("Recap the day")).toBeVisible()
    await waitFor(() => expect(state.create).toHaveBeenCalled())
    expect(state.create.mock.calls.at(-1)?.[1].plan).toBeUndefined()
  })

  it("changes a planned workflow from its outline, through its plan", async () => {
    const plan = {
      outcome: "build",
      reason: "Recap the day.",
      outline: [
        {
          id: "get1",
          kind: "get" as const,
          parts: [
            { text: "Get ", slot: "" },
            { text: "events", slot: "what" },
          ],
          detail: "",
          step: "gather",
          children: [],
        },
        {
          id: "reason",
          kind: "think" as const,
          parts: [{ text: "Write the recap", slot: "instruction" }],
          detail: "Recap the day.",
          step: "reason",
          children: [],
        },
      ],
    }
    const rebuilt = (goal: string) =>
      draftReply({
        ok: true,
        assembled: true,
        brief: { ...plan, reason: goal },
        outline: plan.outline,
        steps: [{ key: "reason", kind: "agentic", goal }],
      })
    render(() => (
      <WorkflowEditor
        existing={{ recipeId: "r1" }}
        seedName="Morning recap"
        seedSteps={[{ type: "agentic", goal: "Recap the day." }]}
        seedPlan={plan}
        onDone={() => {}}
      />
    ))
    // Words: sent as typed to the model-free endpoint, with the plan.
    state.replan.mockResolvedValueOnce(rebuilt("Recap only meetings."))
    fireEvent.click(
      screen.getByRole("button", { name: "Change Write the recap" })
    )
    flush()
    fireEvent.input(
      within(screen.getByTestId("workflow-outline-edit")).getByRole("textbox"),
      { target: { value: "Recap only meetings." } }
    )
    flush()
    fireEvent.click(
      within(screen.getByTestId("workflow-outline-edit")).getByRole("button", {
        name: "Change it",
      })
    )
    flush()
    await waitFor(() => expect(state.replan).toHaveBeenCalledTimes(1))
    expect(state.replan.mock.calls[0][1]).toEqual(plan)
    expect(state.replan.mock.calls[0][2]).toEqual({
      reason: "Recap only meetings.",
    })
    expect(
      await screen.findByDisplayValue("Recap only meetings.")
    ).toBeInTheDocument()
    // Said where the change was made, and that a saved workflow needs saving.
    expect(screen.getByTestId("workflow-outline-changed")).toBeInTheDocument()
    expect(screen.getByTestId("workflow-unsaved")).toBeInTheDocument()

    // A choice: described, and sent with the plan and the sentence it was on.
    state.synthesize.mockResolvedValueOnce(rebuilt("Recap only meetings."))
    fireEvent.click(screen.getByRole("button", { name: "Change events" }))
    flush()
    fireEvent.input(
      within(screen.getByTestId("workflow-outline-edit")).getByRole("textbox"),
      { target: { value: "tomorrow's events too" } }
    )
    flush()
    fireEvent.click(
      within(screen.getByTestId("workflow-outline-edit")).getByRole("button", {
        name: "Change it",
      })
    )
    flush()
    await waitFor(() => expect(state.synthesize).toHaveBeenCalledTimes(1))
    const [, change, opts] = state.synthesize.mock.calls[0]
    expect(change).toBe("tomorrow's events too")
    expect(opts.about).toBe('Get events (the part "events")')
    expect(opts.plan).toMatchObject({ reason: "Recap only meetings." })
    expect(opts.current).toBeTruthy()
  })

  const recapPlan = () => ({
    outcome: "build",
    reason: "Recap the day.",
    outline: [
      {
        id: "reason",
        kind: "think" as const,
        parts: [{ text: "Write the recap", slot: "instruction" }],
        detail: "Recap the day.",
        step: "reason",
        children: [],
      },
    ],
  })
  const renderRecap = () =>
    render(() => (
      <WorkflowEditor
        existing={{ recipeId: "r1" }}
        seedName="Morning recap"
        seedSteps={[{ type: "agentic", goal: "Recap the day." }]}
        seedPlan={recapPlan()}
        onDone={() => {}}
      />
    ))

  it("offers ready-made workflows only while a new workflow is blank", () => {
    const starters = () => <p>Ready-made workflows</p>
    render(() => <WorkflowEditor starters={starters} onDone={() => {}} />)
    expect(screen.getByText("Ready-made workflows")).toBeInTheDocument()
    cleanup()
    // One picked from them (or any workflow being edited) is past that.
    render(() => (
      <WorkflowEditor
        starters={starters}
        seedName="Morning recap"
        seedSteps={[{ type: "agentic", goal: "Recap the day." }]}
        seedPlan={recapPlan()}
        onDone={() => {}}
      />
    ))
    expect(screen.queryByText("Ready-made workflows")).toBeNull()
    expect(screen.getByTestId("workflow-outline-hint")).toBeInTheDocument()
  })

  it("says so on a step that only runs when there is something to act on", () => {
    render(() => (
      <WorkflowEditor
        seedName="Price watch"
        seedSteps={[
          { type: "agentic", goal: "Check the price." },
          {
            type: "script",
            script: 'return "done"',
            condition: {
              key: "result.alert",
              op: "truthy",
              value: "",
              otherwise: "skip",
            },
          },
        ]}
        onDone={() => {}}
      />
    ))
    const notes = document.querySelectorAll("[data-step-condition]")
    expect(notes).toHaveLength(1)
    expect(notes[0].closest("[data-step-card]")).toHaveAttribute(
      "data-step-card",
      "2"
    )
  })

  it("stops changing through the plan once a step is changed by hand", async () => {
    renderRecap()
    expect(screen.getByTestId("workflow-outline-hint")).toBeInTheDocument()
    fireEvent.input(screen.getByLabelText("Goal for step 1"), {
      target: { value: "Recap the day, meetings only." },
    })
    flush()
    // The plan would put the old step back: its parts are only read now.
    expect(
      screen.queryByRole("button", { name: "Change Write the recap" })
    ).toBeNull()
    expect(screen.queryByTestId("workflow-outline-hint")).toBeNull()
    expect(
      screen.getByTestId("workflow-outline-hand-edited")
    ).toBeInTheDocument()
    // A described change is made to the steps as they are, with no plan.
    state.synthesize.mockResolvedValueOnce(
      draftReply({ steps: [{ kind: "agentic", goal: "Recap, shorter." }] })
    )
    describeIt(
      "Describe a change, and Ditto makes it",
      "Change it",
      "make it shorter"
    )
    await waitFor(() => expect(state.synthesize).toHaveBeenCalledTimes(1))
    const [, , opts] = state.synthesize.mock.calls[0]
    expect(opts.plan).toBeUndefined()
    expect(JSON.stringify(opts.current)).toContain("meetings only")
    expect(state.replan).not.toHaveBeenCalled()
  })

  const typeOnOutline = (text: string) => {
    fireEvent.click(
      screen.getByRole("button", { name: "Change Write the recap" })
    )
    flush()
    const box = within(screen.getByTestId("workflow-outline-edit")).getByRole(
      "textbox"
    )
    fireEvent.input(box, { target: { value: text } })
    flush()
    return box
  }
  const pressSave = (name: string) => {
    fireEvent.submit(screen.getByRole("button", { name }).closest("form")!)
    flush()
  }

  it("asks before creating without words typed on the outline", async () => {
    const closed = vi.fn()
    render(() => (
      <WorkflowEditor
        seedName="Morning recap"
        seedSteps={[{ type: "agentic", goal: "Recap the day." }]}
        seedPlan={recapPlan()}
        onDone={closed}
      />
    ))
    const box = typeOnOutline("Recap the day. Only meetings.")
    state.confirm.mockResolvedValue(false)
    pressSave("Create workflow")
    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1))
    expect(state.confirm.mock.calls[0][0]).toMatchObject({
      title: "Leave out what you typed?",
      confirmLabel: "Create without it",
      cancelLabel: "Keep editing",
    })
    // The dialog gives focus back to where it was: the typed words.
    expect(box).toHaveFocus()
    await new Promise((done) => setTimeout(done, 0))
    expect(closed).not.toHaveBeenCalled()
    expect(state.promote).not.toHaveBeenCalled()
    expect(box).toHaveValue("Recap the day. Only meetings.")

    state.confirm.mockResolvedValue(true)
    pressSave("Create workflow")
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.confirm).toHaveBeenCalledTimes(2)
  })

  it("doesn't ask about a box that was opened and not changed", async () => {
    renderRecap()
    typeOnOutline("Recap the day.")
    pressSave("Save workflow")
    await waitFor(() => expect(state.promote).toHaveBeenCalledTimes(1))
    expect(state.confirm).not.toHaveBeenCalled()
  })

  it("asks before saving without a change described in the box", async () => {
    renderRecap()
    const box = screen.getByLabelText("Describe a change, and Ditto makes it")
    fireEvent.input(box, { target: { value: "only vegan meals" } })
    flush()
    state.confirm.mockResolvedValue(false)
    pressSave("Save workflow")
    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1))
    expect(state.confirm.mock.calls[0][0]).toMatchObject({
      confirmLabel: "Save without it",
    })
    expect(box).toHaveFocus()
    expect(state.promote).not.toHaveBeenCalled()
  })

  it("asks about everything typed at once, and again when more is added", async () => {
    state.promote.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    renderRecap()
    const outlineBox = typeOnOutline("Recap only meetings.")
    const box = screen.getByLabelText("Describe a change, and Ditto makes it")
    fireEvent.input(box, { target: { value: "make it shorter" } })
    flush()
    state.confirm.mockResolvedValue(true)
    pressSave("Save workflow")
    await screen.findByTestId("workflow-save-failure")
    expect(state.confirm).toHaveBeenCalledTimes(1)
    expect(outlineBox).toHaveValue("Recap only meetings.")

    // More words since the answer: it is about those too now.
    fireEvent.input(box, { target: { value: "make it shorter, and email it" } })
    flush()
    state.confirm.mockResolvedValue(false)
    pressSave("Save workflow")
    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(2))
    expect(state.promote).toHaveBeenCalledTimes(1)
  })

  it("gives up a chat draft's change with Cancel, so nothing is left out unseen", async () => {
    render(() => (
      <WorkflowEditor
        fromChat
        seedName="Morning recap"
        seedSteps={[{ type: "agentic", goal: "Recap the day." }]}
        onDone={() => {}}
      />
    ))
    const reopen = () => {
      fireEvent.click(screen.getByRole("button", { name: "Change something…" }))
      flush()
      return screen.getByLabelText("What should change?")
    }
    const box = reopen()
    fireEvent.input(box, { target: { value: "also email me" } })
    flush()
    fireEvent.click(
      within(box.closest("div.rounded-xl") as HTMLElement).getByRole("button", {
        name: "Cancel",
      })
    )
    flush()
    expect(reopen()).toHaveValue("")
  })

  it("asks before leaving with words typed on the outline", async () => {
    state.confirm.mockResolvedValue(false)
    renderRecap()
    typeOnOutline("Recap only meetings.")
    const elsewhere = vi.fn()
    runAfterSurfaceLeave(elsewhere)
    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1))
    expect(state.confirm.mock.calls[0][0]).toMatchObject({
      title: "Discard unsaved changes?",
    })
    await waitFor(() => expect(hasPendingSurfaceLeaveTransaction()).toBe(false))
    expect(elsewhere).not.toHaveBeenCalled()

    // Put away with the box's own Cancel, they are not asked about.
    fireEvent.click(
      within(screen.getByTestId("workflow-outline-edit")).getByRole("button", {
        name: "Cancel",
      })
    )
    flush()
    runAfterSurfaceLeave(elsewhere)
    await waitFor(() => expect(elsewhere).toHaveBeenCalledTimes(1))
    expect(state.confirm).toHaveBeenCalledTimes(1)
  })

  it("doesn't speak of a draft when a new workflow has none", async () => {
    state.confirm.mockResolvedValue(false)
    render(() => (
      <WorkflowEditor
        seedName="Morning recap"
        seedSteps={[{ type: "agentic", goal: "Recap the day." }]}
        seedPlan={recapPlan()}
        onDone={() => {}}
      />
    ))
    typeOnOutline("Recap only meetings.")
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0])
    flush()
    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1))
    expect(state.confirm.mock.calls[0][0]).toMatchObject({
      title: "Discard unsaved changes?",
    })
  })

  it("says a new workflow's draft can't keep a typed change", async () => {
    state.confirm.mockResolvedValue(false)
    const closed = renderEditor()
    editGoal("Recap the day")
    fireEvent.input(
      screen.getByLabelText("Describe a change, and Ditto makes it"),
      { target: { value: "make it shorter" } }
    )
    flush()
    fireEvent.click(
      screen.getAllByRole("button", { name: "Save draft and close" })[0]
    )
    flush()
    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1))
    expect(state.confirm.mock.calls[0][0]).toMatchObject({
      title: "Some changes won't be kept",
    })
    expect(closed).not.toHaveBeenCalled()
  })

  // A starter as the gallery opens it: Ditto's words about Ditto's steps.
  const dinners = "Plans seven dinners, with one shopping list."
  const renderDinners = (
    over: Partial<Parameters<typeof WorkflowEditor>[0]> = {}
  ) =>
    render(() => (
      <WorkflowEditor
        seedName="Weekly meal plan"
        seedDescription={dinners}
        seedPlan={{ ...recapPlan(), task: dinners }}
        seedSteps={[
          { type: "script", name: "Recall what you eat", script: "return 1" },
          {
            type: "agentic",
            name: "Plan seven dinners",
            goal: "Plan seven dinners.",
          },
          { type: "agentic", name: "Send you the plan", goal: "Send it." },
        ]}
        onDone={() => {}}
        {...over}
      />
    ))
  const tellStep2 = (value: string) => {
    fireEvent.input(screen.getByLabelText("Goal for step 2"), {
      target: { value },
    })
    flush()
  }

  it("drops Ditto's words about a step once it is changed by hand", async () => {
    renderDinners()
    expect(screen.getByTestId("workflow-task")).toHaveTextContent(dinners)
    tellStep2("Write one short poem about rain.")
    fireEvent.click(screen.getByLabelText("Remove step 3"))
    flush()
    expect(screen.queryByTestId("workflow-task")).toBeNull()
    expect(screen.queryByText("Plan seven dinners")).toBeNull()
    expect(screen.getByText("Recall what you eat")).toBeInTheDocument()
    fireEvent.submit(document.querySelector("form")!)
    await waitFor(() => expect(state.promote).toHaveBeenCalled())
    const spec = state.promote.mock.lastCall![0].spec as RecipeWriteSpec
    expect(spec.description).toBeUndefined()
    expect(spec.steps.map((s) => s.name)).toEqual([
      "Recall what you eat",
      "Step 2",
    ])
  })

  it("brings Ditto's words back with the step they were about", () => {
    renderDinners()
    tellStep2("Write one short poem about rain.")
    expect(screen.queryByText("Plan seven dinners")).toBeNull()
    tellStep2("Plan seven dinners.")
    expect(screen.getByText("Plan seven dinners")).toBeInTheDocument()
    expect(screen.getByTestId("workflow-task")).toHaveTextContent(dinners)
  })

  it("keeps a saved workflow's words when nobody knows Ditto wrote them", async () => {
    renderDinners({
      existing: { recipeId: "r1" },
      seedPlan: undefined,
      seedDescription: "My own words.",
    })
    tellStep2("Write one short poem about rain.")
    expect(screen.getByText("Plan seven dinners")).toBeInTheDocument()
    fireEvent.submit(document.querySelector("form")!)
    await waitFor(() => expect(state.promote).toHaveBeenCalled())
    const { spec } = state.promote.mock.lastCall![0]
    expect(spec.description).toBe("My own words.")
    expect(spec.steps[1].name).toBe("Plan seven dinners")
  })

  it("keeps a description that isn't the plan's own sentence", async () => {
    renderDinners({
      existing: { recipeId: "r1" },
      seedDescription: "My own words.",
    })
    tellStep2("Write one short poem about rain.")
    expect(screen.queryByText("Plan seven dinners")).toBeNull()
    fireEvent.submit(document.querySelector("form")!)
    await waitFor(() => expect(state.promote).toHaveBeenCalled())
    expect(state.promote.mock.lastCall![0].spec.description).toBe(
      "My own words."
    )
  })

  it("keeps a declined change made on the outline out of the request box", async () => {
    renderRecap()
    state.replan.mockResolvedValueOnce(
      draftReply({
        ok: false,
        unmet: [{ need: "read your email", kind: "connect_app", app: "Gmail" }],
      })
    )
    fireEvent.click(
      screen.getByRole("button", { name: "Change Write the recap" })
    )
    flush()
    const form = within(screen.getByTestId("workflow-outline-edit"))
    fireEvent.input(form.getByRole("textbox"), {
      target: { value: "Recap my email." },
    })
    flush()
    fireEvent.click(form.getByRole("button", { name: "Change it" }))
    flush()
    await screen.findByTestId("workflow-unmet")
    expect(
      screen.getByLabelText("Describe a change, and Ditto makes it")
    ).toHaveValue("")
  })

  it("keeps a blank page to describing it until the steps are asked for", () => {
    renderBlankEditor()
    const name = () => screen.getByText("Name").closest("label")
    expect(name()).toHaveClass("hidden")
    expect(
      screen.getByRole("button", { name: "Create workflow" }).parentElement
    ).toHaveClass("hidden")
    fireEvent.click(
      screen.getByRole("button", { name: "Or build the steps yourself" })
    )
    flush()
    expect(name()).not.toHaveClass("hidden")
    expect(
      screen.getByRole("button", { name: "Create workflow" }).parentElement
    ).not.toHaveClass("hidden")
  })

  it("lands focus on its title when it opens in place of what opened it", async () => {
    render(() => <WorkflowEditor onDone={() => {}} />)
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("heading", { name: "New workflow" })
      )
    )
  })

  it("reads a draft opened again as a new workflow still to create", () => {
    render(() => (
      <WorkflowEditor
        existing={{ recipeId: "r1", draft: true }}
        seedName="Morning recap"
        seedSteps={[{ type: "agentic", goal: "Recap the day." }]}
        onDone={() => {}}
      />
    ))
    expect(
      screen.getByRole("heading", { name: "New workflow" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Create workflow" })
    ).toBeInTheDocument()
  })

  it("opens a saved workflow on the outline of its plan", () => {
    render(() => (
      <WorkflowEditor
        existing={{ recipeId: "r1" }}
        seedName="Morning recap"
        seedSteps={[{ type: "agentic", goal: "Recap the day" }]}
        seedPlan={{
          outline: [
            {
              id: "get1",
              kind: "get",
              parts: [
                { text: "Get ", slot: "" },
                { text: "events", slot: "what" },
              ],
              detail: "",
              step: "gather",
              children: [],
            },
          ],
        }}
        onDone={() => {}}
      />
    ))
    expect(screen.getByTestId("workflow-outline")).toHaveTextContent(
      "Get events"
    )
    expect(
      screen.getByRole("button", { name: "More options" })
    ).toHaveAttribute("aria-expanded", "false")
  })

  // DITTO-5380: the steps folded away from under the person typing in them.
  describe("a saved workflow whose outline is still to be read", () => {
    const readBlock = {
      id: "s1",
      kind: "do",
      parts: [{ text: "Say hello", slot: "" }],
      detail: "",
      step: "",
      stepNo: 1,
      field: "",
      children: [],
    }
    const openSaved = () => {
      let answer: ((reply: unknown) => void) | undefined
      const usual = state.outline
      state.outline = () =>
        new Promise((resolve) => {
          answer = resolve
        })
      const view = render(() => (
        <WorkflowEditor
          existing={{ recipeId: "r1" }}
          seedName="Greeting"
          seedSteps={[{ type: "agentic", goal: "Greet the city" }]}
          onDone={() => {}}
        />
      ))
      return {
        view,
        // Once the steps have settled, the outline is asked for.
        answer: async (reply: unknown) => {
          await waitFor(() => expect(answer).toBeDefined())
          state.outline = usual
          answer!(reply)
          await waitFor(() =>
            expect(screen.queryByTestId("workflow-outline-pending")).toBeNull()
          )
        },
      }
    }
    const body = () => document.getElementById("wf-steps-body")

    it("opens folded, as it stays once the outline is there", async () => {
      const { answer } = openSaved()
      expect(body()).toHaveClass("hidden")
      expect(screen.getByTestId("workflow-outline-pending")).toBeVisible()
      await answer({ ok: [readBlock] })
      expect(screen.getByTestId("workflow-outline")).toHaveTextContent(
        "Say hello"
      )
      expect(screen.queryByTestId("workflow-outline-pending")).toBeNull()
      expect(body()).toHaveClass("hidden")
    })

    it("keeps the steps open when they were opened before it arrived", async () => {
      const { answer } = openSaved()
      fireEvent.click(screen.getByRole("button", { name: "More options" }))
      flush()
      await answer({ ok: [readBlock] })
      expect(body()).not.toHaveClass("hidden")
    })

    it("shows the steps when it can't be read, and keeps them open in use", async () => {
      const { answer } = openSaved()
      await answer({ err: new Error("offline") })
      expect(body()).not.toHaveClass("hidden")
      expect(screen.queryByTestId("workflow-outline-pending")).toBeNull()

      // The next reading works, while the person is typing in the step.
      const field = screen.getByDisplayValue("Greet the city")
      state.outline = () => Promise.resolve({ ok: [readBlock] })
      field.focus()
      fireEvent.input(field, { target: { value: "Greet the town" } })
      flush()
      expect(await screen.findByText("Say hello")).toBeVisible()
      expect(body()).not.toHaveClass("hidden")
      expect(field).toHaveFocus()
      state.outline = () => Promise.resolve({ ok: [] })
    })
  })

  it("goes on to write the steps when the plan asks without a question", async () => {
    state.brief.mockResolvedValueOnce(
      planReply({ outcome: "ask", question: "", cron: "0 8 * * *" })
    )
    state.synthesize.mockResolvedValueOnce(
      draftReply({ question: "What should I keep track of?" })
    )
    renderBlankEditor()
    describeIt("Describe it, and Ditto drafts it", "Draft it", "Do the usual")
    expect(await screen.findByTestId("workflow-question")).toHaveTextContent(
      "What should I keep track of?"
    )
    expect(screen.queryByTestId("workflow-plan")).toBeNull()
    expect(screen.getByLabelText("On a schedule")).not.toBeChecked()
  })

  it("asks its question from the plan without writing any steps", async () => {
    state.brief.mockResolvedValueOnce(
      planReply({ outcome: "ask", question: "What should I keep track of?" })
    )
    renderBlankEditor()
    describeIt("Describe it, and Ditto drafts it", "Draft it", "Do the usual")
    expect(await screen.findByTestId("workflow-question")).toHaveTextContent(
      "What should I keep track of?"
    )
    expect(state.synthesize).not.toHaveBeenCalled()
  })

  it("offers to connect a catalog app right where it says what is missing", async () => {
    state.brief.mockResolvedValueOnce(
      planReply({
        outcome: "decline",
        unmet: [
          {
            need: "read your email",
            kind: "connect_app",
            app: "Gmail",
            appSlug: "gmail",
            appProvider: "composio",
            instead: "",
          },
        ],
      })
    )
    renderBlankEditor()
    describeIt(
      "Describe it, and Ditto drafts it",
      "Draft it",
      "Check my email each morning"
    )
    expect(
      await screen.findByRole("button", { name: "Connect Gmail" })
    ).toBeVisible()
    expect(state.synthesize).not.toHaveBeenCalled()
  })
})

const stageStates = () =>
  Array.from(
    screen.getByTestId("workflow-build-progress").querySelectorAll("li")
  ).map((li) => li.getAttribute("data-state"))

describe("building a workflow shows each pass", () => {
  it("moves through understanding, writing and checking as each one finishes", async () => {
    const plan = deferred<unknown>()
    const steps = deferred<unknown>()
    const check = deferred<unknown>()
    state.brief.mockReturnValueOnce(plan.promise)
    state.synthesize.mockReturnValueOnce(steps.promise)
    state.check.mockReturnValueOnce(check.promise)
    renderBlankEditor()
    describeIt(
      "Describe it, and Ditto drafts it",
      "Draft it",
      "Every morning, tell me what's on my calendar"
    )

    await screen.findByTestId("workflow-build-progress")
    expect(stageStates()).toEqual(["active", "pending", "pending"])

    plan.resolve(planReply({ task: "What's on your calendar today." }))
    await waitFor(() =>
      expect(stageStates()).toEqual(["done", "active", "pending"])
    )
    expect(state.synthesize.mock.calls[0][2]).toMatchObject({ skipCheck: true })

    const draft = draftReply({
      steps: [{ key: "a", kind: "agentic", goal: "First draft" }],
    })
    steps.resolve(draft)
    await waitFor(() =>
      expect(stageStates()).toEqual(["done", "done", "active"])
    )
    // Nothing is shown as ready until the check has run.
    expect(screen.queryByDisplayValue("First draft")).toBeNull()

    check.resolve(
      draftReply({
        steps: [{ key: "a", kind: "agentic", goal: "Checked draft" }],
        repaired: true,
        review: {
          limits: ["Step 1 only looked at 3 days."],
          missing: [],
          overclaims: [],
        },
      })
    )
    expect(await screen.findByDisplayValue("Checked draft")).toBeVisible()
    expect(screen.queryByTestId("workflow-build-progress")).toBeNull()
    expect(screen.getByTestId("workflow-fixed")).toHaveTextContent(
      "Step 1 only looked at 3 days."
    )
  })

  it("shows one pass for a change to an existing workflow", async () => {
    const steps = deferred<unknown>()
    state.synthesize.mockReturnValueOnce(steps.promise)
    renderEditor({ recipeId: "recipe-1" })
    describeIt(
      "Describe a change, and Ditto makes it",
      "Change it",
      "Make it shorter"
    )
    await screen.findByTestId("workflow-build-progress")
    expect(stageStates()).toEqual(["active"])
    expect(screen.getByTestId("workflow-build-progress")).toHaveTextContent(
      "Updating the steps"
    )
    expect(screen.getByTestId("workflow-build-progress")).toHaveAccessibleName(
      "Updating the steps"
    )
    expect(state.brief).not.toHaveBeenCalled()
    steps.resolve(
      draftReply({
        steps: [{ key: "step1", kind: "agentic", goal: "Shorter goal" }],
      })
    )
    expect(await screen.findByDisplayValue("Shorter goal")).toBeVisible()
    expect(state.check).not.toHaveBeenCalled()
  })
})

describe("a workflow drafted from a chat", () => {
  const source = { sessionId: "main", pairIds: ["pair-1", "pair-2"] }
  function renderDraft(toolsNotInTrace: string[] = []) {
    const closed = vi.fn()
    render(() => (
      <WorkflowEditor
        seedName="Weekly PR digest"
        seedSteps={[{ type: "agentic", goal: "Original goal" }]}
        source={source}
        toolsNotInTrace={toolsNotInTrace}
        onDone={closed}
      />
    ))
    return closed
  }
  const create = () =>
    fireEvent.submit(
      screen.getByRole("button", { name: "Create workflow" }).closest("form")!
    )

  it("links the new workflow back to the chat on Create", async () => {
    const closed = renderDraft()
    create()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.create).not.toHaveBeenCalled()
    expect(state.promote).toHaveBeenCalledWith(
      expect.objectContaining({ status: "active", source })
    )
  })

  it("links the autosaved draft too, since Create promotes that row", async () => {
    const closed = renderDraft()
    editGoal("Edited before create")
    create()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.create).toHaveBeenCalledTimes(1)
    expect(state.create.mock.calls[0][1]).toMatchObject({
      status: "draft",
      source,
    })
  })

  it("says so, plainly, when the draft adds tools the chat never used", () => {
    renderDraft(["notify_me"])
    expect(
      screen.getByText("Your chat didn't do this: sends you a notification")
    ).toBeInTheDocument()
    cleanup()
    renderDraft()
    expect(screen.queryByText(/Also uses/)).not.toBeInTheDocument()
  })

  it("never sends a source when editing an existing workflow", async () => {
    const closed = vi.fn()
    render(() => (
      <WorkflowEditor
        existing={{ recipeId: "r-1" }}
        seedName="Existing"
        seedSteps={[{ type: "agentic", goal: "Original goal" }]}
        source={source}
        onDone={closed}
      />
    ))
    fireEvent.submit(
      screen.getByRole("button", { name: "Save workflow" }).closest("form")!
    )
    flush()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.promote.mock.calls[0][0].spec.source).toBeUndefined()
  })
})

describe("things that change each time", () => {
  const topic: InputParam = {
    name: "topic",
    type: "string",
    required: false,
    default: "AI agents",
    description: "",
  }
  function renderInputs(
    opts: {
      inputs?: InputParam[]
      goal?: string
      goals?: string[]
      existing?: { recipeId: string }
    } = {}
  ) {
    const closed = vi.fn()
    render(() => (
      <WorkflowEditor
        existing={opts.existing}
        seedName="Research"
        seedInputs={opts.inputs}
        seedSteps={(opts.goals ?? [opts.goal ?? "Original goal"]).map(
          (goal) => ({ type: "agentic" as const, goal })
        )}
        onDone={closed}
      />
    ))
    // With no inputs yet, the way to add one waits with the steps.
    fireEvent.click(screen.getByRole("button", { name: "More options" }))
    flush()
    return closed
  }
  const section = () =>
    screen.getByRole("region", { name: "Things that change each time" })
  const submit = (name = "Create workflow") =>
    fireEvent.submit(screen.getByRole("button", { name }).closest("form")!)
  const savedSpec = () => state.promote.mock.calls[0][0].spec
  const openStep = (n: number) => {
    fireEvent.click(screen.getByRole("button", { name: `Edit step ${n}` }))
    flush()
  }

  it("shows a goal that names an input with the input's label, not code", () => {
    renderInputs({
      inputs: [{ ...topic, label: "Subject" }],
      goal: "Research inputs.topic",
    })
    const step = screen.getByRole("region", { name: "Step 1" })
    expect(within(step).getByText("Subject")).toHaveAttribute(
      "data-input-token"
    )
    expect(within(step).queryByText(/inputs\.topic/)).toBeNull()
    expect(within(step).queryByLabelText("Goal for step 1")).toBeNull()
    // Edit swaps in the text as the step reads it, and Done swaps back.
    openStep(1)
    expect(screen.getByLabelText("Goal for step 1")).toHaveValue(
      "Research inputs.topic"
    )
    fireEvent.click(within(step).getByRole("button", { name: "Done" }))
    flush()
    expect(within(step).queryByLabelText("Goal for step 1")).toBeNull()
  })

  it("saves a linear workflow's inputs back exactly as loaded", async () => {
    // Fields the simple editor does not edit (a description, an object
    // default, a list item holding a comma) must survive a save untouched.
    const inputs: InputParam[] = [
      { ...topic, required: true, description: "What to research" },
      {
        name: "channels",
        type: "array",
        required: false,
        default: ["general, all-hands", "eng"],
        description: "",
      },
      {
        name: "config",
        type: "object",
        required: false,
        default: { depth: 2 },
        description: "",
      },
      { name: "limit", type: "number", required: false, description: "" },
    ]
    const closed = renderInputs({ inputs, existing: { recipeId: "r-1" } })
    editGoal("An edit elsewhere")
    submit("Save workflow")
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(savedSpec().inputSchema).toEqual(inputs)
  })

  it("saves a workflow's description and step limits back as loaded", async () => {
    // The simple editor shows neither. An update writes the description it is
    // given and replaces the steps, so leaving either out cleared the
    // description and reset the limits to the defaults.
    const closed = vi.fn()
    render(() => (
      <WorkflowEditor
        existing={{ recipeId: "r-1" }}
        seedName="Research"
        seedDescription="Finds what changed and writes it up."
        seedSteps={[
          {
            type: "agentic",
            goal: "Original goal",
            backendId: "step-1",
            limits: {
              timeoutSeconds: 600,
              maxToolCalls: 12,
              maxTurns: 9,
              budgetMillicents: 5000,
            },
          },
        ]}
        onDone={closed}
      />
    ))
    editGoal("An edit elsewhere")
    submit("Save workflow")
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(savedSpec().description).toBe("Finds what changed and writes it up.")
    expect(savedSpec().steps[0]).toMatchObject({
      id: "step-1",
      timeoutSeconds: 600,
      maxToolCalls: 12,
      maxTurns: 9,
      budgetMillicents: 5000,
    })
  })

  it("adds an input with a name, a kind and a usual value", async () => {
    const closed = renderInputs()
    expect(
      within(section()).getByText(/Add one for anything you'd change/)
    ).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Add one" }))
    flush()
    const s = within(section())
    fireEvent.input(s.getByLabelText("Name"), {
      target: { value: "Max items" },
    })
    flush()
    fireEvent.change(s.getByLabelText("Kind"), {
      target: { value: "number" },
    })
    flush()
    fireEvent.input(s.getByLabelText("Usually"), { target: { value: "5" } })
    flush()
    fireEvent.click(s.getByLabelText("Required"))
    flush()
    submit()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(savedSpec().inputSchema).toEqual([
      {
        name: "max_items",
        label: "Max items",
        type: "number",
        required: true,
        default: 5,
        description: "",
      },
    ])
  })

  const typeName = (n: number, label: string) => {
    const field = within(section()).getAllByLabelText("Name")[n]
    fireEvent.input(field, { target: { value: label } })
    flush()
    fireEvent.blur(field)
    flush()
  }
  const insertInto1 = (label: string) => {
    fireEvent.click(screen.getByRole("button", { name: "Insert an input" }))
    flush()
    fireEvent.click(
      within(
        screen.getByRole("group", { name: "Insert an input into step 1" })
      ).getByRole("button", { name: label })
    )
    flush()
  }

  it("keeps a step's text on the names typed when a new input is renamed", async () => {
    const closed = renderInputs()
    fireEvent.click(screen.getByRole("button", { name: "Add one" }))
    flush()
    typeName(0, "Topic")
    insertInto1("Topic")
    typeName(0, "Subject")
    fireEvent.click(screen.getByRole("button", { name: "Add another" }))
    flush()
    typeName(1, "Topic")
    insertInto1("Topic")
    const goal = screen.getByLabelText<HTMLTextAreaElement>("Goal for step 1")
    expect(goal.value.match(/inputs\.\w+/g)?.sort()).toEqual([
      "inputs.subject",
      "inputs.topic",
    ])
    expect(screen.getByText("Uses: Subject, Topic")).toBeVisible()

    // Removed, the second one is marked, under the name it was given.
    fireEvent.click(screen.getByRole("button", { name: "Done" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Remove “Topic”" }))
    flush()
    fireEvent.click(
      within(screen.getByRole("alert")).getByRole("button", {
        name: "Remove “Topic”",
      })
    )
    flush()
    expect(screen.getByText("Topic (missing)")).toBeVisible()
    expect(
      screen.getByText("Mentions an input that no longer exists: Topic")
    ).toBeVisible()
    submit()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(savedSpec().inputSchema).toMatchObject([
      { name: "subject", label: "Subject" },
    ])
  })

  it("gives a second Topic its plain name once the first is renamed", () => {
    renderInputs()
    fireEvent.click(screen.getByRole("button", { name: "Add one" }))
    flush()
    typeName(0, "Topic")
    fireEvent.click(screen.getByRole("button", { name: "Add another" }))
    flush()
    typeName(1, "Topic")
    typeName(0, "Subject")
    insertInto1("Topic")
    expect(screen.getByLabelText("Goal for step 1")).toHaveValue(
      "Original goal inputs.topic"
    )
  })

  it("renames the input in a removed step that Undo brings back", () => {
    renderInputs({ goals: ["First", "Second"] })
    fireEvent.click(screen.getByRole("button", { name: "Add one" }))
    flush()
    typeName(0, "Topic")
    fireEvent.input(screen.getByLabelText("Goal for step 2"), {
      target: { value: "Post inputs.topic" },
    })
    flush()
    openStep(2)
    fireEvent.click(screen.getByRole("button", { name: "Remove step 2" }))
    flush()
    typeName(0, "Subject")
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    flush()
    expect(screen.getByLabelText("Goal for step 2")).toHaveValue(
      "Post inputs.subject"
    )
  })

  it("keeps a name that a removed step's code can't follow", () => {
    renderInputs({ goals: ["First inputs.topic", "Second"] })
    fireEvent.click(screen.getByRole("button", { name: "Add one" }))
    flush()
    typeName(0, "Topic")
    fireEvent.click(
      screen.getByRole("button", { name: "Show technical details" })
    )
    flush()
    fireEvent.click(screen.getAllByRole("button", { name: "Code" }).at(-1)!)
    flush()
    fireEvent.input(screen.getByLabelText("Code for step 2"), {
      target: { value: "const { topic } = context.inputs" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Remove step 2" }))
    flush()
    typeName(0, "Subject")
    openStep(1)
    expect(screen.getByLabelText("Goal for step 1")).toHaveValue(
      "First inputs.topic"
    )
    expect(screen.getByText("Uses: Subject (inputs.topic)")).toBeVisible()
  })

  it("asks for a new input's name and choices only once they are left empty", async () => {
    renderInputs()
    fireEvent.click(screen.getByRole("button", { name: "Add one" }))
    flush()
    const s = within(section())
    const name = s.getByLabelText("Name")
    await waitFor(() => expect(name).toHaveFocus())
    expect(s.queryByText("Give this input a name.")).toBeNull()
    expect(name).toHaveAttribute("aria-invalid", "false")
    expect(
      screen.getByRole("button", { name: "Create workflow" })
    ).toBeDisabled()

    const kind = s.getByLabelText("Kind")
    kind.focus()
    await waitFor(() =>
      expect(s.getByText("Give this input a name.")).toBeVisible()
    )
    fireEvent.change(kind, { target: { value: "select" } })
    flush()
    const noChoices = "Add at least one choice, separated by commas."
    expect(s.queryByText(noChoices)).toBeNull()
    const choices = s.getByLabelText("Choices")
    choices.focus()
    choices.blur()
    await waitFor(() => expect(s.getByText(noChoices)).toBeVisible())
  })

  it("waits for a press to end before saying a name is missing", async () => {
    renderInputs()
    fireEvent.click(screen.getByRole("button", { name: "Add one" }))
    flush()
    const s = within(section())
    const name = s.getByLabelText("Name")
    await waitFor(() => expect(name).toHaveFocus())
    // The message would push the pressed button away from the pointer.
    fireEvent.pointerDown(screen.getByRole("button", { name: "Add another" }))
    name.blur()
    await new Promise((done) => setTimeout(done, 20))
    flush()
    expect(s.queryByText("Give this input a name.")).toBeNull()
    fireEvent.pointerUp(screen.getByRole("button", { name: "Add another" }))
    await waitFor(() =>
      expect(s.getByText("Give this input a name.")).toBeVisible()
    )
  })

  it("explains a usual value that does not fit, and blocks saving", () => {
    renderInputs({ inputs: [topic] })
    const s = within(section())
    fireEvent.change(s.getByLabelText("Kind"), {
      target: { value: "number" },
    })
    flush()
    expect(s.getByLabelText("Usually")).toHaveAttribute("aria-invalid", "true")
    expect(
      screen.getByText("The usual value for “Topic” needs to be a number.")
    ).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Create workflow" })
    ).toBeDisabled()
  })

  it("starts a yes-or-no value over when the old one is not yes or no", async () => {
    const closed = renderInputs({ inputs: [topic] })
    fireEvent.change(within(section()).getByLabelText("Kind"), {
      target: { value: "boolean" },
    })
    flush()
    expect(within(section()).getByLabelText("Usually")).toHaveValue("")
    submit()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(savedSpec().inputSchema).toEqual([
      { name: "topic", type: "boolean", required: false, description: "" },
    ])
  })

  it("flags two inputs with the same name", () => {
    renderInputs({ inputs: [topic] })
    fireEvent.click(screen.getByRole("button", { name: "Add another" }))
    flush()
    const names = within(section()).getAllByLabelText("Name")
    fireEvent.input(names[1], { target: { value: "topic" } })
    flush()
    expect(
      within(section()).getByText("Another input already has this name.")
    ).toBeVisible()
    expect(
      screen.getByText(
        "Two inputs are both called “topic”. Give each one its own name."
      )
    ).toBeVisible()
  })

  it("inserts an input into a goal and says which inputs the step uses", () => {
    renderInputs({ inputs: [topic] })
    expect(screen.queryByText("Uses: Topic")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Insert an input" }))
    flush()
    fireEvent.click(
      within(
        screen.getByRole("group", { name: "Insert an input into step 1" })
      ).getByRole("button", { name: "Topic" })
    )
    flush()
    expect(screen.getByLabelText("Goal for step 1")).toHaveValue(
      "Original goal inputs.topic"
    )
    expect(screen.getByText("Uses: Topic")).toBeVisible()
    expect(within(section()).getByText("Used in Step 1")).toBeVisible()
  })

  it("renames an input's label and leaves the name its steps read alone", async () => {
    const closed = renderInputs({
      inputs: [topic],
      goal: "Research inputs.topic",
    })
    fireEvent.input(within(section()).getByLabelText("Name"), {
      target: { value: "Subject" },
    })
    flush()
    openStep(1)
    expect(screen.getByLabelText("Goal for step 1")).toHaveValue(
      "Research inputs.topic"
    )
    // The box has the saved name, so the line under it says whose it is.
    expect(screen.getByText("Uses: Subject (inputs.topic)")).toBeVisible()
    submit()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(savedSpec().inputSchema).toEqual([{ ...topic, label: "Subject" }])
    expect(savedSpec().steps[0].goal).toBe("Research inputs.topic")
  })

  it("calls each input's card by its label, else its name in plain words", () => {
    renderInputs({
      inputs: [
        { ...topic, name: "count", type: "number", default: 5, label: "Count" },
        { ...topic, name: "repo_name" },
      ],
    })
    expect(
      within(section()).getByRole("group", { name: "Count" })
    ).toBeVisible()
    expect(
      within(section()).getByRole("group", { name: "Repo name" })
    ).toBeVisible()
    expect(
      within(section()).queryByRole("group", { name: /^Input \d/ })
    ).toBeNull()
  })

  it("shows a saved label everywhere the editor names an input", () => {
    renderInputs({
      inputs: [{ ...topic, name: "repo_name", label: "Repository" }],
      goals: ["Summarize inputs.repo_name"],
    })
    expect(within(section()).getByLabelText("Name")).toHaveValue("Repository")
    openStep(1)
    expect(
      screen.getByText("Uses: Repository (inputs.repo_name)")
    ).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Insert an input" }))
    flush()
    expect(
      within(
        screen.getByRole("group", { name: "Insert an input into step 1" })
      ).getByRole("button", { name: "Repository" })
    ).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Remove “Repository”" }))
    flush()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Step 1 uses “Repository”."
    )
  })

  it("shows a legacy input's name in plain words and saves no label for it", async () => {
    const legacy: InputParam = {
      name: "repo_name",
      type: "string",
      required: false,
      description: "",
    }
    const closed = renderInputs({
      inputs: [legacy],
      goal: "Summarize inputs.repo_name",
      existing: { recipeId: "r-1" },
    })
    expect(within(section()).getByLabelText("Name")).toHaveValue("Repo name")
    openStep(1)
    expect(screen.getByText("Uses: Repo name")).toBeVisible()
    fireEvent.input(screen.getByLabelText("Goal for step 1"), {
      target: { value: "Summarize inputs.repo_name today" },
    })
    flush()
    submit("Save workflow")
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(savedSpec().inputSchema).toEqual([legacy])
  })

  it("warns before removing an input steps use, naming them", () => {
    renderInputs({
      inputs: [topic],
      goals: ["Research inputs.topic", "Draft", "Post about inputs.topic"],
    })
    fireEvent.click(screen.getByRole("button", { name: "Remove “Topic”" }))
    flush()
    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent(
      "Step 1 and Step 3 use “Topic”. If you remove it, those steps get nothing in its place."
    )
    // Keeping it is the default: focus lands there.
    return waitFor(() =>
      expect(
        within(alert).getByRole("button", { name: "Keep it" })
      ).toHaveFocus()
    ).then(() => {
      fireEvent.click(within(alert).getByRole("button", { name: "Keep it" }))
      flush()
      expect(screen.queryByRole("alert")).toBeNull()
      fireEvent.click(screen.getByRole("button", { name: "Remove “Topic”" }))
      flush()
      fireEvent.click(
        within(screen.getByRole("alert")).getByRole("button", {
          name: "Remove “Topic”",
        })
      )
      flush()
      expect(within(section()).queryByLabelText("Name")).toBeNull()
      expect(
        screen.getAllByText("Mentions an input that no longer exists: Topic")
      ).toHaveLength(2)
    })
  })

  it("removes an unused input without asking", () => {
    renderInputs({ inputs: [topic] })
    fireEvent.click(screen.getByRole("button", { name: "Remove “Topic”" }))
    flush()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(within(section()).queryByLabelText("Name")).toBeNull()
  })

  it("won't create a scheduled workflow whose needed input has no usual value", async () => {
    renderInputs({
      inputs: [{ ...topic, required: true, default: undefined }],
    })
    const create = () => screen.getByRole("button", { name: "Create workflow" })
    // Started by hand, you are asked: nothing is wrong.
    expect(
      screen.getByText("You'll fill this in each time you start a run.")
    ).toBeVisible()
    expect(create()).not.toBeDisabled()

    // On a schedule nobody is there to ask: said on the input, with both
    // ways out, and Create waits (with a pointer to the input beside it).
    fireEvent.click(screen.getByLabelText("On a schedule"))
    flush()
    const usual = within(section()).getByLabelText("Usually")
    const message = screen.getByText(
      "A scheduled run can't ask for this. Add a usual value, or run it only when you start it."
    )
    expect(message).toBeVisible()
    expect(usual).toHaveAttribute("aria-invalid", "true")
    expect(usual).toHaveAttribute("aria-describedby", message.id)
    expect(create()).toBeDisabled()
    expect(
      screen.getByText(
        "“Topic” needs a usual value before this can be scheduled."
      )
    ).toBeVisible()
    fireEvent.submit(create().closest("form")!)
    flush()
    await Promise.resolve()
    expect(state.promote).not.toHaveBeenCalled()

    // Either way out works: a usual value…
    fireEvent.input(usual, { target: { value: "AI news" } })
    flush()
    expect(create()).not.toBeDisabled()
    expect(screen.queryByText(/A scheduled run can't ask for this/)).toBeNull()
    // …or running it only when started.
    fireEvent.input(usual, { target: { value: "" } })
    flush()
    expect(create()).toBeDisabled()
    fireEvent.click(screen.getByLabelText("Only when I start it"))
    flush()
    expect(create()).not.toBeDisabled()
  })

  it("never says a scheduled workflow's input is asked each run", () => {
    render(() => (
      <WorkflowEditor
        fromChat
        seedName="Digest"
        seedSteps={[{ type: "agentic", goal: "Summarize inputs.topic" }]}
        seedInputs={[{ ...topic, required: false, default: undefined }]}
        onDone={vi.fn()}
      />
    ))
    const summary = () =>
      screen.getByRole("region", { name: "Things that change each time" })
    expect(summary()).toHaveTextContent("Topic · asked each run")
    fireEvent.click(screen.getByLabelText("On a schedule"))
    flush()
    expect(summary()).toHaveTextContent("Topic · no usual value")
    expect(summary()).not.toHaveTextContent("asked each run")
  })
})

describe("tools a workflow runs on its own", () => {
  function renderAutoRun(
    steps: {
      type: "agentic" | "script"
      goal?: string
      script?: string
      autoApproveTools?: string[]
    }[],
    existing?: { recipeId: string }
  ) {
    const closed = vi.fn()
    render(() => (
      <WorkflowEditor
        existing={existing}
        seedName="Read the news"
        seedSteps={steps}
        onDone={closed}
      />
    ))
    return closed
  }
  const fetchStep = {
    type: "script" as const,
    script: 'return tools.read_links({ urls: ["https://example.com"] })',
    autoApproveTools: ["read_links", "search_web"],
  }
  const submit = (name = "Create workflow") =>
    fireEvent.submit(screen.getByRole("button", { name }).closest("form")!)
  // Create promotes the autosaved draft ({ id, spec }) or, untouched, creates.
  const savedSpec = () => {
    const arg = state.promote.mock.calls[0][0]
    return arg.spec ?? arg
  }
  const disclosure = () => screen.queryByText(/Runs on its own without asking/)

  it("says what runs without asking right above Create, and Create saves it", async () => {
    const closed = renderAutoRun([
      fetchStep,
      {
        type: "agentic",
        goal: "Summarize",
        autoApproveTools: ["search_web"],
      },
    ])
    expect(disclosure()).toHaveTextContent(
      "Runs on its own without asking: reads web pages, searches the web. Creating the workflow allows this."
    )
    const create = screen.getByRole("button", { name: "Create workflow" })
    // Pressing Create is the agreement, so the button is described by it.
    expect(create).toHaveAccessibleDescription(
      /Runs on its own without asking: reads web pages, searches the web/
    )
    // The disclosure is the last thing before the buttons.
    expect(
      disclosure()!.compareDocumentPosition(create) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    // Each step says what it runs on its own.
    expect(screen.getAllByText("Runs on its own:")).toHaveLength(2)
    submit()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(
      savedSpec().steps.map(
        (s: { autoApproveTools?: string[] }) => s.autoApproveTools
      )
    ).toEqual([["read_links", "search_web"], ["search_web"]])
  })

  it("says Saving allows it when editing", () => {
    renderAutoRun([fetchStep], { recipeId: "r-1" })
    expect(disclosure()).toHaveTextContent("Saving the workflow allows this.")
  })

  it("shows nothing when nothing runs without asking", () => {
    renderAutoRun([
      { type: "agentic", goal: "Summarize", autoApproveTools: [] },
    ])
    expect(disclosure()).toBeNull()
    expect(screen.queryByText("Runs on its own:")).toBeNull()
  })

  it("takes a tool back from an AI step so it stops and asks, and can undo it", async () => {
    const closed = renderAutoRun([
      {
        type: "agentic",
        goal: "Read the news",
        autoApproveTools: ["read_links", "search_web"],
      },
    ])
    fireEvent.click(
      screen.getByRole("button", { name: "Ask before step 1 reads web pages" })
    )
    flush()
    expect(
      screen.getByText(
        "This step will stop and wait for you each time it reads web pages."
      )
    ).toHaveAttribute("role", "status")
    expect(disclosure()).toHaveTextContent(
      "Runs on its own without asking: searches the web."
    )
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    flush()
    expect(disclosure()).toHaveTextContent("reads web pages, searches the web")
    expect(screen.queryByText(/will stop and wait for you/)).toBeNull()

    fireEvent.click(
      screen.getByRole("button", { name: "Ask before step 1 reads web pages" })
    )
    flush()
    fireEvent.click(
      screen.getByRole("button", {
        name: "Ask before step 1 searches the web",
      })
    )
    flush()
    // Nothing left to allow: no disclosure, and the warning names both.
    expect(disclosure()).toBeNull()
    expect(
      screen.getByText(/each time it reads web pages, searches the web\./)
    ).toBeVisible()
    submit()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(savedSpec().steps[0].autoApproveTools).toEqual([])
    expect(savedSpec().steps[0]).not.toHaveProperty("askFirst")
  })

  it("never says a code step will stop to ask, and blocks Create instead", async () => {
    const closed = renderAutoRun([fetchStep])
    fireEvent.click(
      screen.getByRole("button", { name: "Ask before step 1 reads web pages" })
    )
    flush()
    expect(screen.queryByText(/stop and wait/)).toBeNull()
    expect(
      screen.getByText(
        "This step can't stop to ask. Without this, it can't read web pages."
      )
    ).toHaveAttribute("role", "status")
    const create = screen.getByRole("button", { name: "Create workflow" })
    expect(create).toBeDisabled()
    expect(
      screen.getByText(
        "Step 1 can't stop to ask. Without this, it can't read web pages."
      )
    ).toBeVisible()
    submit()
    await Promise.resolve()
    expect(state.promote).not.toHaveBeenCalled()
    // search_web isn't called by the code, so taking it back blocks nothing.
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Ask before step 1 searches the web" })
    )
    flush()
    expect(create).toBeEnabled()
    submit()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(savedSpec().steps[0].autoApproveTools).toEqual(["read_links"])
  })

  it("says outright what a step posts on its own, with a way to ask first", () => {
    renderAutoRun([
      {
        type: "agentic",
        goal: "Post the digest",
        autoApproveTools: ["slack__send_message"],
      },
    ])
    expect(
      screen.getByText("Posts to Slack every time it runs, without asking.")
    ).toBeVisible()
    expect(screen.queryByText("Runs on its own:")).toBeNull()
    expect(disclosure()).toHaveTextContent(
      "Runs on its own without asking: posts to Slack."
    )
    fireEvent.click(
      screen.getByRole("button", { name: "Ask before step 1 posts to Slack" })
    )
    flush()
    expect(
      screen.getByText(
        "This step will stop and wait for you each time it posts to Slack."
      )
    ).toBeVisible()
    expect(disclosure()).toBeNull()
  })
})

describe("a workflow the backend won't save as written", () => {
  const reason =
    "Step 1 reads web pages without asking. Allow it on that step, or remove the call."
  const invalid = () =>
    new DittoHTTPError(400, `HTTP 400: ${reason}`, {
      payload: { code: "workflow_invalid", message: reason, status: 400 },
    })
  const submit = () =>
    fireEvent.submit(
      screen.getByRole("button", { name: "Create workflow" }).closest("form")!
    )

  it("shows the reason next to Create, keeps the draft, and asks for no toast", async () => {
    state.promote.mockRejectedValueOnce(invalid())
    const closed = renderEditor()
    // No success toast either: Create opens the new workflow's page.
    expect(state.saveHookOptions).toMatchObject([
      { invalidInline: true, quietSuccess: true, quietError: true },
      { invalidInline: true, quietSuccess: true, quietError: true },
    ])
    submit()
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(reason)
    expect(
      screen.getByRole("button", { name: "Create workflow" })
    ).toHaveAccessibleDescription(reason)
    expect(closed).not.toHaveBeenCalled()
    expect(screen.getByDisplayValue("Original goal")).toBeVisible()
    // Changing the workflow clears the stale reason; Create works again.
    editGoal("Original goal, fixed")
    expect(screen.queryByRole("alert")).toBeNull()
    submit()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
  })

  it("asks for the OK on the step a code call needs it for, with Allow", async () => {
    const raw =
      "step 1 (Collect): this script calls read_links, which needs approval before it runs. A script cannot pause to ask, so the step would fail on every run. List it in the step's autoApproveTools to let it run unattended (the user is asked to agree when they save), or make that call from an agentic step, which can wait for approval."
    state.promote.mockRejectedValueOnce(
      new DittoHTTPError(400, `HTTP 400: ${raw}`, {
        payload: { code: "workflow_invalid", message: raw, status: 400 },
        referenceId: "ref-123",
      })
    )
    const closed = vi.fn()
    render(() => (
      <WorkflowEditor
        seedName="Read the news"
        seedSteps={[
          {
            type: "script",
            name: "Collect",
            script: 'return tools.read_links({ urls: ["https://x.test"] })',
          },
        ]}
        onDone={closed}
      />
    ))
    submit()
    const step = screen.getByRole("region", { name: /Collect/ })
    await within(step).findByText("Step 1 needs your OK to read web pages.")
    // In the person's words everywhere; the backend's only in Copy details.
    expect(screen.queryByText(/autoApproveTools|read_links|script/)).toBeNull()
    expect(
      screen.getByRole("button", { name: "Create workflow" })
    ).toHaveAccessibleDescription("Step 1 needs your OK to read web pages.")
    const allowButton = within(step).getByRole("button", { name: "Allow" })
    await waitFor(() => expect(allowButton).toHaveFocus())
    fireEvent.click(within(step).getByRole("button", { name: "Copy details" }))
    flush()
    await waitFor(() => expect(state.copied).toHaveLength(1))
    expect(state.copied[0]).toContain("Reference: ref-123")
    expect(state.copied[0]).toContain(`Detail: ${raw}`)
    // Allow puts the tool on the step's list; Create goes through.
    fireEvent.click(allowButton)
    flush()
    expect(screen.queryByText(/needs your OK/)).toBeNull()
    expect(
      screen.getByText(/Runs on its own without asking: reads web pages\./)
    ).toBeVisible()
    submit()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    const spec = state.promote.mock.calls[1][0]
    expect((spec.spec ?? spec).steps[0].autoApproveTools).toEqual([
      "read_links",
    ])
  })

  it("names a step by its number in any other refusal, capitalised", async () => {
    const raw =
      'step 1 (Gather): "gather" returns nothing for the next step to read'
    state.promote.mockRejectedValueOnce(
      new DittoHTTPError(400, `HTTP 400: ${raw}`, {
        payload: { code: "workflow_invalid", message: raw, status: 400 },
      })
    )
    render(() => (
      <WorkflowEditor
        seedName="Research"
        seedSteps={[
          { type: "agentic", name: "Gather", outputKey: "gather", goal: "x" },
        ]}
        onDone={vi.fn()}
      />
    ))
    submit()
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Step 1: Step 1 returns nothing for the next step to read"
    )
  })

  it("never shows raw text for any other failure", async () => {
    state.promote.mockRejectedValueOnce(
      new DittoHTTPError(400, "HTTP 400: pq: violates check constraint", {
        payload: { code: "invalid_request", message: "pq: violates" },
      })
    )
    const closed = renderEditor()
    submit()
    await waitFor(() => expect(state.promote).toHaveBeenCalledTimes(1))
    // Said next to Create in the person's words (FB-77), never the raw text.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't create the workflow"
    )
    expect(screen.queryByText(/pq:/)).toBeNull()
    expect(closed).not.toHaveBeenCalled()
  })
})

describe("the editor opened on a draft from a chat", () => {
  const source = { sessionId: "main", pairIds: ["pair-1"] }
  function renderFromChat(toolsNotInTrace: string[] = []) {
    render(() => (
      <WorkflowEditor
        fromChat
        seedName="Weekly PR digest"
        seedInputs={[
          {
            name: "repo",
            type: "string",
            required: false,
            default: "ditto-app",
            description: "",
          },
        ]}
        seedSteps={[
          {
            type: "script",
            script: "return tools.read_links({ urls: [inputs.repo] })",
            autoApproveTools: ["read_links"],
          },
        ]}
        source={source}
        toolsNotInTrace={toolsNotInTrace}
        onDone={vi.fn()}
      />
    ))
  }

  it("leads with the draft's name and nothing generic", () => {
    renderFromChat()
    expect(
      screen.getByRole("heading", { name: "Weekly PR digest" })
    ).toBeVisible()
    expect(screen.getByText("From your chat · review and create")).toBeVisible()
    expect(screen.queryByText(/One or more steps Ditto runs/)).toBeNull()
    expect(screen.queryByText(/autosave as a draft/)).toBeNull()
    expect(screen.queryByText(/Describe it, and Ditto drafts/)).toBeNull()
    expect(screen.queryByText(/Also uses/)).toBeNull()
    expect(
      screen.getByRole("button", { name: "Change something…" })
    ).toHaveAttribute("aria-expanded", "false")
  })

  it("keeps the order: name, inputs, steps, when it runs, disclosure, Create", () => {
    renderFromChat(["notify_me"])
    expect(
      screen.getByText("Your chat didn't do this: sends you a notification")
    ).toBeVisible()
    // The name is the title: there is no second Name field.
    expect(
      screen.queryByPlaceholderText("e.g. Weekly research digest")
    ).toBeNull()
    const order = [
      screen.getByRole("heading", { name: "Weekly PR digest" }),
      screen.getByRole("region", { name: "Things that change each time" }),
      screen.getByText("Steps"),
      screen.getByText("When it runs"),
      screen.getByText(/Runs on its own without asking/),
      screen.getByRole("button", { name: "Create workflow" }),
    ]
    for (let i = 1; i < order.length; i++) {
      expect(
        order[i - 1].compareDocumentPosition(order[i]) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    }
  })

  it("names tools beyond the chat on the step that uses them, and says what repeats", () => {
    render(() => (
      <WorkflowEditor
        fromChat
        seedName="PR digest"
        seedSteps={[
          {
            type: "agentic",
            goal: "Gather PRs",
            allowedTools: ["github__list_pull_requests"],
          },
          {
            type: "script",
            script: 'return tools.slack__send_message({ channel: "#eng" })',
          },
        ]}
        source={source}
        toolsNotInTrace={["github__list_pull_requests", "slack__send_message"]}
        onDone={vi.fn()}
      />
    ))
    expect(
      screen.getByText("Your chat didn't do this: reads from GitHub")
    ).toBeVisible()
    expect(
      screen.getByText(
        "Posts to Slack every time it runs. Your chat didn't do this."
      )
    ).toBeVisible()
    // Never the raw tool name, nothing floating under the title, and never
    // the old wording, which didn't say the chat never did it.
    expect(screen.queryByText(/slack send message/i)).toBeNull()
    expect(screen.getAllByText(/^Your chat didn't do this:/)).toHaveLength(1)
    expect(screen.queryByText(/Also uses/)).toBeNull()
  })

  it("shows each input as one line, with Edit opening the form", () => {
    renderFromChat()
    const inputs = screen.getByRole("region", {
      name: "Things that change each time",
    })
    expect(inputs).toHaveTextContent("Repo · ditto-app")
    expect(within(inputs).queryByLabelText("Name")).toBeNull()
    fireEvent.click(
      within(inputs).getByRole("button", {
        name: "Edit the things that change each time",
      })
    )
    flush()
    expect(
      within(
        screen.getByRole("region", { name: "Things that change each time" })
      ).getByLabelText("Name")
    ).toHaveValue("Repo")
  })

  it.each([
    { key: "Enter", isComposing: true, keyCode: 13 },
    { key: "Escape", isComposing: true, keyCode: 27 },
    { key: "Enter", isComposing: false, keyCode: 229 },
    { key: "Escape", isComposing: false, keyCode: 229 },
  ])(
    "keeps the workflow title editable on IME $key ($keyCode)",
    async (keys) => {
      renderFromChat()
      fireEvent.click(screen.getByRole("button", { name: "Weekly PR digest" }))
      flush()
      await Promise.resolve()
      const field = screen.getByLabelText("Workflow name")
      fireEvent.input(field, { target: { value: "週報" } })
      flush()
      // Reproduce the Settings Escape shortcut outside the editor.
      const blurOnEscape = (event: KeyboardEvent) => {
        if (event.key === "Escape" && !event.defaultPrevented) field.blur()
      }
      window.addEventListener("keydown", blurOnEscape)
      try {
        expect(fireEvent.keyDown(field, keys)).toBe(true)
      } finally {
        window.removeEventListener("keydown", blurOnEscape)
      }
      flush()
      expect(field).toHaveFocus()
      expect(field).toHaveValue("週報")
      fireEvent.keyDown(field, { key: keys.key })
      flush()
      const name = keys.key === "Enter" ? "週報" : "Weekly PR digest"
      expect(screen.getByRole("heading", { name })).toBeVisible()
      await Promise.resolve()
      expect(screen.getByRole("button", { name })).toHaveFocus()
    }
  )

  it("does not close or reopen the workflow title on held Enter", async () => {
    renderFromChat()
    fireEvent.click(screen.getByRole("button", { name: "Weekly PR digest" }))
    flush()
    await Promise.resolve()
    const field = screen.getByLabelText("Workflow name")
    const held = { key: "Enter", repeat: true }
    expect(fireEvent.keyDown(field, held)).toBe(false)
    flush()
    expect(field).toHaveFocus()

    fireEvent.input(field, { target: { value: "Monday digest" } })
    flush()
    fireEvent.keyDown(field, { key: "Enter" })
    flush()
    await Promise.resolve()
    const title = screen.getByRole("button", { name: "Monday digest" })
    expect(title).toHaveFocus()
    expect(fireEvent.keyDown(title, held)).toBe(false)
    expect(fireEvent.keyDown(title, { key: "Enter" })).toBe(true)
  })

  it("keeps focus on the next control when leaving the workflow title", async () => {
    renderFromChat()
    fireEvent.click(screen.getByRole("button", { name: "Weekly PR digest" }))
    flush()
    await Promise.resolve()
    const field = screen.getByLabelText("Workflow name")
    expect(field).toHaveFocus()
    fireEvent.input(field, { target: { value: "Monday digest" } })
    flush()
    const next = screen.getByRole("button", { name: "Show technical details" })
    next.focus()
    flush()
    await Promise.resolve()
    expect(screen.getByRole("heading", { name: "Monday digest" })).toBeVisible()
    expect(next).toHaveFocus()
  })

  it("renames the workflow from its title", async () => {
    renderFromChat()
    fireEvent.click(screen.getByRole("button", { name: "Weekly PR digest" }))
    flush()
    const field = screen.getByLabelText("Workflow name")
    fireEvent.input(field, { target: { value: "Monday digest" } })
    flush()
    fireEvent.keyDown(field, { key: "Enter" })
    flush()
    expect(screen.getByRole("heading", { name: "Monday digest" })).toBeVisible()
    // Clearing it and leaving keeps the name it had.
    fireEvent.click(screen.getByRole("button", { name: "Monday digest" }))
    flush()
    fireEvent.input(screen.getByLabelText("Workflow name"), {
      target: { value: "  " },
    })
    flush()
    fireEvent.keyDown(screen.getByLabelText("Workflow name"), { key: "Enter" })
    flush()
    expect(screen.getByRole("heading", { name: "Monday digest" })).toBeVisible()
  })

  it("sums a code step up by what it calls, with the code behind the technical details", () => {
    renderFromChat()
    const step = screen.getByRole("region", { name: "Step 1" })
    expect(within(step).getByText("Reads web pages")).toBeVisible()
    expect(within(step).queryByLabelText("Code for step 1")).toBeNull()
    // Nothing about code until it is asked for.
    expect(
      within(step).queryByRole("button", { name: "Show the code for step 1" })
    ).toBeNull()
    fireEvent.click(
      screen.getByRole("button", { name: "Show technical details" })
    )
    flush()
    fireEvent.click(
      within(step).getByRole("button", { name: "Show the code for step 1" })
    )
    flush()
    expect(within(step).getByLabelText("Code for step 1")).toHaveValue(
      "return tools.read_links({ urls: [inputs.repo] })"
    )
    fireEvent.click(within(step).getByRole("button", { name: "Hide code" }))
    flush()
    expect(within(step).queryByLabelText("Code for step 1")).toBeNull()
  })

  it("shows what each step does and nothing about how it is built, until asked", () => {
    const seed = () => (
      <WorkflowEditor
        seedName="Weekly meal plan"
        seedSteps={[
          {
            type: "script",
            name: "Recall what you like to eat",
            script: 'return tools.search_memories({ queries: ["food"] })',
          },
          {
            type: "agentic",
            name: "Plan dinners",
            goal: "Plan seven dinners.",
          },
        ]}
        onDone={vi.fn()}
      />
    )
    render(seed)
    const first = screen.getByRole("region", {
      name: "Recall what you like to eat",
    })
    // A step done in code is a sentence; a step told in words stays editable.
    expect(within(first).getByText("Searches your memories")).toBeVisible()
    expect(within(first).queryByLabelText("Code for step 1")).toBeNull()
    expect(screen.getByLabelText("Goal for step 2")).toHaveValue(
      "Plan seven dinners."
    )
    expect(screen.queryByRole("group", { name: "How step 1 runs" })).toBeNull()
    expect(screen.queryByText(/graph editor/)).toBeNull()

    fireEvent.click(
      screen.getByRole("button", { name: "Show technical details" })
    )
    flush()
    expect(within(first).getByLabelText("Code for step 1")).toBeVisible()
    expect(screen.getByRole("group", { name: "How step 1 runs" })).toBeVisible()
    expect(screen.getByText(/Open the graph editor/)).toBeVisible()

    // Asked for once, it stays for the next workflow on this device.
    cleanup()
    render(seed)
    expect(screen.getByLabelText("Code for step 1")).toBeVisible()
    fireEvent.click(
      screen.getByRole("button", { name: "Hide technical details" })
    )
    flush()
    expect(screen.queryByLabelText("Code for step 1")).toBeNull()
  })

  it("prefills When it runs from the chat and says so", () => {
    render(() => (
      <WorkflowEditor
        fromChat
        seedName="Weekly PR digest"
        seedSteps={[{ type: "agentic", goal: "Gather PRs" }]}
        seedSchedule={{
          runMode: "cron",
          cronExpr: "0 9 * * 1",
          timezone: "",
          suggestedNote: "Mondays at 9:00",
        }}
        source={source}
        onDone={vi.fn()}
      />
    ))
    expect(screen.getByLabelText("On a schedule")).toBeChecked()
    expect(screen.getByText("Mondays at 9:00")).toBeVisible()
    expect(screen.getByText("Suggested from your chat")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Edit when it runs" }))
    flush()
    expect(
      screen.queryByRole("button", { name: "Edit when it runs" })
    ).toBeNull()
    fireEvent.click(screen.getByLabelText("Only when I start it"))
    flush()
    expect(screen.queryByText("Suggested from your chat")).toBeNull()
  })

  it("does not guess a schedule from the name", () => {
    render(() => (
      <WorkflowEditor
        fromChat
        seedName="Weekly PR digest"
        seedSteps={[{ type: "agentic", goal: "Gather PRs" }]}
        source={source}
        onDone={vi.fn()}
      />
    ))
    expect(screen.getByLabelText("Only when I start it")).toBeChecked()
    expect(screen.queryByText("Suggested from your chat")).toBeNull()
  })

  it("Change something… redrafts from the same chat with the change", async () => {
    state.synthesizeFromThread.mockResolvedValue({
      ok: {
        outline: [],
        name: "Weekly PR digest",
        description: "",
        steps: [
          {
            name: "Gather",
            key: "",
            kind: "agentic",
            goal: "Gather PRs and email me",
            script: "",
            outputKey: "",
            control: null,
            allowedTools: [],
            autoApproveTools: ["send_email"],
            onError: "stop",
            condition: null,
          },
        ],
        edges: [],
        inputSchema: [],
        issues: [],
        model: "",
        attempts: 1,
        ok: true,
        source,
        toolsNotInTrace: ["send_email"],
      },
    })
    renderFromChat()
    fireEvent.click(screen.getByRole("button", { name: "Change something…" }))
    flush()
    fireEvent.input(screen.getByLabelText("What should change?"), {
      target: { value: "also email me the result" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Redraft" }))
    flush()
    await waitFor(() =>
      expect(screen.getByText("Gather PRs and email me")).toBeVisible()
    )
    expect(state.synthesizeFromThread.mock.calls[0].slice(0, 2)).toEqual([
      "workflow-user",
      {
        sessionId: "main",
        pairIds: ["pair-1"],
        request: "also email me the result",
        entry: undefined,
      },
    ])
    // Folded away again, with what the new draft adds said on its step.
    expect(screen.queryByLabelText("What should change?")).toBeNull()
    expect(
      screen.getByText("Sends an email every time it runs, without asking.")
    ).toBeVisible()
  })
})

describe("creating a workflow once", () => {
  const source = { sessionId: "main", pairIds: ["pair-1"] }
  function renderReview(
    opts: {
      schedule?: boolean
      entry?: "chip" | "recommendation"
      draftId?: string
    } = {}
  ) {
    const onSaved = vi.fn()
    const onCreated = vi.fn()
    const onDone = vi.fn()
    render(() => (
      <WorkflowEditor
        fromChat
        entry={opts.entry ?? "chip"}
        seedDraftId={opts.draftId}
        seedName="Weekly PR digest"
        seedSteps={[{ type: "agentic", goal: "Gather the merged PRs" }]}
        seedSchedule={
          opts.schedule === false
            ? undefined
            : {
                runMode: "cron",
                cronExpr: "0 9 * * 1",
                timezone: "America/New_York",
                suggestedNote: "Mondays at 9:00",
              }
        }
        source={source}
        onSaved={onSaved}
        onCreated={onCreated}
        onDone={onDone}
      />
    ))
    return { onSaved, onCreated, onDone }
  }
  const press = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }))

  beforeEach(() => {
    state.promote.mockReset().mockResolvedValue({ id: "recipe-1" })
  })

  it("sends one key for the review, where it started, and whether it is scheduled", async () => {
    const { onSaved, onCreated } = renderReview()
    press("Create workflow")
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
    expect(state.promote).toHaveBeenCalledOnce()
    const spec = state.promote.mock.calls[0][0]
    expect(spec).toMatchObject({
      name: "Weekly PR digest",
      status: "active",
      source,
      entry: "chip",
      scheduled: true,
    })
    expect(spec.idempotencyKey).toMatch(/^wf-/)
    // The schedule carries a key of its own, derived from the review's.
    const schedule = state.createSchedule.mock.calls[0][0]
    expect(schedule).toMatchObject({
      recipeId: "recipe-1",
      cronExpr: "0 9 * * 1",
      timezone: "America/New_York",
    })
    expect(schedule.idempotencyKey.startsWith(spec.idempotencyKey)).toBe(true)
    expect(onSaved).toHaveBeenCalledWith({
      recipeId: "recipe-1",
      automationId: "schedule-1",
    })
    // The workflow became real exactly once: that is when its offer is
    // accepted, and what the created event reports.
    expect(onCreated).toHaveBeenCalledExactlyOnceWith("recipe-1")
    expect(state.track).toHaveBeenCalledWith("workflows", {
      action: "workflow_created",
      entry: "chip",
      scheduled: true,
    })
  })

  it("says a workflow built by hand is manual, with no schedule", async () => {
    const onSaved = vi.fn()
    render(() => (
      <WorkflowEditor
        seedName="Research"
        seedSteps={[{ type: "agentic", goal: "Original goal" }]}
        onSaved={onSaved}
        onDone={vi.fn()}
      />
    ))
    press("Create workflow")
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
    const spec = state.promote.mock.calls[0][0]
    expect(spec.scheduled).toBe(false)
    expect(spec).not.toHaveProperty("entry")
    expect(state.createSchedule).not.toHaveBeenCalled()
    expect(state.track).toHaveBeenCalledWith("workflows", {
      action: "workflow_created",
      entry: "manual",
      scheduled: false,
    })
  })

  it("never makes a second workflow when the schedule fails: a retry only saves the schedule", async () => {
    state.createSchedule
      .mockReset()
      .mockRejectedValueOnce(new Error("schedule service down"))
      .mockResolvedValue({ id: "schedule-1" })
    const { onSaved, onCreated, onDone } = renderReview()
    press("Create workflow")
    const message = await screen.findByText(
      "The workflow was created, but its schedule wasn't saved. Try again."
    )
    expect(message).toHaveAttribute("role", "alert")
    // The editor stays open, and says nothing that isn't true: no error text,
    // no "Create workflow", no "Cancel" (it exists now).
    expect(onDone).not.toHaveBeenCalled()
    expect(onSaved).not.toHaveBeenCalled()
    expect(screen.queryByText(/schedule service down/)).toBeNull()
    expect(screen.queryByRole("button", { name: "Create workflow" })).toBeNull()
    expect(onCreated).toHaveBeenCalledExactlyOnceWith("recipe-1")
    // The failure is said here, so it isn't also a toast.
    expect(state.scheduleHookOptions[0]).toMatchObject({ quietError: true })

    press("Save schedule")
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
    // One workflow write in all; two schedule writes under the same key.
    expect(state.promote).toHaveBeenCalledOnce()
    expect(state.createSchedule).toHaveBeenCalledTimes(2)
    expect(state.createSchedule.mock.calls[1][0].recipeId).toBe("recipe-1")
    expect(state.createSchedule.mock.calls[1][0].idempotencyKey).toBe(
      state.createSchedule.mock.calls[0][0].idempotencyKey
    )
    expect(onSaved).toHaveBeenCalledWith({
      recipeId: "recipe-1",
      automationId: "schedule-1",
    })
    expect(onCreated).toHaveBeenCalledOnce()
    // Created once, reported once.
    expect(
      state.track.mock.calls.filter(
        ([, props]) => props.action === "workflow_created"
      )
    ).toHaveLength(1)
  })

  it("updates the workflow it already created if it was edited before the retry", async () => {
    state.createSchedule
      .mockReset()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValue({ id: "schedule-1" })
    const { onSaved } = renderReview()
    press("Create workflow")
    await screen.findByText(/its schedule wasn't saved/)
    // The first write was a create; a changed workflow is written to the
    // same id, never created again, and never turned back into a draft.
    fireEvent.click(screen.getByRole("button", { name: "Edit step 1" }))
    flush()
    fireEvent.input(screen.getByLabelText("Goal for step 1"), {
      target: { value: "Gather the merged PRs and their notes" },
    })
    flush()
    await new Promise((done) => setTimeout(done, 1_000))
    expect(state.create).not.toHaveBeenCalled()
    expect(state.update).not.toHaveBeenCalled()
    press("Save schedule")
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
    expect(state.promote).toHaveBeenCalledTimes(2)
    expect(state.promote.mock.calls[1][0]).toMatchObject({
      id: "recipe-1",
      spec: { status: "active" },
    })
    expect(state.promote.mock.calls[1][0].spec).not.toHaveProperty(
      "idempotencyKey"
    )
  })

  it("can open the created workflow without its schedule", async () => {
    state.createSchedule.mockReset().mockRejectedValue(new Error("down"))
    const { onSaved, onDone } = renderReview()
    press("Create workflow")
    await screen.findByText(/its schedule wasn't saved/)
    press("Open it without a schedule")
    expect(onSaved).toHaveBeenCalledWith({ recipeId: "recipe-1" })
    expect(onDone).toHaveBeenCalledOnce()
    expect(state.promote).toHaveBeenCalledOnce()
  })

  // FB-77: Create gave no sign of what it was doing, so a slow save looked
  // stuck. Each write it makes is shown as it runs, a slow one says so, and a
  // failure says why with its reference and a way to try again.
  const settle = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve()
    flush()
  }
  const savePhase = (phase: string) =>
    document.querySelector(
      `[data-testid="workflow-save-progress"] [data-phase="${phase}"]`
    )

  it("shows each write while Create runs, and says when it is slow", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      const recipe = deferred<{ id: string }>()
      const schedule = deferred<{ id: string }>()
      state.promote.mockReset().mockReturnValueOnce(recipe.promise)
      state.createSchedule.mockReset().mockReturnValueOnce(schedule.promise)
      const { onSaved } = renderReview()
      press("Create workflow")
      flush()
      await settle()
      const status = screen.getByRole("status", {
        name: "Creating your workflow",
      })
      expect(status).toHaveTextContent("Creating the workflow")
      expect(status).toHaveTextContent("Saving its schedule")
      expect(savePhase("workflow")).toHaveAttribute("data-state", "active")
      expect(savePhase("workflow")).toHaveAttribute("aria-current", "step")
      expect(savePhase("schedule")).toHaveAttribute("data-state", "pending")
      expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled()
      expect(screen.queryByTestId("workflow-save-slow")).toBeNull()

      recipe.resolve({ id: "recipe-1" })
      await settle()
      expect(savePhase("workflow")).toHaveAttribute("data-state", "done")
      expect(savePhase("schedule")).toHaveAttribute("data-state", "active")

      vi.advanceTimersByTime(8_000)
      flush()
      expect(screen.getByTestId("workflow-save-slow")).toHaveTextContent(
        "This is taking longer than usual."
      )

      schedule.resolve({ id: "schedule-1" })
      await settle()
      expect(onSaved).toHaveBeenCalledOnce()
      expect(screen.queryByTestId("workflow-save-progress")).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("says why Create failed, with its reference, and pressing it again creates it once", async () => {
    state.promote
      .mockReset()
      .mockRejectedValueOnce(
        new DittoHTTPError(500, "HTTP 500: upstream exploded", {
          payload: { code: "internal", status: 500 },
          referenceId: "ref-500",
        })
      )
      .mockResolvedValue({ id: "recipe-1" })
    const { onSaved, onCreated } = renderReview({ schedule: false })
    press("Create workflow")
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Couldn't create the workflow")
    expect(alert).toHaveTextContent("Reference: ref-500")
    expect(screen.queryByText(/upstream exploded/)).toBeNull()
    expect(screen.queryByTestId("workflow-save-progress")).toBeNull()
    expect(onSaved).not.toHaveBeenCalled()
    // Said here, so the mutation raises no toast as well.
    expect(state.saveHookOptions[0]).toMatchObject({ quietError: true })
    // Never "Try again", which would sit right beside "Try it".
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
    const retry = screen.getByRole("button", { name: "Create workflow" })
    expect(retry.getAttribute("aria-describedby")).toContain("wf-save-failure")

    fireEvent.click(within(alert).getByRole("button", { name: "Copy details" }))
    flush()
    await waitFor(() => expect(state.copied).toHaveLength(1))
    expect(state.copied[0]).toContain("Reference: ref-500")

    press("Create workflow")
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
    expect(screen.queryByRole("alert")).toBeNull()
    // The same key both times: the retry cannot make a second workflow.
    expect(state.promote).toHaveBeenCalledTimes(2)
    expect(state.promote.mock.calls[1][0].idempotencyKey).toBe(
      state.promote.mock.calls[0][0].idempotencyKey
    )
    expect(onCreated).toHaveBeenCalledExactlyOnceWith("recipe-1")
  })

  it("gives the reference when only the schedule failed", async () => {
    state.createSchedule.mockReset().mockRejectedValueOnce(
      new DittoHTTPError(503, "HTTP 503: scheduler", {
        payload: { code: "unavailable", status: 503 },
        referenceId: "ref-sched",
      })
    )
    renderReview()
    press("Create workflow")
    await screen.findByText(/its schedule wasn't saved/)
    expect(screen.getByTestId("workflow-save-ref")).toHaveTextContent(
      "Reference: ref-sched"
    )
    // One alert: the sentence about the schedule.
    expect(screen.getAllByRole("alert")).toHaveLength(1)
  })

  it("continues a draft that was kept while the person was elsewhere", async () => {
    const { onSaved } = renderReview({ schedule: false, draftId: "kept-1" })
    press("Create workflow")
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
    // Promoted in place: no second row.
    expect(state.promote.mock.calls[0][0]).toMatchObject({
      id: "kept-1",
      spec: { status: "active", scheduled: false },
    })
    expect(state.create).not.toHaveBeenCalled()
  })

  it("shows the schedule's timezone next to the schedule", () => {
    renderReview()
    const line = document.querySelector("[data-suggested-schedule]")
    expect(line).toHaveTextContent(
      "Mondays at 9:00 · America/New York · Suggested from your chat"
    )
    // A schedule the person sets themselves says it too.
    cleanup()
    render(() => (
      <WorkflowEditor
        seedName="Research"
        seedSteps={[{ type: "agentic", goal: "Original goal" }]}
        seedSchedule={{
          runMode: "cron",
          cronExpr: "0 9 * * *",
          timezone: "Europe/Berlin",
        }}
        onDone={vi.fn()}
      />
    ))
    expect(
      screen.getByText(
        "Runs on a repeating schedule. Times are in Europe/Berlin."
      )
    ).toBeVisible()
    fireEvent.click(screen.getByLabelText("Only when I start it"))
    flush()
    expect(screen.getByText("Runs only when you start it.")).toBeVisible()
    expect(screen.queryByText(/Times are in/)).toBeNull()
  })

  it("doesn't repeat a timezone the chat's note already names", () => {
    render(() => (
      <WorkflowEditor
        fromChat
        seedName="Digest"
        seedSteps={[{ type: "agentic", goal: "Gather" }]}
        seedSchedule={{
          runMode: "cron",
          cronExpr: "0 9 * * 1",
          timezone: "America/Chicago",
          suggestedNote: "Weekly on Mon at 9:00 AM (America/Chicago)",
        }}
        onDone={vi.fn()}
      />
    ))
    expect(document.querySelector("[data-schedule-timezone]")).toBeNull()
    expect(
      document.querySelector("[data-suggested-schedule]")
    ).toHaveTextContent(
      "Weekly on Mon at 9:00 AM (America/Chicago) · Suggested from your chat"
    )
  })
})

describe("apps a workflow needs", () => {
  function renderWithSlack() {
    render(() => (
      <WorkflowEditor
        fromChat
        seedName="Digest"
        seedSteps={[
          {
            type: "agentic",
            goal: "Gather PRs",
            allowedTools: ["github__list_pull_requests"],
          },
          {
            type: "agentic",
            goal: "Post it",
            allowedTools: ["slack__send_message"],
            autoApproveTools: ["slack__send_message"],
          },
        ]}
        onDone={vi.fn()}
      />
    ))
  }
  const steps = () => document.querySelectorAll("[data-step-card]")

  it("says which app isn't connected on the step that needs it, and never blocks Create silently", () => {
    // GitHub is connected; nothing of Slack's is in the catalog.
    state.toolCatalog = [
      { name: "search_web" },
      { name: "github__get_pull_request" },
    ]
    renderWithSlack()
    const second = steps()[1] as HTMLElement
    expect(second.querySelector("[data-connect-app]")).toHaveTextContent(
      "Connect Slack to use this."
    )
    expect(
      within(second).getByRole("button", { name: "Connect Slack" })
    ).toBeVisible()
    // GitHub has a tool in the catalog (another one): connected.
    expect(steps()[0].querySelector("[data-connect-app]")).toBeNull()
    // Create still works, and says what will happen.
    const note = screen.getByText(
      "Slack isn't connected yet. You can create this now; runs will stop where it's needed until you connect it."
    )
    const create = screen.getByRole("button", { name: "Create workflow" })
    expect(create).not.toBeDisabled()
    expect(create.getAttribute("aria-describedby")).toContain(note.id)
  })

  it("claims nothing before the catalog has loaded, or once the app is connected", () => {
    state.toolCatalog = undefined
    renderWithSlack()
    expect(document.querySelector("[data-connect-app]")).toBeNull()
    expect(document.querySelector("[data-missing-apps]")).toBeNull()
    cleanup()
    state.toolCatalog = [
      { name: "github__list_pull_requests" },
      { name: "slack__send_message" },
    ]
    renderWithSlack()
    expect(document.querySelector("[data-connect-app]")).toBeNull()
    expect(document.querySelector("[data-missing-apps]")).toBeNull()
  })

  it("schedules a chat-originated workflow in the created recipe's space even before activeGraph resolves", async () => {
    state.graph = {
      alias: "work-7e683d",
      kgID: "",
      ready: false,
      canWrite: false,
    }
    state.promote.mockResolvedValueOnce({
      id: "recipe-from-space-chat",
      kgId: "app_work_workflow-user",
    })
    state.createSchedule.mockResolvedValueOnce({ id: "auto-space-1" })
    try {
      render(() => (
        <WorkflowEditor
          fromChat
          source={{ sessionId: "space-chat-1", pairIds: ["p1"] }}
          seedName="Work Digest"
          seedSteps={[{ type: "agentic", goal: "Check overdue Jira issues" }]}
          seedSchedule={{
            runMode: "cron",
            cronExpr: "0 9 * * *",
            timezone: "UTC",
          }}
          onDone={vi.fn()}
        />
      ))
      fireEvent.click(screen.getByRole("button", { name: "Create workflow" }))
      await waitFor(() => expect(state.createSchedule).toHaveBeenCalledTimes(1))
      expect(state.createSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          recipeId: "recipe-from-space-chat",
          kgId: "app_work_workflow-user",
        })
      )
    } finally {
      state.graph = { alias: "main", kgID: "", ready: true, canWrite: true }
    }
  })

  it("refuses to schedule into Personal Main when create omits kgId while activeGraph is unresolved, and allows explicit empty kgId", async () => {
    state.graph = {
      alias: "work-7e683d",
      kgID: "",
      ready: false,
      canWrite: false,
    }
    state.promote.mockResolvedValueOnce({ id: "recipe-missing-kg" })
    try {
      render(() => (
        <WorkflowEditor
          fromChat
          source={{ sessionId: "space-chat-2", pairIds: ["p1"] }}
          seedName="Work Digest"
          seedSteps={[{ type: "agentic", goal: "Check overdue Jira issues" }]}
          seedSchedule={{
            runMode: "cron",
            cronExpr: "0 9 * * *",
            timezone: "UTC",
          }}
          onDone={vi.fn()}
        />
      ))
      fireEvent.click(screen.getByRole("button", { name: "Create workflow" }))
      await waitFor(() => expect(state.promote).toHaveBeenCalledTimes(1))
      expect(state.createSchedule).not.toHaveBeenCalled()
      cleanup()

      state.promote.mockResolvedValueOnce({
        id: "recipe-explicit-main",
        kgId: "",
      })
      state.createSchedule.mockResolvedValueOnce({ id: "auto-main-1" })
      render(() => (
        <WorkflowEditor
          fromChat
          source={{ sessionId: "main-chat-1", pairIds: ["p1"] }}
          seedName="Main Digest"
          seedSteps={[{ type: "agentic", goal: "Check personal tasks" }]}
          seedSchedule={{
            runMode: "cron",
            cronExpr: "0 9 * * *",
            timezone: "UTC",
          }}
          onDone={vi.fn()}
        />
      ))
      fireEvent.click(screen.getByRole("button", { name: "Create workflow" }))
      await waitFor(() => expect(state.createSchedule).toHaveBeenCalledTimes(1))
      expect(state.createSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          recipeId: "recipe-explicit-main",
          kgId: "",
        })
      )
    } finally {
      state.graph = { alias: "main", kgID: "", ready: true, canWrite: true }
    }
  })
})

describe("a one-time run's time", () => {
  const local = (offsetMs: number) =>
    toLocalInput(new Date(Date.now() + offsetMs).toISOString())
  const HOUR = 3_600_000
  const timeField = () =>
    document.querySelector<HTMLInputElement>('input[type="datetime-local"]')!
  const pickTime = (value: string) => {
    fireEvent.input(timeField(), { target: { value } })
    flush()
  }
  const button = (name: string) => screen.getByRole("button", { name })

  const renderNew = () => {
    render(() => (
      <WorkflowEditor
        seedName="One-time report"
        seedSteps={[{ type: "agentic", goal: "Compile report" }]}
        onDone={vi.fn()}
      />
    ))
    fireEvent.click(screen.getByRole("radio", { name: "Once, at a time" }))
    flush()
  }

  const savedAt = "2026-12-10T09:00:20.000Z"
  const renderSaved = (seed: { timezone?: string } = {}) =>
    render(() => (
      <WorkflowEditor
        seedName="One-time report"
        seedSteps={[{ type: "agentic", goal: "Compile report" }]}
        seedSchedule={{
          runMode: "once",
          runAt: toLocalInput(savedAt),
          timezone: seed.timezone ?? "UTC",
        }}
        existing={{
          recipeId: "recipe-1",
          automationId: "auto-1",
          kgId: "",
          keepAutomation: {
            name: "One-time report",
            triggerType: "once",
            cronExpr: "",
            runAt: savedAt,
            timezone: seed.timezone ?? "UTC",
            executionMode: "recipe",
            recipeId: "recipe-1",
          },
        }}
        onDone={vi.fn()}
      />
    ))

  afterEach(() => {
    vi.useRealTimers()
  })

  it("asks for a later time at the field, and creates nothing until then", async () => {
    renderNew()
    pickTime(local(-HOUR))
    expect(timeField()).toHaveAttribute("aria-invalid", "true")
    expect(timeField()).toHaveAccessibleDescription(
      "Pick a time in the future."
    )
    expect(button("Create workflow")).toBeDisabled()
    fireEvent.submit(timeField().closest("form")!)
    flush()
    await Promise.resolve()
    expect(state.promote).not.toHaveBeenCalled()
    expect(state.createSchedule).not.toHaveBeenCalled()

    pickTime(local(HOUR))
    expect(timeField()).not.toHaveAttribute("aria-invalid")
    expect(screen.queryByText("Pick a time in the future.")).toBeNull()
    expect(button("Create workflow")).toBeEnabled()
  })

  it("says so when the time passes while the form is open", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
    vi.setSystemTime(new Date("2026-12-10T09:00:00Z"))
    renderNew()
    pickTime(local(2 * HOUR))
    expect(button("Create workflow")).toBeEnabled()
    vi.advanceTimersByTime(2 * HOUR + 1_000)
    flush()
    expect(timeField()).toHaveAttribute("aria-invalid", "true")
    expect(button("Create workflow")).toBeDisabled()
  })

  it("checks the time again on Create, for a computer that slept past it", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
    vi.setSystemTime(new Date("2026-12-10T09:00:00Z"))
    renderNew()
    pickTime(local(HOUR))
    // The clock jumps and no timer fires.
    vi.setSystemTime(new Date("2026-12-10T12:00:00Z"))
    fireEvent.submit(timeField().closest("form")!)
    flush()
    expect(state.promote).not.toHaveBeenCalled()
    expect(state.create).not.toHaveBeenCalled()
    expect(timeField()).toHaveAttribute("aria-invalid", "true")
  })

  it("saves the rest of a workflow whose one-time run has passed", async () => {
    state.updateSchedule.mockClear()
    renderSaved()
    expect(timeField()).not.toHaveAttribute("aria-invalid")
    expect(timeField()).toHaveAccessibleDescription(
      "This time has passed. Pick a later one to run it again."
    )
    fireEvent.click(button("Save workflow"))
    await waitFor(() => expect(state.updateSchedule).toHaveBeenCalledOnce())
    // The time exactly as it was, seconds included, and nothing turned on.
    const { spec } = state.updateSchedule.mock.calls[0][0]
    expect(spec.runAt).toBe(savedAt)
    expect(spec).not.toHaveProperty("enabled")
  })

  it("turns the run on again when a later time is picked, but not a passed one", async () => {
    state.updateSchedule.mockClear()
    renderSaved()
    pickTime(local(-HOUR))
    expect(button("Save workflow")).toBeDisabled()
    const later = local(HOUR)
    pickTime(later)
    fireEvent.click(button("Save workflow"))
    await waitFor(() => expect(state.updateSchedule).toHaveBeenCalledOnce())
    expect(state.updateSchedule.mock.calls[0][0].spec).toMatchObject({
      runAt: new Date(later).toISOString(),
      enabled: true,
    })
  })

  it("names the zone the field is in, not the one the workflow was saved with", () => {
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
    renderSaved({ timezone: "Pacific/Chatham" })
    expect(
      screen.getByText(
        `Runs once at the time you pick. Times are in ${here.replace(/_/g, " ")}.`
      )
    ).toBeInTheDocument()
  })
})

describe("a repeating schedule's end time", () => {
  const HOUR = 3_600_000
  const local = (offsetMs: number) =>
    toLocalInput(new Date(Date.now() + offsetMs).toISOString())
  const endField = () => screen.getByLabelText("End time (optional)")
  const pickEnd = (value: string) => {
    fireEvent.input(endField(), { target: { value } })
    flush()
  }
  const button = (name: string) => screen.getByRole("button", { name })
  const problem = "Pick an end time in the future."

  const renderNew = () => {
    render(() => (
      <WorkflowEditor
        seedName="Weekly report"
        seedSteps={[{ type: "agentic", goal: "Compile report" }]}
        onDone={vi.fn()}
      />
    ))
    fireEvent.click(screen.getByRole("radio", { name: "On a schedule" }))
    flush()
  }

  const savedEnd = "2026-12-10T09:00:20.000Z"
  const renderEnded = () =>
    render(() => (
      <WorkflowEditor
        seedName="Weekly report"
        seedSteps={[{ type: "agentic", goal: "Compile report" }]}
        seedSchedule={{
          runMode: "cron",
          cronExpr: "0 9 * * 1",
          timezone: "UTC",
          expiresAt: toLocalInput(savedEnd),
        }}
        existing={{
          recipeId: "recipe-1",
          automationId: "auto-1",
          kgId: "",
          keepAutomation: {
            name: "Weekly report",
            triggerType: "cron",
            cronExpr: "0 9 * * 1",
            timezone: "UTC",
            executionMode: "recipe",
            recipeId: "recipe-1",
            expiresAt: savedEnd,
          },
        }}
        onDone={vi.fn()}
      />
    ))

  beforeEach(() => {
    state.updateSchedule.mockClear()
    state.create.mockClear()
    state.promote.mockClear()
    state.createSchedule.mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("asks for a later end at the field, and creates nothing until then", async () => {
    renderNew()
    pickEnd(local(-HOUR))
    expect(endField()).toHaveAttribute("aria-invalid", "true")
    expect(endField()).toHaveAccessibleDescription(problem)
    expect(button("Create workflow")).toBeDisabled()
    fireEvent.submit(endField().closest("form")!)
    flush()
    await Promise.resolve()
    expect(state.create).not.toHaveBeenCalled()
    expect(state.promote).not.toHaveBeenCalled()
    expect(state.createSchedule).not.toHaveBeenCalled()

    pickEnd(local(HOUR))
    expect(endField()).not.toHaveAttribute("aria-invalid")
    expect(button("Create workflow")).toBeEnabled()

    pickEnd("")
    expect(button("Create workflow")).toBeEnabled()
  })

  it("says so when the end passes while the form is open", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
    vi.setSystemTime(new Date("2026-12-10T09:00:00Z"))
    renderNew()
    pickEnd(local(2 * HOUR))
    expect(button("Create workflow")).toBeEnabled()
    vi.advanceTimersByTime(2 * HOUR + 1_000)
    flush()
    expect(endField()).toHaveAttribute("aria-invalid", "true")
    expect(button("Create workflow")).toBeDisabled()
  })

  it("ignores the end of a schedule that is no longer chosen", () => {
    renderNew()
    pickEnd(local(-HOUR))
    fireEvent.click(screen.getByRole("radio", { name: "Only when I start it" }))
    flush()
    expect(screen.queryByText(problem)).toBeNull()
    expect(button("Create workflow")).toBeEnabled()
  })

  it("saves the rest of a workflow whose schedule has ended", async () => {
    renderEnded()
    expect(endField()).not.toHaveAttribute("aria-invalid")
    expect(endField()).toHaveAccessibleDescription(
      "This end time has passed. Pick a later one to start the schedule again."
    )
    fireEvent.click(button("Save workflow"))
    await waitFor(() => expect(state.updateSchedule).toHaveBeenCalledOnce())
    // Exactly as it was, seconds included: the backend takes no other past end.
    expect(state.updateSchedule.mock.calls[0][0].spec.expiresAt).toBe(savedEnd)
    // The workflow's own notice covers both saves.
    expect(state.updateHookOptions).toMatchObject({ quietSuccess: true })
  })

  it("won't swap an ended schedule's end for another past one", async () => {
    renderEnded()
    pickEnd(local(-HOUR))
    expect(button("Save workflow")).toBeDisabled()
    const later = local(HOUR)
    pickEnd(later)
    fireEvent.click(button("Save workflow"))
    await waitFor(() => expect(state.updateSchedule).toHaveBeenCalledOnce())
    expect(state.updateSchedule.mock.calls[0][0].spec.expiresAt).toBe(
      new Date(later).toISOString()
    )
  })
})

describe("bounded schedule run limits", () => {
  it("preserves stored maxRuns and expiresAt when saving an existing once-mode schedule", async () => {
    state.promote.mockResolvedValueOnce({ id: "recipe-once-1", kgId: "" })
    state.updateSchedule.mockResolvedValueOnce({ id: "auto-once-1" })

    render(() => (
      <WorkflowEditor
        seedName="One-time report"
        seedSteps={[{ type: "agentic", goal: "Compile report" }]}
        seedSchedule={{
          runMode: "once",
          runAt: "2126-12-10T09:00",
          timezone: "UTC",
        }}
        existing={{
          recipeId: "recipe-once-1",
          automationId: "auto-once-1",
          kgId: "",
          keepAutomation: {
            name: "One-time report",
            triggerType: "once",
            cronExpr: "",
            runAt: "2126-12-10T09:00:00.000Z",
            timezone: "UTC",
            executionMode: "recipe",
            recipeId: "recipe-once-1",
            maxRuns: 5,
            expiresAt: "2026-12-20T09:00:00.000Z",
          },
        }}
        onDone={vi.fn()}
      />
    ))

    fireEvent.click(screen.getByRole("button", { name: "Save workflow" }))
    await waitFor(() => expect(state.updateSchedule).toHaveBeenCalledTimes(1))
    expect(state.updateSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "auto-once-1",
        spec: expect.objectContaining({
          maxRuns: 5,
          expiresAt: "2026-12-20T09:00:00.000Z",
        }),
      })
    )
  })

  it("clears cron run limits and expiry when switching a bounded cron schedule to once mode", async () => {
    state.promote.mockResolvedValueOnce({ id: "recipe-cron-to-once", kgId: "" })
    state.updateSchedule.mockResolvedValueOnce({ id: "auto-cron-to-once" })

    render(() => (
      <WorkflowEditor
        seedName="Switched report"
        seedSteps={[{ type: "agentic", goal: "Compile report" }]}
        seedSchedule={{
          runMode: "cron",
          cronExpr: "0 9 * * *",
          timezone: "UTC",
          maxRuns: 5,
          expiresAt: "2026-12-20T09:00",
        }}
        existing={{
          recipeId: "recipe-cron-to-once",
          automationId: "auto-cron-to-once",
          kgId: "",
          keepAutomation: {
            name: "Switched report",
            triggerType: "cron",
            cronExpr: "0 9 * * *",
            timezone: "UTC",
            executionMode: "recipe",
            recipeId: "recipe-cron-to-once",
            maxRuns: 5,
            expiresAt: "2026-12-20T09:00:00.000Z",
          },
        }}
        onDone={vi.fn()}
      />
    ))

    fireEvent.click(screen.getByRole("radio", { name: "Once, at a time" }))
    flush()
    const runAtInput = document.querySelector(
      'input[type="datetime-local"]'
    ) as HTMLInputElement
    fireEvent.input(runAtInput, { target: { value: "2126-12-10T09:00" } })
    flush()

    fireEvent.click(screen.getByRole("button", { name: "Save workflow" }))
    await waitFor(() => expect(state.updateSchedule).toHaveBeenCalledTimes(1))
    expect(state.updateSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "auto-cron-to-once",
        spec: expect.objectContaining({
          triggerType: "once",
          maxRuns: 0,
          expiresAt: null,
        }),
      })
    )
  })

  describe("the run limit", () => {
    const problem =
      "To limit the runs, enter a whole number from 1 to 1000. For no limit, leave it blank."
    const daily = {
      runMode: "cron" as const,
      cronExpr: "0 9 * * *",
      timezone: "UTC",
    }
    const field = () =>
      screen.getByLabelText(/Stop after N runs/) as HTMLInputElement
    const type = (value: string) => {
      fireEvent.input(field(), { target: { value } })
      flush()
    }

    it.each(["0", "-3", "2.5", "1001"])(
      "asks beside the field when it is %s, and holds Create",
      (value) => {
        render(() => (
          <WorkflowEditor
            seedName="Bounded digest"
            seedSteps={[{ type: "agentic", goal: "Write digest" }]}
            seedSchedule={daily}
            onDone={vi.fn()}
          />
        ))
        const create = screen.getByRole("button", { name: "Create workflow" })
        type(value)
        expect(field()).toHaveAttribute("aria-invalid", "true")
        expect(field()).toHaveAccessibleDescription(problem)
        expect(create).toBeDisabled()

        for (const fine of ["1", "1000", ""]) {
          type(fine)
          expect(field()).not.toHaveAttribute("aria-invalid")
          expect(screen.queryByText(problem)).toBeNull()
          expect(create).toBeEnabled()
        }
      }
    )

    it.each([
      { saved: 0, shown: "" },
      { saved: 5000, shown: "5000" },
    ])("keeps a saved limit of $saved as it is", async ({ saved, shown }) => {
      state.promote.mockResolvedValueOnce({ id: "recipe-limit", kgId: "" })
      state.updateSchedule.mockResolvedValueOnce({ id: "auto-limit" })
      render(() => (
        <WorkflowEditor
          seedName="Saved digest"
          seedSteps={[{ type: "agentic", goal: "Write digest" }]}
          seedSchedule={{ ...daily, maxRuns: saved }}
          existing={{
            recipeId: "recipe-limit",
            automationId: "auto-limit",
            kgId: "",
            keepAutomation: {
              name: "Saved digest",
              triggerType: "cron",
              cronExpr: daily.cronExpr,
              timezone: "UTC",
              executionMode: "recipe",
              recipeId: "recipe-limit",
              maxRuns: saved,
            },
          }}
          onDone={vi.fn()}
        />
      ))
      expect(field().value).toBe(shown)
      expect(screen.queryByText(problem)).toBeNull()
      fireEvent.click(screen.getByRole("button", { name: "Save workflow" }))
      await waitFor(() => expect(state.updateSchedule).toHaveBeenCalledTimes(1))
      expect(state.updateSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          spec: expect.objectContaining({ maxRuns: saved }),
        })
      )
    })
  })

  it.each([
    ["- - * * *", "Pick a time."],
    ["- - 15 * *", "Pick a time."],
    ["0 9 - * *", "Enter a day from 1 to 31."],
    ["- * * * *", "Enter a minute from 0 to 59."],
    ["0 10 * *", "Pick a day."],
  ])("holds Create while the schedule is %s", (cronExpr, problem) => {
    render(() => (
      <WorkflowEditor
        seedName="Morning digest"
        seedSteps={[{ type: "agentic", goal: "Write digest" }]}
        seedSchedule={{ runMode: "cron", cronExpr, timezone: "UTC" }}
        onDone={vi.fn()}
      />
    ))
    expect(screen.getByText(problem)).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Create workflow" })
    ).toBeDisabled()
  })

  it("includes normalized run limits in the schedule idempotency key on retry", async () => {
    state.promote.mockResolvedValue({ id: "recipe-idem-1", kgId: "" })
    state.createSchedule
      .mockRejectedValueOnce(new Error("transient schedule failure"))
      .mockRejectedValueOnce(new Error("transient schedule failure"))
      .mockResolvedValueOnce({ id: "auto-idem-1" })

    render(() => (
      <WorkflowEditor
        seedName="Retry digest"
        seedSteps={[{ type: "agentic", goal: "Write digest" }]}
        seedSchedule={{
          runMode: "cron",
          cronExpr: "0 9 * * *",
          timezone: "UTC",
          maxRuns: 5,
        }}
        onDone={vi.fn()}
      />
    ))

    fireEvent.click(screen.getByRole("button", { name: "Create workflow" }))
    await waitFor(() => expect(state.createSchedule).toHaveBeenCalledTimes(1))
    const keyInitial = (
      state.createSchedule.mock.calls[0][0] as { idempotencyKey?: string }
    ).idempotencyKey

    // Retry unchanged: preserves the exact same idempotency key.
    fireEvent.click(
      await screen.findByRole("button", { name: "Save schedule" })
    )
    await waitFor(() => expect(state.createSchedule).toHaveBeenCalledTimes(2))
    const keyUnchanged = (
      state.createSchedule.mock.calls[1][0] as { idempotencyKey?: string }
    ).idempotencyKey
    expect(keyUnchanged).toBe(keyInitial)

    // Edit maxRuns and retry: must produce a distinct idempotency key.
    const input = screen.getByLabelText(/Stop after N runs/) as HTMLInputElement
    fireEvent.input(input, { target: { value: "8" } })
    flush()
    fireEvent.click(
      await screen.findByRole("button", { name: "Save schedule" })
    )
    await waitFor(() => expect(state.createSchedule).toHaveBeenCalledTimes(3))
    const keyEdited = (
      state.createSchedule.mock.calls[2][0] as { idempotencyKey?: string }
    ).idempotencyKey
    expect(keyEdited).not.toBe(keyInitial)
  })

  it("preserves maxRuns and expiresAt when saving an existing event-mode workflow", async () => {
    state.promote.mockResolvedValue({ id: "recipe-event-1", kgId: "" })
    const expiresAt = "2027-01-01T00:00:00.000Z"

    render(() => (
      <WorkflowEditor
        existing={{
          recipeId: "recipe-event-1",
          automationId: "auto-event-1",
          keepAutomation: {
            name: "Event triage",
            executionMode: "recipe",
            recipeId: "recipe-event-1",
            triggerType: "event",
            maxRuns: 10,
            expiresAt,
          },
        }}
        seedName="Event triage"
        seedSteps={[{ type: "agentic", goal: "Triage incoming event" }]}
        seedSchedule={{
          runMode: "event",
          maxRuns: 10,
          expiresAt,
        }}
        onDone={vi.fn()}
      />
    ))

    fireEvent.click(screen.getByRole("button", { name: "Save workflow" }))
    await waitFor(() => expect(state.updateSchedule).toHaveBeenCalledTimes(1))
    expect(state.updateSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "auto-event-1",
        spec: expect.objectContaining({
          triggerType: "event",
          maxRuns: 10,
          expiresAt,
        }),
      })
    )
  })

  it("deletes the schedule before updating the workflow when switching to manual with an unset required input", async () => {
    const order: string[] = []
    state.deleteSchedule.mockReset()
    state.deleteSchedule.mockImplementation(async () => {
      order.push("deleteSchedule")
    })
    state.promote.mockReset()
    state.promote.mockImplementation(async () => {
      order.push("updateRecipe")
      return { id: "recipe-sched-1", kgId: "" }
    })

    render(() => (
      <WorkflowEditor
        existing={{
          recipeId: "recipe-sched-1",
          automationId: "auto-sched-1",
          keepAutomation: {
            name: "Daily brief",
            executionMode: "recipe",
            recipeId: "recipe-sched-1",
            triggerType: "cron",
            cronExpr: "0 9 * * *",
            timezone: "UTC",
          },
        }}
        seedName="Daily brief"
        seedSteps={[{ type: "agentic", goal: "Summarize {{inputs.topic}}" }]}
        seedInputs={[
          {
            name: "topic",
            type: "string",
            required: true,
            description: "Topic to summarize",
          },
        ]}
        seedSchedule={{ runMode: "manual" }}
        onDone={vi.fn()}
      />
    ))

    fireEvent.click(screen.getByRole("button", { name: "Save workflow" }))
    await waitFor(() =>
      expect(order).toEqual(["deleteSchedule", "updateRecipe"])
    )
    expect(state.deleteSchedule).toHaveBeenCalledTimes(1)
    expect(state.deleteSchedule).toHaveBeenCalledWith("auto-sched-1")
  })

  it("does not repeat the pre-delete when retrying after a failed recipe update", async () => {
    state.deleteSchedule.mockReset()
    state.deleteSchedule.mockResolvedValue(undefined)
    state.promote.mockReset()
    state.promote
      .mockRejectedValueOnce(new Error("temporary save failure"))
      .mockResolvedValueOnce({ id: "recipe-sched-retry", kgId: "" })
    const onDone = vi.fn()

    render(() => (
      <WorkflowEditor
        existing={{
          recipeId: "recipe-sched-retry",
          automationId: "auto-sched-retry",
          keepAutomation: {
            name: "Daily brief",
            executionMode: "recipe",
            recipeId: "recipe-sched-retry",
            triggerType: "cron",
            cronExpr: "0 9 * * *",
            timezone: "UTC",
          },
        }}
        seedName="Daily brief"
        seedSteps={[{ type: "agentic", goal: "Summarize {{inputs.topic}}" }]}
        seedInputs={[
          {
            name: "topic",
            type: "string",
            required: true,
            description: "Topic to summarize",
          },
        ]}
        seedSchedule={{ runMode: "manual" }}
        onDone={onDone}
      />
    ))

    fireEvent.click(screen.getByRole("button", { name: "Save workflow" }))
    await waitFor(() => expect(state.promote).toHaveBeenCalledTimes(1))
    expect(state.deleteSchedule).toHaveBeenCalledTimes(1)
    expect(onDone).not.toHaveBeenCalled()

    await screen.findByTestId("workflow-save-failure")
    const retryBtn = screen.getByRole("button", { name: "Save workflow" })
    fireEvent.click(retryBtn)
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    expect(state.promote).toHaveBeenCalledTimes(2)
    expect(state.deleteSchedule).toHaveBeenCalledTimes(1)
  })

  it("treats a wrapped 404 from schedule pre-delete as already deleted", async () => {
    const wrapped404 = new Error("Not Found", {
      cause: Object.assign(new Error("HTTP 404"), { status: 404 }),
    })
    state.deleteSchedule.mockReset()
    state.deleteSchedule.mockRejectedValueOnce(wrapped404)
    state.promote.mockReset()
    state.promote.mockResolvedValueOnce({ id: "recipe-sched-404", kgId: "" })
    const onDone = vi.fn()

    render(() => (
      <WorkflowEditor
        existing={{
          recipeId: "recipe-sched-404",
          automationId: "auto-sched-404",
          keepAutomation: {
            name: "Daily brief",
            executionMode: "recipe",
            recipeId: "recipe-sched-404",
            triggerType: "cron",
            cronExpr: "0 9 * * *",
            timezone: "UTC",
          },
        }}
        seedName="Daily brief"
        seedSteps={[{ type: "agentic", goal: "Summarize {{inputs.topic}}" }]}
        seedInputs={[
          {
            name: "topic",
            type: "string",
            required: true,
            description: "Topic to summarize",
          },
        ]}
        seedSchedule={{ runMode: "manual" }}
        onDone={onDone}
      />
    ))

    fireEvent.click(screen.getByRole("button", { name: "Save workflow" }))
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    expect(state.deleteSchedule).toHaveBeenCalledTimes(1)
    expect(state.promote).toHaveBeenCalledTimes(1)
  })
})

describe("removing a step", () => {
  const goals = () =>
    screen
      .getAllByRole("textbox", { name: /Goal for step/ })
      .map((el) => (el as HTMLTextAreaElement).value)
  const press = (name: string) => {
    fireEvent.click(screen.getByRole("button", { name }))
    flush()
  }
  const open = () =>
    render(() => (
      <WorkflowEditor
        seedSteps={[
          { type: "agentic", goal: "Find the news." },
          { type: "agentic", goal: "Sum it up." },
          { type: "agentic", goal: "" },
        ]}
        onDone={vi.fn()}
      />
    ))

  it("offers the step back where it was, and focus follows", () => {
    open()
    press("Remove step 1")
    expect(goals()).toEqual(["Sum it up.", ""])
    expect(screen.getByText("Removed Step 1")).toBeTruthy()
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Undo" })
    )

    press("Undo")
    expect(goals()).toEqual(["Find the news.", "Sum it up.", ""])
    expect(screen.queryByText("Removed Step 1")).toBeNull()
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Remove step 1" })
    )
  })

  it("brings several back in turn, around a step added since", () => {
    open()
    press("Remove step 2")
    press("Remove step 1")
    press("Add step")
    expect(goals()).toEqual(["", ""])

    press("Undo")
    expect(goals()).toEqual(["Find the news.", "", ""])
    press("Undo")
    expect(goals()).toEqual(["Find the news.", "Sum it up.", "", ""])
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
  })

  it("drops an empty step without a word and moves focus to Add step", () => {
    open()
    press("Remove step 3")
    expect(goals()).toEqual(["Find the news.", "Sum it up."])
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Add step" })
    )
  })

  it("ignores a held Enter, which would remove and undo in turn", () => {
    open()
    const button = screen.getByRole("button", { name: "Remove step 1" })
    expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true)
    expect(fireEvent.keyDown(button, { key: "Enter", repeat: true })).toBe(
      false
    )
    const field = screen.getByRole("textbox", { name: "Goal for step 1" })
    expect(fireEvent.keyDown(field, { key: "Enter", repeat: true })).toBe(true)
  })
})

// DITTO-5237: a save writes the whole workflow, so a page opened before another
// save must not put its old values back.
describe("a workflow saved elsewhere since it was opened", () => {
  const stored = (over: Partial<Recipe> = {}): Recipe =>
    RecipeSchema.parse({
      id: "r1",
      userId: "workflow-user",
      name: "Research",
      description: "Every morning",
      enabled: true,
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
      steps: [
        {
          id: "s1",
          recipeId: "r1",
          position: 0,
          name: "Look",
          kind: "agentic",
          goal: "Original goal",
          allowedTools: [],
          autoApproveTools: [],
          createdAt: "2026-12-01T00:00:00Z",
          updatedAt: "2026-12-01T00:00:00Z",
        },
      ],
      ...over,
    })
  const later = (over: Partial<Recipe>) =>
    stored({ updatedAt: "2026-12-02T00:00:00Z", ...over })
  const withGoal = (goal: string) =>
    stored().steps.map((step) => ({ ...step, goal }))
  const row = (over: Partial<Automation> = {}): Automation =>
    AutomationSchema.parse({
      id: "a1",
      userId: "workflow-user",
      name: "Research",
      enabled: true,
      executionMode: "recipe",
      recipeId: "r1",
      triggerType: "cron",
      cronExpr: "0 9 * * *",
      timezone: "UTC",
      allowedTools: [],
      autoApproveTools: [],
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
      ...over,
    })

  const open = (schedule?: Automation) => {
    const closed = vi.fn()
    const seed = workflowEditSeed(stored(), schedule)
    render(() => (
      <WorkflowEditor
        seedName={seed.name}
        seedSteps={seed.steps}
        seedInputs={seed.inputs}
        seedDescription={seed.description}
        seedSchedule={seed.schedule}
        seedOwner={seed.owner}
        seedOutputRouting={seed.outputRouting}
        existing={seed.existing}
        onDone={closed}
      />
    ))
    return closed
  }
  const rename = (value: string) => {
    fireEvent.input(screen.getByDisplayValue("Research"), { target: { value } })
    flush()
  }
  const press = () => {
    fireEvent.click(screen.getByRole("button", { name: "Save workflow" }))
    flush()
  }
  const saved = () => state.promote.mock.calls.at(-1)?.[0].spec

  beforeEach(() => {
    state.read.mockReset().mockResolvedValue({ ok: stored() })
    state.readSchedule.mockReset().mockResolvedValue({ ok: row() })
  })

  it("keeps what was changed elsewhere and saves what was changed here", async () => {
    state.read.mockResolvedValue({
      ok: later({
        name: "Renamed elsewhere",
        description: "Described elsewhere",
      }),
    })
    const closed = open()
    editGoal("My goal")
    press()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.confirm).not.toHaveBeenCalled()
    expect(saved()).toMatchObject({
      name: "Renamed elsewhere",
      description: "Described elsewhere",
      steps: [{ id: "s1", goal: "My goal" }],
      ifUnchangedSince: "2026-12-02T00:00:00Z",
    })
  })

  it("keeps steps changed elsewhere when only the name was changed here", async () => {
    state.read.mockResolvedValue({
      ok: later({ steps: withGoal("Goal saved elsewhere") }),
    })
    const closed = open()
    rename("My name")
    press()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.confirm).not.toHaveBeenCalled()
    expect(saved()).toMatchObject({
      name: "My name",
      steps: [{ id: "s1", goal: "Goal saved elsewhere" }],
    })
  })

  it("asks before replacing steps that were changed in both places", async () => {
    state.read.mockResolvedValue({
      ok: later({
        name: "Renamed elsewhere",
        steps: withGoal("Goal saved elsewhere"),
      }),
    })
    state.confirm.mockResolvedValue(false)
    const closed = open()
    editGoal("My goal")
    press()
    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1))
    expect(state.confirm.mock.calls[0][0]).toMatchObject({
      title: "This workflow was changed elsewhere",
      content: expect.stringContaining("somewhere else: its steps."),
      confirmLabel: "Replace with mine",
    })
    await screen.findByRole("button", { name: "Save workflow" })
    expect(state.promote).not.toHaveBeenCalled()
    expect(closed).not.toHaveBeenCalled()
    expect(screen.getByDisplayValue("My goal")).toBeVisible()

    state.confirm.mockResolvedValue(true)
    press()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    // The name was not changed here, so the other one stays.
    expect(saved()).toMatchObject({
      name: "Renamed elsewhere",
      steps: [{ id: "s1", goal: "My goal" }],
    })
  })

  it("starts over when another save lands between the read and the write", async () => {
    state.read
      .mockResolvedValueOnce({ ok: stored() })
      .mockResolvedValue({ ok: later({ name: "Renamed elsewhere" }) })
    state.promote
      .mockRejectedValueOnce(
        new DittoHTTPError(400, "changed", {
          payload: { code: "workflow_invalid", message: "It was changed." },
        })
      )
      .mockResolvedValue({ id: "r1" })
    const closed = open()
    editGoal("My goal")
    press()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.promote).toHaveBeenCalledTimes(2)
    expect(saved()).toMatchObject({
      name: "Renamed elsewhere",
      steps: [{ goal: "My goal" }],
      ifUnchangedSince: "2026-12-02T00:00:00Z",
    })
  })

  it("still shows why a workflow can't be saved as written", async () => {
    state.promote.mockRejectedValue(
      new DittoHTTPError(400, "invalid", {
        payload: { code: "workflow_invalid", message: "Step 1 needs a goal." },
      })
    )
    const closed = open()
    editGoal("My goal")
    press()
    expect(await screen.findByText("Step 1 needs a goal.")).toBeVisible()
    expect(state.promote).toHaveBeenCalledTimes(1)
    expect(closed).not.toHaveBeenCalled()
  })

  // DITTO-5445: saving failed again and again, and leaving lost the edits.
  describe("deleted elsewhere", () => {
    const gone = () => ({ err: new DittoHTTPError(404, "gone") })
    const openGone = (schedule?: Automation) => {
      const onSaved = vi.fn()
      const closed = vi.fn()
      const seed = workflowEditSeed(stored(), schedule)
      render(() => (
        <WorkflowEditor
          seedName={seed.name}
          seedSteps={seed.steps}
          seedSchedule={seed.schedule}
          existing={seed.existing}
          onSaved={onSaved}
          onDone={closed}
        />
      ))
      editGoal("My goal")
      return { onSaved, closed }
    }
    beforeEach(() => {
      state.read.mockResolvedValue(gone())
      state.readSchedule.mockResolvedValue(gone())
      state.promote.mockResolvedValue({ id: "r2", kgId: "space-2" })
      state.createSchedule.mockResolvedValue({ id: "a2" })
    })

    it("saves the edits as a new workflow", async () => {
      state.confirm.mockResolvedValue(true)
      const { onSaved, closed } = openGone()
      press()
      await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
      expect(state.confirm).toHaveBeenCalledTimes(1)
      expect(state.confirm.mock.calls[0][0]).toMatchObject({
        title: "This workflow was deleted",
        confirmLabel: "Save as new workflow",
      })
      // The create: no id, and nothing of the save it replaces.
      expect(state.promote).toHaveBeenCalledTimes(1)
      const sent = state.promote.mock.calls[0][0]
      expect(sent).toMatchObject({
        name: "Research",
        status: "active",
        steps: [{ goal: "My goal" }],
        idempotencyKey: expect.any(String),
      })
      expect(sent).not.toHaveProperty("id")
      expect(sent).not.toHaveProperty("ifUnchangedSince")
      expect(onSaved).toHaveBeenCalledWith(
        expect.objectContaining({ recipeId: "r2", open: true })
      )
    })

    it("keeps the text when the person goes on editing, and asks again", async () => {
      state.confirm.mockResolvedValue(false)
      const { closed } = openGone()
      press()
      await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1))
      await screen.findByRole("button", { name: "Save workflow" })
      expect(state.promote).not.toHaveBeenCalled()
      expect(closed).not.toHaveBeenCalled()
      expect(screen.getByDisplayValue("My goal")).toBeVisible()
      expect(screen.queryByTestId("workflow-save-failure")).toBeNull()

      press()
      await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(2))
    })

    it("asks too when it goes between the read and the write", async () => {
      state.confirm.mockResolvedValue(true)
      state.read.mockResolvedValueOnce({ ok: stored() })
      state.promote.mockRejectedValueOnce(new DittoHTTPError(404, "gone"))
      const { closed } = openGone()
      press()
      await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
      expect(state.promote.mock.calls[0][0]).toHaveProperty("id", "r1")
      expect(state.promote.mock.calls[1][0]).toHaveProperty("idempotencyKey")
    })

    it("brings its schedule along, paused if it was", async () => {
      state.confirm.mockResolvedValue(true)
      const { closed } = openGone(
        row({ enabled: false, kgId: "space-1", budgetMillicents: 500 })
      )
      press()
      await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
      expect(state.updateSchedule).not.toHaveBeenCalled()
      expect(state.createSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          recipeId: "r2",
          kgId: "space-2",
          cronExpr: "0 9 * * *",
          budgetMillicents: 500,
          enabled: false,
        })
      )
    })

    it("keeps the edits when the new workflow can't be created", async () => {
      state.confirm.mockResolvedValue(true)
      state.promote.mockRejectedValueOnce(new DittoHTTPError(503, "down"))
      const { closed } = openGone()
      press()
      expect(
        await screen.findByTestId("workflow-save-failure")
      ).toHaveTextContent("Couldn't create the workflow")
      expect(screen.getByDisplayValue("My goal")).toBeVisible()

      fireEvent.click(
        await screen.findByRole("button", { name: "Create workflow" })
      )
      flush()
      await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
      expect(state.confirm).toHaveBeenCalledTimes(1)
      // The same key, so a create that did land isn't made twice.
      const keys = state.promote.mock.calls.map(
        ([sent]) => (sent as { idempotencyKey: string }).idempotencyKey
      )
      expect(keys[0]).toBe(keys[1])
    })

    it("doesn't call it deleted when only the save answered 404", async () => {
      state.read.mockResolvedValue({ ok: stored() })
      state.promote.mockRejectedValue(new DittoHTTPError(404, "no agent"))
      const { closed } = openGone()
      press()
      expect(
        await screen.findByTestId("workflow-save-failure")
      ).toHaveTextContent("Couldn't save the workflow")
      expect(state.confirm).not.toHaveBeenCalled()
      expect(closed).not.toHaveBeenCalled()
    })
  })

  it("keeps a schedule changed elsewhere", async () => {
    state.readSchedule.mockResolvedValue({
      ok: row({ cronExpr: "0 17 * * *" }),
    })
    const closed = open(row())
    editGoal("My goal")
    press()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.confirm).not.toHaveBeenCalled()
    expect(state.updateSchedule).toHaveBeenCalledWith({
      id: "a1",
      spec: expect.objectContaining({ cronExpr: "0 17 * * *" }),
    })
  })

  it("doesn't bring back a schedule removed elsewhere", async () => {
    state.readSchedule.mockResolvedValue({
      err: new DittoHTTPError(404, "gone"),
    })
    const closed = open(row())
    editGoal("My goal")
    press()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.updateSchedule).not.toHaveBeenCalled()
    expect(state.createSchedule).not.toHaveBeenCalled()
  })

  it("asks before removing a schedule that was changed elsewhere", async () => {
    state.readSchedule.mockResolvedValue({
      ok: row({ cronExpr: "0 17 * * *" }),
    })
    state.confirm.mockResolvedValue(false)
    open(row())
    fireEvent.click(screen.getByLabelText("Only when I start it"))
    flush()
    press()
    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1))
    expect(state.confirm.mock.calls[0][0].content).toContain("when it runs")
    expect(state.deleteSchedule).not.toHaveBeenCalled()
    expect(state.promote).not.toHaveBeenCalled()
  })

  it("doesn't take its own first save for someone else's", async () => {
    const first = later({ name: "My name" })
    state.promote.mockResolvedValueOnce(first)
    state.updateSchedule.mockRejectedValueOnce(new Error("offline"))
    const closed = open(row())
    rename("My name")
    press()
    await waitFor(() => expect(state.updateSchedule).toHaveBeenCalledTimes(1))
    await screen.findByRole("button", { name: "Save workflow" })

    state.read.mockResolvedValue({ ok: first })
    fireEvent.input(screen.getByDisplayValue("My name"), {
      target: { value: "Research" },
    })
    flush()
    press()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.confirm).not.toHaveBeenCalled()
    expect(saved()).toMatchObject({ name: "Research" })
  })
})
