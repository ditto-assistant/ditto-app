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
import type { FilterValues } from "@/hooks/useAllServices"
import type { LLMModel } from "@/api/services"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"

const mocks = vi.hoisted(() => ({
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
  readFusion: (): boolean => false,
  desktop: false,
  setEnabled: vi.fn(),
}))

vi.mock("@/components/model-preferences/ModelBillingSource", () => ({
  ModelBillingSource: (props: { provider: string }) => (
    <div data-testid="billing-source" data-provider={props.provider} />
  ),
}))

vi.mock("@/hooks/useAllServices", () => ({
  useAllServices: () => ({
    promptModels: () =>
      [
        { catalogProvider: "openrouter" },
        { catalogProvider: "openrouter" },
        { catalogProvider: "engy" },
      ] as LLMModel[],
    filteredPromptModels: () => [],
    isLoadingPromptModels: () => false,
    isErrorPromptModels: () => false,
    refetchPromptModels: vi.fn(),
    hasNextPromptModels: () => false,
    isFetchingNextPromptModels: () => false,
    fetchNextPromptModels: vi.fn(),
    filterOptions: () => ({
      providers: [{ id: "anthropic", label: "Anthropic", count: 2 }],
      capabilities: [{ id: "reasoning", label: "Reasoning", count: 1 }],
      inputModalities: [{ id: "image", label: "Image", count: 1 }],
    }),
    promptFilters: () => mocks.readFilters!(),
    setPromptFilters: (filters: FilterValues) => mocks.writeFilters!(filters),
  }),
}))

vi.mock("@/hooks/useFusionModels", () => ({
  useFusionModels: () => ({
    enabled: () => mocks.readFusion(),
    count: () => 0,
    setEnabled: mocks.setEnabled,
    toggleModel: vi.fn(),
    isModelInFusion: () => false,
  }),
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mocks.desktop,
}))

vi.mock("@/hooks/useKeyStorage", () => ({
  useUserKeyStorage: () => ({ isPending: false, data: { keys: [] } }),
}))

vi.mock("@/hooks/useRegionStatus", () => ({
  useRegionStatus: () => ({ regionNotice: null }),
}))

vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: 10 },
  VibrationPatterns: { Success: [10] },
  triggerHaptic: vi.fn(),
}))

vi.mock("./ModelList", () => ({
  ModelList: (props: { paginationKey: string }) => (
    <div data-testid="model-list" data-pagination-key={props.paginationKey} />
  ),
}))

vi.mock("./SelectedModel", () => ({
  SelectedModel: () => <div data-testid="selected-model" />,
}))

import { ModelPreferencesModal } from "./ModelPreferencesModal"

describe("Models settings controls", () => {
  beforeEach(() => {
    mocks.desktop = false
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
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("separates current setup from browsing and exposes routing on mobile", () => {
    mocks.desktop = false
    render(() => <ModelPreferencesModal />)
    const setup = screen.getByRole("region", { name: "Current model setup" })
    expect(setup).toContainElement(screen.getByTestId("selected-model"))
    expect(
      within(setup).queryByRole("button", { name: "Model routing" })
    ).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Model options" }))
    const routing = within(setup).getByRole("button", { name: "Model routing" })
    expect(routing).not.toHaveClass("hidden")
    expect(routing).toHaveClass("min-h-11")
    const search = screen.getByRole("searchbox", { name: "Search models" })
    expect(search).toBeVisible()
    expect(setup).not.toContainElement(search)
    expect(screen.queryByRole("heading", { name: "Browse models" })).toBeNull()
    expect(setup).not.toContainElement(
      screen.getByRole("button", { name: "Model catalog" })
    )
    expect(screen.getByRole("button", { name: "List view" })).toHaveClass(
      "size-11"
    )
    expect(screen.getByRole("button", { name: "Card view" })).toHaveClass(
      "size-11"
    )
    expect(mocks.setEnabled).not.toHaveBeenCalled()
  })

  it("shows payment controls on mobile without opening model options", () => {
    render(() => <ModelPreferencesModal />)
    const payment = screen.getByTestId("billing-source")
    expect(payment).toBeVisible()
    expect(payment).toHaveAttribute("data-provider", "openrouter")
    mocks.writeFilters!({ ...mocks.filters, catalogProvider: "engy" })
    expect(payment).toHaveAttribute("data-provider", "engy")
    expect(screen.queryByRole("button", { name: "Model routing" })).toBeNull()
  })

  it("renders each named action as one semantic button without nested buttons", () => {
    const { container } = render(() => <ModelPreferencesModal />)

    const listView = screen.getByRole("button", { name: "List view" })
    const cardView = screen.getByRole("button", { name: "Card view" })
    fireEvent.click(screen.getByRole("button", { name: "Model options" }))
    const fusionHelp = screen.getByRole("button", {
      name: "What is Fusion?",
    })
    const moreFilters = screen.getByRole("button", {
      name: "Filters",
    })
    fireEvent.click(moreFilters)

    expect(container.querySelectorAll("button button")).toHaveLength(0)
    expect([listView, cardView, fusionHelp, moreFilters]).toHaveLength(4)
    for (const control of [listView, cardView, fusionHelp, moreFilters]) {
      expect(control).toHaveAttribute("type", "button")
      expect(control.tabIndex).toBe(0)
    }

    fireEvent.click(cardView)
    expect(cardView).toHaveAttribute("aria-pressed", "true")
    expect(listView).toHaveAttribute("aria-pressed", "false")

    fireEvent.pointerDown(listView)
    fireEvent.pointerDown(cardView)
    expect(triggerHaptic).toHaveBeenNthCalledWith(1, HapticPattern.Light)
    expect(triggerHaptic).toHaveBeenNthCalledWith(2, HapticPattern.Light)

    expect(moreFilters).toHaveAttribute("aria-expanded", "true")
    fireEvent.click(moreFilters)
    expect(moreFilters).toHaveAttribute("aria-expanded", "false")
  })
  it("keeps the catalog and search mounted while filters are disclosed", () => {
    render(() => <ModelPreferencesModal />)
    const catalog = screen.getByTestId("model-list")
    const search = screen.getByRole("searchbox", { name: "Search models" })
    expect(
      screen.queryByRole("heading", { name: "Filter models" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("switch", { name: "Toggle Fusion mode" })
    ).toBeNull()
    fireEvent.input(search, { target: { value: "Claude" } })
    fireEvent.click(screen.getByRole("button", { name: "Filters" }))
    expect(screen.getByRole("heading", { name: "Filter models" })).toBeVisible()
    expect(screen.getByTestId("model-list")).toBe(catalog)
    expect(screen.getByRole("searchbox", { name: "Search models" })).toBe(
      search
    )
    fireEvent.click(screen.getByRole("button", { name: "Free" }))
    expect(mocks.filters.pricing).toBe("free")
    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }))
    expect(mocks.filters.pricing).toBeNull()
    expect(mocks.filters.search).toBe("Claude")
    fireEvent.click(screen.getByRole("button", { name: "Filters" }))
    expect(screen.getByTestId("model-list")).toBe(catalog)
  })

  it("opens the themed connection menu with the keyboard and preserves filters when selecting", async () => {
    mocks.writeFilters!({
      ...mocks.filters,
      catalogProvider: "openrouter",
      search: "Claude",
      pricing: "free",
      vendor: "anthropic",
    })
    const { container } = render(() => <ModelPreferencesModal />)
    const trigger = screen.getByRole("button", { name: "Model catalog" })
    const list = screen.getByTestId("model-list")
    expect(container.querySelector("select")).toBeNull()

    trigger.focus()
    fireEvent.keyDown(trigger, { key: "ArrowDown" })
    const selected = await screen.findByRole("menuitemradio", {
      name: "OpenRouter",
    })
    expect(selected).toHaveAttribute("aria-checked", "true")
    expect(selected).toHaveTextContent("Default")
    expect(selected).toHaveTextContent("2")
    expect(
      screen.getByRole("menuitemradio", { name: "Engy" })
    ).toHaveTextContent("1")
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
      "v2-portal-scope"
    )

    fireEvent.keyDown(screen.getByRole("menuitemradio", { name: "Engy" }), {
      key: "Enter",
    })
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
    const engy = await screen.findByRole("menuitemradio", { name: "Engy" })
    expect(engy).toHaveAttribute("aria-checked", "true")
    fireEvent.keyDown(engy, { key: "Escape" })
    await waitFor(() =>
      expect(trigger).toHaveAttribute("aria-expanded", "false")
    )
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it("exposes mobile pricing, newest and ZDR controls without opening filters", () => {
    render(() => <ModelPreferencesModal />)
    const list = screen.getByTestId("model-list")
    const initialKey = list.getAttribute("data-pagination-key")
    const free = screen.getByRole("button", { name: "Show free models" })
    fireEvent.click(free)
    expect(free).toHaveAttribute("aria-pressed", "true")
    expect(mocks.filters.pricing).toBe("free")
    expect(list.getAttribute("data-pagination-key")).not.toBe(initialKey)
    fireEvent.click(screen.getByRole("button", { name: "Show paid models" }))
    expect(mocks.filters.pricing).toBe("paid")
    expect(free).toHaveAttribute("aria-pressed", "false")
    const zdr = screen.getByRole("button", {
      name: "Show zero data retention models",
    })
    fireEvent.click(zdr)
    expect(zdr).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(zdr)
    expect(mocks.filters.zdrOnly).toBe(false)
    mocks.writeFilters!({ ...mocks.filters, releaseSort: "release_asc" })
    fireEvent.click(
      screen.getByRole("button", { name: "Sort by newest models" })
    )
    expect(mocks.filters.releaseSort).toBe("release_desc")
    expect(
      screen.queryByRole("heading", { name: "Filter models" })
    ).not.toBeInTheDocument()
    expect(screen.getByTestId("model-list")).toBe(list)
    const requestKey = list.getAttribute("data-pagination-key")
    mocks.writeFilters!(
      Object.fromEntries(
        Object.entries(mocks.filters).reverse()
      ) as unknown as FilterValues
    )
    expect(list.getAttribute("data-pagination-key")).toBe(requestKey)
  })

  it("opens desktop filters by default and keeps the full filter set accessible", () => {
    mocks.desktop = true
    render(() => <ModelPreferencesModal />)
    const list = screen.getByTestId("model-list")
    const panel = screen.getByRole("complementary", { name: "Model filters" })
    expect(panel).toBeVisible()
    fireEvent.click(within(panel).getByRole("button", { name: "Oldest" }))
    fireEvent.click(within(panel).getByRole("button", { name: "128k+" }))
    fireEvent.click(within(panel).getByRole("button", { name: /^Anthropic/ }))
    fireEvent.click(within(panel).getByRole("button", { name: /^Reasoning/ }))
    fireEvent.click(within(panel).getByRole("button", { name: /^Image/ }))
    expect(mocks.filters).toMatchObject({
      releaseSort: "release_asc",
      minContextLength: "128000",
      vendor: "anthropic",
      capability: "reasoning",
      inputModality: "image",
    })
    fireEvent.click(screen.getByRole("button", { name: /^Filters/ }))
    expect(
      screen.queryByRole("complementary", { name: "Model filters" })
    ).not.toBeInTheDocument()
    expect(screen.getByTestId("model-list")).toBe(list)
  })

  it("toggles Fusion directly and keeps list view selected until Fusion is off", () => {
    render(() => <ModelPreferencesModal />)
    const cardView = screen.getByRole("button", { name: "Card view" })
    const listView = screen.getByRole("button", { name: "List view" })
    fireEvent.click(cardView)
    fireEvent.click(screen.getByRole("button", { name: "Model options" }))
    const fusion = screen.getByRole("switch", { name: "Toggle Fusion mode" })
    fireEvent.click(fusion)
    expect(mocks.setEnabled).toHaveBeenCalledWith(true)
    expect(fusion).toHaveAttribute("aria-checked", "true")
    expect(cardView).toBeDisabled()
    expect(listView).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(fusion)
    expect(cardView).toBeEnabled()
    expect(fusion).toHaveAttribute("aria-checked", "false")
  })
})
