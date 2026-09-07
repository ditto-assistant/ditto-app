/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, type JSX } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_MODEL_POLICY, type ModelPolicy } from "@/api/modelPolicy"
import type { LLMModel } from "@/api/services"

const mocks = vi.hoisted(() => ({
  promptModels: [] as LLMModel[],
  starredModelIds: [] as string[],
  maybeWarnBeforeModelSelect: vi.fn((_model: LLMModel, select: () => void) =>
    select()
  ),
  showConfirmationDialog: vi.fn(),
  track: vi.fn(),
  triggerHaptic: vi.fn(),
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
  starMutate: vi.fn(),
  unstarMutate: vi.fn(),
  quotes: {} as Record<string, unknown[]>,
  platformInfo: { isMobile: false, isTablet: false },
  keyProviders: [
    { id: "openai", displayName: "OpenAI", category: "llm" },
    { id: "anthropic", displayName: "Anthropic", category: "llm" },
    { id: "brave", displayName: "Brave", category: "search" },
  ],
  keys: [
    { provider: "openai", configured: true, enabled: true, keyHint: "sk-…" },
  ],
  upsertMutateAsync: vi.fn(async () => ({ keys: [] })),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Brain: Icon,
    Check: Icon,
    CircleAlert: Icon,
    Gauge: Icon,
    Info: Icon,
    KeyRound: Icon,
    Layers: Icon,
    Loader2: Icon,
    Lock: Icon,
    PiggyBank: Icon,
    Plus: Icon,
    RefreshCw: Icon,
    Search: Icon,
    SlidersHorizontal: Icon,
    Sparkles: Icon,
    Star: Icon,
    X: Icon,
    Zap: Icon,
  }
})

vi.mock("sonner-solid", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}))

vi.mock("@/components/model-preferences/ModelDetails", () => ({
  ModelDetails: () => null,
}))

vi.mock("@/components/model-preferences/ModelFilters", () => ({
  ModelFilters: () => <div data-testid="model-filters" />,
}))

vi.mock("@/hooks/useAllServices", () => ({
  useAllServices: () => ({
    promptModels: () => mocks.promptModels,
    groupedPromptModels: () => ({}),
    filterOptions: () => ({
      providers: [],
      capabilities: [],
      inputModalities: [],
    }),
    promptFilters: () => ({}),
    setPromptFilters: vi.fn(),
    isLoadingPromptModels: () => false,
    isErrorPromptModels: () => false,
    refetchPromptModels: vi.fn(),
    hasNextPromptModels: () => false,
    isFetchingNextPromptModels: () => false,
    fetchNextPromptModels: vi.fn(),
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({ isSuccess: true, isPending: false, data: { planTier: 2 } }),
}))

vi.mock("@/hooks/useModelCuration", () => ({
  useModelCuration: () => ({
    isSuccess: true,
    isPending: false,
    get data() {
      return { starredModelIds: mocks.starredModelIds, dittoPicks: [] }
    },
  }),
  useStarModel: () => ({ mutate: mocks.starMutate }),
  useUnstarModel: () => ({ mutate: mocks.unstarMutate }),
}))

vi.mock("@/hooks/useModelDataPolicyWarning", () => ({
  useModelDataPolicyWarning: () => ({
    maybeWarnBeforeModelSelect: mocks.maybeWarnBeforeModelSelect,
  }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
  }),
}))

vi.mock("@/hooks/useModelProviderQuotes", () => ({
  useModelProviderQuotes: () => ({
    quotesFor: (slug: string) => mocks.quotes[slug] ?? [],
    bestQuoteFor: () => undefined,
    isPending: () => false,
    isError: () => false,
  }),
}))

vi.mock("@/hooks/useKeyStorage", () => ({
  useKeyStorageProviders: () => ({
    isSuccess: true,
    isPending: false,
    data: { providers: mocks.keyProviders },
  }),
  useUserKeyStorage: () => ({
    isSuccess: true,
    isPending: false,
    data: { keys: mocks.keys },
  }),
  useUpsertUserKeys: () => ({
    isPending: false,
    mutateAsync: mocks.upsertMutateAsync,
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: mocks.requestSettings,
  setSettingsSurfaceTab: mocks.setSettingsSurfaceTab,
}))

vi.mock("@/lib/analytics", () => ({ track: mocks.track }))

vi.mock("@/lib/haptics", () => ({
  triggerHaptic: mocks.triggerHaptic,
  VibrationPatterns: { Success: [10], Warning: [20] },
  HapticPattern: { Medium: 15, Light: 5 },
}))

vi.mock("@/lib/platform", () => ({
  getPlatformInfo: () => mocks.platformInfo,
}))

vi.mock("@/lib/vendor-utils", () => ({
  VENDOR_COLORS: {},
  getModelIcon: () => <span data-testid="model-icon" />,
}))

import { ModelPicker, type ModelPickerProps } from "./ModelPicker"

function model(overrides: Partial<LLMModel> & { name: string }): LLMModel {
  const displayName = overrides.displayName ?? overrides.name
  return {
    openrouterName: overrides.name,
    displayName,
    description: `${displayName} description`,
    version: "OpenRouter",
    provider: "openai",
    modelFamily: displayName,
    modelFamilyDisplayName: displayName,
    modelFlavor: "OpenRouter",
    speedLevel: 3,
    intelligenceLevel: 3,
    creativityLevel: 3,
    staminaLevel: 3,
    characterClass: "openrouter",
    personality: "Test",
    specialAbility: "Test",
    strengths: "Test",
    weaknesses: "Test",
    avatarStyle: "default",
    minimumTier: 0,
    catalogProvider: "openrouter",
    supportsTools: true,
    isDateTagged: false,
    isDisabled: false,
    attachableImageCount: 0,
    attachableFileCount: 0,
    attachableAudioFiles: 0,
    costPerMillionInputTokens: 1,
    costPerMillionOutputTokens: 5,
    maxReasoningLevel: 0,
    releaseTimestamp: 1,
    ...overrides,
  }
}

const catalog = () => [
  model({
    name: "openai/gpt-5.6-luna",
    displayName: "GPT-5.6 Luna",
    releaseTimestamp: 100,
    maxReasoningLevel: 3,
  }),
  model({
    name: "openai/gpt-5.5",
    displayName: "GPT-5.5",
    releaseTimestamp: 200,
    maxReasoningLevel: 3,
  }),
  model({
    name: "anthropic/claude-opus-5",
    displayName: "Claude Opus 5",
    provider: "anthropic",
    releaseTimestamp: 300,
    maxReasoningLevel: 0,
  }),
  model({
    name: "google/gemini-3.5-pro",
    displayName: "Gemini 3.5 Pro",
    provider: "google",
    releaseTimestamp: 250,
  }),
]

function Harness(
  props: Partial<ModelPickerProps> & {
    initial?: ModelPolicy
    onChangeSpy?: (next: ModelPolicy) => void
    expose?: (get: () => ModelPolicy) => void
  }
) {
  const [value, setValue] = createSignal<ModelPolicy>(
    props.initial ?? { ...DEFAULT_MODEL_POLICY, model: "openai/gpt-5.5" }
  )
  props.expose?.(value)
  return (
    <ModelPicker
      {...props}
      value={value()}
      onChange={(next) => {
        props.onChangeSpy?.(next)
        setValue(next)
      }}
      scrollGuard={props.scrollGuard ?? false}
    />
  )
}

function rows(container: HTMLElement) {
  return Array.from(
    container.querySelectorAll<HTMLElement>("[data-testid='model-row']")
  )
}

describe("ModelPicker", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.promptModels = catalog()
    mocks.starredModelIds = []
    mocks.quotes = {}
    Object.assign(mocks.platformInfo, { isMobile: false, isTablet: false })
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    })
  })

  afterEach(() => {
    cleanup()
  })

  it("renders one flat newest-first family list with the selection marked", () => {
    const { container } = render(() => <Harness />)
    const names = rows(container).map((row) =>
      row.getAttribute("data-family-id")
    )
    expect(names).toEqual([
      "anthropic:Claude Opus 5",
      "google:Gemini 3.5 Pro",
      "openai:GPT-5.5",
      "openai:GPT-5.6 Luna",
    ])
    expect(
      container.querySelector("[data-testid='model-row'][data-selected='true']")
    ).toHaveAttribute("data-family-id", "openai:GPT-5.5")
    expect(
      container.querySelector("[data-model-picker-section='starred']")
    ).toBeNull()
    expect(screen.getByPlaceholderText("Search models")).toBeInTheDocument()
  })

  it("selects a model through onChange with a normalized reasoning effort", () => {
    const onChange = vi.fn()
    const { container } = render(() => <Harness onChangeSpy={onChange} />)
    const claude = rows(container).find(
      (row) => row.getAttribute("data-family-id") === "anthropic:Claude Opus 5"
    )!
    fireEvent.click(claude.querySelector("button[data-model-name]")!)
    expect(mocks.maybeWarnBeforeModelSelect).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledTimes(1)
    const next = onChange.mock.calls[0][0] as ModelPolicy
    expect(next.model).toBe("anthropic/claude-opus-5")
    // Claude Opus 5 (test fixture) has no reasoning levels → effort cleared.
    expect(next.reasoningEffort).toBe("")
    expect(claude).toHaveAttribute("data-selected", "true")
  })

  it("keeps scrollTop and row DOM nodes when a model is selected (60 families)", () => {
    mocks.promptModels = Array.from({ length: 60 }, (_, index) =>
      model({
        name: `openai/model-${index}`,
        displayName: `Model ${index}`,
        releaseTimestamp: 1000 - index,
      })
    )
    const { container } = render(() => (
      <Harness initial={{ ...DEFAULT_MODEL_POLICY, model: "openai/model-0" }} />
    ))
    const scroller = container.querySelector<HTMLElement>(
      "[data-model-list-scroll='true']"
    )!
    expect(scroller).toHaveAttribute("data-scroll-reset-guard")
    const before = rows(container)
    expect(before).toHaveLength(60)

    scroller.scrollTop = 480
    expect(scroller.scrollTop).toBe(480)

    const target = before[42]
    fireEvent.click(target.querySelector("button[data-model-name]")!)

    expect(scroller.scrollTop).toBe(480)
    const after = rows(container)
    expect(after).toHaveLength(60)
    after.forEach((row, index) => expect(row).toBe(before[index]))
    expect(target).toHaveAttribute("data-selected", "true")
    expect(before[0]).not.toHaveAttribute("data-selected")
  })

  it("puts starred models in a Starred section above the flat list", () => {
    mocks.starredModelIds = ["google/gemini-3.5-pro"]
    const { container } = render(() => <Harness />)
    const starred = container.querySelector(
      "[data-model-picker-section='starred']"
    )!
    expect(starred).toBeInTheDocument()
    expect(starred.querySelector("[data-testid='model-row']")).toHaveAttribute(
      "data-family-id",
      "google:Gemini 3.5 Pro"
    )
    fireEvent.click(starred.querySelector("[data-model-row-star]")!)
    expect(mocks.unstarMutate).toHaveBeenCalledWith("google/gemini-3.5-pro")
  })

  it("filters both sections by search", () => {
    mocks.starredModelIds = ["google/gemini-3.5-pro"]
    const { container } = render(() => <Harness />)
    fireEvent.input(screen.getByPlaceholderText("Search models"), {
      target: { value: "gpt" },
    })
    expect(
      rows(container).map((row) => row.getAttribute("data-family-id"))
    ).toEqual(["openai:GPT-5.5", "openai:GPT-5.6 Luna"])
    expect(
      container.querySelector("[data-model-picker-section='starred']")
    ).toBeNull()
  })

  it("computes easy-mode chips from the catalog and selects on tap", () => {
    const onChange = vi.fn()
    const { container } = render(() => <Harness onChangeSpy={onChange} />)
    const chips = Array.from(
      container.querySelectorAll<HTMLElement>("[data-easy-mode-chip]")
    ).map((chip) => chip.getAttribute("data-easy-mode-chip"))
    expect(chips).toEqual([
      "ditto-default",
      "latest-gpt",
      "latest-claude",
      "latest-gemini",
    ])
    fireEvent.click(
      container.querySelector("[data-easy-mode-chip='latest-gemini']")!
    )
    expect(onChange.mock.calls[0][0].model).toBe("google/gemini-3.5-pro")
  })

  it("toggles fusion mode and adds models to the panel (≤5)", () => {
    const onChange = vi.fn()
    const { container } = render(() => <Harness onChangeSpy={onChange} />)
    fireEvent.click(container.querySelector("[data-fusion-toggle]")!)
    expect(onChange.mock.calls[0][0].mode).toBe("fusion")
    expect(container.querySelector("[data-fusion-panel]")).toBeInTheDocument()
    // The selected row is labelled Synthesizer and has no panel toggle.
    const selected = container.querySelector(
      "[data-testid='model-row'][data-selected='true']"
    )!
    expect(selected).toHaveTextContent("Synthesizer")
    expect(selected.querySelector("[data-model-row-panel-toggle]")).toBeNull()

    const claude = rows(container).find(
      (row) => row.getAttribute("data-family-id") === "anthropic:Claude Opus 5"
    )!
    fireEvent.click(claude.querySelector("[data-model-row-panel-toggle]")!)
    const next = onChange.mock.calls.at(-1)![0] as ModelPolicy
    expect(next.fusionModels).toEqual(["anthropic/claude-opus-5"])
    expect(
      container.querySelector(
        "[data-fusion-panel-chip='anthropic/claude-opus-5']"
      )
    ).toBeInTheDocument()
  })

  it("maps the reasoning slider onto the selected model's efforts", () => {
    const onChange = vi.fn()
    const { container } = render(() => (
      <Harness
        onChangeSpy={onChange}
        initial={{
          ...DEFAULT_MODEL_POLICY,
          model: "openai/gpt-5.5",
          reasoningEffort: "medium",
        }}
      />
    ))
    const slider = container.querySelector<HTMLInputElement>(
      "[data-reasoning-slider] input[type='range']"
    )!
    // GPT-5.5 via OpenRouter accepts the full scale: minimal … xhigh.
    expect(slider.max).toBe("4")
    expect(slider.value).toBe("2")
    fireEvent.input(slider, { target: { value: "4" } })
    expect(onChange.mock.calls[0][0].reasoningEffort).toBe("xhigh")
    expect(
      container.querySelector("[data-reasoning-slider-value]")
    ).toHaveAttribute("data-reasoning-slider-value", "xhigh")
  })

  it("hides the reasoning slider for models without reasoning", () => {
    const { container } = render(() => (
      <Harness
        initial={{ ...DEFAULT_MODEL_POLICY, model: "anthropic/claude-opus-5" }}
      />
    ))
    expect(container.querySelector("[data-reasoning-slider]")).toBeNull()
  })

  it("changes routing mode through the segmented control", () => {
    const onChange = vi.fn()
    const { container } = render(() => <Harness onChangeSpy={onChange} />)
    fireEvent.click(container.querySelector("[data-routing-mode='fast']")!)
    expect(onChange.mock.calls[0][0].routingMode).toBe("fast")
  })

  it("opens the key popover and switches to custom key providers", async () => {
    const onChange = vi.fn()
    const { container } = render(() => <Harness onChangeSpy={onChange} />)
    const trigger = container.querySelector<HTMLElement>(
      "[data-key-selector-trigger]"
    )!
    expect(trigger).toHaveTextContent("All keys")
    fireEvent.click(trigger)
    const popover = await screen.findByText("Your API keys")
    expect(popover).toBeInTheDocument()
    // Only LLM providers are listed; configured ones get a toggle.
    expect(
      document.querySelector("[data-key-selector-provider='openai']")
    ).toBeInTheDocument()
    expect(
      document.querySelector("[data-key-selector-provider='brave']")
    ).toBeNull()
    const allSwitch = document.querySelector<HTMLInputElement>(
      "[data-key-selector-all] input"
    )!
    fireEvent.click(allSwitch)
    const next = onChange.mock.calls.at(-1)![0] as ModelPolicy
    expect(next.keyMode).toBe("custom")
    expect(next.keyProviders).toEqual(["openai"])
  })

  it("respects feature flags and filterModel", () => {
    const { container } = render(() => (
      <Harness
        features={{ fusion: false, keys: false, routing: false, stars: false }}
        filterModel={(m) => m.provider === "openai"}
      />
    ))
    expect(container.querySelector("[data-fusion-toggle]")).toBeNull()
    expect(container.querySelector("[data-key-selector-trigger]")).toBeNull()
    expect(container.querySelector("[data-routing-spectrum]")).toBeNull()
    expect(container.querySelector("[data-model-row-star]")).toBeNull()
    expect(
      rows(container).map((row) => row.getAttribute("data-family-id"))
    ).toEqual(["openai:GPT-5.5", "openai:GPT-5.6 Luna"])
  })

  it("collapses the compact header controls into an Options row on mobile", () => {
    Object.assign(mocks.platformInfo, { isMobile: true })
    const { container } = render(() => <Harness variant="compact" />)
    const toggle = container.querySelector<HTMLElement>(
      "[data-model-picker-options-toggle]"
    )!
    expect(toggle).toBeInTheDocument()
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    // Routing, fusion, keys and the reasoning slider stay out of the way of
    // the list until asked for; the search box and easy-mode chips remain.
    const options = container.querySelector<HTMLElement>(
      `#${toggle.getAttribute("aria-controls")}`
    )!
    expect(options.hidden).toBe(true)
    expect(screen.getByPlaceholderText("Search models")).toBeInTheDocument()
    expect(rows(container).length).toBeGreaterThan(0)

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(options.hidden).toBe(false)
    expect(container.querySelector("[data-routing-spectrum]")).not.toBeNull()
    expect(container.querySelector("[data-fusion-toggle]")).not.toBeNull()
    expect(
      container.querySelector("[data-key-selector-trigger]")
    ).not.toBeNull()
  })

  it("keeps the header controls inline on desktop and in the full variant", () => {
    const compact = render(() => <Harness variant="compact" />)
    expect(
      compact.container.querySelector("[data-model-picker-options-toggle]")
    ).toBeNull()
    expect(
      compact.container.querySelector("[data-routing-spectrum]")
    ).not.toBeNull()
    cleanup()
    Object.assign(mocks.platformInfo, { isMobile: true })
    const full = render(() => <Harness variant="full" />)
    expect(
      full.container.querySelector("[data-model-picker-options-toggle]")
    ).toBeNull()
    expect(
      full.container.querySelector("[data-routing-spectrum]")
    ).not.toBeNull()
  })

  it("shows a Filters button only in the full variant", () => {
    const compact = render(() => <Harness variant="compact" />)
    expect(
      compact.container.querySelector("[data-model-filters-toggle]")
    ).toBeNull()
    cleanup()
    const full = render(() => <Harness variant="full" />)
    const toggle = full.container.querySelector<HTMLElement>(
      "[data-model-filters-toggle]"
    )!
    expect(toggle).toBeInTheDocument()
    fireEvent.click(toggle)
    expect(screen.getByTestId("model-filters")).toBeInTheDocument()
  })

  it("supports keyboard navigation from the search box on desktop", () => {
    const onChange = vi.fn()
    const { container } = render(() => <Harness onChangeSpy={onChange} />)
    const input = screen.getByPlaceholderText("Search models")
    input.focus()
    fireEvent.input(input, { target: { value: "gpt" } })
    fireEvent.keyDown(input, { key: "ArrowDown" })
    expect(
      container.querySelector("[data-keyboard-highlighted='true']")
    ).toHaveAttribute("data-family-id", "openai:GPT-5.5")
    expect(input).toHaveAttribute(
      "aria-activedescendant",
      "model-picker-family-0"
    )
    fireEvent.keyDown(input, { key: "ArrowDown" })
    fireEvent.keyDown(input, { key: "Enter" })
    expect(onChange.mock.calls[0][0].model).toBe("openai/gpt-5.6-luna")
    expect(document.activeElement).toBe(input)
  })

  it("shows provider quote hints when loaded", () => {
    mocks.quotes = {
      "openai/gpt-5.5": [
        {
          provider: "gm",
          providerModel: "gpt-5.5",
          inputPerMillion: 0.5,
          outputPerMillion: 2.5,
          unpriced: false,
          byok: false,
          platform: true,
        },
        {
          provider: "openrouter",
          providerModel: "openai/gpt-5.5",
          inputPerMillion: 1,
          outputPerMillion: 5,
          unpriced: false,
          byok: true,
          platform: true,
        },
      ],
    }
    const { container } = render(() => <Harness />)
    const gpt = rows(container).find(
      (row) => row.getAttribute("data-family-id") === "openai:GPT-5.5"
    )!
    const hint = gpt.querySelector("[data-model-row-quote]")!
    expect(hint).toHaveTextContent("2 providers")
    expect(hint).toHaveTextContent("−50% via gm")
    expect(hint).toHaveTextContent("$0.50 in · $2.50 out /M")
  })
})
