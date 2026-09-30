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
  useT: () => (text: string) => text,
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

describe("saving an existing linear workflow", () => {
  it("keeps its inputs, description and step settings when saved untouched", async () => {
    const inputSchema = [
      {
        name: "topic",
        type: "string" as const,
        required: true,
        default: "AI news",
        description: "What to research",
      },
    ]
    const kept = {
      condition: {
        key: "step0",
        op: "exists" as const,
        value: "",
        otherwise: "skip" as const,
      },
      onError: "continue" as const,
      timeoutSeconds: 600,
      maxToolCalls: 10,
      maxTurns: 3,
      budgetMillicents: 500,
    }
    const done = vi.fn()
    render(() => (
      <WorkflowEditor
        existing={{ recipeId: "recipe-1" }}
        seedName="Research"
        seedDescription="Weekly research brief"
        seedInputSchema={inputSchema}
        seedSteps={[
          {
            type: "agentic",
            goal: "Research inputs.topic",
            backendId: "step-1",
            outputKey: "brief",
            kept,
          },
        ]}
        onDone={done}
      />
    ))
    fireEvent.submit(
      screen.getByRole("button", { name: "Save workflow" }).closest("form")!
    )
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1))
    expect(state.promote).toHaveBeenCalledTimes(1)
    const { id, spec } = state.promote.mock.calls[0][0]
    expect(id).toBe("recipe-1")
    // The simple editor used to send inputSchema: [], deleting the inputs.
    expect(spec.inputSchema).toEqual(inputSchema)
    expect(spec.description).toBe("Weekly research brief")
    expect(spec.steps).toEqual([
      expect.objectContaining({ id: "step-1", outputKey: "brief", ...kept }),
    ])
  })
})
