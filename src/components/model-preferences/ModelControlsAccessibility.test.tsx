import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal, For } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { FilterValues } from "@/hooks/useAllServices"
import type { LLMModel } from "@/api/services"
import type { ModelCurationResponse } from "@/api/modelCuration"
import {
  DEFAULT_MANUAL_MODEL,
  DEFAULT_MANUAL_REASONING,
  DEFAULT_PREFERENCES,
} from "@/constants"
import { type AutoLevel, autoLevelOf, autoModelId } from "@/lib/autoModel"
import type { ModelPreferences } from "@/types/llm"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import type { BillingResources } from "@/api/billingResources"
import { resourcesFixture } from "@/components/modals/Settings/resourceBilling.test.fixtures"

interface CatalogState {
  models: LLMModel[]
  loading: boolean
  error: boolean
  hasNext: boolean
  fetchingNext: boolean
}

interface CurationState {
  isPending: boolean
  isError: boolean
  data: ModelCurationResponse | undefined
}

const mocks = vi.hoisted(() => ({
  graphCanWrite: true,
  companyID: undefined as string | undefined,
  scopedFusion: undefined as (() => string | undefined) | undefined,
  filters: {
    search: "",
    speed: null,
    pricing: null,
    imageSupport: false,
    audioSupport: false,
    zdrOnly: false,
    minContextLength: null,
    inputModality: null,
    releaseSort: "release_desc",
    catalogProvider: "openrouter",
    vendor: null,
    modelFamily: null,
    capability: null,
  } as FilterValues,
  readFilters: undefined as undefined | (() => FilterValues),
  writeFilters: undefined as undefined | ((filters: FilterValues) => void),
  readPreferences: undefined as undefined | (() => ModelPreferences),
  updatePreferences: vi.fn(),
  readFusion: (): boolean => false,
  desktop: false,
  setEnabled: vi.fn(),
  readCatalog: undefined as undefined | (() => CatalogState),
  writeCatalog: undefined as undefined | ((value: CatalogState) => void),
  readCuration: undefined as undefined | (() => CurationState),
  writeCuration: undefined as undefined | ((value: CurationState) => void),
  fetchNext: vi.fn(),
  refetchCuration: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
  readBilling: undefined as undefined | (() => BillingResources | undefined),
  writeBilling: undefined as
    | undefined
    | ((value: BillingResources | undefined) => void),
  billingError: false,
  billingFetching: true,
  signedOut: false,
  authLoading: false,
  refetchBilling: vi.fn(),
  setAutoLevel: vi.fn(),
  readAuto: undefined as
    | undefined
    | (() => {
        loading: boolean
        error: boolean
        level: "quick" | "balanced" | "thorough" | undefined
      }),
  refetchAuto: vi.fn(),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "org-space",
  useActiveGraphState: () => () => ({
    ready: true,
    canWrite: mocks.graphCanWrite,
    kgID: "org-space",
    companyID: mocks.companyID,
  }),
}))
vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: (scope?: () => string | undefined) => ({
    snapshot: () =>
      scope?.() === mocks.companyID
        ? mocks.readBilling!()
        : resourcesFixture({
            billingModel: "flexible_credits",
            features: { ...resourcesFixture().features, manualModels: false },
          }),
    query: {
      get isError() {
        return mocks.billingError
      },
      get isFetching() {
        return mocks.billingFetching
      },
      refetch: mocks.refetchBilling,
    },
  }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => (mocks.signedOut ? null : { uid: "models-test" }),
    isLoading: () => mocks.authLoading,
  }),
}))
vi.mock("./TrajectoryControl", () => ({
  TrajectoryControl: () => null,
}))
vi.mock("@/hooks/useAutoModel", () => ({
  useAutoModel: () => ({
    level: () =>
      mocks.readAuto
        ? mocks.readAuto().level
        : autoLevelOf(mocks.readPreferences!().mainModel),
    get isLoading() {
      return mocks.readAuto?.().loading ?? false
    },
    get isError() {
      return mocks.readAuto?.().error ?? false
    },
    refetch: mocks.refetchAuto,
    setLevel: (level: AutoLevel | undefined) => {
      mocks.setAutoLevel(level)
      flush()
      mocks.updatePreferences(
        level
          ? { mainModel: autoModelId(level), reasoningEffort: "" }
          : {
              mainModel: DEFAULT_MANUAL_MODEL,
              reasoningEffort: DEFAULT_MANUAL_REASONING,
            }
      )
    },
  }),
}))

vi.mock("./ProviderKeysSection", () => ({
  ProviderKeysSection: () => (
    <section data-testid="provider-keys">Your model provider keys</section>
  ),
}))

vi.mock("@/components/model-preferences/ModelBillingSource", () => ({
  ModelBillingSource: (props: { provider: string }) => (
    <div data-testid="billing-source" data-provider={props.provider} />
  ),
}))

vi.mock("@/hooks/useAllServices", () => ({
  useAllServices: () => ({
    promptModels: () => mocks.readCatalog!().models,
    filteredPromptModels: () =>
      mocks.readCatalog!().models.filter(
        (model) =>
          model.catalogProvider === mocks.readFilters!().catalogProvider &&
          (mocks.readFilters!().capability !== "reasoning" ||
            (model.maxReasoningLevel ?? 0) > 0)
      ),
    isLoadingPromptModels: () => mocks.readCatalog!().loading,
    isErrorPromptModels: () => mocks.readCatalog!().error,
    refetchPromptModels: vi.fn(),
    hasNextPromptModels: () => mocks.readCatalog!().hasNext,
    isFetchingNextPromptModels: () => mocks.readCatalog!().fetchingNext,
    fetchNextPromptModels: (...args: unknown[]) => mocks.fetchNext(...args),
    filterOptions: () => ({
      providers: [{ id: "anthropic", label: "Anthropic", count: 2 }],
      capabilities: [{ id: "reasoning", label: "Reasoning", count: 1 }],
      inputModalities: [{ id: "image", label: "Image", count: 1 }],
    }),
    promptFilters: () => mocks.readFilters!(),
    setPromptFilters: (filters: FilterValues) => mocks.writeFilters!(filters),
  }),
}))

vi.mock("@/hooks/useModelPreferences", () => ({
  useModelPreferences: () => ({
    get preferences() {
      return mocks.readPreferences!()
    },
    updatePreferences: mocks.updatePreferences,
  }),
}))

vi.mock("@/hooks/useFusionModels", () => ({
  useFusionModels: (scope?: () => string | undefined) => {
    mocks.scopedFusion = scope
    return {
      enabled: () => mocks.readFusion(),
      count: () => 0,
      setEnabled: mocks.setEnabled,
      toggleModel: vi.fn(),
      isModelInFusion: () => false,
    }
  },
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mocks.desktop,
}))

vi.mock("@/hooks/useKeyStorage", () => ({
  useUserKeyStorage: () => ({ isPending: false, data: { keys: [] } }),
  useSavedKeys: () => () => [],
}))

vi.mock("@/hooks/useRegionStatus", () => ({
  useRegionStatus: () => ({ regionNotice: null }),
}))

vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))

vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: 10 },
  VibrationPatterns: { Success: [10] },
  triggerHaptic: vi.fn(),
}))

vi.mock("@/hooks/useModelCuration", () => ({
  useModelCuration: () => ({
    get isSuccess() {
      return !mocks.readCuration!().isPending && !mocks.readCuration!().isError
    },
    get isPending() {
      return mocks.readCuration!().isPending
    },
    get isError() {
      return mocks.readCuration!().isError
    },
    get data() {
      return mocks.readCuration!().data
    },
    refetch: (...args: unknown[]) => mocks.refetchCuration(...args),
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  setSettingsSurfaceTab: (...args: unknown[]) =>
    mocks.setSettingsSurfaceTab(...args),
}))

vi.mock("@/lib/vendor-utils", () => ({ getModelIcon: () => null }))

vi.mock("@/lib/brand-icons", () => {
  const Icon = (props: JSX.HTMLAttributes<HTMLSpanElement>) => (
    <span {...props} />
  )
  return {
    SiAnthropic: Icon,
    SiChutes: Icon,
    SiDittoRouter: Icon,
    SiEngy: Icon,
    SiInstant: Icon,
    SiGM: Icon,
    SiGoogleColor: Icon,
    SiOpenai: Icon,
    SiOpenrouter: Icon,
  }
})

vi.mock("./ModelList", () => ({
  ModelList: (props: {
    billingKGID?: string
    paginationKey: string
    models: LLMModel[]
    isCatalogLoading: boolean
    onToggleCompare: (model: LLMModel) => void
    isCompared: (model: LLMModel) => boolean
    comparisonFull: boolean
  }) => (
    <div
      data-testid="model-list"
      data-billing-kg={props.billingKGID}
      data-pagination-key={props.paginationKey}
      data-loading={String(props.isCatalogLoading)}
    >
      <For each={props.models}>
        {(model) => (
          <div>
            <span>{model.displayName}</span>
            <button
              type="button"
              aria-label={`Compare ${model.displayName}`}
              aria-pressed={props.isCompared(model) ? "true" : "false"}
              disabled={props.comparisonFull && !props.isCompared(model)}
              onClick={() => props.onToggleCompare(model)}
            >
              Compare
            </button>
          </div>
        )}
      </For>
    </div>
  ),
}))

vi.mock("./SelectedModel", () => ({
  SelectedModel: () => <div data-testid="selected-model" />,
}))

import { ModelPreferencesModal } from "./ModelPreferencesModal"
import type { JSX } from "@solidjs/web"

function model(name: string, extra: Partial<LLMModel> = {}): LLMModel {
  return {
    name,
    openrouterName: `anthropic/${name}`,
    displayName: name,
    provider: "anthropic",
    catalogProvider: "openrouter",
    modelFamilyDisplayName: name,
    ...extra,
  } as LLMModel
}

function setCatalog(value: Partial<CatalogState>) {
  mocks.writeCatalog!({ ...mocks.readCatalog!(), ...value })
}

function setCuration(value: Partial<ModelCurationResponse>) {
  mocks.writeCuration!({
    isPending: false,
    isError: false,
    data: {
      starredModelIds: [],
      dittoPicks: [],
      ...mocks.readCuration!().data,
      ...value,
    },
  })
}

function makeVisibleForFocus(element: HTMLElement) {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
    width: 100,
    height: 44,
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 100,
    bottom: 44,
    toJSON: () => ({}),
  })
}

describe("Models settings controls", () => {
  beforeEach(() => {
    mocks.graphCanWrite = true
    mocks.companyID = undefined
    mocks.scopedFusion = undefined
    const [billing, setBilling] = createSignal<BillingResources | undefined>(
      resourcesFixture({ status: "legacy" })
    )
    mocks.readBilling = billing
    mocks.writeBilling = setBilling
    mocks.billingError = false
    mocks.billingFetching = true
    mocks.signedOut = false
    mocks.authLoading = false
    mocks.readAuto = undefined
    vi.spyOn(window, "scrollTo").mockImplementation(() => undefined)
    mocks.desktop = false
    const [preferences, setPreferences] = createSignal<ModelPreferences>({
      ...DEFAULT_PREFERENCES,
    })
    mocks.readPreferences = preferences
    mocks.updatePreferences.mockImplementation(
      (next: Partial<ModelPreferences>) =>
        setPreferences((current) => ({ ...current, ...next }))
    )
    mocks.filters = {
      search: "",
      speed: null,
      pricing: null,
      imageSupport: false,
      audioSupport: false,
      zdrOnly: false,
      minContextLength: null,
      inputModality: null,
      releaseSort: "release_desc",
      catalogProvider: "openrouter",
      vendor: null,
      modelFamily: null,
      capability: null,
    }
    const [filters, setFilters] = createSignal(mocks.filters)
    mocks.readFilters = filters
    mocks.writeFilters = (value) => {
      mocks.filters = value
      setFilters(value)
    }
    const [fusion, setFusion] = createSignal(false)
    mocks.readFusion = fusion
    mocks.setEnabled.mockImplementation(setFusion)
    flush()
    const [catalog, writeCatalog] = createSignal<CatalogState>({
      models: [],
      loading: false,
      error: false,
      hasNext: false,
      fetchingNext: false,
    })
    mocks.readCatalog = catalog
    mocks.writeCatalog = writeCatalog
    const [curation, writeCuration] = createSignal<CurationState>({
      isPending: false,
      isError: false,
      data: { starredModelIds: [], dittoPicks: [] },
    })
    mocks.readCuration = curation
    mocks.writeCuration = writeCuration
    mocks.fetchNext.mockReset().mockResolvedValue(undefined)
    mocks.refetchCuration.mockReset().mockResolvedValue(undefined)
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it("uses the active org entitlement and scopes manual controls to its space", () => {
    mocks.companyID = "pro-org"
    mocks.writeBilling!(
      resourcesFixture({
        planKey: "pro",
        billingModel: "flexible_credits",
        features: { ...resourcesFixture().features, manualModels: true },
      })
    )
    mocks.writeCatalog!({
      models: [model("org-choice")],
      loading: false,
      error: false,
      hasNext: false,
      fetchingNext: false,
    })
    render(() => <ModelPreferencesModal />)
    flush()
    expect(screen.getByTestId("selected-model")).toBeTruthy()
    expect(screen.getByTestId("model-list")).toHaveAttribute(
      "data-billing-kg",
      "org-space"
    )
    expect(mocks.scopedFusion?.()).toBe("org-space")
  })
  it.each(["free", "payg", "solo"])(
    "keeps %s Auto-only, including saved Fusion, and links directly to plans",
    (planKey) => {
      mocks.writeBilling!(
        resourcesFixture({
          planKey,
          billingModel: "flexible_credits",
          features: { ...resourcesFixture().features, manualModels: false },
        })
      )
      mocks.setEnabled(true)
      flush()
      render(() => <ModelPreferencesModal />)
      flush()
      expect(
        screen.queryByRole("searchbox", { name: "Search models" })
      ).toBeNull()
      expect(screen.queryByTestId("selected-model")).toBeNull()
      expect(
        screen.queryByRole("switch", { name: "Toggle Fusion mode" })
      ).toBeNull()
      const auto = screen.getByRole("switch", { name: "Auto" })
      expect(auto).toHaveAttribute("aria-checked", "true")
      expect(
        screen.getByText("Auto stays enabled on your plan.")
      ).toBeInTheDocument()
      expect(
        screen.queryByText(
          "To use one model every time, pick it from the list."
        )
      ).toBeNull()
      fireEvent.click(auto)
      flush()
      expect(mocks.setAutoLevel).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole("radio", { name: "Thorough" }))
      flush()
      expect(mocks.setAutoLevel).toHaveBeenCalledWith("thorough")
      fireEvent.click(screen.getByRole("button", { name: "Compare plans" }))
      flush()
      expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("usage")
      // A key is what unlocks picking models here, so the Auto-only view
      // carries the provider keys too (DITTO-2127).
      expect(screen.getByTestId("provider-keys")).toBeVisible()
    }
  )

  it("waits for the saved Auto level before rendering its choices", () => {
    mocks.writeBilling!(
      resourcesFixture({
        planKey: "plus",
        billingModel: "flexible_credits",
        features: { ...resourcesFixture().features, manualModels: false },
      })
    )
    const [auto, setAuto] = createSignal<{
      loading: boolean
      error: boolean
      level: "quick" | "balanced" | "thorough" | undefined
    }>({ loading: true, error: false, level: undefined })
    mocks.readAuto = auto
    render(() => <ModelPreferencesModal />)
    flush()
    expect(screen.getByRole("status")).toHaveTextContent(
      "Loading your model preference"
    )
    expect(screen.queryByRole("radio", { name: "Quick" })).toBeNull()
    setAuto({ loading: false, error: false, level: "thorough" })
    flush()
    expect(screen.getByRole("radio", { name: "Thorough" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    expect(screen.getByRole("radio", { name: "Quick" })).toHaveAttribute(
      "aria-checked",
      "false"
    )
  })
  it("removes the manual browser on downgrade and waits for access on account changes", () => {
    mocks.writeBilling!(
      resourcesFixture({
        planKey: "pro",
        billingModel: "flexible_credits",
        features: { ...resourcesFixture().features, manualModels: true },
      })
    )
    render(() => <ModelPreferencesModal />)
    flush()
    expect(
      screen.getByRole("searchbox", { name: "Search models" })
    ).toBeInTheDocument()
    mocks.writeBilling!(
      resourcesFixture({
        planKey: "solo",
        billingModel: "flexible_credits",
        features: { ...resourcesFixture().features, manualModels: false },
      })
    )
    flush()
    expect(
      screen.queryByRole("searchbox", { name: "Search models" })
    ).toBeNull()
    mocks.writeBilling!(undefined)
    flush()
    expect(screen.getByRole("status")).toHaveTextContent(
      "Checking model access"
    )
    expect(screen.queryByTestId("auto-model-control")).toBeNull()
  })

  it("offers a retry instead of manual controls when access cannot be checked", () => {
    mocks.writeBilling!(undefined)
    flush()
    mocks.billingError = true
    mocks.billingFetching = false
    render(() => <ModelPreferencesModal />)
    flush()
    flush()
    expect(
      screen.queryByRole("searchbox", { name: "Search models" })
    ).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    flush()
    expect(mocks.refetchBilling).toHaveBeenCalledOnce()
  })

  it("shows retry progress while a previous billing error remains set", () => {
    mocks.writeBilling!(undefined)
    flush()
    mocks.billingError = true
    mocks.billingFetching = true
    render(() => <ModelPreferencesModal />)
    flush()
    expect(screen.getByRole("status")).toHaveTextContent(
      "Checking model access"
    )
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
    flush()
    expect(
      screen.queryByRole("searchbox", { name: "Search models" })
    ).toBeNull()
  })

  it("offers sign-in for a disabled signed-out billing query without exposing manual controls", () => {
    mocks.signedOut = true
    mocks.billingFetching = false
    mocks.writeBilling!(undefined)
    flush()
    render(() => <ModelPreferencesModal />)
    flush()
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/login?redirect=%2Fai%2Fmodels"
    )
    expect(screen.queryByText("Checking model access…")).toBeNull()
    expect(screen.getByRole("status")).toHaveTextContent(
      "Sign in to view your model options"
    )
    flush()
    expect(
      screen.queryByRole("searchbox", { name: "Search models" })
    ).toBeNull()
  })

  it("offers retry when signed-in access has no snapshot and is idle", () => {
    mocks.billingFetching = false
    mocks.writeBilling!(undefined)
    flush()
    render(() => <ModelPreferencesModal />)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    flush()
    expect(mocks.refetchBilling).toHaveBeenCalledOnce()
    expect(screen.queryByText("Checking model access…")).toBeNull()
  })

  it("waits for account hydration before offering sign-in or model choices", () => {
    mocks.authLoading = true
    mocks.signedOut = true
    mocks.writeBilling!(undefined)
    flush()
    render(() => <ModelPreferencesModal />)
    flush()
    expect(screen.getByRole("status")).toHaveTextContent("Loading your account")
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull()
  })

  it.each(["solo", "pro"])(
    "blocks preference writes in a read-only %s workspace",
    (planKey) => {
      mocks.graphCanWrite = false
      mocks.writeBilling!(
        resourcesFixture({
          planKey,
          billingModel: "flexible_credits",
          features: {
            ...resourcesFixture().features,
            manualModels: planKey === "pro",
          },
        })
      )
      render(() => <ModelPreferencesModal />)
      flush()
      const quick = screen.getByRole("radio", { name: "Thorough" })
      expect(quick).toHaveAttribute("aria-disabled", "true")
      fireEvent.click(quick)
      flush()
      expect(mocks.setAutoLevel).not.toHaveBeenCalled()
      if (planKey === "pro") {
        fireEvent.click(screen.getByRole("button", { name: "Model options" }))
        flush()
        const fusion = screen.getByRole("switch", {
          name: "Toggle Fusion mode",
        })
        const teeSwitch = screen.getByRole("switch", {
          name: "TEE-only mode",
        })
        expect(fusion).toHaveAttribute("aria-disabled", "true")
        expect(teeSwitch).toHaveAttribute("aria-disabled", "true")
        expect(screen.getAllByText("Read-only workspace")).toHaveLength(2)
        expect(screen.queryByText("Checking model access…")).toBeNull()
        fireEvent.click(fusion)
        flush()
        expect(mocks.setEnabled).not.toHaveBeenCalled()
      }
      expect(mocks.updatePreferences).not.toHaveBeenCalled()
    }
  )
  it("offers Pro's manual browser and Fusion controls", () => {
    mocks.writeBilling!(
      resourcesFixture({
        planKey: "pro",
        billingModel: "flexible_credits",
        features: { ...resourcesFixture().features, manualModels: true },
      })
    )
    render(() => <ModelPreferencesModal />)
    flush()
    expect(
      screen.getByRole("searchbox", { name: "Search models" })
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Model options" }))
    flush()
    fireEvent.click(screen.getByRole("switch", { name: "Toggle Fusion mode" }))
    flush()
    expect(mocks.setEnabled).toHaveBeenCalledWith(true)
  })

  it.each([false, true])(
    "keeps setup options collapsed until requested (desktop=%s)",
    (desktop) => {
      mocks.desktop = desktop
      render(() => <ModelPreferencesModal />)
      flush()
      const setup = screen.getByRole("region", { name: "Current model setup" })
      const options = screen.getByRole("button", { name: "Model options" })
      const payment = screen.getByTestId("billing-source")
      const search = screen.getByRole("searchbox", { name: "Search models" })
      expect(setup).toContainElement(screen.getByTestId("selected-model"))
      expect(options).toHaveAttribute("aria-expanded", "false")
      expect(payment).not.toBeVisible()
      expect(screen.queryByText("Model routing")).toBeNull()
      expect(screen.getByTestId("provider-keys")).not.toBeVisible()
      expect(
        screen.queryByRole("switch", { name: "Toggle Fusion mode" })
      ).toBeNull()
      expect(setup).not.toContainElement(search)
      expect(
        screen.queryByRole("complementary", { name: "Model filters" })
      ).toBeNull()
      expect(
        screen.queryByRole("button", { name: "Show free models" })
      ).toBeNull()

      fireEvent.click(options)
      flush()
      expect(options).toHaveAttribute("aria-expanded", "true")
      expect(payment).toBeVisible()
      expect(payment).toHaveAttribute("data-provider", "openrouter")
      // Provider keys sit beside the billing source (DITTO-2127), and the old
      // "Model routing" button is a plainly labelled link out.
      const keys = screen.getByTestId("provider-keys")
      expect(keys).toBeVisible()
      expect(
        payment.compareDocumentPosition(keys) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
      expect(screen.queryByText("Model routing")).toBeNull()
      const routing = within(setup).getByRole("link", {
        name: "Router endpoints (developer console)",
      })
      expect(routing.getAttribute("href")).toMatch(/\/endpoints$/)
      expect(routing).toHaveAttribute("target", "_blank")
      mocks.writeFilters!({ ...mocks.filters, catalogProvider: "engy" })
      flush()
      expect(payment).toHaveAttribute("data-provider", "engy")

      fireEvent.click(options)
      flush()
      expect(payment).not.toBeVisible()
      expect(search).toBeVisible()
      expect(mocks.setEnabled).not.toHaveBeenCalled()
    }
  )

  it.each([false, true])(
    "keeps Auto available outside Options through catalog and view changes (desktop=%s)",
    (desktop) => {
      mocks.updatePreferences({
        mainModel: DEFAULT_MANUAL_MODEL,
        reasoningEffort: DEFAULT_MANUAL_REASONING,
      })
      mocks.desktop = desktop
      render(() => <ModelPreferencesModal />)
      flush()
      const auto = screen.getByRole("switch", { name: "Auto" })
      const options = screen.getByRole("button", { name: "Model options" })
      expect(auto).toBeVisible()
      expect(auto).toHaveAttribute("aria-checked", "false")
      expect(options).toHaveAttribute("aria-expanded", "false")
      expect(auto.closest("#model-setup-options")).toBeNull()

      fireEvent.click(options)
      flush()
      fireEvent.click(options)
      flush()
      fireEvent.click(screen.getByRole("button", { name: "Card view" }))
      flush()
      mocks.writeFilters!({
        ...mocks.filters,
        search: "no matches",
        catalogProvider: "engy",
      })
      mocks.writeCatalog!({
        models: [],
        loading: true,
        error: false,
        hasNext: false,
        fetchingNext: false,
      })
      expect(screen.getByRole("switch", { name: "Auto" })).toBe(auto)
      expect(auto).toBeVisible()
      mocks.writeCatalog!({
        models: [],
        loading: false,
        error: true,
        hasNext: false,
        fetchingNext: false,
      })
      expect(screen.getByRole("switch", { name: "Auto" })).toBe(auto)
      expect(auto).toBeVisible()
    }
  )

  it("saves Auto levels, restores the choice on remount, and turns it off", () => {
    mocks.updatePreferences({
      mainModel: DEFAULT_MANUAL_MODEL,
      reasoningEffort: DEFAULT_MANUAL_REASONING,
    })
    const view = render(() => <ModelPreferencesModal />)
    fireEvent.click(screen.getByRole("switch", { name: "Auto" }))
    flush()
    expect(mocks.updatePreferences).toHaveBeenLastCalledWith({
      mainModel: "ditto/auto-balanced",
      reasoningEffort: "",
    })
    fireEvent.click(screen.getByRole("radio", { name: "Quick" }))
    flush()
    expect(mocks.updatePreferences).toHaveBeenLastCalledWith({
      mainModel: "ditto/auto",
      reasoningEffort: "",
    })
    fireEvent.click(screen.getByRole("radio", { name: "Thorough" }))
    flush()
    expect(mocks.updatePreferences).toHaveBeenLastCalledWith({
      mainModel: "ditto/auto-thorough",
      reasoningEffort: "",
    })

    view.unmount()
    render(() => <ModelPreferencesModal />)
    flush()
    expect(screen.getByRole("switch", { name: "Auto" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    expect(screen.getByRole("radio", { name: "Thorough" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    fireEvent.click(screen.getByRole("switch", { name: "Auto" }))
    flush()
    expect(mocks.updatePreferences).toHaveBeenLastCalledWith({
      mainModel: DEFAULT_MANUAL_MODEL,
      reasoningEffort: DEFAULT_MANUAL_REASONING,
    })
    expect(screen.getByRole("switch", { name: "Auto" })).toHaveAttribute(
      "aria-checked",
      "false"
    )
    expect(
      screen.queryByRole("radiogroup", { name: "How Auto chooses" })
    ).toBeNull()
  })

  it("renders each named action as one semantic button without nested buttons", () => {
    mocks.desktop = true
    const { container } = render(() => <ModelPreferencesModal />)

    const listView = screen.getByRole("button", { name: "List view" })
    const cardView = screen.getByRole("button", { name: "Card view" })
    fireEvent.click(screen.getByRole("button", { name: "Model options" }))
    flush()
    const fusionHelp = screen.getByRole("button", {
      name: "What is Fusion?",
    })
    const moreFilters = screen.getByRole("button", {
      name: "Filters: filter and sort models",
    })
    // WCAG 2.5.3: the accessible name starts with the visible label.
    expect(moreFilters.getAttribute("aria-label")).toMatch(
      new RegExp(
        `^${moreFilters.querySelector(".model-browser-filter-label")!.textContent}`
      )
    )
    fireEvent.click(moreFilters)
    flush()

    expect(container.querySelectorAll("button button")).toHaveLength(0)
    expect([listView, cardView, fusionHelp, moreFilters]).toHaveLength(4)
    for (const control of [listView, cardView, fusionHelp, moreFilters]) {
      expect(control).toHaveAttribute("type", "button")
      expect(control.tabIndex).toBe(0)
    }

    fireEvent.click(cardView)
    flush()
    expect(cardView).toHaveAttribute("aria-pressed", "true")
    expect(listView).toHaveAttribute("aria-pressed", "false")

    fireEvent.pointerDown(listView)
    flush()
    fireEvent.pointerDown(cardView)
    flush()
    expect(triggerHaptic).toHaveBeenNthCalledWith(1, HapticPattern.Light)
    expect(triggerHaptic).toHaveBeenNthCalledWith(2, HapticPattern.Light)

    expect(moreFilters).toHaveAttribute("aria-expanded", "true")
    fireEvent.click(moreFilters)
    flush()
    expect(moreFilters).toHaveAttribute("aria-expanded", "false")
  })
  it("keeps the catalog and search mounted while filters are disclosed", () => {
    mocks.desktop = true
    render(() => <ModelPreferencesModal />)
    flush()
    const catalog = screen.getByTestId("model-list")
    const search = screen.getByRole("searchbox", { name: "Search models" })
    expect(
      screen.queryByRole("heading", { name: "Filter models" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("switch", { name: "Toggle Fusion mode" })
    ).toBeNull()
    fireEvent.input(search, { target: { value: "Claude" } })
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Filters: filter and sort models" })
    )
    flush()
    expect(screen.getByRole("heading", { name: "Filter models" })).toBeVisible()
    expect(screen.getByTestId("model-list")).toBe(catalog)
    expect(screen.getByRole("searchbox", { name: "Search models" })).toBe(
      search
    )
    fireEvent.click(screen.getByRole("button", { name: "Free" }))
    flush()
    expect(mocks.filters.pricing).toBe("free")
    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }))
    flush()
    expect(mocks.filters.pricing).toBeNull()
    expect(mocks.filters.search).toBe("Claude")
    fireEvent.click(
      screen.getByRole("button", { name: "Filters: filter and sort models" })
    )
    flush()
    expect(screen.getByTestId("model-list")).toBe(catalog)
  })

  it("shows mobile filters in a dialog without replacing the catalog or search", async () => {
    render(() => <ModelPreferencesModal />)
    flush()
    const list = screen.getByTestId("model-list")
    const search = screen.getByRole("searchbox", { name: "Search models" })
    fireEvent.input(search, { target: { value: "Claude" } })
    flush()
    const trigger = screen.getByRole("button", {
      name: "Filters: filter and sort models",
    })
    expect(trigger).not.toHaveAttribute("aria-controls")
    expect(document.getElementById("model-filter-panel")).toBeNull()
    makeVisibleForFocus(trigger)
    trigger.focus()
    fireEvent.click(trigger)
    flush()
    const dialog = await screen.findByRole("dialog", {
      name: "Filter and sort models",
    })
    expect(trigger).toHaveAttribute("aria-controls", "model-filter-panel")
    expect(document.getElementById("model-filter-panel")).toBe(dialog)
    expect(list.isConnected).toBe(true)
    expect(search.isConnected).toBe(true)
    fireEvent.click(within(dialog).getByRole("button", { name: "Free" }))
    flush()
    expect(mocks.filters.pricing).toBe("free")
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Reset filters" })
    )
    flush()
    expect(mocks.filters.pricing).toBeNull()
    expect(mocks.filters.search).toBe("Claude")
    fireEvent.click(within(dialog).getByRole("button", { name: "Show models" }))
    flush()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(trigger).not.toHaveAttribute("aria-controls")
    await waitFor(() =>
      expect(document.getElementById("model-filter-panel")).toBeNull()
    )
    expect(screen.getByTestId("model-list")).toBe(list)
    expect(screen.getByRole("searchbox", { name: "Search models" })).toBe(
      search
    )
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it("opens the themed connection menu with the keyboard and preserves filters when selecting", async () => {
    mocks.writeFilters!({
      ...mocks.filters,
      catalogProvider: "openrouter",
      search: "Claude",
      pricing: "free",
      vendor: "anthropic",
    })
    render(() => <ModelPreferencesModal />)
    flush()
    const trigger = screen.getByRole("button", { name: "Model catalog" })
    const list = screen.getByTestId("model-list")
    expect(screen.getByRole("combobox", { name: "Sort models" })).toBeVisible()

    trigger.focus()
    fireEvent.keyDown(trigger, { key: "ArrowDown" })
    flush()
    const selected = await screen.findByRole("menuitemradio", {
      name: "OpenRouter",
    })
    expect(selected).toHaveAttribute("aria-checked", "true")
    expect(selected).toHaveTextContent("Default")
    expect(selected.textContent).not.toMatch(/\d/)
    expect(
      screen.getByRole("menuitemradio", { name: "Engy" }).textContent
    ).toBe("Engy")
    for (const label of [
      "OpenRouter",
      "Engy",
      "GM",
      "Chutes",
      "OpenAI",
      "Anthropic",
      "Google AI Studio",
    ]) {
      const item = screen.getByRole("menuitemradio", { name: label })
      expect(item.querySelector("[class*='!size-5']")).not.toBeNull()
    }
    expect(screen.getByRole("menu", { name: "Model catalog" })).toHaveClass(
      "portal-scope"
    )

    fireEvent.keyDown(screen.getByRole("menuitemradio", { name: "Engy" }), {
      key: "Enter",
    })
    flush()
    expect(mocks.filters).toMatchObject({
      catalogProvider: "engy",
      search: "Claude",
      pricing: "free",
      vendor: null,
    })
    await waitFor(() =>
      expect(trigger).toHaveAttribute("aria-expanded", "false")
    )
    expect(screen.getByTestId("model-list")).toBe(list)
    expect(trigger).toHaveTextContent("Engy")
    expect(
      screen.queryByRole("switch", { name: "Toggle Fusion mode" })
    ).not.toBeInTheDocument()
    trigger.focus()
    fireEvent.keyDown(trigger, { key: "ArrowDown" })
    flush()
    const engy = await screen.findByRole("menuitemradio", { name: "Engy" })
    expect(engy).toHaveAttribute("aria-checked", "true")
    fireEvent.keyDown(engy, { key: "Escape" })
    flush()
    await waitFor(() =>
      expect(trigger).toHaveAttribute("aria-expanded", "false")
    )
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it("keeps release sorting separate from filters and preserves it on reset", () => {
    mocks.desktop = true
    render(() => <ModelPreferencesModal />)
    flush()
    const list = screen.getByTestId("model-list")
    const initialKey = list.getAttribute("data-pagination-key")
    const sort = screen.getByRole("combobox", { name: "Sort models" })
    fireEvent.change(sort, { target: { value: "release_asc" } })
    flush()
    expect(mocks.filters.releaseSort).toBe("release_asc")
    expect(list.getAttribute("data-pagination-key")).not.toBe(initialKey)
    const filters = screen.getByRole("button", {
      name: "Filters: filter and sort models",
    })
    expect(filters.textContent).toBe("Filters")
    expect(screen.queryByRole("button", { name: /Clear filters/ })).toBeNull()

    fireEvent.click(filters)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Free" }))
    flush()
    expect(filters.textContent).toBe("Filters1")
    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }))
    flush()
    expect(mocks.filters.pricing).toBeNull()
    expect(mocks.filters.releaseSort).toBe("release_asc")
    expect(sort).toHaveValue("release_asc")
    const requestKey = list.getAttribute("data-pagination-key")
    mocks.writeFilters!(
      Object.fromEntries(
        Object.entries(mocks.filters).reverse()
      ) as unknown as FilterValues
    )
    expect(list.getAttribute("data-pagination-key")).toBe(requestKey)
    expect(screen.getByTestId("model-list")).toBe(list)
  })

  it("uses Escape to close desktop filters before leaving Settings", () => {
    mocks.desktop = true
    render(() => <ModelPreferencesModal />)
    flush()
    const trigger = screen.getByRole("button", {
      name: "Filters: filter and sort models",
    })
    fireEvent.click(trigger)
    flush()
    const panel = screen.getByRole("complementary", { name: "Model filters" })
    const filter = within(panel).getByRole("button", { name: "128k+" })
    filter.focus()
    const escape = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    })
    fireEvent(filter, escape)
    flush()
    expect(escape.defaultPrevented).toBe(true)
    expect(trigger).toHaveFocus()
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(panel).not.toBeInTheDocument()
  })

  it("discloses desktop filters without remounting the catalog", () => {
    mocks.desktop = true
    render(() => <ModelPreferencesModal />)
    flush()
    const list = screen.getByTestId("model-list")
    const trigger = screen.getByRole("button", {
      name: "Filters: filter and sort models",
    })
    expect(trigger).not.toHaveAttribute("aria-controls")
    expect(document.getElementById("model-filter-panel")).toBeNull()
    expect(
      screen.queryByRole("complementary", { name: "Model filters" })
    ).toBeNull()
    fireEvent.click(
      screen.getByRole("button", { name: "Filters: filter and sort models" })
    )
    flush()
    const panel = screen.getByRole("complementary", { name: "Model filters" })
    expect(trigger).toHaveAttribute("aria-controls", "model-filter-panel")
    expect(document.getElementById("model-filter-panel")).toBe(panel)
    expect(panel).toBeVisible()
    expect(
      within(panel).queryByRole("button", { name: /Oldest|Newest/ })
    ).toBeNull()
    fireEvent.click(within(panel).getByRole("button", { name: "128k+" }))
    flush()
    fireEvent.click(within(panel).getByRole("button", { name: /^Anthropic/ }))
    flush()
    fireEvent.click(within(panel).getByRole("button", { name: /^Reasoning/ }))
    flush()
    fireEvent.click(within(panel).getByRole("button", { name: /^Image/ }))
    flush()
    expect(mocks.filters).toMatchObject({
      releaseSort: "release_desc",
      minContextLength: "128000",
      vendor: "anthropic",
      capability: "reasoning",
      inputModality: "image",
    })
    fireEvent.click(
      screen.getByRole("button", { name: "Filters: filter and sort models" })
    )
    flush()
    expect(
      screen.queryByRole("complementary", { name: "Model filters" })
    ).not.toBeInTheDocument()
    expect(screen.getByTestId("model-list")).toBe(list)
    expect(trigger).not.toHaveAttribute("aria-controls")
    expect(document.getElementById("model-filter-panel")).toBeNull()
  })

  it("switches the retention filter off and hides it while Fusion is on", () => {
    mocks.desktop = true
    render(() => <ModelPreferencesModal />)
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Filters: filter and sort models" })
    )
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Zero data retention" }))
    flush()
    expect(mocks.filters.zdrOnly).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "Model options" }))
    flush()
    fireEvent.click(screen.getByRole("switch", { name: "Toggle Fusion mode" }))
    flush()
    expect(mocks.filters.zdrOnly).toBe(false)
    expect(
      screen.queryByRole("button", { name: "Zero data retention" })
    ).toBeNull()

    // Off again: the filter is back, and not switched on by itself.
    fireEvent.click(screen.getByRole("switch", { name: "Toggle Fusion mode" }))
    flush()
    expect(
      screen.getByRole("button", { name: "Zero data retention" })
    ).toHaveAttribute("aria-pressed", "false")
  })

  it("keeps Fusion in list view and disables incompatible catalog choices", async () => {
    render(() => <ModelPreferencesModal />)
    flush()
    const cardView = screen.getByRole("button", { name: "Card view" })
    const listView = screen.getByRole("button", { name: "List view" })
    fireEvent.click(cardView)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Model options" }))
    flush()
    const fusion = screen.getByRole("switch", { name: "Toggle Fusion mode" })
    fireEvent.click(fusion)
    flush()
    expect(mocks.setEnabled).toHaveBeenCalledWith(true)
    expect(fusion).toHaveAttribute("aria-checked", "true")
    expect(cardView).toBeDisabled()
    expect(listView).toHaveAttribute("aria-pressed", "true")
    const catalog = screen.getByRole("button", { name: "Model catalog" })
    catalog.focus()
    fireEvent.keyDown(catalog, { key: "ArrowDown" })
    flush()
    const engy = await screen.findByRole("menuitemradio", { name: "Engy" })
    expect(engy).toHaveAttribute("aria-disabled", "true")
    expect(engy).toHaveTextContent("Unavailable in Fusion")
    fireEvent.click(engy)
    flush()
    expect(mocks.filters.catalogProvider).toBe("openrouter")
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" })
    flush()
    await waitFor(() =>
      expect(catalog).toHaveAttribute("aria-expanded", "false")
    )
    fireEvent.click(fusion)
    flush()
    expect(cardView).toBeEnabled()
    expect(fusion).toHaveAttribute("aria-checked", "false")
  })

  it("combines Ditto picks with Reasoning and preserves the capability when returning to All models", () => {
    mocks.desktop = true
    setCatalog({
      models: [
        model("Picked reasoning", { recommended: true, maxReasoningLevel: 3 }),
        model("Curated reasoning", { maxReasoningLevel: 2 }),
        model("Picked basic", { recommended: true, maxReasoningLevel: 0 }),
        model("Other reasoning", { maxReasoningLevel: 1 }),
      ],
    })
    flush()
    setCuration({
      dittoPicks: [{ modelId: "anthropic/Curated reasoning", rank: 1 }],
    })
    flush()
    render(() => <ModelPreferencesModal />)
    flush()
    const list = screen.getByTestId("model-list")

    fireEvent.click(screen.getByRole("button", { name: "Ditto picks" }))
    flush()
    expect(screen.getByText("Picked basic")).toBeVisible()
    expect(screen.queryByText("Other reasoning")).toBeNull()
    fireEvent.click(
      screen.getByRole("button", { name: "Filters: filter and sort models" })
    )
    flush()
    fireEvent.click(screen.getByRole("button", { name: /^Reasoning/ }))
    flush()

    expect(mocks.filters.capability).toBe("reasoning")
    expect(screen.getByRole("button", { name: "Ditto picks" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(screen.getByText("Picked reasoning")).toBeVisible()
    expect(screen.getByText("Curated reasoning")).toBeVisible()
    expect(screen.queryByText("Picked basic")).toBeNull()
    expect(screen.queryByText("Other reasoning")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "All models" }))
    flush()
    expect(mocks.filters.capability).toBe("reasoning")
    expect(screen.getByText("Other reasoning")).toBeVisible()
    expect(screen.queryByText("Picked basic")).toBeNull()
    expect(screen.getByTestId("model-list")).toBe(list)
  })

  it("finds a favorite beyond the first catalog page", async () => {
    const first = model("First page")
    const favorite = model("Saved favorite")
    setCatalog({ models: [first], hasNext: true })
    flush()
    setCuration({ starredModelIds: [favorite.openrouterName!] })
    flush()
    mocks.fetchNext.mockImplementation(async () => {
      setCatalog({ fetchingNext: true })
      flush()
      await Promise.resolve()
      setCatalog({
        models: [first, favorite],
        hasNext: true,
        fetchingNext: false,
      })
      flush()
    })
    render(() => <ModelPreferencesModal />)
    flush()
    expect(mocks.fetchNext).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Favorites" }))
    flush()
    await waitFor(() =>
      expect(screen.getByText("Saved favorite")).toBeVisible()
    )
    expect(mocks.fetchNext).toHaveBeenCalledTimes(1)
    await Promise.resolve()
    expect(mocks.fetchNext).toHaveBeenCalledTimes(1)
    expect(screen.queryByText("First page")).toBeNull()
    expect(screen.getByTestId("model-list")).toHaveAttribute(
      "data-loading",
      "false"
    )
  })

  it("does not load the entire catalog or show a spinner when there are no favorites", () => {
    setCatalog({ models: [model("Unstarred model")], hasNext: true })
    flush()
    render(() => <ModelPreferencesModal />)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Favorites" }))
    flush()

    expect(mocks.fetchNext).not.toHaveBeenCalled()
    expect(screen.queryByText("Unstarred model")).toBeNull()
    expect(screen.getByTestId("model-list")).toHaveAttribute(
      "data-loading",
      "false"
    )
  })

  it.each([
    { collection: "Favorites", stars: ["another-catalog/unloaded"] },
    { collection: "Ditto picks", stars: [] },
  ])(
    "bounds background paging for $collection and offers manual continuation",
    async ({ collection, stars }) => {
      setCatalog({ models: [model("First page")], hasNext: true })
      flush()
      setCuration({ starredModelIds: stars })
      flush()
      mocks.fetchNext.mockImplementation(async () => {
        const next = mocks.fetchNext.mock.calls.length
        setCatalog({
          models: [...mocks.readCatalog!().models, model(`Page ${next}`)],
          hasNext: true,
        })
        flush()
      })
      render(() => <ModelPreferencesModal />)
      flush()
      fireEvent.click(screen.getByRole("button", { name: collection }))
      flush()

      await waitFor(() => expect(mocks.fetchNext).toHaveBeenCalledTimes(3))
      expect(
        screen.getByRole("button", { name: "Load more collection results" })
      ).toBeVisible()
      fireEvent.click(
        screen.getByRole("button", { name: "Load more collection results" })
      )
      flush()
      expect(mocks.fetchNext).toHaveBeenCalledTimes(4)
    }
  )

  it("stops loading on a pagination failure and retries the selected collection", async () => {
    const favorite = model("Saved favorite")
    setCatalog({ models: [], hasNext: true })
    flush()
    setCuration({ starredModelIds: [favorite.openrouterName!] })
    flush()
    mocks.fetchNext.mockRejectedValueOnce(new Error("Offline"))
    render(() => <ModelPreferencesModal />)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Favorites" }))
    flush()

    const retry = await screen.findByRole("button", {
      name: "Retry loading models",
    })
    expect(screen.getByTestId("model-list")).toHaveAttribute(
      "data-loading",
      "false"
    )
    expect(mocks.fetchNext).toHaveBeenCalledTimes(1)
    mocks.fetchNext.mockImplementationOnce(async () => {
      setCatalog({ models: [favorite], hasNext: false })
      flush()
    })
    fireEvent.click(retry)
    flush()
    await waitFor(() =>
      expect(screen.getByText("Saved favorite")).toBeVisible()
    )
    expect(mocks.fetchNext).toHaveBeenCalledTimes(2)
    expect(screen.getByRole("button", { name: "Favorites" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
  })

  it("shows a recoverable collections error without blocking All models", async () => {
    const favorite = model("Saved favorite")
    setCatalog({ models: [favorite], hasNext: true })
    flush()
    mocks.writeCuration!({ isPending: false, isError: true, data: undefined })
    render(() => <ModelPreferencesModal />)
    flush()
    expect(screen.getByText("Saved favorite")).toBeVisible()
    expect(screen.queryByRole("alert")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Favorites" }))
    flush()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't load your model collections. Try again."
    )
    expect(mocks.fetchNext).not.toHaveBeenCalled()
    mocks.refetchCuration.mockImplementationOnce(async () => {
      setCatalog({ hasNext: false })
      flush()
      setCuration({ starredModelIds: [favorite.openrouterName!] })
      flush()
    })
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    flush()
    await waitFor(() =>
      expect(screen.getByText("Saved favorite")).toBeVisible()
    )
    expect(mocks.refetchCuration).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("ignores a late Favorites pagination error after leaving the collection", async () => {
    let rejectPage: ((reason?: unknown) => void) | undefined
    setCatalog({ models: [model("All model")], hasNext: true })
    flush()
    setCuration({ starredModelIds: ["anthropic/Unloaded favorite"] })
    flush()
    mocks.fetchNext.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectPage = reject
        })
    )
    render(() => <ModelPreferencesModal />)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Favorites" }))
    flush()
    expect(mocks.fetchNext).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole("button", { name: "All models" }))
    flush()
    rejectPage!(new Error("Late network failure"))
    await Promise.resolve()
    await Promise.resolve()

    expect(screen.getByText("All model")).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Retry loading models" })
    ).toBeNull()
    expect(screen.getByTestId("model-list")).toHaveAttribute(
      "data-loading",
      "false"
    )
  })

  it("preserves already loaded favorites when a background curation refresh fails", () => {
    const favorite = model("Saved favorite")
    setCatalog({ models: [favorite] })
    flush()
    setCuration({ starredModelIds: [favorite.openrouterName!] })
    flush()
    render(() => <ModelPreferencesModal />)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Favorites" }))
    flush()
    const list = screen.getByTestId("model-list")
    mocks.writeCuration!({ ...mocks.readCuration!(), isError: true })
    expect(screen.getByText("Saved favorite")).toBeVisible()
    expect(screen.getByTestId("model-list")).toBe(list)
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("wires comparison selection, the three-model limit, removal, and focus return", async () => {
    setCatalog({
      models: [model("Alpha"), model("Beta"), model("Gamma"), model("Delta")],
    })
    flush()
    render(() => <ModelPreferencesModal />)
    flush()
    for (const name of ["Alpha", "Beta", "Gamma"]) {
      fireEvent.click(screen.getByRole("button", { name: `Compare ${name}` }))
      flush()
    }
    expect(screen.getByRole("button", { name: "Compare Delta" })).toBeDisabled()
    const compare = screen.getByRole("button", { name: /Compare\s*\(3\/3\)/ })
    makeVisibleForFocus(compare)
    compare.focus()
    fireEvent.click(compare)
    flush()
    const dialog = await screen.findByRole("dialog", { name: "Compare models" })
    expect(within(dialog).getByRole("table")).toBeVisible()
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "Remove Alpha from comparison",
      })
    )
    flush()
    expect(
      within(dialog).queryByRole("button", {
        name: "Remove Alpha from comparison",
      })
    ).toBeNull()
    fireEvent.keyDown(dialog, { key: "Escape" })
    flush()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(screen.getByRole("button", { name: "Compare Delta" })).toBeEnabled()
    expect(
      screen.getByRole("button", { name: "Compare Alpha" })
    ).toHaveAttribute("aria-pressed", "false")
    await waitFor(() => expect(compare).toHaveFocus())

    const options = screen.getByRole("button", { name: "Model options" })
    makeVisibleForFocus(options)
    fireEvent.click(compare)
    flush()
    const reopened = await screen.findByRole("dialog")
    for (const name of ["Beta", "Gamma"]) {
      fireEvent.click(
        within(reopened).getByRole("button", {
          name: `Remove ${name} from comparison`,
        })
      )
      flush()
    }
    expect(
      within(reopened).getByText(
        "Choose up to three variants using Compare beside a model."
      )
    ).toBeVisible()
    fireEvent.keyDown(reopened, { key: "Escape" })
    flush()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(options).toHaveFocus())
  })

  it("toggles TEE-only mode in Options, falls back non-TEE manual models to Auto, and restricts catalogs to TEE providers", () => {
    const [prefs, setPrefs] = createSignal<ModelPreferences>({
      mainModel: "openai/gpt-6-luna",
      reasoningEffort: "medium",
      teeOnly: false,
    })
    mocks.readPreferences = prefs
    mocks.updatePreferences.mockImplementation(
      (patch: Partial<ModelPreferences>) => {
        setPrefs((prev) => ({ ...prev, ...patch }))
      }
    )

    render(() => <ModelPreferencesModal />)
    flush()

    expect(screen.queryByTestId("tee-only-active-banner")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Model options" }))
    flush()

    const teeSwitch = screen.getByRole("switch", { name: "TEE-only mode" })
    expect(teeSwitch).toHaveAttribute("aria-checked", "false")
    fireEvent.click(teeSwitch)
    flush()

    expect(mocks.updatePreferences).toHaveBeenCalledWith({
      teeOnly: true,
      mainModel: "ditto/auto-balanced",
      reasoningEffort: "",
    })
    expect(screen.getByTestId("tee-only-active-banner")).toBeVisible()
    expect(screen.getByText("TEE only")).toBeVisible()
    expect(mocks.readFilters!().catalogProvider).toBe("gm")

    fireEvent.click(
      within(screen.getByTestId("tee-only-active-banner")).getByRole("button", {
        name: "Turn off",
      })
    )
    flush()

    expect(mocks.updatePreferences).toHaveBeenLastCalledWith({
      teeOnly: false,
    })
    expect(screen.queryByTestId("tee-only-active-banner")).toBeNull()
  })

  it("preserves a backend-flagged TEE model from another catalog tab without a -tee suffix when enabling TEE-only mode", () => {
    mocks.writeFilters!({
      ...mocks.readFilters!(),
      catalogProvider: "openrouter",
    })
    mocks.writeCatalog!({
      ...mocks.readCatalog!(),
      models: [
        {
          ...mocks.readCatalog!().models[0],
          name: "gm/custom-confidential",
          displayName: "Custom Confidential",
          provider: "gm",
          catalogProvider: "gm",
          tee: true,
        },
      ],
    })
    const [prefs, setPrefs] = createSignal<ModelPreferences>({
      mainModel: "gm/custom-confidential",
      reasoningEffort: "high",
      teeOnly: false,
    })
    mocks.readPreferences = prefs
    mocks.updatePreferences.mockImplementation(
      (patch: Partial<ModelPreferences>) => {
        setPrefs((prev) => ({ ...prev, ...patch }))
      }
    )

    render(() => <ModelPreferencesModal />)
    flush()

    fireEvent.click(screen.getByRole("button", { name: "Model options" }))
    flush()

    fireEvent.click(screen.getByRole("switch", { name: "TEE-only mode" }))
    flush()

    expect(mocks.updatePreferences).toHaveBeenCalledWith({
      teeOnly: true,
    })
  })
})
