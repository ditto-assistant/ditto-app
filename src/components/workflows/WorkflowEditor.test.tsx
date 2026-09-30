import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal, type JSX, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { WorkflowEditor } from "./WorkflowEditor"
import type { InputParam } from "@/api/recipes"
import * as home from "@/hooks/useHomeScreen"

const state = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  promote: vi.fn(),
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
  synthesizeRecipe: vi.fn(),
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
  useT: () => (text: string, vars?: Record<string, unknown>) =>
    text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? "")),
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
}))

beforeEach(() => {
  state.uid = "workflow-user"
  state.create.mockReset().mockResolvedValue({ ok: { id: "draft-1" } })
  state.update.mockReset().mockResolvedValue({ ok: { id: "draft-1" } })
  state.promote.mockReset().mockResolvedValue({ id: "draft-1" })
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

  it("says so when the draft adds tools the chat never used", () => {
    renderDraft(["notify_me"])
    expect(
      screen.getByText(/This adds tools you didn't use in chat/)
    ).toBeInTheDocument()
    cleanup()
    renderDraft()
    expect(
      screen.queryByText(/This adds tools you didn't use in chat/)
    ).not.toBeInTheDocument()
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
    return closed
  }
  const section = () =>
    screen.getByRole("region", { name: "Things that change each time" })
  const submit = (name = "Create workflow") =>
    fireEvent.submit(screen.getByRole("button", { name }).closest("form")!)
  const savedSpec = () => state.promote.mock.calls[0][0].spec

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

  it("adds an input with a name, a kind and a usual value", async () => {
    const closed = renderInputs()
    expect(
      within(section()).getByText(/Add one for anything you'd change/)
    ).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Add an input" }))
    const s = within(section())
    fireEvent.input(s.getByLabelText("Name"), {
      target: { value: "Max items" },
    })
    fireEvent.change(s.getByLabelText("Kind"), {
      target: { value: "number" },
    })
    fireEvent.input(s.getByLabelText("Usually"), { target: { value: "5" } })
    fireEvent.click(s.getByLabelText("Required"))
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

  it("fixes a new input's name once the person leaves the field", async () => {
    const closed = renderInputs()
    fireEvent.click(screen.getByRole("button", { name: "Add an input" }))
    const name = within(section()).getByLabelText("Name")
    fireEvent.input(name, { target: { value: "Repo" } })
    fireEvent.blur(name)
    fireEvent.input(name, { target: { value: "GitHub repository" } })
    submit()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(savedSpec().inputSchema).toEqual([
      {
        name: "repo",
        label: "GitHub repository",
        type: "string",
        required: false,
        description: "",
      },
    ])
  })

  it("explains a usual value that does not fit, and blocks saving", () => {
    renderInputs({ inputs: [topic] })
    const s = within(section())
    fireEvent.change(s.getByLabelText("Kind"), {
      target: { value: "number" },
    })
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
    expect(within(section()).getByLabelText("Usually")).toHaveValue("")
    submit()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(savedSpec().inputSchema).toEqual([
      { name: "topic", type: "boolean", required: false, description: "" },
    ])
  })

  it("flags two inputs with the same name", () => {
    renderInputs({ inputs: [topic] })
    fireEvent.click(screen.getByRole("button", { name: "Add an input" }))
    const names = within(section()).getAllByLabelText("Name")
    fireEvent.input(names[1], { target: { value: "topic" } })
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
    fireEvent.click(
      within(
        screen.getByRole("group", { name: "Insert an input into step 1" })
      ).getByRole("button", { name: "Topic" })
    )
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
    expect(screen.getByLabelText("Goal for step 1")).toHaveValue(
      "Research inputs.topic"
    )
    expect(screen.getByText("Uses: Subject")).toBeVisible()
    submit()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(savedSpec().inputSchema).toEqual([{ ...topic, label: "Subject" }])
    expect(savedSpec().steps[0].goal).toBe("Research inputs.topic")
  })

  it("shows a saved label everywhere the editor names an input", () => {
    renderInputs({
      inputs: [{ ...topic, name: "repo_name", label: "Repository" }],
      goals: ["Summarize inputs.repo_name"],
    })
    expect(within(section()).getByLabelText("Name")).toHaveValue("Repository")
    expect(screen.getByText("Uses: Repository")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Insert an input" }))
    expect(
      within(
        screen.getByRole("group", { name: "Insert an input into step 1" })
      ).getByRole("button", { name: "Repository" })
    ).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Remove “Repository”" }))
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
    expect(screen.getByText("Uses: Repo name")).toBeVisible()
    fireEvent.input(screen.getByLabelText("Goal for step 1"), {
      target: { value: "Summarize inputs.repo_name today" },
    })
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
      expect(screen.queryByRole("alert")).toBeNull()
      fireEvent.click(screen.getByRole("button", { name: "Remove “Topic”" }))
      fireEvent.click(
        within(screen.getByRole("alert")).getByRole("button", {
          name: "Remove “Topic”",
        })
      )
      expect(within(section()).queryByLabelText("Name")).toBeNull()
      expect(
        screen.getAllByText("Mentions an input that no longer exists: topic")
      ).toHaveLength(2)
    })
  })

  it("removes an unused input without asking", () => {
    renderInputs({ inputs: [topic] })
    fireEvent.click(screen.getByRole("button", { name: "Remove “Topic”" }))
    expect(screen.queryByRole("alert")).toBeNull()
    expect(within(section()).queryByLabelText("Name")).toBeNull()
  })

  it("warns that a scheduled run cannot ask for a required input", () => {
    renderInputs({
      inputs: [{ ...topic, required: true, default: undefined }],
    })
    expect(
      screen.getByText("You'll fill this in each time you start a run.")
    ).toBeVisible()
    fireEvent.click(screen.getByLabelText("On a schedule"))
    expect(
      screen.getByText(
        "Scheduled runs can't ask for this, so they'll stop without a usual value."
      )
    ).toBeVisible()
  })
})
