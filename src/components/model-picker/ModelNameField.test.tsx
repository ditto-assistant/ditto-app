/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, For } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import type { LLMModel } from "@/api/services"
import type { ModelPickerProps } from "./ModelPicker"

vi.mock("lucide-solid", () => {
  const Icon = (props: Record<string, unknown>) => (
    <svg data-icon {...(props as object)} />
  )
  return { Check: Icon, ChevronDown: Icon }
})

const models: LLMModel[] = [
  {
    name: "openai/gpt-5.6-luna",
    displayName: "GPT-5.6 Luna",
  } as LLMModel,
  {
    name: "anthropic/claude-sonnet-4.5",
    displayName: "Claude Sonnet 4.5",
  } as LLMModel,
]

const picker = vi.hoisted(() => ({
  lastProps: null as unknown,
}))

vi.mock("@/hooks/useModelIndex", () => ({
  useModelIndex: () => ({
    isSuccess: true,
    isPending: false,
    data: {
      lines: [
        {
          line: "test",
          vendor: "test",
          openWeights: false,
          latestRelease: null,
          families: [
            {
              familyKey: "test",
              familyLabel: "Test",
              generation: "",
              latestRelease: null,
              models: models.map((m) => ({
                canonicalId: m.name,
                displayName: m.displayName,
                tier: "",
                tierLabel: "",
                tierRank: 0,
                variants: [],
                size: "",
                confidential: false,
                releaseTimestamp: null,
                providers: [{ provider: "openrouter", id: m.name }],
              })),
            },
          ],
        },
      ],
    },
  }),
}))

vi.mock("./ModelPicker", () => ({
  ModelPicker: (props: ModelPickerProps) => {
    picker.lastProps = props
    return (
      <div data-testid="unified-model-picker">
        <For each={models}>
          {(m) => (
            <button
              type="button"
              data-pick={m.name}
              onClick={() => props.onSelectModel?.(m)}
            >
              {m.displayName}
            </button>
          )}
        </For>
      </div>
    )
  },
}))

import { ModelNameField } from "./ModelNameField"

const trigger = () =>
  document.querySelector<HTMLButtonElement>("[data-model-name-field]")!

describe("ModelNameField", () => {
  it("shows the placeholder when nothing is pinned and the display name otherwise", () => {
    const { unmount } = render(() => (
      <ModelNameField
        value=""
        onChange={() => {}}
        placeholder="Default: openai/gpt-5.6-luna"
      />
    ))
    expect(trigger()).toHaveTextContent("Default: openai/gpt-5.6-luna")
    unmount()

    render(() => (
      <ModelNameField value="anthropic/claude-sonnet-4.5" onChange={() => {}} />
    ))
    expect(trigger()).toHaveTextContent("Claude Sonnet 4.5")
  })

  it("falls back to the raw name for a model the catalog does not know", () => {
    render(() => <ModelNameField value="acme/mystery-1" onChange={() => {}} />)
    expect(trigger()).toHaveTextContent("acme/mystery-1")
  })

  it("opens a compact, features-off picker and reports the chosen model name", async () => {
    const onChange = vi.fn()
    const [value, setValue] = createSignal("")
    render(() => (
      <ModelNameField
        value={value()}
        onChange={(name) => {
          onChange(name)
          setValue(name)
        }}
        filterModel={(m) => m.name.startsWith("openai/")}
      />
    ))
    expect(screen.queryByTestId("unified-model-picker")).toBeNull()

    fireEvent.click(trigger())
    await screen.findByTestId("unified-model-picker")
    const props = picker.lastProps as ModelPickerProps
    expect(props.variant).toBe("compact")
    expect(props.features).toEqual({
      fusion: false,
      keys: false,
      routing: false,
      reasoning: false,
      filters: false,
      stars: true,
    })
    expect(props.value.model).toBe("")
    expect(props.value.mode).toBe("single")
    expect(props.filterModel?.(models[0])).toBe(true)
    expect(props.filterModel?.(models[1])).toBe(false)

    fireEvent.click(
      document.querySelector<HTMLElement>(
        "[data-pick='anthropic/claude-sonnet-4.5']"
      )!
    )
    expect(onChange).toHaveBeenCalledWith("anthropic/claude-sonnet-4.5")
    expect(trigger()).toHaveTextContent("Claude Sonnet 4.5")
    // Selecting closes the popover.
    expect(screen.queryByTestId("unified-model-picker")).toBeNull()
  })

  it("offers a default option that clears the pin when allowDefault is set", async () => {
    const onChange = vi.fn()
    render(() => (
      <ModelNameField
        value="openai/gpt-5.6-luna"
        onChange={onChange}
        allowDefault
        placeholder="Backend default"
      />
    ))
    fireEvent.click(trigger())
    await screen.findByTestId("unified-model-picker")
    const clear = document.querySelector<HTMLButtonElement>(
      "[data-model-name-field-default]"
    )!
    expect(clear).toHaveTextContent("Backend default")
    fireEvent.click(clear)
    expect(onChange).toHaveBeenCalledWith("")
    expect(screen.queryByTestId("unified-model-picker")).toBeNull()
  })

  it("hides the default option without allowDefault", async () => {
    render(() => <ModelNameField value="" onChange={() => {}} />)
    fireEvent.click(trigger())
    await screen.findByTestId("unified-model-picker")
    expect(document.querySelector("[data-model-name-field-default]")).toBeNull()
  })
})
