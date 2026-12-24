/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { LLMModel } from "@/api/services"
import { ModelPicker } from "./ModelPicker"

const mocks = vi.hoisted(() => ({
  teeOnly: false,
  prefsLoading: false,
  prefsError: false,
  prefsRefetch: vi.fn(),
  syncModels: [] as LLMModel[],
  teeModels: [] as LLMModel[],
  teeLoading: false,
  teeError: false,
  teeRefetch: vi.fn(),
}))

vi.mock("@/hooks/useModelPreferences", () => ({
  useModelPreferences: () => ({
    preferences: { mainModel: "ditto/auto", teeOnly: mocks.teeOnly },
    get isLoading() {
      return mocks.prefsLoading
    },
    get isError() {
      return mocks.prefsError
    },
    refetch: mocks.prefsRefetch,
  }),
}))

vi.mock("@/hooks/useModelsSync", () => ({
  useModelsSync: () => ({
    allModels: () => mocks.syncModels,
    isLoading: () => false,
    isError: () => false,
    refetch: vi.fn(),
  }),
}))

vi.mock("@/hooks/useAllServices", () => ({
  useAllServices: () => ({
    promptModels: () => mocks.teeModels,
    isLoadingPromptModels: () => mocks.teeLoading,
    isErrorPromptModels: () => mocks.teeError,
    refetchPromptModels: mocks.teeRefetch,
  }),
}))

const makeModel = (overrides: Partial<LLMModel>): LLMModel =>
  ({
    name: "openai/gpt-6-luna",
    displayName: "GPT-6 Luna",
    description: "",
    version: "1",
    provider: "openai",
    modelFamily: "gpt",
    modelFamilyDisplayName: "GPT",
    modelFlavor: "",
    costPerMillionInputTokens: 2,
    costPerMillionOutputTokens: 10,
    attachableImageCount: 0,
    supportsTools: true,
    tee: false,
    ...overrides,
  }) as LLMModel

const nonTeeModel = makeModel({})

const teeModel = makeModel({
  name: "gm/deepseek-v3.2-tee",
  displayName: "DeepSeek V3.2 TEE",
  provider: "deepseek",
  catalogProvider: "gm",
  costPerMillionInputTokens: 1,
  costPerMillionOutputTokens: 2,
  tee: true,
})

describe("ModelPicker TEE-only constraints", () => {
  beforeEach(() => {
    mocks.teeOnly = false
    mocks.prefsLoading = false
    mocks.prefsError = false
    mocks.prefsRefetch.mockReset()
    mocks.syncModels = [nonTeeModel]
    mocks.teeModels = [teeModel]
    mocks.teeLoading = false
    mocks.teeError = false
    mocks.teeRefetch.mockReset()
  })

  afterEach(cleanup)

  it("filters out non-TEE models and shows TEE catalog models when TEE-only mode is enabled", () => {
    mocks.teeOnly = true
    const onSelect = vi.fn()
    render(() => <ModelPicker value="" onSelect={onSelect} />)

    expect(screen.queryByText("GPT-6 Luna")).not.toBeInTheDocument()
    const teeButton = screen.getByRole("button", { name: /DeepSeek V3.2 TEE/ })
    expect(teeButton).toBeInTheDocument()

    fireEvent.click(teeButton)
    expect(onSelect).toHaveBeenCalledWith("gm/deepseek-v3.2-tee")
  })

  it("hides non-TEE models and offers retry when model preferences fail to load", () => {
    mocks.prefsError = true
    render(() => <ModelPicker value="" onSelect={vi.fn()} />)

    expect(screen.queryByText("GPT-6 Luna")).not.toBeInTheDocument()
    expect(screen.getByText("Failed to load models")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /Retry|Try again/i }))
    expect(mocks.prefsRefetch).toHaveBeenCalledOnce()
  })
})
