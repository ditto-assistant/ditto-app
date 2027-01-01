import { createSignal, flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { __resetDeletedRecipes, markRecipeDeleted } from "@/lib/deletedRecipes"
import { DittoHTTPError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  setEnabled: vi.fn(),
  runNow: vi.fn(),
  deleteRecipe: vi.fn(),
  callersWarning: "" as string | Promise<string>,
  deleteAutomation: vi.fn(),
  notifyError: vi.fn(),
  editorBroken: false,
  user: { uid: "u1" } as { uid: string } | null,
  automations: [] as Array<{
    id: string
    enabled: boolean
    executionMode: string
    recipeId: string
    triggerType?: string
    cronExpr?: string
    timezone?: string
  }>,
  recipes: [] as
    | Array<{
        id: string
        name?: string
        description?: string
        inputSchema?: Array<{
          name: string
          label?: string
          type: string
          kind?: string
          options?: Array<{ value: string; label?: string }>
          allowOther?: boolean
          required: boolean
          default?: unknown
          description: string
        }>
      }>
    | undefined,
  recipe: undefined as
    | {
        id: string
        name?: string
        description?: string
        inputSchema?: Array<{
          name: string
          label?: string
          type: string
          kind?: string
          options?: Array<{ value: string; label?: string }>
          allowOther?: boolean
          required: boolean
          default?: unknown
          description: string
        }>
      }
    | undefined,
  recipeError: null as Error | null,
  recipeFetching: false,
}))

vi.mock("@/hooks/useAutomations", () => ({
  useSetAutomationEnabled: () => ({
    mutate: mocks.setEnabled,
    isPending: false,
  }),
  useAutomationsList: () => ({
    isSuccess: true,
    get data() {
      return { automations: mocks.automations }
    },
  }),
}))
vi.mock("@/api/automations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/automations")>()),
  deleteAutomation: mocks.deleteAutomation,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.user }),
}))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))
vi.mock("./WorkflowEditDialog", () => ({
  default: (props: {
    recipeId: string
    automation?: { id: string }
    onClose: () => void
  }) => {
    if (mocks.editorBroken) throw new Error("chunk failed to load")
    return (
      <div role="dialog">
        editing {props.recipeId} {props.automation?.id ?? "no schedule"}
        <button onClick={props.onClose}>Cancel</button>
      </div>
    )
  },
}))
vi.mock("@/components/workflows/useWorkflowCallersWarning", () => ({
  useWorkflowCallersWarning: () => async () => mocks.callersWarning,
}))
vi.mock("@/hooks/useRecipes", () => ({
  useRunRecipeNow: () => ({ mutate: mocks.runNow }),
  useDeleteRecipe: () => ({ mutate: mocks.deleteRecipe }),
  useRecipe: (id: () => string | undefined) => ({
    get isSuccess() {
      return !!id() && !mocks.recipeError && mocks.recipe !== undefined
    },
    get isError() {
      return !!id() && mocks.recipeError !== null
    },
    get isFetching() {
      return !!id() && mocks.recipeFetching
    },
    get error() {
      return id() ? mocks.recipeError : null
    },
    get data() {
      return id() ? mocks.recipe : undefined
    },
  }),
  useRecipesList: () => ({
    isSuccess: true,
    get data() {
      return mocks.recipes && { recipes: mocks.recipes }
    },
  }),
}))
vi.mock("@/components/workflows/InlineRunStatus", () => ({
  InlineRunStatus: (props: { runId: string }) => (
    <p data-run-id={props.runId}>run status</p>
  ),
}))
vi.mock("@/components/workflows/workflowNavigation", () => ({
  openWorkflowTarget: mocks.open,
}))

import { WorkflowCard } from "./WorkflowCard"
import { WorkflowCardSchema } from "./workflowCardProtocol"

const renderCard = (raw: Record<string, unknown> = {}) => {
  const card = WorkflowCardSchema.parse({
    kind: "workflow_card",
    recipeId: "r1",
    automationId: "a1",
    name: "Pending Promises",
    kgId: "",
    schedule: "every weekday at 8:00 AM",
    state: "active",
    ...raw,
  })
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <WorkflowCard card={card} />
    </QueryClientProvider>
  ))
}

const schedule = (enabled: boolean) => ({
  id: "a1",
  enabled,
  executionMode: "recipe",
  recipeId: "r1",
})

describe("WorkflowCard", () => {
  beforeEach(() => {
    mocks.setEnabled.mockReset()
    mocks.runNow.mockReset().mockResolvedValue({ id: "run1" })
    mocks.deleteRecipe.mockReset().mockResolvedValue({ deleted: true })
    mocks.deleteAutomation.mockReset().mockResolvedValue({ ok: {} })
    mocks.notifyError.mockReset()
    mocks.editorBroken = false
    mocks.user = { uid: "u1" }
    mocks.automations = [schedule(true)]
    mocks.recipes = [{ id: "r1" }]
    mocks.recipe = undefined
    mocks.recipeError = null
    mocks.recipeFetching = false
    __resetDeletedRecipes()
  })

  it("offers Run now, Open and Pause for an active workflow", () => {
    renderCard({ alreadyExists: true })
    expect(screen.getByText("You already have this workflow")).toBeTruthy()
    expect(screen.getByRole("button", { name: /Run now/ })).toBeTruthy()
    expect(screen.getByRole("button", { name: /Open/ })).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: /Pause/ }))
    flush()
    expect(mocks.setEnabled).toHaveBeenCalledWith({ id: "a1", enabled: false })
  })

  it("reads paused from the live schedule, not the snapshot", () => {
    mocks.automations = [schedule(false)]
    renderCard({ state: "active" })
    expect(screen.queryByRole("button", { name: /Pause/ })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /Resume/ }))
    flush()
    expect(mocks.setEnabled).toHaveBeenCalledWith({ id: "a1", enabled: true })
  })

  it.each([
    [
      "Finished",
      {
        triggerType: "once",
        runAt: "2026-12-31T13:44:00Z",
        lastRunAt: "2026-12-31T13:44:02Z",
      },
    ],
    ["Completed", { status: "completed_by_limit" }],
  ])("says %s, not paused, for a schedule that is done", (label, over) => {
    mocks.automations = [Object.assign(schedule(false), over)]
    renderCard({ state: "active" })
    expect(screen.getByText(new RegExp(`^${label} · `))).toBeTruthy()
    expect(screen.queryByText(/until you resume it|:44:00/)).toBeNull()
    expect(screen.queryByRole("button", { name: /Pause|Resume/ })).toBeNull()
    expect(screen.getByRole("button", { name: /Run now/ })).toBeTruthy()
  })

  it("only explains and opens while its creator isn't active", () => {
    mocks.automations = [
      Object.assign(schedule(false), { attention: "paused_creator_inactive" }),
    ]
    // The server shows the workflow itself only to its creator. That doesn't
    // make it deleted.
    mocks.recipes = []
    mocks.recipeError = Object.assign(new Error("not found"), { status: 404 })
    renderCard({ state: "active" })
    expect(screen.getByText(/create it again under your own name/)).toBeTruthy()
    expect(screen.queryByText(/until you resume it|been deleted/)).toBeNull()
    expect(
      screen.queryByRole("button", { name: /Pause|Resume|Run now|Edit|Delete/ })
    ).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /Open/ }))
    flush()
    expect(mocks.open).toHaveBeenCalledWith({ automationId: "a1" })
  })

  it("has no Pause for a workflow without a schedule", () => {
    mocks.automations = []
    renderCard({
      state: "manual",
      automationId: undefined,
      schedule: undefined,
    })
    expect(screen.getByText("Runs when you start it")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Pause|Resume/ })).toBeNull()
  })

  it("runs in the chat's workspace", async () => {
    renderCard({ kgId: "kg1" })
    fireEvent.click(screen.getByRole("button", { name: /Run now/ }))
    flush()
    expect(await screen.findByText("run status")).toBeTruthy()
    expect(mocks.runNow).toHaveBeenCalledWith({ id: "r1", kgId: "kg1" })
  })

  // DITTO-1227: the run a saved card started lived only in the component, so
  // after a reload the card had no Open run. Run now sends the card's tool
  // call (the backend writes lastRunId into it), and a reloaded card follows
  // that run again.
  it("sends its tool call with Run now, so the stored card learns the run", async () => {
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <WorkflowCard
          card={WorkflowCardSchema.parse({
            kind: "workflow_card",
            recipeId: "r1",
            name: "Customer feedback intake",
            state: "manual",
          })}
          toolCallId="toolu_saved_1"
        />
      </QueryClientProvider>
    ))
    fireEvent.click(screen.getByRole("button", { name: /Run now/ }))
    flush()
    expect(await screen.findByText("run status")).toBeTruthy()
    expect(mocks.runNow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "r1",
        savedCardToolCallId: "toolu_saved_1",
      })
    )
  })

  it("accepts a stored card whose lastRunId is null", () => {
    renderCard({ lastRunId: null })
    expect(screen.queryByText("run status")).toBeNull()
    expect(screen.getByRole("button", { name: /Run now/ })).toBeTruthy()
  })

  it("follows the run it started last after a reload", () => {
    renderCard({ lastRunId: "run-from-before" })
    expect(screen.getByText("run status")).toBeTruthy()
    expect(mocks.runNow).not.toHaveBeenCalled()
  })

  it("restores only distinct, usable run IDs and opens the newest", () => {
    renderCard({
      lastRunId: "new",
      overlappingRunIds: '["older","new","older","../wrong",null]',
    })
    expect(
      screen.getAllByText("run status").map((row) => row.dataset.runId)
    ).toEqual(["older", "new"])
    fireEvent.click(screen.getByRole("button", { name: "Open" }))
    expect(mocks.open).toHaveBeenLastCalledWith({
      recipeId: "r1",
      runId: "new",
    })
  })

  it("keeps active runs mounted across launches and the server stamp", async () => {
    const client = new QueryClient()
    const [tool, setTool] = createSignal("tool-1")
    const [stamp, setStamp] = createSignal({
      lastRunId: "waiting",
      overlappingRunIds: '["finished"]',
    })
    client.setQueryData(["recipe-run", "waiting", "u1"], {
      status: "awaiting_input",
    })
    client.setQueryData(["recipe-run", "finished", "u1"], {
      status: "completed",
    })
    mocks.runNow
      .mockResolvedValueOnce({ id: "one" })
      .mockResolvedValueOnce({ id: "two" })
    render(() => (
      <QueryClientProvider client={client}>
        <WorkflowCard
          toolCallId={tool()}
          card={{
            kind: "workflow_card",
            recipeId: "r1",
            kgId: "",
            name: "Brief",
            state: "manual",
            ...stamp(),
          }}
        />
      </QueryClientProvider>
    ))
    const statuses = () => screen.getAllByText("run status")
    const ids = () => statuses().map((row) => row.dataset.runId)
    const first = statuses()[1]
    const start = screen.getByRole("button", { name: "Run now" })
    fireEvent.click(start)
    await waitFor(() => expect(ids()).toEqual(["waiting", "one"]))
    const second = statuses()[1]
    fireEvent.click(start)
    await waitFor(() => expect(ids()).toEqual(["waiting", "one", "two"]))
    setStamp({ lastRunId: "one", overlappingRunIds: '["waiting"]' })
    flush()
    expect(ids()).toEqual(["waiting", "one", "two"])
    fireEvent.click(screen.getByRole("button", { name: "Open" }))
    expect(mocks.open).toHaveBeenLastCalledWith({
      recipeId: "r1",
      runId: "two",
    })

    // A concurrent launch won the stamp. The local start remains a sibling.
    setStamp({
      lastRunId: "other",
      overlappingRunIds: '["one","waiting","two"]',
    })
    flush()
    expect(ids()).toEqual(["one", "waiting", "two", "other"])
    expect(statuses()[0]).toBe(second)
    expect(statuses()[1]).toBe(first)
    fireEvent.click(screen.getByRole("button", { name: "Open" }))
    expect(mocks.open).toHaveBeenLastCalledWith({
      recipeId: "r1",
      runId: "other",
    })
    setTool("tool-2")
    setStamp({ lastRunId: "waiting", overlappingRunIds: "malformed" })
    flush()
    expect(ids()).toEqual(["waiting"])
  })

  it("follows a refreshed run on the same card after a local start", async () => {
    const [lastRunId, setLastRunId] = createSignal("stored-before")
    const card = WorkflowCardSchema.parse({
      kind: "workflow_card",
      recipeId: "r1",
      name: "Pending Promises",
      state: "manual",
    })
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <WorkflowCard card={card} lastRunId={lastRunId()} />
      </QueryClientProvider>
    ))
    expect(screen.getByText("run status")).toHaveAttribute(
      "data-run-id",
      "stored-before"
    )
    let finishRun!: (run: { id: string }) => void
    mocks.runNow.mockImplementationOnce(
      () =>
        new Promise<{ id: string }>((resolve) => {
          finishRun = resolve
        })
    )
    fireEvent.click(screen.getByRole("button", { name: /Run now/ }))
    setLastRunId("previous-run-stamp")
    flush()
    finishRun({ id: "run1" })
    await vi.waitFor(() =>
      expect(screen.getByText("run status")).toHaveAttribute(
        "data-run-id",
        "run1"
      )
    )

    setLastRunId("stored-after")
    flush()

    expect(screen.getByText("run status")).toHaveAttribute(
      "data-run-id",
      "stored-after"
    )
  })

  // A saved workflow can require an input nothing has a value for; a run
  // started without it is refused, so the card asks for it first.
  it("asks for a required input before it runs", async () => {
    mocks.recipes = [
      {
        id: "r1",
        inputSchema: [
          { name: "email", type: "string", required: true, description: "" },
          {
            name: "city",
            type: "string",
            required: true,
            default: "Denver",
            description: "",
          },
          { name: "note", type: "string", required: false, description: "" },
        ],
      },
    ]
    renderCard()
    const run = screen.getByRole("button", { name: /Run now/ })
    expect((run as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(run)
    flush()
    expect(mocks.runNow).not.toHaveBeenCalled()
    // Only the input with no value anywhere is asked for.
    expect(screen.getAllByRole("textbox")).toHaveLength(1)
    fireEvent.input(screen.getByRole("textbox"), {
      target: { value: "sam@example.com" },
    })
    flush()
    expect((run as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(run)
    flush()
    expect(await screen.findByText("run status")).toBeTruthy()
    expect(mocks.runNow).toHaveBeenCalledWith({
      id: "r1",
      kgId: "",
      inputs: { email: "sam@example.com" },
    })
  })

  // Run stays off while "Something else" has nothing typed; the field says why.
  it("says why a choice's other answer cannot be used yet", () => {
    mocks.recipes = [
      {
        id: "r1",
        inputSchema: [
          {
            name: "tone",
            label: "Tone",
            type: "string",
            kind: "radio",
            options: [{ value: "warm", label: "Warm" }],
            allowOther: true,
            required: true,
            description: "",
          },
        ],
      },
    ]
    renderCard()
    const run = screen.getByRole("button", { name: /Run now/ })
    const why = /Say what the other answer is/
    expect(screen.queryByText(why)).toBeNull()
    fireEvent.click(screen.getByRole("radio", { name: "Other" }))
    flush()
    expect((run as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(why)).toBeTruthy()
    fireEvent.input(screen.getByLabelText("Tone — other"), {
      target: { value: "formal" },
    })
    flush()
    expect(screen.queryByText(why)).toBeNull()
    expect((run as HTMLButtonElement).disabled).toBe(false)
  })

  it("says so when the workflow was deleted after the card was drawn", () => {
    mocks.recipes = []
    mocks.recipeError = new DittoHTTPError(404, "Workflow not found")
    renderCard()
    expect(screen.getByText("This workflow has been deleted.")).toBeTruthy()
    expect(screen.queryByRole("button")).toBeNull()
  })

  it("does not say deleted when absent from the list while verification is pending or non-404", () => {
    mocks.recipes = []
    mocks.recipeFetching = true
    const first = render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <WorkflowCard
          card={WorkflowCardSchema.parse({
            kind: "workflow_card",
            recipeId: "r1",
            automationId: "a1",
            name: "Pending Promises",
            kgId: "",
            schedule: "every weekday at 8:00 AM",
            state: "active",
          })}
        />
      </QueryClientProvider>
    ))
    expect(screen.queryByText("This workflow has been deleted.")).toBeNull()
    expect(screen.getByText(/Active/)).toBeTruthy()
    first.unmount()

    mocks.recipeFetching = false
    mocks.recipeError = new DittoHTTPError(503, "Unavailable")
    renderCard()
    expect(screen.queryByText("This workflow has been deleted.")).toBeNull()
    expect(screen.getByText(/Active/)).toBeTruthy()
  })

  it("marks the workflow deleted immediately on a session delete event", () => {
    renderCard()
    expect(screen.getByText(/Active/)).toBeTruthy()
    markRecipeDeleted("u1", "r1")
    flush()
    expect(screen.getByText("This workflow has been deleted.")).toBeTruthy()
    expect(screen.queryByRole("button")).toBeNull()
  })

  // The workflow exists, so the card's first move is to open it.
  it("leads with Open", () => {
    renderCard({ alreadyExists: true })
    const actions = screen.getAllByRole("button").map((b) => b.textContent)
    expect(actions[0]).toMatch(/^Open/)
  })

  // The card is the workflow as it is now: a rename or a new schedule made on
  // its page after the card was drawn shows here, not the snapshot.
  it("shows the saved workflow's current name and schedule", () => {
    mocks.recipes = [{ id: "r1", name: "Open promises", description: "" }]
    mocks.automations = [
      {
        ...schedule(true),
        triggerType: "cron",
        cronExpr: "30 7 * * 1-5",
        timezone: "America/Denver",
      },
    ]
    renderCard()
    expect(screen.getByText("Open promises")).toBeTruthy()
    expect(screen.queryByText("Pending Promises")).toBeNull()
    expect(
      screen.getByText(/Weekdays at 7:30 AM \(America\/Denver\)/)
    ).toBeTruthy()
  })

  it("heads an applied proposal with what just happened", () => {
    const card = WorkflowCardSchema.parse({
      kind: "workflow_card",
      recipeId: "r1",
      name: "Pending Promises",
      state: "manual",
    })
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <WorkflowCard card={card} applied="created" />
      </QueryClientProvider>
    ))
    expect(screen.getByText("Workflow saved")).toBeTruthy()
  })

  // Editing and deleting happen on the card: the chat stays where it is.
  describe("edit and delete in the chat", () => {
    it("opens the editor over the chat on the workflow and its schedule", async () => {
      renderCard()
      fireEvent.click(screen.getByRole("button", { name: /Edit/ }))
      flush()
      expect((await screen.findByRole("dialog")).textContent).toContain(
        "editing r1 a1"
      )
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
      flush()
      expect(screen.queryByRole("dialog")).toBeNull()
    })

    it("edits a workflow that has no schedule", async () => {
      mocks.automations = []
      renderCard({ state: "manual", automationId: undefined })
      fireEvent.click(screen.getByRole("button", { name: /Edit/ }))
      flush()
      expect((await screen.findByRole("dialog")).textContent).toContain(
        "editing r1 no schedule"
      )
    })

    // Saving from here would add a second schedule beside the unseen one.
    it("has no Edit when its schedule isn't listed in this workspace", () => {
      mocks.automations = []
      renderCard()
      expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull()
      expect(screen.getByRole("button", { name: /Open/ })).toBeTruthy()
    })

    it("asks before deleting, and Keep it deletes nothing", async () => {
      renderCard()
      fireEvent.click(screen.getByRole("button", { name: /Delete/ }))
      flush()
      expect(await screen.findByText(/Delete this workflow\?/)).toBeTruthy()
      expect(screen.queryByRole("button", { name: /Run now/ })).toBeNull()
      fireEvent.click(screen.getByRole("button", { name: "Keep it" }))
      flush()
      expect(screen.getByRole("button", { name: /Run now/ })).toBeTruthy()
      expect(mocks.deleteAutomation).not.toHaveBeenCalled()
      expect(mocks.deleteRecipe).not.toHaveBeenCalled()
    })

    it("deletes the schedule, then the workflow", async () => {
      const order: string[] = []
      mocks.deleteAutomation.mockImplementation(async () => {
        order.push("schedule")
        return { ok: {} }
      })
      mocks.deleteRecipe.mockImplementation(async () => {
        order.push("workflow")
      })
      renderCard()
      fireEvent.click(screen.getByRole("button", { name: /Delete/ }))
      flush()
      fireEvent.click(
        await screen.findByRole("button", { name: /Delete workflow/ })
      )
      flush()
      await waitFor(() => expect(order).toEqual(["schedule", "workflow"]))
      expect(mocks.deleteAutomation).toHaveBeenCalledWith("u1", "a1")
      expect(mocks.deleteRecipe).toHaveBeenCalledWith("r1")
    })

    it("says which workflows break without it before it deletes", async () => {
      mocks.callersWarning = '"Parent" runs it as a step.'
      renderCard()
      fireEvent.click(screen.getByRole("button", { name: /Delete/ }))
      expect(
        await screen.findByText(/"Parent" runs it as a step\./)
      ).toBeVisible()
      expect(mocks.deleteRecipe).not.toHaveBeenCalled()
      mocks.callersWarning = ""
    })

    describe("when the card starts to show another workflow", () => {
      const renderSwappable = () => {
        const cardFor = (recipeId: string) =>
          WorkflowCardSchema.parse({
            kind: "workflow_card",
            recipeId,
            name: "Pending Promises",
            state: "manual",
          })
        const [card, setCard] = createSignal(cardFor("r1"))
        render(() => (
          <QueryClientProvider client={new QueryClient()}>
            <WorkflowCard card={card()} />
          </QueryClientProvider>
        ))
        fireEvent.click(screen.getByRole("button", { name: /Delete/ }))
        return () => {
          setCard(cardFor("r2"))
          flush()
        }
      }
      const expectNoQuestion = () => {
        expect(screen.queryByText(/runs it as a step/)).toBeNull()
        expect(
          screen.queryByRole("button", { name: /Delete workflow/ })
        ).toBeNull()
      }
      afterEach(() => {
        mocks.callersWarning = ""
      })

      it("drops a check that was still on its way", async () => {
        let answer!: (warning: string) => void
        mocks.callersWarning = new Promise((resolve) => (answer = resolve))
        const swap = renderSwappable()
        swap()
        answer('"Parent" runs it as a step.')
        // The check, then the card's own handler behind it.
        await mocks.callersWarning
        for (let i = 0; i < 5; i++) await Promise.resolve()
        flush()
        expectNoQuestion()
      })

      it("closes the question that was open", async () => {
        mocks.callersWarning = '"Parent" runs it as a step.'
        const swap = renderSwappable()
        expect(await screen.findByText(/runs it as a step/)).toBeVisible()
        swap()
        expectNoQuestion()
      })
    })

    it("keeps the workflow when its schedule can't be removed", async () => {
      mocks.deleteAutomation.mockResolvedValue({ err: new Error("nope") })
      renderCard()
      fireEvent.click(screen.getByRole("button", { name: /Delete/ }))
      flush()
      fireEvent.click(
        await screen.findByRole("button", { name: /Delete workflow/ })
      )
      flush()
      await waitFor(() => expect(mocks.notifyError).toHaveBeenCalled())
      expect(mocks.deleteRecipe).not.toHaveBeenCalled()
    })

    // Removed elsewhere since the card was drawn: nothing left to remove.
    it("still deletes the workflow when its schedule is already gone", async () => {
      mocks.automations = []
      mocks.deleteAutomation.mockResolvedValue({
        err: new Error("not found", { cause: { status: 404 } }),
      })
      renderCard()
      fireEvent.click(screen.getByRole("button", { name: /Delete/ }))
      flush()
      fireEvent.click(
        await screen.findByRole("button", { name: /Delete workflow/ })
      )
      flush()
      await waitFor(() => expect(mocks.deleteRecipe).toHaveBeenCalledWith("r1"))
      expect(mocks.notifyError).not.toHaveBeenCalled()
    })

    // The schedule is gone, so the workflow can be edited as one without.
    it("offers Edit, without the schedule, after only the schedule went", async () => {
      mocks.deleteRecipe.mockRejectedValueOnce(new Error("nope"))
      renderCard()
      fireEvent.click(screen.getByRole("button", { name: /Delete/ }))
      flush()
      fireEvent.click(
        await screen.findByRole("button", { name: /Delete workflow/ })
      )
      flush()
      await screen.findByText(/The schedule was removed, but the workflow/)
      fireEvent.click(screen.getByRole("button", { name: "Keep it" }))
      flush()
      expect(screen.getByText("Runs when you start it")).toBeTruthy()
      // Once the schedule list has been re-read.
      fireEvent.click(await screen.findByRole("button", { name: /Edit/ }))
      flush()
      expect((await screen.findByRole("dialog")).textContent).toContain(
        "editing r1 no schedule"
      )
    })

    // The card's schedule id is stale and a replacement schedule exists: only
    // the id that was found gone is hidden, so the replacement shows, opens in
    // the editor (a save updates it rather than adding a second), and is
    // deleted with the workflow.
    it("keeps a replacement schedule after the card's own was found gone", async () => {
      mocks.automations = []
      mocks.deleteAutomation.mockImplementationOnce(async () => {
        mocks.automations = [{ ...schedule(false), id: "a2" }]
        return { err: new Error("not found", { cause: { status: 404 } }) }
      })
      mocks.deleteRecipe.mockRejectedValueOnce(new Error("nope"))
      renderCard()
      fireEvent.click(screen.getByRole("button", { name: /Delete/ }))
      flush()
      fireEvent.click(
        await screen.findByRole("button", { name: /Delete workflow/ })
      )
      flush()
      await waitFor(() => expect(mocks.deleteRecipe).toHaveBeenCalledTimes(1))
      expect(mocks.deleteAutomation).toHaveBeenCalledWith("u1", "a1")
      expect(await screen.findByText(/Delete this workflow\?/)).toBeTruthy()
      fireEvent.click(screen.getByRole("button", { name: "Keep it" }))
      flush()
      expect(screen.getByText(/Paused/)).toBeTruthy()
      fireEvent.click(await screen.findByRole("button", { name: /Edit/ }))
      flush()
      expect((await screen.findByRole("dialog")).textContent).toContain(
        "editing r1 a2"
      )
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
      flush()
      fireEvent.click(screen.getByRole("button", { name: /Delete/ }))
      flush()
      fireEvent.click(
        await screen.findByRole("button", { name: /Delete workflow/ })
      )
      flush()
      await waitFor(() => expect(mocks.deleteRecipe).toHaveBeenCalledTimes(2))
      expect(mocks.deleteAutomation).toHaveBeenLastCalledWith("u1", "a2")
    })

    // The replacement was removed but the workflow wasn't: the retry goes
    // straight to the workflow, not to the snapshot's id, which the card never
    // saw listed.
    it("doesn't fall back to the snapshot's schedule once it has removed one", async () => {
      mocks.automations = [{ ...schedule(true), id: "a2" }]
      mocks.deleteRecipe.mockRejectedValueOnce(new Error("nope"))
      renderCard()
      fireEvent.click(screen.getByRole("button", { name: /Delete/ }))
      flush()
      fireEvent.click(
        await screen.findByRole("button", { name: /Delete workflow/ })
      )
      flush()
      await screen.findByText(/The schedule was removed, but the workflow/)
      expect(mocks.deleteAutomation).toHaveBeenCalledWith("u1", "a2")
      fireEvent.click(
        await screen.findByRole("button", { name: /Delete workflow/ })
      )
      flush()
      await waitFor(() => expect(mocks.deleteRecipe).toHaveBeenCalledTimes(2))
      expect(mocks.deleteAutomation).toHaveBeenCalledTimes(1)
    })

    // The workflow list hasn't been re-read yet: the card already says it's
    // gone, and never that the delete fell short.
    it("says the workflow is deleted as soon as the delete succeeds", async () => {
      renderCard()
      fireEvent.click(screen.getByRole("button", { name: /Delete/ }))
      flush()
      fireEvent.click(
        await screen.findByRole("button", { name: /Delete workflow/ })
      )
      flush()
      expect(
        await screen.findByText("This workflow has been deleted.")
      ).toBeTruthy()
      expect(screen.queryByText(/wasn't\s+deleted/)).toBeNull()
      expect(screen.queryByRole("button", { name: /Run now/ })).toBeNull()
    })

    it("reports it, and deletes nothing, when signed out with no schedule", async () => {
      mocks.user = null
      mocks.automations = []
      renderCard({ state: "manual", automationId: undefined })
      fireEvent.click(screen.getByRole("button", { name: /Delete/ }))
      flush()
      fireEvent.click(
        await screen.findByRole("button", { name: /Delete workflow/ })
      )
      flush()
      await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1))
      expect(mocks.deleteRecipe).not.toHaveBeenCalled()
    })

    // Signed out since the card was drawn: nothing is deleted, and it says so.
    it("reports it, and deletes nothing, when there is no signed-in user", async () => {
      mocks.user = null
      renderCard()
      fireEvent.click(screen.getByRole("button", { name: /Delete/ }))
      flush()
      fireEvent.click(
        await screen.findByRole("button", { name: /Delete workflow/ })
      )
      flush()
      await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1))
      expect(mocks.deleteAutomation).not.toHaveBeenCalled()
      expect(mocks.deleteRecipe).not.toHaveBeenCalled()
    })

    it("stays usable when the editor can't be loaded", async () => {
      mocks.editorBroken = true
      renderCard()
      fireEvent.click(screen.getByRole("button", { name: /Edit/ }))
      flush()
      expect((await screen.findByRole("alert")).textContent).toContain(
        "Couldn't open the editor"
      )
      fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
      flush()
      expect(screen.queryByRole("alert")).toBeNull()
      expect(screen.getByRole("button", { name: /Run now/ })).toBeTruthy()
    })

    it("says what changed when only the schedule went, and retries the rest", async () => {
      mocks.deleteRecipe.mockRejectedValueOnce(new Error("nope"))
      renderCard()
      fireEvent.click(screen.getByRole("button", { name: /Delete/ }))
      flush()
      fireEvent.click(
        await screen.findByRole("button", { name: /Delete workflow/ })
      )
      flush()
      expect(
        await screen.findByText(/The schedule was removed, but the workflow/)
      ).toBeTruthy()
      fireEvent.click(
        await screen.findByRole("button", { name: /Delete workflow/ })
      )
      flush()
      await waitFor(() => expect(mocks.deleteRecipe).toHaveBeenCalledTimes(2))
      expect(mocks.deleteAutomation).toHaveBeenCalledTimes(1)
    })
  })
})
