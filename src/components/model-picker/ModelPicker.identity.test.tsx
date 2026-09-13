/// <reference lib="dom" />
import { cleanup, fireEvent, render } from "@solidjs/testing-library"
import { createSignal, type JSX } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_MODEL_POLICY, type ModelPolicy } from "@/api/modelPolicy"
import type { ModelIndexEntry } from "@/api/schemas/model"
import type { LLMModel } from "@/api/services"

/**
 * Row identity across background catalog refreshes.
 *
 * Solid's `<For>` keys by object reference and every catalog refetch yields
 * fresh `LLMModel` (and therefore fresh `ModelFamily`) objects. The picker
 * reconciles the rendered families into a store keyed by `ModelFamily.key`
 * so an equal-but-fresh catalog keeps the same row DOM nodes — an open
 * details dialog, a focused star button or a keyboard highlight survive —
 * while changed metadata still flows through the row proxies.
 */

const mocks = vi.hoisted(() => ({
  /** Reactive catalog accessor, wired to a signal after the imports below. */
  promptModels: (() => []) as () => LLMModel[],
  starredModelIds: [] as string[],
  quotes: {} as Record<string, unknown[]>,
  modelIndex: { lines: [] as unknown[] },
  platformInfo: { isMobile: false, isTablet: false },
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
  ModelDetails: (props: { model: LLMModel | null; isOpen: boolean }) => (
    <div
      data-testid="model-details"
      data-open={props.isOpen ? "true" : "false"}
      data-model-name={props.model?.name ?? ""}
      data-model-price={props.model?.costPerMillionInputTokens ?? ""}
    />
  ),
}))

vi.mock("@/components/model-preferences/ModelFilters", () => ({
  ModelFilters: () => <div data-testid="model-filters" />,
}))

vi.mock("@/hooks/useAllServices", () => ({
  useAllServices: () => ({
    promptModels: () => mocks.promptModels(),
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
  useStarModel: () => ({ mutate: vi.fn() }),
  useUnstarModel: () => ({ mutate: vi.fn() }),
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
    maybeWarnBeforeModelSelect: (_model: LLMModel, select: () => void) =>
      select(),
  }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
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
    data: { providers: [] },
  }),
  useUserKeyStorage: () => ({
    isSuccess: true,
    isPending: false,
    data: { keys: [] },
  }),
  useUpsertUserKeys: () => ({
    isPending: false,
    mutateAsync: vi.fn(async () => ({ keys: [] })),
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))

vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))

vi.mock("@/lib/haptics", () => ({
  triggerHaptic: vi.fn(),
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

import { ModelPicker } from "./ModelPicker"

/** The catalog "query": each `setCatalog` push is a background refetch. */
const [catalog, setCatalog] = createSignal<LLMModel[]>([])
mocks.promptModels = catalog

const FAMILY_COUNT = 20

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

function indexEntry(
  canonicalId: string,
  familyKey: string,
  familyLabel: string,
  tier: string,
  tierRank: number
): ModelIndexEntry {
  const [vendor] = canonicalId.split("/")
  return {
    vendor,
    line: familyLabel.split(/[-\s]/)[0],
    generation: familyLabel.replace(/^\D+/, ""),
    tier,
    tierLabel: tier,
    tierRank,
    variants: [],
    size: "",
    snapshot: "",
    confidential: false,
    openWeights: false,
    displayName: `${familyLabel} ${tier}`.trim(),
    canonicalId,
    familyKey,
    familyLabel,
  }
}

/**
 * Twenty indexed families. Every call allocates fresh objects with identical
 * content, exactly like a Zod-parsed refetch response does.
 */
function buildCatalog(overrides: Partial<LLMModel> = {}): LLMModel[] {
  const models: LLMModel[] = []
  for (let i = 0; i < FAMILY_COUNT; i++) {
    const familyKey = `openai/gpt-${i}`
    const familyLabel = `GPT-${i}`
    const base = `openai/gpt-${i}`
    models.push(
      model({
        name: base,
        displayName: `${familyLabel}`,
        releaseTimestamp: 1_000 - i,
        index: indexEntry(base, familyKey, familyLabel, "", 0),
        ...(i === 3 ? overrides : {}),
      }),
      model({
        name: `${base}-mini`,
        displayName: `${familyLabel} Mini`,
        releaseTimestamp: 1_000 - i,
        costPerMillionInputTokens: 0.25,
        costPerMillionOutputTokens: 1,
        index: indexEntry(`${base}-mini`, familyKey, familyLabel, "Mini", -1),
      })
    )
  }
  return models
}

function Harness(props: { initial?: ModelPolicy }) {
  const [value, setValue] = createSignal<ModelPolicy>(
    props.initial ?? { ...DEFAULT_MODEL_POLICY, model: "openai/gpt-0" }
  )
  return (
    <ModelPicker
      value={value()}
      onChange={setValue}
      variant="full"
      scrollGuard={false}
    />
  )
}

function rows(container: HTMLElement) {
  return Array.from(
    container.querySelectorAll<HTMLElement>("[data-testid='model-row']")
  )
}

function rowByFamily(container: HTMLElement, familyKey: string) {
  const row = container.querySelector<HTMLElement>(
    `[data-testid='model-row'][data-family-id='${familyKey}']`
  )
  if (!row) throw new Error(`missing row for ${familyKey}`)
  return row
}

function priceText(row: HTMLElement) {
  return row.querySelector("[data-model-row-quote='true']")?.textContent ?? ""
}

describe("ModelPicker row identity across catalog refreshes", () => {
  beforeEach(() => {
    setCatalog(buildCatalog())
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

  it("renders every family once and keys rows by the durable family key", () => {
    const { container } = render(() => <Harness />)
    const ids = rows(container).map((row) => row.getAttribute("data-family-id"))
    expect(ids).toHaveLength(FAMILY_COUNT)
    expect(new Set(ids).size).toBe(FAMILY_COUNT)
    expect(ids[0]).toBe("openai/gpt-0")
  })

  it("keeps the same row nodes when a refetch yields equal-but-fresh objects", () => {
    const { container } = render(() => <Harness />)
    const before = rows(container)
    expect(before).toHaveLength(FAMILY_COUNT)
    const sectionBefore = container.querySelector(
      "[data-model-picker-section='all']"
    )
    before[7].dataset.identityProbe = "row-7"

    setCatalog(buildCatalog())

    const after = rows(container)
    expect(after).toHaveLength(FAMILY_COUNT)
    after.forEach((row, index) => expect(row).toBe(before[index]))
    expect(after[7].dataset.identityProbe).toBe("row-7")
    expect(container.querySelector("[data-model-picker-section='all']")).toBe(
      sectionBefore
    )
  })

  it("re-renders changed metadata through the retained row", () => {
    const { container } = render(() => <Harness />)
    const target = rowByFamily(container, "openai/gpt-3")
    const flavorPills = Array.from(
      target.querySelectorAll<HTMLElement>("[data-model-flavor]")
    )
    expect(flavorPills.length).toBeGreaterThan(1)
    expect(priceText(target)).toContain("$1 in · $5 out /M")

    setCatalog(
      buildCatalog({
        costPerMillionInputTokens: 2.5,
        costPerMillionOutputTokens: 10,
      })
    )

    const retained = rowByFamily(container, "openai/gpt-3")
    expect(retained).toBe(target)
    expect(priceText(retained)).toContain("$2.50 in · $10 out /M")
    // Tier pills merge positionally inside the retained family, so the
    // variant radios keep their nodes too.
    const pillsAfter = Array.from(
      retained.querySelectorAll<HTMLElement>("[data-model-flavor]")
    )
    pillsAfter.forEach((pill, index) => expect(pill).toBe(flavorPills[index]))
  })

  it("keeps focus on a row's star button through a refetch", () => {
    const { container } = render(() => <Harness />)
    const target = rowByFamily(container, "openai/gpt-12")
    const star = target.querySelector<HTMLButtonElement>(
      "button[data-model-row-star='true']"
    )
    expect(star).not.toBeNull()
    star!.focus()
    expect(document.activeElement).toBe(star)

    setCatalog(buildCatalog())

    expect(document.activeElement).toBe(star)
    expect(star!.isConnected).toBe(true)
    expect(rowByFamily(container, "openai/gpt-12")).toBe(target)
  })

  it("keeps the details dialog open on the same model through a refetch", () => {
    const { container } = render(() => <Harness />)
    const target = rowByFamily(container, "openai/gpt-5")
    const info = target.querySelector<HTMLButtonElement>(
      "button[data-model-row-info='true']"
    )
    expect(info).not.toBeNull()
    fireEvent.click(info!)
    const details = container.querySelector<HTMLElement>(
      "[data-testid='model-details']"
    )
    expect(details?.dataset.open).toBe("true")
    expect(details?.dataset.modelName).toBe("openai/gpt-5")

    setCatalog(buildCatalog())

    const detailsAfter = container.querySelector<HTMLElement>(
      "[data-testid='model-details']"
    )
    expect(detailsAfter).toBe(details)
    expect(detailsAfter?.dataset.open).toBe("true")
    expect(detailsAfter?.dataset.modelName).toBe("openai/gpt-5")
  })

  it("keeps line-view rows when the catalog refreshes underneath them", () => {
    const { container } = render(() => <Harness />)
    const chip = container.querySelector<HTMLButtonElement>(
      "[data-easy-mode-chips='true'] button[data-easy-mode-line='GPT']"
    )
    expect(chip).not.toBeNull()
    fireEvent.click(chip!)

    const lineView = container.querySelector<HTMLElement>(
      "[data-line-view='GPT']"
    )
    expect(lineView).not.toBeNull()
    const before = rows(lineView!)
    expect(before.length).toBeGreaterThan(FAMILY_COUNT)
    before[5].dataset.identityProbe = "line-row-5"

    setCatalog(buildCatalog())

    const after = rows(lineView!)
    expect(after).toHaveLength(before.length)
    after.forEach((row, index) => expect(row).toBe(before[index]))
    expect(after[5].dataset.identityProbe).toBe("line-row-5")
  })

  it("adds, removes and reorders families without recreating unchanged rows", () => {
    const { container } = render(() => <Harness />)
    const keep = rowByFamily(container, "openai/gpt-10")
    const removed = rowByFamily(container, "openai/gpt-0")

    const next = buildCatalog().filter(
      (entry) => entry.index?.familyKey !== "openai/gpt-0"
    )
    next.push(
      model({
        name: "anthropic/claude-9",
        displayName: "Claude 9",
        provider: "anthropic",
        releaseTimestamp: 5_000,
        index: indexEntry(
          "anthropic/claude-9",
          "anthropic/claude-9",
          "Claude 9",
          "",
          0
        ),
      })
    )
    setCatalog(next)

    const ids = rows(container).map((row) => row.getAttribute("data-family-id"))
    expect(ids).toHaveLength(FAMILY_COUNT)
    expect(ids[0]).toBe("anthropic/claude-9")
    expect(ids).not.toContain("openai/gpt-0")
    expect(removed.isConnected).toBe(false)
    expect(rowByFamily(container, "openai/gpt-10")).toBe(keep)
  })
})
