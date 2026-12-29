import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { LLMModel } from "@/api/services"
import { ModelList } from "./ModelList"

const detailsState = vi.hoisted(() => ({
  readReturnFocus: (): HTMLElement | null | undefined => undefined,
  preferences: { mainModel: "", reasoningEffort: "medium" },
  updatePreferences: vi.fn(),
  deferSelection: false,
  finishSelection: undefined as undefined | (() => void),
  profilePending: false,
  track: vi.fn(),
  haptic: vi.fn(),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    isPending: detailsState.profilePending,
    data: { planTier: 4 },
  }),
}))
vi.mock("@/hooks/useModelPreferences", () => ({
  useModelPreferences: () => ({
    preferences: detailsState.preferences,
    isPending: false,
    pendingModel: null,
    updatePreferences: detailsState.updatePreferences,
  }),
}))
vi.mock("@/hooks/useModelCuration", () => ({
  useModelCuration: () => ({
    isPending: false,
    isLoading: false,
    data: { dittoPicks: [], starredModelIds: [] },
  }),
  useStarModel: () => ({ mutate: vi.fn() }),
  useUnstarModel: () => ({ mutate: vi.fn() }),
}))
vi.mock("@/hooks/useModelDataPolicyWarning", () => ({
  useModelDataPolicyWarning: () => ({
    maybeWarnBeforeModelSelect: (_model: unknown, select: () => void) => {
      if (detailsState.deferSelection) detailsState.finishSelection = select
      else select()
    },
  }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/lib/analytics", () => ({ track: detailsState.track }))
vi.mock("@/lib/haptics", () => ({
  triggerHaptic: detailsState.haptic,
  VibrationPatterns: { Success: [], Warning: [] },
}))
vi.mock("./ModelFamilyRow", () => ({
  isExpensiveModel: () => false,
  ModelFamilyRow: (props: {
    family: { flavors: LLMModel[] }
    onShowDetails: (model: LLMModel, returnFocusTo: HTMLElement) => void
    onSelectPill: (name: string) => void
    onReasoningChange: (effort: string) => void
    isModelAccessible: (model: LLMModel) => boolean
  }) => (
    <div
      data-testid="model-eligibility"
      data-accessible={String(props.isModelAccessible(props.family.flavors[0]))}
    >
      <button
        type="button"
        onClick={() => props.onSelectPill(props.family.flavors[0].name)}
      >
        Select model
      </button>
      <button type="button" onClick={() => props.onReasoningChange("high")}>
        Change reasoning
      </button>
      <button
        type="button"
        onClick={(event) =>
          props.onShowDetails(props.family.flavors[0], event.currentTarget)
        }
      >
        Details
      </button>
    </div>
  ),
}))
vi.mock("./FamilyCard", () => ({
  FamilyCard: (props: {
    family: { name: string; provider: string; flavors: LLMModel[] }
    onShowDetails: (model: LLMModel, returnFocusTo: HTMLElement) => void
  }) => (
    <article
      data-testid={`family-${props.family.provider}-${props.family.name}`}
    >
      <span>
        {props.family.flavors.map((model) => model.displayName).join("|")}
      </span>
      <button
        type="button"
        onClick={(event) =>
          props.onShowDetails(props.family.flavors[0], event.currentTarget)
        }
      >
        Details
      </button>
    </article>
  ),
}))
vi.mock("./ModelDetails", () => ({
  ModelDetails: (props: {
    model: LLMModel | null
    isOpen: boolean
    onClose: () => void
    returnFocusTo?: HTMLElement | null
  }) => {
    detailsState.readReturnFocus = () => props.returnFocusTo
    return (
      <Show when={props.isOpen}>
        <div role="dialog" aria-label="Model details">
          {props.model?.displayName}:{props.model?.description}
        </div>
      </Show>
    )
  },
}))

afterEach(() => {
  detailsState.updatePreferences.mockClear()
  detailsState.deferSelection = false
  detailsState.finishSelection = undefined
})
afterEach(cleanup)
beforeEach(() => {
  Object.assign(detailsState.preferences, {
    mainModel: "",
    reasoningEffort: "medium",
  })
  detailsState.profilePending = false
  detailsState.updatePreferences.mockReset()
})

const model = (
  name: string,
  displayName: string,
  description: string
): LLMModel => ({
  name: name as LLMModel["name"],
  openrouterName: `openai/${name}`,
  displayName,
  description,
  version: "OpenRouter",
  provider: "openai",
  modelFamily: "openai",
  modelFamilyDisplayName: "GPT-5.6",
  modelFlavor: displayName.replace("GPT-5.6 ", ""),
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
  costPerMillionOutputTokens: 6,
  maxReasoningLevel: 3,
})

const baseProps = {
  canWrite: true,
  activeTab: "main" as const,
  groupedModels: {},
  fusionEnabled: false,
  isInFusion: () => false,
  onToggleFusionModel: () => true,
}

describe("ModelList identity", () => {
  it("reports and signals a choice only when it is made", () => {
    detailsState.deferSelection = true
    detailsState.track.mockClear()
    detailsState.haptic.mockClear()
    render(() => (
      <ModelList
        {...baseProps}
        viewMode="list"
        models={[model("a", "A", "")]}
      />
    ))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Select model" }))
    expect(detailsState.track).not.toHaveBeenCalled()
    expect(detailsState.haptic).not.toHaveBeenCalled()
    detailsState.finishSelection!()
    expect(detailsState.track).toHaveBeenCalledOnce()
    expect(detailsState.haptic).toHaveBeenCalledOnce()
  })

  it.each([false, true])(
    "distinguishes pending and unavailable workspace access (%s)",
    (missing) => {
      render(() => (
        <ModelList
          {...baseProps}
          models={[]}
          billingReady={false}
          workspaceMissing={missing}
        />
      ))
      flush()
      expect(screen.getByRole("status")).toHaveTextContent(
        missing
          ? "This workspace is unavailable. Choose another workspace."
          : "Checking model access…"
      )
      expect(
        screen.queryByText("Could not check model access. Please try again.")
      ).toBeNull()
      expect(detailsState.updatePreferences).not.toHaveBeenCalled()
    }
  )
  it.each([
    { mainModel: "ditto/auto", reasoningEffort: "", expected: "medium" },
    { mainModel: "gpt-5.6-luna", reasoningEffort: "high", expected: "high" },
  ])(
    "chooses the appropriate manual reasoning effort from $mainModel",
    (prefs) => {
      Object.assign(detailsState.preferences, prefs)
      render(() => (
        <ModelList
          {...baseProps}
          viewMode="list"
          models={[model("gpt-5.6-sol", "GPT-5.6 Sol", "Reasoning")]}
        />
      ))
      flush()
      fireEvent.click(screen.getByRole("button", { name: "Select model" }))
      flush()
      expect(detailsState.updatePreferences).toHaveBeenCalledExactlyOnceWith({
        mainModel: "gpt-5.6-sol",
        reasoningEffort: prefs.expected,
      })
    }
  )

  it("preserves loaded manual reasoning while the separate profile query is pending", () => {
    detailsState.profilePending = true
    Object.assign(detailsState.preferences, {
      mainModel: "gpt-5.6-luna",
      reasoningEffort: "high",
    })
    render(() => (
      <ModelList
        {...baseProps}
        viewMode="list"
        models={[model("gpt-5.6-sol", "GPT-5.6 Sol", "Reasoning")]}
      />
    ))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Select model" }))
    flush()
    expect(detailsState.updatePreferences).toHaveBeenCalledExactlyOnceWith({
      mainModel: "gpt-5.6-sol",
      reasoningEffort: "high",
    })
  })

  it("can page shorter search results after paging a taller catalog without reloading on refetch", () => {
    const [models, setModels] = createSignal<LLMModel[]>([
      model("gpt-5.6-luna", "GPT-5.6 Luna", "Initial"),
    ])
    const [requestKey, setRequestKey] = createSignal("openrouter:all")
    const [fetching, setFetching] = createSignal(false)
    const loadMore = vi.fn()
    const { container } = render(() => (
      <ModelList
        {...baseProps}
        models={models()}
        paginationKey={requestKey()}
        hasMore
        isFetchingMore={fetching()}
        onLoadMore={loadMore}
      />
    ))
    const scroller = container.querySelector("[data-model-list-scroll]")!
    let height = 2000
    Object.defineProperties(scroller, {
      scrollHeight: { get: () => height },
      clientHeight: { get: () => 400 },
      scrollTop: { get: () => height - 400 },
    })

    fireEvent.scroll(scroller)
    flush()
    fireEvent.scroll(scroller)
    flush()
    expect(loadMore).toHaveBeenCalledTimes(1)

    height = 900
    setModels([model("gpt-5.6-luna", "GPT-5.6 Luna refreshed", "Fresh")])
    flush()
    setRequestKey("openrouter:search-luna")
    flush()
    fireEvent.scroll(scroller)
    flush()
    expect(loadMore).toHaveBeenCalledTimes(2)

    setModels([model("gpt-5.6-luna", "GPT-5.6 Luna refetched", "New")])
    flush()
    fireEvent.scroll(scroller)
    flush()
    expect(loadMore).toHaveBeenCalledTimes(2)
    expect(container.querySelector("[data-model-list-scroll]")).toBe(scroller)

    height = 1300
    setFetching(true)
    flush()
    fireEvent.scroll(scroller)
    flush()
    expect(loadMore).toHaveBeenCalledTimes(2)
    setFetching(false)
    flush()
    fireEvent.scroll(scroller)
    flush()
    fireEvent.scroll(scroller)
    flush()
    expect(loadMore).toHaveBeenCalledTimes(3)
  })

  it.each(["grid", "list"] as const)(
    "retains %s details through a cold catalog with their focus return target",
    async (viewMode) => {
      const initial = model("gpt-5.6-luna", "GPT-5.6 Luna", "Initial")
      const [models, setModels] = createSignal<LLMModel[]>([initial])
      const [loading, setLoading] = createSignal(false)
      render(() => (
        <ModelList
          {...baseProps}
          viewMode={viewMode}
          models={models()}
          isCatalogLoading={loading()}
        />
      ))
      flush()

      const trigger = screen.getByRole("button", { name: "Details" })
      await fireEvent.click(trigger)
      expect(detailsState.readReturnFocus()).toBe(trigger)
      const dialog = screen.getByRole("dialog", { name: "Model details" })
      expect(dialog).toHaveTextContent("GPT-5.6 Luna:Initial")

      setLoading(true)
      flush()
      setModels([])
      flush()
      expect(screen.getByRole("dialog", { name: "Model details" })).toBe(dialog)
      expect(dialog).toHaveTextContent("GPT-5.6 Luna:Initial")

      setModels([model("gpt-5.6-luna", "GPT-5.6 Luna refreshed", "Fresh")])
      flush()
      setLoading(false)
      flush()
      expect(screen.getByRole("dialog", { name: "Model details" })).toBe(dialog)
      expect(dialog).toHaveTextContent("GPT-5.6 Luna refreshed:Fresh")
    }
  )

  it("retains a family owner when fresh data removes one flavor", () => {
    const luna = model("gpt-5.6-luna", "GPT-5.6 Luna", "Luna")
    const terra = model("gpt-5.6-terra", "GPT-5.6 Terra", "Terra")
    const [models, setModels] = createSignal<LLMModel[]>([luna, terra])
    render(() => <ModelList {...baseProps} models={models()} />)
    flush()

    const family = screen.getByTestId("family-openai-GPT-5.6")
    expect(family).toHaveTextContent("GPT-5.6 Luna|GPT-5.6 Terra")

    setModels([model("gpt-5.6-terra", "GPT-5.6 Terra refreshed", "Fresh")])
    flush()
    expect(screen.getByTestId("family-openai-GPT-5.6")).toBe(family)
    expect(family).toHaveTextContent("GPT-5.6 Terra refreshed")
  })
})

describe("manual-model write entitlement", () => {
  it("shows a neutral access check until billing resolves without permitting writes", async () => {
    const [ready, setReady] = createSignal(false)
    const [allowed, setAllowed] = createSignal(false)
    render(() => (
      <ModelList
        {...baseProps}
        billingReady={ready()}
        canWrite={allowed()}
        viewMode="list"
        models={[model("gpt-5.6-luna", "GPT-5.6 Luna", "Initial")]}
      />
    ))
    flush()
    expect(screen.getByRole("status")).toHaveTextContent(
      "Checking model access…"
    )
    expect(screen.queryByRole("button", { name: "Select model" })).toBeNull()
    expect(detailsState.updatePreferences).not.toHaveBeenCalled()
    setReady(true)
    flush()
    await fireEvent.click(screen.getByRole("button", { name: "Select model" }))
    expect(detailsState.updatePreferences).not.toHaveBeenCalled()
    setAllowed(true)
    flush()
    await fireEvent.click(screen.getByRole("button", { name: "Select model" }))
    expect(detailsState.updatePreferences).toHaveBeenCalledOnce()
  })
  it.each(["unresolved", "restricted"])(
    "blocks model and reasoning writes when access is %s",
    async () => {
      render(() => (
        <ModelList
          {...baseProps}
          viewMode="list"
          canWrite={false}
          models={[model("gpt-5.6-luna", "GPT-5.6 Luna", "Initial")]}
        />
      ))
      flush()
      await fireEvent.click(
        screen.getByRole("button", { name: "Select model" })
      )
      await fireEvent.click(
        screen.getByRole("button", { name: "Change reasoning" })
      )
      expect(detailsState.updatePreferences).not.toHaveBeenCalled()
      expect(screen.getByTestId("model-eligibility")).toHaveAttribute(
        "data-accessible",
        "true"
      )
    }
  )
  it("allows entitled selection and rejects an old confirmation after entitlement changes", async () => {
    const [allowed, setAllowed] = createSignal(true)
    render(() => (
      <ModelList
        {...baseProps}
        viewMode="list"
        canWrite={allowed()}
        models={[model("gpt-5.6-luna", "GPT-5.6 Luna", "Initial")]}
      />
    ))
    flush()
    await fireEvent.click(screen.getByRole("button", { name: "Select model" }))
    expect(detailsState.updatePreferences).toHaveBeenCalledOnce()
    detailsState.updatePreferences.mockClear()
    detailsState.deferSelection = true
    await fireEvent.click(screen.getByRole("button", { name: "Select model" }))
    expect(detailsState.finishSelection).toBeDefined()
    setAllowed(false)
    flush()
    detailsState.finishSelection!()
    expect(detailsState.updatePreferences).not.toHaveBeenCalled()
  })
})
