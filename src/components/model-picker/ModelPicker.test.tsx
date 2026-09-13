/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, type JSX } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ModelIndexResponse } from "@/api/modelIndex"
import { DEFAULT_MODEL_POLICY, type ModelPolicy } from "@/api/modelPolicy"
import type { ModelIndexEntry } from "@/api/schemas/model"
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
  modelIndex: { lines: [] } as ModelIndexResponse,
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
    ArrowLeft: Icon,
    Brain: Icon,
    Check: Icon,
    ChevronRight: Icon,
    CircleAlert: Icon,
    Cpu: Icon,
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
    ShieldCheck: Icon,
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

vi.mock("@/hooks/useModelIndex", () => ({
  useModelIndex: () => ({
    isSuccess: true,
    isPending: false,
    get data() {
      return mocks.modelIndex
    },
  }),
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

/** Backend index entry (CONTRACT R2.1) for the indexed-catalog tests. */
function indexEntry(
  overrides: Partial<ModelIndexEntry> & {
    canonicalId: string
    familyKey: string
    familyLabel: string
  }
): ModelIndexEntry {
  const [vendor] = overrides.canonicalId.split("/")
  return {
    vendor,
    line: overrides.familyLabel.split(/[-\s]/)[0],
    generation: "",
    tier: "",
    tierLabel: "",
    tierRank: 0,
    variants: [],
    size: "",
    snapshot: "",
    confidential: false,
    openWeights: false,
    displayName: overrides.canonicalId,
    ...overrides,
  }
}

const GPT6 = {
  familyKey: "openai/gpt-6",
  familyLabel: "GPT-6",
  generation: "6",
}
const GPT56 = {
  familyKey: "openai/gpt-5.6",
  familyLabel: "GPT-5.6",
  generation: "5.6",
}
const GPT55 = {
  familyKey: "openai/gpt-5.5",
  familyLabel: "GPT-5.5",
  generation: "5.5",
}
const CLAUDE5 = {
  familyKey: "anthropic/claude-5",
  familyLabel: "Claude 5",
  generation: "5",
}

/**
 * A catalog where the same model is exposed by several inference providers
 * (OpenRouter, GM, Engy) and a dated snapshot, all carrying the backend index.
 */
const indexedCatalog = () => [
  model({
    name: "openai/gpt-5.6-luna",
    displayName: "GPT-5.6 Luna",
    releaseTimestamp: 560,
    maxReasoningLevel: 3,
    index: indexEntry({
      ...GPT56,
      canonicalId: "openai/gpt-5.6-luna",
      tier: "luna",
      tierLabel: "Luna",
      tierRank: 1,
      displayName: "GPT-5.6 Luna",
    }),
  }),
  model({
    name: "gm/gpt-5.6-luna",
    openrouterName: undefined,
    displayName: "GPT-5.6 Luna",
    provider: "gm",
    catalogProvider: "gm",
    characterClass: "gm",
    modelFlavor: "Frontier",
    releaseTimestamp: 560,
    index: indexEntry({
      ...GPT56,
      canonicalId: "openai/gpt-5.6-luna",
      tier: "luna",
      tierLabel: "Luna",
      tierRank: 1,
      displayName: "GPT-5.6 Luna",
    }),
  }),
  model({
    name: "engy/gpt-5.6-luna",
    openrouterName: undefined,
    displayName: "GPT-5.6 Luna",
    provider: "engy",
    catalogProvider: "engy",
    characterClass: "engy",
    modelFlavor: "Engy",
    releaseTimestamp: 560,
    index: indexEntry({
      ...GPT56,
      canonicalId: "openai/gpt-5.6-luna",
      tier: "luna",
      tierLabel: "Luna",
      tierRank: 1,
      confidential: true,
      displayName: "GPT-5.6 Luna",
    }),
  }),
  model({
    name: "openai/gpt-5.6-sol",
    displayName: "GPT-5.6 Sol",
    releaseTimestamp: 560,
    index: indexEntry({
      ...GPT56,
      canonicalId: "openai/gpt-5.6-sol",
      tier: "sol",
      tierLabel: "Sol",
      tierRank: 3,
      displayName: "GPT-5.6 Sol",
    }),
  }),
  model({
    name: "openai/gpt-5.6-terra",
    displayName: "GPT-5.6 Terra",
    releaseTimestamp: 560,
    index: indexEntry({
      ...GPT56,
      canonicalId: "openai/gpt-5.6-terra",
      tier: "terra",
      tierLabel: "Terra",
      tierRank: 2,
      displayName: "GPT-5.6 Terra",
    }),
  }),
  model({
    name: "openai/gpt-6-astra",
    displayName: "GPT-6 Astra",
    releaseTimestamp: 600,
    index: indexEntry({
      ...GPT6,
      canonicalId: "openai/gpt-6-astra",
      tier: "astra",
      tierLabel: "Astra",
      tierRank: 4,
      displayName: "GPT-6 Astra",
    }),
  }),
  model({
    name: "openai/gpt-6-astra-pro",
    displayName: "GPT-6 Astra Pro",
    releaseTimestamp: 600,
    index: indexEntry({
      ...GPT6,
      canonicalId: "openai/gpt-6-astra-pro",
      tier: "astra",
      tierLabel: "Astra",
      tierRank: 4,
      variants: ["pro"],
      displayName: "GPT-6 Astra Pro",
    }),
  }),
  model({
    name: "openai/gpt-5.5-pro",
    displayName: "GPT-5.5 Pro",
    releaseTimestamp: 550,
    index: indexEntry({
      ...GPT55,
      canonicalId: "openai/gpt-5.5-pro",
      tier: "pro",
      tierLabel: "Pro",
      tierRank: 4,
      displayName: "GPT-5.5 Pro",
    }),
  }),
  model({
    name: "openai/gpt-5.5-pro-2026-04-23",
    displayName: "GPT-5.5 Pro (2026-04-23)",
    releaseTimestamp: 550,
    index: indexEntry({
      ...GPT55,
      canonicalId: "openai/gpt-5.5-pro",
      tier: "pro",
      tierLabel: "Pro",
      tierRank: 4,
      snapshot: "2026-04-23",
      displayName: "GPT-5.5 Pro",
    }),
  }),
  model({
    name: "anthropic/claude-opus-5",
    displayName: "Claude Opus 5",
    provider: "anthropic",
    releaseTimestamp: 500,
    index: indexEntry({
      ...CLAUDE5,
      canonicalId: "anthropic/claude-opus-5",
      tier: "opus",
      tierLabel: "Opus",
      tierRank: 3,
      displayName: "Claude Opus 5",
    }),
  }),
]

const indexedTree = (): ModelIndexResponse => ({
  lines: [
    {
      line: "GPT",
      vendor: "openai",
      openWeights: false,
      latestRelease: 600,
      families: [
        { ...GPT6, latestRelease: 600, models: [] },
        { ...GPT56, latestRelease: 560, models: [] },
        {
          ...GPT55,
          latestRelease: 550,
          models: [
            {
              canonicalId: "openai/gpt-5.5-pro",
              displayName: "GPT-5.5 Pro",
              tier: "pro",
              tierLabel: "Pro",
              tierRank: 4,
              variants: [],
              size: "",
              confidential: false,
              releaseTimestamp: 550,
              providers: [
                { provider: "openrouter", id: "openai/gpt-5.5-pro" },
                { provider: "openai", id: "gpt-5.5-pro-2026-04-23" },
              ],
            },
          ],
        },
      ],
    },
    {
      line: "Claude",
      vendor: "anthropic",
      openWeights: false,
      latestRelease: 500,
      families: [{ ...CLAUDE5, latestRelease: 500, models: [] }],
    },
    {
      line: "DeepSeek",
      vendor: "deepseek",
      openWeights: true,
      latestRelease: 400,
      families: [],
    },
  ],
})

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
    mocks.modelIndex = { lines: [] }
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

  it("offers product-line chips and opens the line view without losing the list", () => {
    const onChange = vi.fn()
    const { container } = render(() => <Harness onChangeSpy={onChange} />)
    const chips = Array.from(
      container.querySelectorAll<HTMLElement>("[data-easy-mode-chip]")
    ).map((chip) => chip.getAttribute("data-easy-mode-chip"))
    // No index loaded: lines fall back to the GPT / Claude / Gemini heuristics.
    expect(chips).toEqual([
      "ditto-default",
      "line:GPT",
      "line:Claude",
      "line:Gemini",
    ])
    const list = container.querySelector<HTMLElement>(
      "[data-model-list-scroll='true']"
    )!
    const before = rows(list)
    list.scrollTop = 120

    fireEvent.click(
      container.querySelector("[data-easy-mode-chip='line:Gemini']")!
    )
    const view = container.querySelector<HTMLElement>("[data-line-view]")!
    expect(view).toHaveAttribute("data-line-view", "Gemini")
    expect(list.getAttribute("aria-hidden")).toBe("true")
    const lineRows = rows(view)
    expect(lineRows).toHaveLength(1)
    expect(lineRows[0].querySelector("[data-model-name]")).toHaveAttribute(
      "data-model-name",
      "google/gemini-3.5-pro"
    )
    // Selecting stays in the line view.
    fireEvent.click(lineRows[0].querySelector("button[data-model-name]")!)
    expect(onChange.mock.calls[0][0].model).toBe("google/gemini-3.5-pro")
    expect(container.querySelector("[data-line-view]")).not.toBeNull()
    expect(lineRows[0]).toHaveAttribute("data-selected", "true")

    // Back keeps the main list's DOM (and therefore its scroll position).
    fireEvent.click(container.querySelector("[data-line-back]")!)
    expect(container.querySelector("[data-line-view]")).toBeNull()
    expect(list.getAttribute("aria-hidden")).toBeNull()
    expect(list.scrollTop).toBe(120)
    rows(list).forEach((row, index) => expect(row).toBe(before[index]))
  })

  it("groups indexed rows by model maker with tier pills and no provider pills", () => {
    mocks.promptModels = indexedCatalog()
    mocks.modelIndex = indexedTree()
    const { container } = render(() => (
      <Harness
        initial={{ ...DEFAULT_MODEL_POLICY, model: "gm/gpt-5.6-luna" }}
      />
    ))
    expect(
      rows(container).map((row) => row.getAttribute("data-family-id"))
    ).toEqual([
      "openai/gpt-6",
      "openai/gpt-5.6",
      "openai/gpt-5.5",
      "anthropic/claude-5",
    ])
    const gpt56 = rows(container)[1]
    // The GM and Engy rows merged into the OpenRouter representative; the
    // policy pointing at the GM id still marks the merged row selected.
    expect(gpt56).toHaveAttribute("data-selected", "true")
    expect(gpt56.querySelector("[data-model-name]")).toHaveAttribute(
      "data-model-name",
      "openai/gpt-5.6-luna"
    )
    expect(
      Array.from(gpt56.querySelectorAll("[data-model-flavor]")).map(
        (pill) => pill.textContent
      )
    ).toEqual(["Luna", "Terra", "Sol"])
    expect(gpt56.textContent).not.toMatch(/Frontier|Engy|OpenAI/)
    expect(gpt56.querySelector("[data-model-row-confidential]")).not.toBeNull()
    // GPT-6: Astra then the stacked Pro variant.
    expect(
      Array.from(
        rows(container)[0].querySelectorAll("[data-model-flavor]")
      ).map((pill) => pill.textContent)
    ).toEqual(["Astra", "Astra Pro"])
    // The dated snapshot folds into GPT-5.5 Pro (one flavor, no pills).
    expect(
      rows(container)[2].querySelectorAll("[data-model-flavor]")
    ).toHaveLength(0)
    expect(
      container.querySelectorAll(
        "[data-model-name='openai/gpt-5.5-pro-2026-04-23']"
      )
    ).toHaveLength(0)
  })

  it("surfaces a dated snapshot only when the search matches its date", () => {
    mocks.promptModels = indexedCatalog()
    const { container } = render(() => <Harness />)
    fireEvent.input(screen.getByPlaceholderText("Search models"), {
      target: { value: "2026-04" },
    })
    const matches = rows(container)
    expect(matches).toHaveLength(1)
    expect(matches[0].querySelector("[data-model-name]")).toHaveAttribute(
      "data-model-name",
      "openai/gpt-5.5-pro-2026-04-23"
    )
  })

  it("keys stars on the canonical id and matches legacy stored ids", () => {
    mocks.promptModels = indexedCatalog()
    mocks.modelIndex = indexedTree()
    // A star saved before the index existed, under the GM id, and one saved
    // under a snapshot id that only the index tree knows about.
    mocks.starredModelIds = ["gm/gpt-5.6-luna", "gpt-5.5-pro-2026-04-23"]
    const { container } = render(() => <Harness />)
    const starred = container.querySelector<HTMLElement>(
      "[data-model-picker-section='starred']"
    )!
    expect(
      rows(starred).map((row) => row.getAttribute("data-family-id"))
    ).toEqual(["openai/gpt-5.6", "openai/gpt-5.5"])
    const luna = rows(starred)[0]
    expect(luna.querySelector("[data-model-row-star]")).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    fireEvent.click(luna.querySelector("[data-model-row-star]")!)
    expect(mocks.unstarMutate).toHaveBeenCalledWith("openai/gpt-5.6-luna")
    const claude = rows(container).find(
      (row) => row.getAttribute("data-family-id") === "anthropic/claude-5"
    )!
    fireEvent.click(claude.querySelector("[data-model-row-star]")!)
    expect(mocks.starMutate).toHaveBeenCalledWith("anthropic/claude-opus-5")
  })

  it("stars the family, not one tier of it", () => {
    mocks.promptModels = indexedCatalog()
    mocks.modelIndex = indexedTree()
    // One tier of GPT-5.6 is starred: the Starred section must show the whole
    // family (every tier pill), and the star must read as on whichever tier
    // the row displays.
    mocks.starredModelIds = ["openai/gpt-5.6-terra"]
    const { container } = render(() => <Harness />)
    const starred = container.querySelector<HTMLElement>(
      "[data-model-picker-section='starred']"
    )!
    expect(
      rows(starred).map((row) => row.getAttribute("data-family-id"))
    ).toEqual(["openai/gpt-5.6"])
    const row = rows(starred)[0]
    expect(
      Array.from(row.querySelectorAll("[data-model-flavor]")).map(
        (pill) => pill.textContent
      )
    ).toEqual(["Luna", "Terra", "Sol"])
    const star = row.querySelector("[data-model-row-star]")!
    expect(star).toHaveAttribute("aria-pressed", "true")
    expect(star).toHaveAttribute("aria-label", "Remove GPT-5.6 from favorites")

    // Un-starring the family clears every starred tier of it.
    fireEvent.click(star)
    expect(mocks.unstarMutate).toHaveBeenCalledTimes(1)
    expect(mocks.unstarMutate).toHaveBeenCalledWith("openai/gpt-5.6-terra")
    expect(mocks.starMutate).not.toHaveBeenCalled()
  })

  it("line view lists the newest family first with one row per tier", () => {
    mocks.promptModels = indexedCatalog()
    mocks.modelIndex = indexedTree()
    const { container } = render(() => <Harness />)
    const chips = Array.from(
      container.querySelectorAll<HTMLElement>("[data-easy-mode-chip]")
    ).map((chip) => chip.getAttribute("data-easy-mode-chip"))
    // The index tree orders the chips, but only lines the catalog can
    // actually offer get one: its DeepSeek line has no model behind it.
    expect(chips).toEqual(["ditto-default", "line:GPT", "line:Claude"])
    fireEvent.click(
      container.querySelector("[data-easy-mode-chip='line:GPT']")!
    )
    const sections = Array.from(
      container.querySelectorAll<HTMLElement>(
        "[data-line-view] [data-line-section]"
      )
    )
    expect(
      sections.map((section) => section.getAttribute("data-line-section"))
    ).toEqual(["latest", "openai/gpt-5.6", "openai/gpt-5.5"])
    expect(sections[0]).toHaveAttribute("data-family-key", "openai/gpt-6")
    expect(sections[0]).toHaveTextContent("Latest")
    expect(sections[0]).toHaveTextContent("GPT-6")
    expect(
      rows(sections[0]).map((row) =>
        row.querySelector("[data-model-name]")?.getAttribute("data-model-name")
      )
    ).toEqual(["openai/gpt-6-astra", "openai/gpt-6-astra-pro"])
    expect(
      rows(sections[1]).map((row) =>
        row.querySelector("[data-model-name]")?.getAttribute("data-model-name")
      )
    ).toEqual([
      "openai/gpt-5.6-luna",
      "openai/gpt-5.6-terra",
      "openai/gpt-5.6-sol",
    ])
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
    const trigger = container.querySelector<HTMLElement>(
      "[data-reasoning-trigger]"
    )!
    expect(trigger).toHaveTextContent("Reasoning")
    expect(trigger).toHaveTextContent("Medium")
    expect(trigger).toHaveAttribute("data-reasoning-level", "medium")
    // The slider lives in a popover opened from the button.
    expect(document.querySelector("[data-reasoning-slider]")).toBeNull()
    fireEvent.click(trigger)
    const slider = document.querySelector<HTMLInputElement>(
      "[data-reasoning-slider] input[type='range']"
    )!
    expect(slider).not.toBeNull()
    // GPT-5.5 via OpenRouter accepts the full scale: minimal … xhigh.
    expect(slider.max).toBe("4")
    expect(slider.value).toBe("2")
    fireEvent.input(slider, { target: { value: "4" } })
    expect(onChange.mock.calls[0][0].reasoningEffort).toBe("xhigh")
    expect(
      document.querySelector("[data-reasoning-slider-value]")
    ).toHaveAttribute("data-reasoning-slider-value", "xhigh")
    expect(trigger).toHaveTextContent("Extra high")
  })

  it("hides the reasoning button for models without reasoning", () => {
    const { container } = render(() => (
      <Harness
        initial={{ ...DEFAULT_MODEL_POLICY, model: "anthropic/claude-opus-5" }}
      />
    ))
    expect(container.querySelector("[data-reasoning-trigger]")).toBeNull()
    expect(document.querySelector("[data-reasoning-slider]")).toBeNull()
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

  it("keeps both control rows visible on mobile with no Options menu", () => {
    Object.assign(mocks.platformInfo, { isMobile: true })
    const { container } = render(() => <Harness variant="compact" />)
    expect(
      container.querySelector("[data-model-picker-options-toggle]")
    ).toBeNull()
    expect(container.textContent).not.toMatch(/Options/)
    // Row 1: search · Keys · Fusion. Row 2: routing · Reasoning.
    const primary = container.querySelector<HTMLElement>(
      "[data-model-picker-primary]"
    )!
    expect(primary.querySelector("[data-model-picker-search]")).not.toBeNull()
    expect(primary.querySelector("[data-key-selector-trigger]")).not.toBeNull()
    expect(primary.querySelector("[data-fusion-toggle]")).not.toBeNull()
    const controls = container.querySelector<HTMLElement>(
      "[data-model-picker-controls]"
    )!
    expect(controls.querySelector("[data-routing-spectrum]")).not.toBeNull()
    expect(controls.querySelector("[data-reasoning-trigger]")).not.toBeNull()
    expect(container.querySelector("[data-easy-mode-chips]")).not.toBeNull()
    expect(rows(container).length).toBeGreaterThan(0)
  })

  it("shows the panel size on the Fusion button while fusion is on", () => {
    const { container } = render(() => (
      <Harness
        initial={{
          ...DEFAULT_MODEL_POLICY,
          model: "openai/gpt-5.5",
          mode: "fusion",
          fusionModels: ["anthropic/claude-opus-5", "google/gemini-3.5-pro"],
        }}
      />
    ))
    const toggle = container.querySelector<HTMLElement>("[data-fusion-toggle]")!
    expect(toggle).toHaveAttribute("aria-checked", "true")
    expect(toggle).toHaveTextContent("Fusion · 2")
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute("aria-checked", "false")
    expect(toggle).toHaveTextContent("Fusion")
    expect(toggle).not.toHaveTextContent("· 2")
  })

  it("keeps the list as the scrolling flex child of the picker (no percentage heights)", () => {
    // Regression guard: a percentage height on the list resolved to `auto`
    // inside a max-height-only dialog, so rows overflowed onto the footer.
    // jsdom has no layout, so assert the class chain that makes it scroll.
    const { container } = render(() => <Harness />)
    const root = container.querySelector<HTMLElement>("[data-model-picker]")!
    for (const cls of ["flex", "flex-col", "min-h-0"]) {
      expect(root.classList.contains(cls), `root lacks ${cls}`).toBe(true)
    }
    const list = container.querySelector<HTMLElement>(
      "[data-model-list-scroll='true']"
    )!
    for (const cls of ["flex-1", "min-h-0", "overflow-y-auto"]) {
      expect(list.classList.contains(cls), `list lacks ${cls}`).toBe(true)
    }
    expect(list.className).not.toMatch(/\bh-full\b/)
    const frame = list.parentElement!
    expect(frame).toHaveAttribute("data-model-list-frame", "true")
    for (const cls of ["flex", "flex-col", "flex-1", "min-h-0"]) {
      expect(frame.classList.contains(cls), `frame lacks ${cls}`).toBe(true)
    }
    expect(frame.parentElement).toBe(root)
    // Every row lives inside the scrolling list.
    const all = rows(container)
    expect(all.length).toBeGreaterThan(0)
    for (const row of all) expect(list.contains(row)).toBe(true)
    // The line view overlays the same frame and scrolls on its own.
    fireEvent.click(
      container.querySelector("[data-easy-mode-chip='line:GPT']")!
    )
    const view = container.querySelector<HTMLElement>("[data-line-view]")!
    expect(view.parentElement).toBe(frame)
    for (const cls of ["absolute", "inset-0", "overflow-y-auto"]) {
      expect(view.classList.contains(cls), `line view lacks ${cls}`).toBe(true)
    }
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
