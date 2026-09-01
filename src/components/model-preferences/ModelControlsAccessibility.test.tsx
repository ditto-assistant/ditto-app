import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { FilterValues } from "@/hooks/useAllServices"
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
  setEnabled: vi.fn(),
}))

vi.mock("@/hooks/useAllServices", () => ({
  useAllServices: () => ({
    promptModels: () => [],
    filteredPromptModels: () => [],
    isLoadingPromptModels: () => false,
    isErrorPromptModels: () => false,
    refetchPromptModels: vi.fn(),
    hasNextPromptModels: () => false,
    isFetchingNextPromptModels: () => false,
    fetchNextPromptModels: vi.fn(),
    filterOptions: () => ({
      providers: [],
      capabilities: [],
      inputModalities: [],
    }),
    promptFilters: () => mocks.filters,
    setPromptFilters: (filters: FilterValues) => {
      mocks.filters = filters
    },
  }),
}))

vi.mock("@/hooks/useFusionModels", () => ({
  useFusionModels: () => ({
    enabled: () => false,
    count: () => 0,
    setEnabled: mocks.setEnabled,
    toggleModel: vi.fn(),
    isModelInFusion: () => false,
  }),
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
  ModelList: () => <div data-testid="model-list" />,
}))

vi.mock("./SelectedModel", () => ({
  SelectedModel: () => <div data-testid="selected-model" />,
}))

import { ModelPreferencesModal } from "./ModelPreferencesModal"

describe("Models settings controls", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("renders each named action as one semantic button without nested buttons", () => {
    const { container } = render(() => <ModelPreferencesModal />)

    const listView = screen.getByRole("button", { name: "List view" })
    const cardView = screen.getByRole("button", { name: "Card view" })
    const fusionHelp = screen.getByRole("button", {
      name: "What is Fusion?",
    })
    const moreFilters = screen.getByRole("button", {
      name: "Show more model filters",
    })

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

    fireEvent.click(moreFilters)
    expect(
      screen.getByRole("button", { name: "Hide model filters" })
    ).toHaveAttribute("aria-expanded", "true")
  })
})
