/// <reference lib="dom" />
import { cleanup, fireEvent, render } from "@solidjs/testing-library"
import { createSignal, type JSX } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ModelIndexResponse } from "@/api/modelIndex"
import { DEFAULT_MODEL_POLICY, type ModelPolicy } from "@/api/modelPolicy"
import type { LLMModel } from "@/api/services"

// Counts every family regroup. A reactive cycle between the rendered list and
// the memos that build it shows up here as an unbounded run count long before
// Solid's own runaway-update guard (a bare `new Error()`) would fire.
const mocks = vi.hoisted(() => ({
  groupCalls: 0,
  promptModels: [] as LLMModel[],
  modelIndex: { lines: [] } as ModelIndexResponse,
}))

vi.mock("lucide-solid", async (importOriginal) => await importOriginal())

vi.mock("@/lib/model-families", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/model-families")>()
  return {
    ...actual,
    groupIntoFamiliesNewestFirst: (
      ...args: Parameters<typeof actual.groupIntoFamiliesNewestFirst>
    ) => {
      mocks.groupCalls += 1
      return actual.groupIntoFamiliesNewestFirst(...args)
    },
  }
})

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
    fetchNextPromptModels: vi.fn(async () => undefined),
  }),
}))
vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({ isSuccess: true, data: { planTier: 3 } }),
}))
vi.mock("@/hooks/useModelIndex", () => ({
  useModelIndex: () => ({ isSuccess: true, data: mocks.modelIndex }),
}))
vi.mock("@/hooks/useModelCuration", () => ({
  useModelCuration: () => ({
    isSuccess: true,
    data: { starredModelIds: [], dittoPicks: [] },
  }),
  useStarModel: () => ({ mutate: vi.fn() }),
  useUnstarModel: () => ({ mutate: vi.fn() }),
}))
vi.mock("@/hooks/useModelProviderQuotes", () => ({
  useModelProviderQuotes: () => ({
    quotesFor: () => [],
    bestQuoteFor: () => undefined,
    isPending: () => false,
    isError: () => false,
  }),
}))
vi.mock("@/hooks/useModelDataPolicyWarning", () => ({
  useModelDataPolicyWarning: () => ({
    maybeWarnBeforeModelSelect: (_m: LLMModel, select: () => void) => select(),
  }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useKeyStorage", () => ({
  useKeyStorageProviders: () => ({ isSuccess: true, data: { providers: [] } }),
  useUserKeyStorage: () => ({ isSuccess: true, data: { keys: [] } }),
  useUpsertUserKeys: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/lib/haptics", () => ({
  triggerHaptic: vi.fn(),
  VibrationPatterns: { Success: [10], Warning: [20] },
  HapticPattern: { Medium: 15, Light: 5 },
}))
vi.mock("@/lib/platform", () => ({
  getPlatformInfo: () => ({ isMobile: false, isTablet: false }),
}))

import { ModelPicker } from "./ModelPicker"

const LINES = ["GPT", "Claude", "Gemini", "DeepSeek"] as const

function model(name: string, line: string, tier: string, rank: number) {
  return {
    name,
    openrouterName: name,
    displayName: name,
    description: name,
    version: "OpenRouter",
    provider: line.toLowerCase(),
    modelFamily: `${line}-fam`,
    modelFamilyDisplayName: `${line} family`,
    modelFlavor: tier,
    speedLevel: 3,
    intelligenceLevel: 3,
    creativityLevel: 3,
    staminaLevel: 3,
    characterClass: "openrouter",
    personality: "",
    specialAbility: "",
    strengths: "",
    weaknesses: "",
    avatarStyle: "",
    minimumTier: 0,
    supportsTools: true,
    isDateTagged: false,
    isDisabled: false,
    attachableImageCount: 0,
    attachableFileCount: 0,
    attachableAudioFiles: false,
    costPerMillionInputTokens: 1,
    costPerMillionOutputTokens: 5,
    hasCatalogPricing: true,
    releaseTimestamp: 1_800_000_000,
    index: {
      canonicalId: name,
      vendor: line.toLowerCase(),
      line,
      familyKey: `${line.toLowerCase()}/fam`,
      familyLabel: `${line} family`,
      generation: "1",
      tier,
      tierLabel: tier,
      tierRank: rank,
      variants: [],
      size: "",
      snapshot: "",
      confidential: false,
      openWeights: false,
      displayName: name,
    },
  } as unknown as LLMModel
}

function catalog(priceBump = 0): LLMModel[] {
  const out: LLMModel[] = []
  for (const line of LINES) {
    for (let i = 0; i < 6; i += 1) {
      const m = model(`${line.toLowerCase()}/m-${i}`, line, `t${i}`, i)
      out.push({
        ...m,
        costPerMillionInputTokens: 1 + priceBump,
      } as LLMModel)
    }
  }
  return out
}

function tree(): ModelIndexResponse {
  return {
    lines: LINES.map((line) => ({
      line,
      vendor: line.toLowerCase(),
      openWeights: false,
      latestRelease: 1_800_000_000,
      families: [
        {
          familyKey: `${line.toLowerCase()}/fam`,
          familyLabel: `${line} family`,
          generation: "1",
          latestRelease: 1_800_000_000,
          models: Array.from({ length: 6 }, (_, i) => ({
            canonicalId: `${line.toLowerCase()}/m-${i}`,
            displayName: `${line.toLowerCase()}/m-${i}`,
            tier: `t${i}`,
            tierLabel: `t${i}`,
            tierRank: i,
            variants: [],
            size: "",
            confidential: false,
            releaseTimestamp: 1_800_000_000,
            providers: [
              { provider: "openrouter", id: `${line.toLowerCase()}/m-${i}` },
            ],
          })),
        },
      ],
    })),
  } as unknown as ModelIndexResponse
}

function Harness() {
  const [value, setValue] = createSignal<ModelPolicy>({
    ...DEFAULT_MODEL_POLICY,
    model: "gpt/m-0",
  })
  return (
    <ModelPicker
      variant="compact"
      value={value()}
      onChange={setValue}
      scrollGuard={false}
    />
  ) as unknown as JSX.Element
}

function setSearch(container: HTMLElement, value: string) {
  const input = container.querySelector<HTMLInputElement>(
    "[data-model-picker-search]"
  )
  if (!input) return
  fireEvent.input(input, { target: { value } })
}

describe("ModelPicker reactivity", () => {
  beforeEach(() => {
    mocks.groupCalls = 0
    mocks.promptModels = catalog()
    mocks.modelIndex = tree()
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    })
  })
  afterEach(() => cleanup())

  it("never mutates the catalog objects it renders", () => {
    // Root cause of the shipped crash: the rendered lists lived in a
    // `createStore` + `reconcile`, which wraps and WRITES the very LLMModel
    // objects the pure memos read. Those writes invalidated the memos that
    // feed the store, so the update queue looped until Solid threw its bare
    // runaway-update Error — the blank picker Peyton hit on the preview.
    // Rendering must therefore leave the source catalog untouched.
    const first = mocks.promptModels
    const snapshot = first.map((m) => ({
      name: m.name,
      input: m.costPerMillionInputTokens,
      output: m.costPerMillionOutputTokens,
    }))
    const { container } = render(() => <Harness />)
    const afterMount = mocks.groupCalls
    expect(afterMount).toBeGreaterThan(0)

    // A background refetch hands the picker fresh objects with new prices.
    mocks.promptModels = catalog(1.5)
    setSearch(container, "m-")
    setSearch(container, "")

    const chip = container.querySelector<HTMLElement>(
      '[data-easy-mode-chip="line:GPT"]'
    )
    expect(chip).toBeTruthy()
    fireEvent.click(chip!)
    fireEvent.click(container.querySelector<HTMLElement>("[data-line-back]")!)
    fireEvent.click(
      container.querySelector<HTMLElement>('[data-routing-mode="cheap"]')!
    )

    for (const [i, m] of first.entries()) {
      expect({
        name: m.name,
        input: m.costPerMillionInputTokens,
        output: m.costPerMillionOutputTokens,
      }).toEqual(snapshot[i])
    }
    expect(mocks.groupCalls - afterMount).toBeLessThan(80)
    expect(
      container.querySelectorAll("[data-testid='model-row']").length
    ).toBeGreaterThan(0)
    expect(container.querySelector("[data-model-picker-error]")).toBeNull()
  })
})
