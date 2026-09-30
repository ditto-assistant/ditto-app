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
import { DittoHTTPError } from "@/types/errors"
import * as home from "@/hooks/useHomeScreen"

const state = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  promote: vi.fn(),
  saveHookOptions: [] as unknown[],
  synthesizeFromThread: vi.fn(),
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
  synthesizeRecipeFromThread: (...args: unknown[]) =>
    state.synthesizeFromThread(...args),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useCreateRecipe: (opts: unknown) => {
    state.saveHookOptions.push(opts)
    return { isPending: false, mutateAsync: state.promote }
  },
  useUpdateRecipe: (opts: unknown) => {
    state.saveHookOptions.push(opts)
    return { isPending: false, mutateAsync: state.promote }
  },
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
  state.synthesizeFromThread.mockReset()
  state.saveHookOptions = []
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

  it("says so, plainly, when the draft adds tools the chat never used", () => {
    renderDraft(["notify_me"])
    expect(
      screen.getByText("Also uses: sends you a notification")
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

  it("takes a tool back so the step stops and asks, and can undo it", async () => {
    const closed = renderAutoRun([fetchStep])
    fireEvent.click(
      screen.getByRole("button", { name: "Ask before step 1 reads web pages" })
    )
    expect(
      screen.getByText(
        "This step will stop and wait for you each time it reads web pages."
      )
    ).toHaveAttribute("role", "status")
    expect(disclosure()).toHaveTextContent(
      "Runs on its own without asking: searches the web."
    )
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    expect(disclosure()).toHaveTextContent("reads web pages, searches the web")
    expect(screen.queryByText(/will stop and wait for you/)).toBeNull()

    fireEvent.click(
      screen.getByRole("button", { name: "Ask before step 1 reads web pages" })
    )
    fireEvent.click(
      screen.getByRole("button", {
        name: "Ask before step 1 searches the web",
      })
    )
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
    expect(state.saveHookOptions).toEqual([
      { invalidInline: true, quietSuccess: true },
      { invalidInline: true, quietSuccess: true },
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

  it("never shows raw text for any other failure", async () => {
    state.promote.mockRejectedValueOnce(
      new DittoHTTPError(400, "HTTP 400: pq: violates check constraint", {
        payload: { code: "invalid_request", message: "pq: violates" },
      })
    )
    const closed = renderEditor()
    submit()
    await waitFor(() => expect(state.promote).toHaveBeenCalledTimes(1))
    await Promise.resolve()
    expect(screen.queryByText(/pq:/)).toBeNull()
    expect(screen.queryByRole("alert")).toBeNull()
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
      screen.getByText("Also uses: sends you a notification")
    ).toBeVisible()
    const order = [
      screen.getByPlaceholderText("e.g. Weekly research digest"),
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
    expect(screen.getByText("Also uses: reads from GitHub")).toBeVisible()
    expect(screen.getByText("Posts to Slack every time it runs.")).toBeVisible()
    // Never the raw tool name, and nothing floating under the title.
    expect(screen.queryByText(/slack send message/i)).toBeNull()
    expect(screen.getAllByText(/^Also uses:/)).toHaveLength(1)
  })

  it("Change something… redrafts from the same chat with the change", async () => {
    state.synthesizeFromThread.mockResolvedValue({
      ok: {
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
    fireEvent.input(screen.getByLabelText("What should change?"), {
      target: { value: "also email me the result" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Redraft" }))
    await waitFor(() =>
      expect(screen.getByDisplayValue("Gather PRs and email me")).toBeVisible()
    )
    expect(state.synthesizeFromThread).toHaveBeenCalledWith("workflow-user", {
      sessionId: "main",
      pairIds: ["pair-1"],
      request: "also email me the result",
    })
    // Folded away again, with what the new draft adds said on its step.
    expect(screen.queryByLabelText("What should change?")).toBeNull()
    expect(screen.getByText("Sends an email every time it runs.")).toBeVisible()
  })
})
