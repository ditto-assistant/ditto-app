import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { LLMModel } from "@/api/services"
import { ModelComparison } from "./ModelComparison"

const model = (overrides: Partial<LLMModel> = {}): LLMModel => ({
  name: "example/standard",
  displayName: "Example Standard",
  description: "A model for everyday questions.",
  version: "1",
  provider: "example",
  modelFamily: "example",
  modelFamilyDisplayName: "Example",
  modelFlavor: "Standard",
  speedLevel: 3,
  intelligenceLevel: 3,
  creativityLevel: 3,
  staminaLevel: 3,
  characterClass: "openrouter",
  personality: "Flexible",
  specialAbility: "Routes through OpenRouter",
  strengths: "",
  weaknesses: "",
  avatarStyle: "default",
  supportsTools: true,
  isDateTagged: false,
  attachableImageCount: 0,
  minimumTier: 0,
  maxReasoningLevel: 0,
  catalogProvider: "openrouter",
  hasCatalogPricing: true,
  costPerMillionInputTokens: 1.25,
  costPerMillionOutputTokens: 8.5,
  contextLength: 128_000,
  inputModalities: ["text"],
  ...overrides,
})

const rowCells = (label: string) =>
  within(screen.getByRole("rowheader", { name: label }).closest("tr")!)
    .getAllByRole("cell")
    .map((cell) => cell.textContent)

function renderComparison(models: LLMModel[]) {
  return render(
    () => (
      <ModelComparison
        models={models}
        open
        onOpenChange={() => undefined}
        onRemove={() => undefined}
      />
    ),
    { container: document.getElementById("root")! }
  )
}

beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div><div id="modal-root"></div>'
  window.scrollTo = vi.fn()
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ""
  vi.restoreAllMocks()
})

describe("ModelComparison", () => {
  it("leaves out the retention row while Fusion is on", () => {
    render(() => (
      <ModelComparison
        models={[model({ zeroDataRetentionSupported: true })]}
        open
        fusionEnabled
        onOpenChange={() => undefined}
        onRemove={() => undefined}
      />
    ))
    flush()
    expect(screen.getByRole("rowheader", { name: "Tool use" })).toBeVisible()
    expect(
      screen.queryByRole("rowheader", { name: "Zero data retention" })
    ).toBeNull()
  })

  it("compares the exact variants with explicit USD-per-million units and keeps free distinct from unavailable", async () => {
    renderComparison([
      model(),
      model({
        name: "example/free",
        displayName: "Example Free",
        costPerMillionInputTokens: 0,
        costPerMillionOutputTokens: 0,
      }),
      model({
        name: "example/unpriced",
        displayName: "Example Unpriced",
        hasCatalogPricing: false,
        costPerMillionInputTokens: 0,
        costPerMillionOutputTokens: 0,
      }),
    ])
    await screen.findByRole("dialog")
    expect(
      screen.getByText(
        /Prices are USD per 1 million tokens for the exact variants below/
      )
    ).toBeVisible()
    expect(rowCells("Input price")).toEqual(["$1.25", "$0.00", "Unavailable"])
    expect(rowCells("Output price")).toEqual(["$8.50", "$0.00", "Unavailable"])
    expect(rowCells("Context window")).toEqual([
      "128,000 tokens",
      "128,000 tokens",
      "128,000 tokens",
    ])
    expect(
      screen.getByRole("region", { name: "Model comparison table" })
    ).toHaveAttribute("tabindex", "0")
  })

  it.each([
    [Number.NaN, Number.POSITIVE_INFINITY],
    [0, 0],
  ])(
    "does not invent unknown prices (%s/%s), inputs, context, reasoning, or privacy",
    async (input, output) => {
      renderComparison([
        model({
          costPerMillionInputTokens: input,
          costPerMillionOutputTokens: output,
          hasCatalogPricing: undefined,
          inputModalities: [],
          contextLength: undefined,
          zeroDataRetentionSupported: undefined,
          reasoningEfforts: undefined,
          maxReasoningLevel: 0,
        }),
      ])
      await screen.findByRole("dialog")
      expect(rowCells("Input price")).toEqual(["Unavailable"])
      expect(rowCells("Output price")).toEqual(["Unavailable"])
      expect(rowCells("Context window")).toEqual(["Unavailable"])
      expect(rowCells("Input")).toEqual(["Not specified"])
      expect(rowCells("Reasoning")).toEqual(["Not listed"])
      expect(rowCells("Zero data retention")).toEqual(["Unavailable"])
    }
  )

  it("preserves provider-supplied video input, precise sub-cent prices, and the full description", async () => {
    const description =
      "Detailed provider description. ".repeat(10) + "A final limitation."
    renderComparison([
      model({
        inputModalities: ["text", "video"],
        attachableImageCount: 5,
        costPerMillionInputTokens: 0.0035,
        costPerMillionOutputTokens: 0.008,
        description,
        reasoningEfforts: ["low", "medium", "high"],
      }),
    ])
    await screen.findByRole("dialog")
    expect(rowCells("Input")).toEqual(["Text, Video"])
    expect(rowCells("Input price")).toEqual(["$0.0035"])
    expect(rowCells("Output price")).toEqual(["$0.008"])
    expect(rowCells("Reasoning")).toEqual(["low, medium, high"])
    expect(rowCells("About this variant")).toEqual([description])
  })

  it("removes only the requested variant and renders the empty state after the last removal", async () => {
    const standard = model()
    const pro = model({ name: "example/pro", displayName: "Example Pro" })
    const onRemove = vi.fn()
    render(
      () => {
        const [models, setModels] = createSignal([standard, pro])
        return (
          <ModelComparison
            models={models()}
            open
            onOpenChange={() => undefined}
            onRemove={(removed) => {
              onRemove(removed)
              setModels((current) =>
                current.filter((item) => item.name !== removed.name)
              )
              flush()
            }}
          />
        )
      },
      { container: document.getElementById("root")! }
    )
    flush()
    await screen.findByRole("dialog")
    const removePro = screen.getByRole("button", {
      name: "Remove Example Pro from comparison",
    })
    removePro.focus()
    fireEvent.click(removePro)
    flush()
    await waitFor(() =>
      expect(screen.getByRole("dialog")).toContainElement(
        document.activeElement as HTMLElement
      )
    )
    expect(onRemove).toHaveBeenLastCalledWith(pro)
    expect(screen.queryByText("Example Pro")).not.toBeInTheDocument()
    expect(screen.getByText("Example Standard")).toBeVisible()
    fireEvent.click(
      screen.getByRole("button", {
        name: "Remove Example Standard from comparison",
      })
    )
    flush()
    expect(onRemove).toHaveBeenLastCalledWith(standard)
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
    expect(
      screen.getByText(
        "Choose up to three variants using Compare beside a model."
      )
    ).toBeVisible()
  })

  it.each(["Escape", "Close"])(
    "closes with %s, keeps the surrounding route open, and restores focus",
    async (method) => {
      const routeEscape = vi.fn()
      window.addEventListener("keydown", routeEscape)
      const onOpenChange = vi.fn()
      try {
        render(
          () => {
            const [open, setOpen] = createSignal(false)
            let trigger: HTMLButtonElement | undefined
            return (
              <>
                <button
                  ref={(element) => {
                    trigger = element
                  }}
                  onClick={() => setOpen(true)}
                >
                  Open comparison
                </button>
                <ModelComparison
                  models={[model()]}
                  open={open()}
                  returnFocusTo={trigger}
                  onOpenChange={(value) => {
                    onOpenChange(value)
                    setOpen(value)
                    flush()
                  }}
                  onRemove={() => undefined}
                />
              </>
            )
          },
          { container: document.getElementById("root")! }
        )
        flush()
        const trigger = screen.getByRole("button", { name: "Open comparison" })
        vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue({
          width: 100,
          height: 40,
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: 100,
          bottom: 40,
          toJSON: () => ({}),
        })
        trigger.focus()
        fireEvent.click(trigger)
        flush()
        await screen.findByRole("dialog")
        if (method === "Escape") {
          fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
          flush()
        } else {
          fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
          flush()
        }
        await waitFor(() =>
          expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
        )
        await waitFor(() => expect(trigger).toHaveFocus())
        expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
        expect(routeEscape).not.toHaveBeenCalled()
        expect(document.getElementById("root")).not.toHaveAttribute(
          "aria-hidden"
        )
      } finally {
        window.removeEventListener("keydown", routeEscape)
      }
    }
  )
})
