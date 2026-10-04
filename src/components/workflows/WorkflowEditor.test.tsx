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
  tools: [] as { name: string; label: string; group: string }[],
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
    useAutomationTools: () => ({
      isSuccess: true,
      data: { tools: state.tools },
    }),
  }
})
vi.mock("@/components/automations/CronBuilder", () => ({
  CronBuilder: () => null,
}))
vi.mock("@/components/recipes/RecipeForm", () => ({ RecipeForm: () => null }))
// Only the workflow page's summary uses it; its OAuth hooks need a real app.
vi.mock("./ConnectAppButton", () => ({ ConnectAppButton: () => null }))
vi.mock("@/lib/chat-scroll", () => ({ rememberChatSurfaceDeparture: vi.fn() }))
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  Plural: () => null,
  useT: () => (text: string) => text,
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
}))

beforeEach(() => {
  state.uid = "workflow-user"
  state.tools = []
  state.create.mockReset().mockResolvedValue({ ok: { id: "draft-1" } })
  state.update.mockReset().mockResolvedValue({ ok: { id: "draft-1" } })
  state.promote.mockReset().mockResolvedValue({ id: "draft-1" })
})
afterEach(cleanup)

function renderEditor(
  existing?: { recipeId: string },
  allowedTools?: string[]
) {
  const closed = vi.fn()
  render(() => {
    const [open, setOpen] = createSignal(true)
    return (
      <Show when={open()} fallback={<p>Workflow list</p>}>
        <WorkflowEditor
          existing={existing}
          seedName="Research"
          seedSteps={[{ type: "agentic", goal: "Original goal", allowedTools }]}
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

describe("step data sources", () => {
  const catalog = [
    { name: "search_memories", label: "Search memories", group: "built-in" },
    { name: "calendar_list_events", label: "List events", group: "google" },
  ]

  // The reported digest: its step was restricted to built-ins, so Calendar was
  // connected but unreachable, and nothing on the page said so.
  it("says a restricted step reads no app and adds one to its tool list", async () => {
    state.tools = catalog
    const closed = renderEditor(undefined, ["search_memories"])
    expect(screen.getByTestId("step-sources-none")).toHaveTextContent(
      "no connected apps"
    )
    fireEvent.click(screen.getByRole("button", { name: "Add Google Calendar" }))
    expect(screen.getByTestId("step-sources")).toHaveTextContent(
      "Google Calendar"
    )
    fireEvent.submit(
      screen.getByRole("button", { name: "Create workflow" }).closest("form")!
    )
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(state.promote.mock.calls[0][0].spec.steps[0].allowedTools).toEqual([
      "search_memories",
      "calendar_list_events",
    ])
  })

  it("says an unrestricted step can read every connected app", () => {
    state.tools = catalog
    renderEditor()
    expect(screen.getByTestId("step-sources")).toHaveTextContent(
      /Google Calendar.*any connected app/
    )
    expect(screen.queryByTestId("step-sources-add")).toBeNull()
  })
})
