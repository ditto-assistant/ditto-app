import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, type JSX, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { WorkflowEditor } from "./WorkflowEditor"
import * as home from "@/hooks/useHomeScreen"

const state = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  promote: vi.fn(),
  synthesize: vi.fn(),
  brief: vi.fn(),
  check: vi.fn(),
  uid: "workflow-user",
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: state.uid }) }),
}))
vi.mock("@tanstack/solid-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
vi.mock("@/api/recipes", () => ({
  createRecipe: (...args: unknown[]) => state.create(...args),
  updateRecipe: (...args: unknown[]) => state.update(...args),
  synthesizeRecipe: (...args: unknown[]) => state.synthesize(...args),
  briefRecipe: (...args: unknown[]) => state.brief(...args),
  checkRecipe: (...args: unknown[]) => state.check(...args),
}))
vi.mock("./ConnectAppButton", () => ({
  ConnectAppButton: (props: { requirement: { app: string } }) => (
    <button type="button">Connect {props.requirement.app}</button>
  ),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useCreateRecipe: () => ({ isPending: false, mutateAsync: state.promote }),
  useUpdateRecipe: () => ({ isPending: false, mutateAsync: state.promote }),
}))
vi.mock("@/hooks/useAutomations", () => {
  const mutation = () => ({ isPending: false, mutateAsync: vi.fn() })
  return {
    useCreateAutomation: mutation,
    useUpdateAutomation: mutation,
    useDeleteAutomation: mutation,
  }
})
vi.mock("@/components/automations/CronBuilder", () => ({
  CronBuilder: () => null,
}))
vi.mock("@/components/recipes/RecipeForm", () => ({ RecipeForm: () => null }))
vi.mock("@/lib/chat-scroll", () => ({ rememberChatSurfaceDeparture: vi.fn() }))
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string) => text,
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
}))

beforeEach(() => {
  state.uid = "workflow-user"
  state.create.mockReset().mockResolvedValue({ ok: { id: "draft-1" } })
  state.update.mockReset().mockResolvedValue({ ok: { id: "draft-1" } })
  state.promote.mockReset().mockResolvedValue({ id: "draft-1" })
  state.synthesize.mockReset()
  // No plan endpoint unless a test gives one: the editor goes straight to the
  // steps, as it does against a backend that has no plans.
  state.brief.mockReset().mockResolvedValue({ err: new Error("no plan") })
  // Likewise no check: the draft Ditto built is the one shown.
  state.check.mockReset().mockResolvedValue({ err: new Error("no check") })
})
afterEach(cleanup)

function renderEditor(existing?: { recipeId: string }) {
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
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe("workflow draft exits", () => {
  it("persists the final edit before Cancel unmounts the editor", async () => {
    const closed = renderEditor()
    editGoal("Original goal, with the final sentence")
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0])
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
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0])
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't save your draft"
    )
    expect(closed).not.toHaveBeenCalled()
    expect(screen.getByDisplayValue("Final offline edit")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Retry saving draft" }))
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0])
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.create).toHaveBeenCalledTimes(2)
  })

  it("waits for one draft save and follows the most recent destination", async () => {
    const pending = deferred<{ ok: { id: string } }>()
    state.create.mockReturnValueOnce(pending.promise)
    home.requestAI("workflows")
    render(() => (
      <Show
        when={
          home.mainSurface() === "ai" &&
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
          onDone={() => home.requestAI("models")}
        />
      </Show>
    ))
    editGoal("Last edit before destination navigation")
    home.requestFiles({ view: "projects" })
    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(1))
    expect(
      screen.getByDisplayValue("Last edit before destination navigation")
    ).toBeVisible()
    expect(home.mainSurface()).toBe("ai")
    home.requestAI("models")
    pending.resolve({ ok: { id: "draft-1" } })
    await waitFor(() => expect(home.settingsSurfaceTab()).toBe("models"))
    expect(home.mainSurface()).toBe("ai")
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
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0])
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

  it("keeps existing active edits explicit and does not autosave them on Cancel", async () => {
    const closed = renderEditor({ recipeId: "active-recipe" })
    editGoal("Unsubmitted active edit")
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0])
    expect(closed).toHaveBeenCalledTimes(1)
    expect(state.create).not.toHaveBeenCalled()
    expect(state.update).not.toHaveBeenCalled()
    expect(state.promote).not.toHaveBeenCalled()
  })
})

const draftReply = (over: Record<string, unknown>) => ({
  ok: {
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
  fireEvent.click(screen.getByRole("button", { name: button }))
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
    describeIt("Describe the workflow", "Generate", "Do the usual")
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
      "Describe the workflow",
      "Generate",
      "Check my email each morning"
    )
    const notice = await screen.findByTestId("workflow-unmet")
    expect(notice).toHaveTextContent("Ditto can't build this yet")
    expect(notice).toHaveTextContent("To {{need}}, connect {{app}} first.")
    expect(
      screen.getByRole("button", { name: "Open Apps & services" })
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
    describeIt("Describe the workflow", "Generate", "Something hard")
    expect(await screen.findByTestId("workflow-unfinished")).toBeVisible()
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
    describeIt("Describe the workflow", "Update", "Also post it to Slack")
    expect(
      await screen.findByDisplayValue("Then post it to Slack")
    ).toBeVisible()
    expect(state.synthesize.mock.calls[0][2]).toMatchObject({
      current: { steps: [{ goal: "Original goal", key: "step1" }] },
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
      "Describe the workflow",
      "Generate",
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

  it("asks its question from the plan without writing any steps", async () => {
    state.brief.mockResolvedValueOnce(
      planReply({ outcome: "ask", question: "What should I keep track of?" })
    )
    renderBlankEditor()
    describeIt("Describe the workflow", "Generate", "Do the usual")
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
      "Describe the workflow",
      "Generate",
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
      "Describe the workflow",
      "Generate",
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
    describeIt("Describe the workflow", "Update", "Make it shorter")
    await screen.findByTestId("workflow-build-progress")
    expect(stageStates()).toEqual(["active"])
    expect(screen.getByTestId("workflow-build-progress")).toHaveTextContent(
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
