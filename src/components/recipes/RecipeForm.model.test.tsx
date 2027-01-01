/// <reference lib="dom" />
import { flush } from "solid-js"
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"

const billing = vi.hoisted(() => ({
  restricted: false,
  unresolved: false,
  hook: vi.fn(),
  error: false,
  refetch: vi.fn(),
  teeOnly: false,
}))
vi.mock("@/hooks/useModelPreferences", () => ({
  useModelPreferences: () => ({
    preferences: { mainModel: "ditto/auto", teeOnly: billing.teeOnly },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}))
vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: (...args: unknown[]) => {
    billing.hook(...args)
    return {
      query: {
        get isError() {
          return billing.error
        },
        refetch: billing.refetch,
      },
      snapshot: () =>
        billing.unresolved
          ? undefined
          : billing.restricted
            ? {
                billingModel: "flexible_credits",
                features: { manualModels: false },
              }
            : { status: "legacy" },
    }
  },
}))
beforeEach(() => {
  billing.hook.mockClear()
  billing.restricted = false
  billing.unresolved = false
  billing.error = false
  billing.teeOnly = false
  billing.refetch.mockClear()
})
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useCreateRecipe: () => ({ isPending: false, mutate: vi.fn() }),
  useUpdateRecipe: () => ({ isPending: false, mutate: vi.fn() }),
  // The executor's fallback model. It must not be shown as what an unset step
  // runs on: that step runs on Auto.
  useRecipesList: () => ({
    data: { recipes: [] },
    isSuccess: true,
    isError: false,
  }),
  useRecipe: () => ({ isSuccess: false, error: null }),
  useRecipeTools: () => ({
    data: { tools: [], defaultModel: "google/gemini-2.5-flash" },
    isSuccess: true,
    isLoading: false,
    isError: false,
  }),
}))
vi.mock("@/hooks/useModelsSync", () => ({
  useModelsSync: () => ({
    allModels: () => [
      {
        name: "google/gemini-2.5-flash",
        costPerMillionInputTokens: 1,
        costPerMillionOutputTokens: 10,
      },
      {
        name: "openai/gpt-6-luna",
        costPerMillionInputTokens: 2,
        costPerMillionOutputTokens: 20,
      },
      {
        name: "test/free-model",
        costPerMillionInputTokens: 0,
        costPerMillionOutputTokens: 0,
      },
    ],
  }),
}))
vi.mock("@/components/automations/CodeModeEditor", () => ({
  CodeModeEditor: () => null,
}))
vi.mock("@/components/automations/CodeModeValidator", () => ({
  CodeModeValidator: () => null,
}))
vi.mock("@/components/automations/ToolAccessMatrix", () => ({
  ToolAccessMatrix: () => null,
}))
vi.mock("@/components/model-preferences/ModelPicker", () => ({
  ModelPicker: (props: { dittoKeyOnly?: boolean }) => (
    <p>picker, only Ditto's key: {String(props.dittoKeyOnly)}</p>
  ),
  priceLabel: () => "picked model price",
}))

import { RecipeForm } from "./RecipeForm"

vi.mock("@/hooks/usePlanCost")

function renderStep(
  model?: string,
  onSubmit?: (spec: import("@/api/recipes").RecipeWriteSpec) => Promise<void>
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={queryClient}>
      <RecipeForm
        onDone={() => {}}
        autosave={false}
        onSubmit={onSubmit}
        initialSpec={{
          name: "One step",
          steps: [
            {
              name: "Decide",
              kind: "agentic",
              goal: "Quick or deep?",
              outputKey: "plan",
              ...(model ? { model } : {}),
            },
          ],
        }}
      />
    </QueryClientProvider>
  ))
}

const AUTO_COST = "Cost depends on the model Auto picks"

describe("RecipeForm step model", () => {
  it("tells the picker that a step runs on Ditto's key", () => {
    renderStep("openai/gpt-6-luna")
    fireEvent.click(screen.getByRole("button", { name: "Change" }))
    flush()
    expect(screen.getByText("picker, only Ditto's key: true")).toBeVisible()
  })
  it("uses the personal authoring payer consistently for the form and step inspector", () => {
    renderStep()
    expect(billing.hook).toHaveBeenCalled()
    expect(billing.hook.mock.calls.every((args) => args.length === 0)).toBe(
      true
    )
  })
  it("shows saved manual intent until the billing snapshot resolves", () => {
    billing.unresolved = true
    renderStep("openai/gpt-6-luna")
    expect(screen.getByText("openai/gpt-6-luna")).toBeTruthy()
    expect(screen.queryByText("Auto (default)")).toBeNull()
  })
  it.each([false, true])(
    "shows unresolved model access recovery without a false paywall (%s)",
    (failed) => {
      billing.unresolved = true
      billing.error = failed
      renderStep("openai/gpt-6-luna")
      fireEvent.click(screen.getByRole("button", { name: "Change" }))
      flush()
      const auto = screen.getByRole("switch", { name: "Auto" })
      if (failed) expect(auto).not.toHaveAttribute("aria-disabled")
      else expect(auto).toHaveAttribute("aria-disabled", "true")
      expect(screen.queryByText("Auto stays enabled on your plan.")).toBeNull()
      expect(
        screen.queryByText("Manual model selection requires Pro.")
      ).toBeNull()
      expect(
        screen.getByText(
          failed
            ? "Could not check model access. Please try again."
            : "Checking model access…"
        )
      ).toBeTruthy()
      if (failed) {
        fireEvent.click(screen.getByRole("button", { name: "Retry" }))
        flush()
        expect(billing.refetch).toHaveBeenCalledOnce()
      }
    }
  )
  it("preserves a saved manual model when submitting before billing resolves", async () => {
    billing.unresolved = true
    const submit = vi.fn().mockResolvedValue(undefined)
    const view = renderStep("openai/gpt-6-luna", submit)
    fireEvent.submit(view.container.querySelector("form")!)
    flush()
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        steps: expect.arrayContaining([
          expect.objectContaining({ model: "openai/gpt-6-luna" }),
        ]),
      })
    )
  })
  it("allows returning to Auto after a billing failure without claiming a plan restriction", () => {
    billing.unresolved = true
    billing.error = true
    renderStep("openai/gpt-6-luna")
    fireEvent.click(screen.getByRole("button", { name: "Change" }))
    flush()
    expect(screen.getByRole("switch", { name: "Auto" })).not.toHaveAttribute(
      "aria-disabled"
    )
    expect(screen.queryByRole("radio", { name: "Balanced" })).toBeNull()
    expect(screen.getByText("openai/gpt-6-luna")).toBeTruthy()
    expect(screen.queryByText("Auto stays enabled on your plan.")).toBeNull()
    expect(
      screen.queryByText("Manual model selection requires Pro.")
    ).toBeNull()
    expect(
      screen.getByText("Could not check model access. Please try again.")
    ).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    flush()
    expect(billing.refetch).toHaveBeenCalledOnce()
  })
  it("shows Auto and hides manual providers for an Auto-only personal contract", () => {
    billing.restricted = true
    renderStep("openai/gpt-6-luna")
    expect(screen.getByText("Auto (default)")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Change" }))
    flush()
    expect(
      screen.getByText("Manual model selection requires Pro.")
    ).toBeTruthy()
    expect(screen.queryByText("picked model price")).toBeNull()
  })
  it("says a step with no model chosen runs on Auto, and prices no model", () => {
    const { container } = renderStep()

    expect(screen.getByText("Auto (default)")).toBeTruthy()
    expect(
      screen.getByText("Ditto picks the model when this step runs")
    ).toBeTruthy()
    expect(screen.getAllByText(AUTO_COST).length).toBeGreaterThan(0)
    expect(
      screen.getByText("Cost depends on the models Auto picks")
    ).toBeTruthy()
    expect(container.textContent).not.toContain("google/gemini-2.5-flash")
    expect(container.textContent).not.toContain("picked model price")
    expect(container.textContent).not.toContain("/ run")
  })

  it("names the level for a step set to Auto", () => {
    renderStep("ditto/auto-balanced")

    expect(screen.getByText("Auto · Balanced")).toBeTruthy()
    expect(screen.getAllByText(AUTO_COST).length).toBeGreaterThan(0)
  })

  it.each([false, true])(
    "allows Auto level adjustment after a billing error but waits while pending (%s)",
    (failed) => {
      billing.unresolved = true
      billing.error = failed
      renderStep()
      fireEvent.click(screen.getByRole("button", { name: "Change" }))
      flush()
      expect(screen.getByRole("radio", { name: "Balanced" })).toHaveAttribute(
        "aria-checked",
        "true"
      )
      const thorough = screen.getByRole("radio", { name: "Thorough" })
      if (failed) expect(thorough).not.toHaveAttribute("aria-disabled")
      else expect(thorough).toHaveAttribute("aria-disabled", "true")
      fireEvent.click(thorough)
      flush()
      expect(screen.queryByText("Auto · Thorough") !== null).toBe(failed)
    }
  )
  it("has no switch that turns Auto off into Auto again", () => {
    renderStep()
    fireEvent.click(screen.getByRole("button", { name: "Change" }))
    flush()
    const toggle = screen.getByRole("switch", { name: "Auto" })

    // No model chosen is Auto, so there is nothing for "off" to mean here.
    expect(toggle).toHaveAttribute("aria-checked", "true")
    expect(toggle).toHaveAttribute("aria-disabled", "true")
    expect(screen.getByRole("radio", { name: "Balanced" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    fireEvent.click(toggle)
    flush()
    expect(toggle).toHaveAttribute("aria-checked", "true")
    expect(screen.getByText("Auto (default)")).toBeTruthy()

    // The level is still the step's to choose.
    fireEvent.click(screen.getByRole("radio", { name: "Thorough" }))
    flush()
    expect(screen.getByText("Auto · Thorough")).toBeTruthy()
    expect(toggle).toHaveAttribute("aria-checked", "true")
  })

  it("lets a step with a picked model go back to Auto", () => {
    const { container } = renderStep("openai/gpt-6-luna")
    fireEvent.click(screen.getByRole("button", { name: "Change" }))
    flush()
    const toggle = screen.getByRole("switch", { name: "Auto" })

    expect(toggle).toHaveAttribute("aria-checked", "false")
    expect(toggle).not.toHaveAttribute("aria-disabled")
    fireEvent.click(toggle)
    flush()

    expect(toggle).toHaveAttribute("aria-checked", "true")
    expect(toggle).toHaveAttribute("aria-disabled", "true")
    expect(container.textContent).not.toContain("openai/gpt-6-luna")
    expect(screen.getAllByText(AUTO_COST).length).toBeGreaterThan(0)
  })

  it("keeps a picked model and projects its cost", () => {
    const { container } = renderStep("openai/gpt-6-luna")

    expect(screen.getByText("openai/gpt-6-luna")).toBeTruthy()
    expect(screen.getByText("picked model price")).toBeTruthy()
    // 6000 input and 900 output tokens at $2 and $20 per million.
    expect(screen.getByText("~$0.030 / run (est.)")).toBeTruthy()
    expect(container.textContent).not.toContain("Auto (default)")
    expect(container.textContent).not.toContain(AUTO_COST)
  })

  it("strips a saved non-TEE step model and preserves TEE step models when TEE-only mode is enabled", async () => {
    billing.teeOnly = true
    const submit = vi.fn().mockResolvedValue(undefined)
    const view = renderStep("openai/gpt-6-luna", submit)

    expect(screen.getByText("Auto (default)")).toBeTruthy()
    expect(
      screen.getByText(/Non-TEE model will switch to Auto on save/)
    ).toBeTruthy()

    fireEvent.submit(view.container.querySelector("form")!)
    flush()
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        steps: expect.arrayContaining([expect.objectContaining({ model: "" })]),
      })
    )

    submit.mockClear()
    view.unmount()
    const teeView = renderStep("gm/deepseek-v3.2-tee", submit)
    expect(screen.getByText("gm/deepseek-v3.2-tee")).toBeTruthy()
    fireEvent.submit(teeView.container.querySelector("form")!)
    flush()
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        steps: expect.arrayContaining([
          expect.objectContaining({ model: "gm/deepseek-v3.2-tee" }),
        ]),
      })
    )
  })
})

describe("RecipeForm cost of steps without a model picker", () => {
  const SCRIPT_NOTE = "Script step — deterministic, runs with no model cost."

  type Step = import("@/api/recipes").RecipeStepSpec
  const FANOUT = {
    sourceKey: "projects",
    subGoal: "Summarize it",
    maxItems: 20,
    concurrency: 4,
  }
  const renderKind = (kind: Step["kind"], control?: Step["control"]) =>
    renderSteps([{ name: "Only step", kind, control, outputKey: "out" }])

  function renderSteps(steps: Step[]) {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    return render(() => (
      <QueryClientProvider client={queryClient}>
        <RecipeForm
          onDone={() => {}}
          autosave={false}
          initialSpec={{
            name: "Cost notes",
            steps,
          }}
        />
      </QueryClientProvider>
    ))
  }

  it("says a fan-out uses credits for each item, up to its max items", () => {
    renderKind("fanout", FANOUT)
    const note = "Uses credits for each item, up to 20 items."
    expect(screen.getByText(note)).toBeVisible()
    expect(screen.queryByText(SCRIPT_NOTE)).toBeNull()
    expect(screen.getByTitle(note)).toHaveTextContent("Cost varies")

    fireEvent.input(screen.getByLabelText("Max items"), {
      target: { value: "5" },
    })
    flush()
    expect(
      screen.getByText("Uses credits for each item, up to 5 items.")
    ).toBeVisible()
  })

  it("says a sub-workflow costs what the other workflow costs", () => {
    renderKind("subrecipe", { recipeId: "other" })
    const note = "Cost depends on the workflow this step runs."
    expect(screen.getByText(note)).toBeVisible()
    expect(screen.queryByText(SCRIPT_NOTE)).toBeNull()
    expect(screen.getByTitle(note)).toHaveTextContent("Cost varies")
  })

  it.each([
    // 6000 input and 900 output tokens at $2 and $20 per million.
    ["openai/gpt-6-luna", /^≥ \$0\.030 \/ run$/],
    ["test/free-model", /^Cost varies$/],
    ["ditto/auto-balanced", /^Cost varies$/],
  ])(
    "counts a fan-out after a step on %s as more than the priced steps",
    (model, expected) => {
      renderSteps([
        {
          name: "Collect",
          kind: "agentic",
          goal: "List projects",
          model,
          outputKey: "projects",
        },
        { name: "Each", kind: "fanout", control: FANOUT, outputKey: "out" },
      ])
      expect(
        screen.getByTitle(/^Estimated model spend per run/)
      ).toHaveTextContent(expected)
    }
  )

  it("says a router has no model cost, without calling it a script", () => {
    renderKind("router")
    expect(screen.getByText("This step has no model cost.")).toBeVisible()
    expect(screen.queryByText(SCRIPT_NOTE)).toBeNull()
    expect(screen.queryByText("Cost varies")).toBeNull()
  })

  it("keeps the script line on script steps", () => {
    renderKind("script")
    expect(screen.getByText(SCRIPT_NOTE)).toBeVisible()
    expect(screen.queryByText("Cost varies")).toBeNull()
  })
})
