/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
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
  ask: vi.fn(),
}))

vi.mock("@/hooks/useModelDataPolicyWarning", () => ({
  useModelDataPolicyWarning: () => ({ maybeWarnBeforeModelSelect: mocks.ask }),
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

describe("ModelPicker", () => {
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
    mocks.ask.mockReset()
    mocks.ask.mockImplementation((_model, onConfirm) => onConfirm())
  })

  // Agents, workflow steps and automations all pick a model here.
  it("asks before a model is chosen, and not when it is reset", () => {
    let allow!: () => void
    mocks.ask.mockImplementation((_model, onConfirm) => (allow = onConfirm))
    const select = vi.fn()
    render(() => <ModelPicker value="other/model" onSelect={select} />)
    fireEvent.click(screen.getByRole("button", { name: /GPT-6 Luna/ }))
    expect(mocks.ask.mock.calls[0]![0].name).toBe(nonTeeModel.name)
    expect(mocks.ask.mock.calls[0]![2]).toMatchObject({ inUse: false })
    expect(select).not.toHaveBeenCalled()
    allow()
    expect(select.mock.calls).toEqual([[nonTeeModel.name]])

    fireEvent.click(screen.getByRole("button", { name: "Default" }))
    expect(mocks.ask).toHaveBeenCalledOnce()
    expect(select).toHaveBeenLastCalledWith("")
  })

  it("knows the saved model behind a draft", () => {
    render(() => (
      <ModelPicker
        value="other/model"
        savedValue={nonTeeModel.name}
        onSelect={vi.fn()}
      />
    ))
    fireEvent.click(screen.getByRole("button", { name: /GPT-6 Luna/ }))
    expect(mocks.ask.mock.calls[0]![2]).toMatchObject({ inUse: true })
  })

  it("says when the model is already in use", () => {
    render(() => <ModelPicker value={nonTeeModel.name} onSelect={vi.fn()} />)
    fireEvent.click(screen.getByRole("button", { pressed: true }))
    expect(mocks.ask.mock.calls[0]![2]).toMatchObject({ inUse: true })
  })

  afterEach(cleanup)

  it("exposes the selected model and clears it on reset to account default", () => {
    mocks.syncModels = [nonTeeModel, teeModel]
    const [value, setValue] = createSignal(nonTeeModel.name)
    render(() => <ModelPicker value={value()} onSelect={setValue} />)

    expect(screen.getByRole("button", { pressed: true })).toHaveTextContent(
      "GPT-6 Luna"
    )
    expect(screen.getByRole("button", { pressed: false })).toHaveTextContent(
      "DeepSeek"
    )
    fireEvent.click(screen.getByRole("button", { name: "Default" }))
    flush()
    expect(screen.getAllByRole("button", { pressed: false })).toHaveLength(2)
  })

  it("keeps Enter in model search from submitting the surrounding form", () => {
    const submit = vi.fn()
    const select = vi.fn()
    render(() => (
      <form
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <ModelPicker value="" onSelect={select} />
        <button type="submit">Save</button>
      </form>
    ))
    const search = screen.getByRole("textbox", { name: "Search models" })
    fireEvent.input(search, { target: { value: "Luna" } })
    const enter = (options: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent("keydown", {
        key: "Enter",
        cancelable: true,
        bubbles: true,
        ...options,
      })
      fireEvent(search, event)
      return event.defaultPrevented
    }
    expect(enter({ isComposing: true })).toBe(false)
    expect(enter({ keyCode: 229 })).toBe(true)
    expect(enter()).toBe(true)
    expect(search).toHaveValue("Luna")
    expect(select).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: /GPT-6 Luna/ }))
    expect(select).toHaveBeenCalledExactlyOnceWith(nonTeeModel.name)
    expect(submit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(submit).toHaveBeenCalledOnce()
  })

  it("announces an unmatched search and restores models when cleared", () => {
    render(() => <ModelPicker value="" onSelect={vi.fn()} />)
    const search = screen.getByRole("textbox", { name: "Search models" })
    fireEvent.input(search, { target: { value: "missing-model" } })
    flush()
    expect(screen.queryByText("GPT-6 Luna")).not.toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent("No matching models.")

    fireEvent.input(search, { target: { value: "" } })
    flush()
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /GPT-6 Luna/ })
    ).toBeInTheDocument()
  })

  it("keeps TEE guidance when a search has no matches", () => {
    render(() => <ModelPicker value="" teeOnly onSelect={vi.fn()} />)
    fireEvent.input(screen.getByRole("textbox", { name: "Search models" }), {
      target: { value: "missing-model" },
    })
    flush()
    expect(screen.getByRole("status")).toHaveTextContent("No TEE models match")
  })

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
