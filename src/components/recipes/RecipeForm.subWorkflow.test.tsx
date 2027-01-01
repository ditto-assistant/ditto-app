/// <reference lib="dom" />
import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Recipe, RecipeStepSpec, RecipeWriteSpec } from "@/api/recipes"

const workflow = (over: Partial<Recipe>): Recipe =>
  ({
    id: "w1",
    userId: "u1",
    name: "Child",
    description: "",
    enabled: true,
    status: "active",
    createdAt: "2026-12-31T10:00:00Z",
    updatedAt: "2026-12-31T10:00:00Z",
    steps: [],
    edges: [],
    inputSchema: [],
    ...over,
  }) as Recipe

const word = { name: "word", label: "Word", type: "string", required: true }
const tone = { name: "tone", label: "Tone", type: "string", required: false }

const mocks = vi.hoisted(() => ({
  list: [] as unknown[],
  listError: false,
  refetch: vi.fn(),
  lists: 0,
  lookups: {} as Record<string, unknown>,
}))

vi.mock("@/hooks/useMediaQuery", () => ({ useMediaQuery: () => () => false }))
vi.mock("@/hooks/useWorkflowTemplates", () => ({
  useWorkflowTemplates: () => ({
    isSuccess: true,
    data: { templates: [], categories: [] },
  }),
}))
vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: () => ({ snapshot: () => ({ status: "legacy" }) }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useCreateRecipe: () => ({ isPending: false, mutate: vi.fn() }),
  useUpdateRecipe: () => ({ isPending: false, mutate: vi.fn() }),
  useRecipeTools: () => ({
    data: { tools: [], defaultModel: "" },
    isPending: false,
    isSuccess: true,
    isError: false,
  }),
  useRecipesList: () => {
    mocks.lists++
    return {
      data: { recipes: mocks.list },
      isSuccess: !mocks.listError,
      isError: mocks.listError,
      refetch: mocks.refetch,
    }
  },
  useRecipe: (id: () => string) => {
    const hit = mocks.lookups[id()]
    return {
      data: hit,
      isSuccess: !!hit,
      isError: !hit,
      error: hit ? null : new Error("HTTP 404"),
    }
  },
}))
vi.mock("@/hooks/useModelsSync", () => ({
  useModelsSync: () => ({ allModels: () => [] }),
}))
vi.mock("@/components/automations/CodeModeEditor", () => ({
  CodeModeEditor: () => null,
}))
vi.mock("@/components/automations/CodeModeValidator", () => ({
  CodeModeValidator: () => null,
}))
vi.mock("@/components/model-preferences/ModelPicker", () => ({
  ModelPicker: () => null,
  priceLabel: () => "",
}))

import { RecipeForm, type RecipeFormHandle } from "./RecipeForm"

const FAR = "5b0f2a52-3a51-4a8e-9d7e-2f5f0c1f9a10"

beforeEach(() => {
  mocks.list = [
    workflow({ id: "w1", name: "Greet", inputSchema: [word, tone] as never }),
    workflow({ id: "w2", name: "Other", inputSchema: [word] as never }),
    workflow({ id: "w3", name: "Half done", status: "draft" }),
    workflow({ id: "w4", name: "Guide", runsInChat: true }),
    workflow({ id: "own", name: "This one" }),
  ]
  mocks.listError = false
  mocks.lists = 0
  mocks.lookups = {}
  mocks.refetch.mockClear()
})

function open(...steps: RecipeStepSpec[]) {
  let handle: RecipeFormHandle | undefined
  const spec: RecipeWriteSpec = {
    name: "Parent",
    steps,
    inputSchema: [{ name: "word", type: "string", required: true }] as never,
  }
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <RecipeForm
        embedded
        ownRecipeId="own"
        onDone={() => {}}
        initialSpec={spec}
        onReady={(h) => {
          handle = h
        }}
      />
    </QueryClientProvider>
  ))
  flush()
  return {
    step: () => handle!.spec().steps[steps.length - 1],
    error: () => handle!.validationError(),
  }
}

const call = (control: RecipeStepSpec["control"]): RecipeStepSpec => ({
  name: "Call",
  key: "call",
  kind: "subrecipe",
  outputKey: "called",
  control,
})
const openStep = (key: string) => {
  fireEvent.click(
    document.querySelector<HTMLElement>(`[data-node-key="${key}"]`)!
  )
  flush()
}
const picker = () =>
  screen.getByLabelText<HTMLSelectElement>("Workflow to call")
const type = (label: RegExp, value: string) => {
  fireEvent.input(screen.getByLabelText(label), { target: { value } })
  flush()
}

describe("Sub-workflow step", () => {
  it("offers the workflows a run can call, by name", () => {
    open(call(null))
    openStep("call")
    expect(
      within(picker())
        .getAllByRole("option")
        .map((o) => o.textContent)
    ).toEqual(["Choose a workflow", "Greet", "Other"])
  })

  it("has a field for each input and saves what was chosen", () => {
    const form = open(call(null))
    openStep("call")
    fireEvent.change(picker(), { target: { value: "w1" } })
    flush()
    expect(form.step().control?.recipeId).toBe("w1")
    expect(form.error()).toBe(
      "Call: the workflow it calls needs a value for “Word”."
    )
    type(/^Word/, "inputs.word")
    expect(form.error()).toBeNull()
    expect(form.step().control).toMatchObject({
      recipeId: "w1",
      inputMap: { word: "inputs.word" },
    })
    // A change of workflow keeps what both have.
    type(/^Tone/, "inputs.word")
    fireEvent.change(picker(), { target: { value: "w2" } })
    flush()
    expect(form.step().control).toMatchObject({
      recipeId: "w2",
      inputMap: { word: "inputs.word" },
    })
  })

  it("keeps a mistyped source and says that it gets no value", () => {
    const form = open(call({ recipeId: "w1" }))
    openStep("call")
    type(/^Word/, "{word: inputs.word")
    expect(form.step().control?.inputMap).toEqual({
      word: "{word: inputs.word",
    })
    expect(
      screen.getByText(/No step or input here is called “{word: inputs.word”/)
    ).toBeVisible()
  })

  it("keeps a saved step that calls a workflow from elsewhere by id", () => {
    mocks.lookups[FAR] = workflow({
      id: FAR,
      name: "In another space",
      inputSchema: [word] as never,
    })
    const control = { recipeId: FAR, inputMap: { word: "inputs.word" } }
    const form = open(call(control))
    openStep("call")
    expect(picker().selectedOptions[0].textContent).toBe("In another space")
    expect(form.step().control).toEqual(control)
    expect(form.error()).toBeNull()
  })

  it.each([
    ["deleted", FAR],
    // What the old text box let people type.
    ["a name, not an id", "QA test 1231 child"],
  ])("says when the workflow is gone, and still saves (%s)", (_, recipeId) => {
    const control = { recipeId, inputMap: { word: "inputs.word" } }
    const form = open(call(control))
    openStep("call")
    expect(picker().selectedOptions[0].textContent).toBe("Workflow not found")
    expect(screen.getByText(/can't be found/)).toBeVisible()
    expect(form.step().control).toEqual(control)
    expect(form.error()).toBeNull()
  })

  it("shows an input filled by a result of the same name, and lets it be emptied", () => {
    const form = open(
      {
        name: "First",
        key: "first",
        kind: "agentic",
        goal: "x",
        outputKey: "word",
      },
      call({ recipeId: "w1" })
    )
    openStep("call")
    expect(screen.getByLabelText<HTMLInputElement>(/^Word/).value).toBe("word")
    expect(form.error()).toBeNull()
    type(/^Word/, "")
    expect(screen.getByLabelText<HTMLInputElement>(/^Word/).value).toBe("")
    expect(form.step().control?.inputMap).toEqual({ word: "" })
    expect(form.error()).toMatch(/needs a value for “Word”/)
  })

  it("shows a passed value the workflow has no input for, and removes it", () => {
    const form = open(
      call({
        recipeId: "w1",
        inputMap: { word: "inputs.word", old: "inputs.word" },
      })
    )
    openStep("call")
    expect(screen.getByText(/has no such input/)).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Remove Old" }))
    flush()
    expect(form.step().control?.inputMap).toEqual({ word: "inputs.word" })
  })

  it("keeps the step as it is when the list can't load, and offers Retry", () => {
    mocks.listError = true
    const control = { recipeId: FAR, inputMap: { word: "inputs.word" } }
    mocks.lookups[FAR] = workflow({ id: FAR, name: "Greet" })
    const form = open(call(control))
    openStep("call")
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(mocks.refetch).toHaveBeenCalledOnce()
    expect(form.step().control).toEqual(control)
  })

  it("asks for the workflows only when a step calls one", () => {
    open({ name: "First", key: "first", kind: "agentic", goal: "x" })
    expect(mocks.lists).toBe(0)
  })
})

// DITTO-5198: the run then finished with nothing, and nothing said why.
describe("a fan-out's list", () => {
  const note = /so this step will have no items to run for/
  const fan = (sourceKey: string) => {
    const form = open(
      { name: "List", key: "list", kind: "script", script: "return []" },
      {
        name: "Each",
        key: "each",
        kind: "fanout",
        control: { sourceKey, subGoal: "Say it", maxItems: 2 },
      }
    )
    openStep("each")
    return form
  }

  it("says when no step or input has its name, until one is picked", () => {
    const form = fan("fruits")
    expect(screen.getByText(note)).toHaveTextContent("“fruits”")
    // A note: the workflow can still be saved.
    expect(form.error()).toBeNull()
    type(/^Source list/, "inputs.word")
    expect(screen.queryByText(note)).toBeNull()
  })

  it("is quiet about a list that exists, and saves it without spaces", () => {
    const form = fan("inputs.word ")
    expect(screen.queryByText(note)).toBeNull()
    expect(form.step().control?.sourceKey).toBe("inputs.word")
  })
})

describe("steps that can't use tools", () => {
  it.each(["router", "subrecipe", "fanout"] as const)(
    "%s offers no tools and saves none",
    (kind) => {
      const form = open({
        name: "Step",
        key: "s",
        kind,
        allowedTools: ["search_web"],
        autoApproveTools: ["search_web"],
      })
      openStep("s")
      expect(screen.queryByText("Run some tools without asking")).toBeNull()
      expect(form.step().allowedTools).toEqual([])
      expect(form.step().autoApproveTools).toEqual([])
    }
  )
})
