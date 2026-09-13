/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  keyProviders: [
    { id: "openai", displayName: "OpenAI", category: "llm" },
    { id: "anthropic", displayName: "Anthropic", category: "llm" },
    { id: "brave", displayName: "Brave", category: "search" },
  ],
  keys: [
    { provider: "openai", configured: true, enabled: true, keyHint: "sk-…" },
  ],
  isPending: false,
  upsertMutateAsync: vi.fn(async (_keys: unknown) => ({ keys: [] })),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock("lucide-solid", async (importOriginal) => await importOriginal())

vi.mock("sonner-solid", () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args),
  },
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
    get isPending() {
      return mocks.isPending
    },
    mutateAsync: mocks.upsertMutateAsync,
  }),
}))

import { KeySelector, type KeySelectorValue } from "./KeySelector"

function Harness(props: {
  initial?: KeySelectorValue
  onChangeSpy?: (next: KeySelectorValue) => void
}) {
  const [value, setValue] = createSignal<KeySelectorValue>(
    props.initial ?? { keyMode: "custom", keyProviders: ["openai"] }
  )
  return (
    <KeySelector
      value={value()}
      onChange={(next) => {
        props.onChangeSpy?.(next)
        setValue(next)
      }}
    />
  )
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

async function openPopover(container: HTMLElement) {
  fireEvent.click(container.querySelector("[data-key-selector-trigger]")!)
  await screen.findByText("Your API keys")
  // Let Kobalte's focus scope finish its own auto-focus, as it has by the time
  // a person reaches for "Add key".
  await flush()
  return document.querySelector<HTMLElement>("[data-key-selector-popover]")!
}

function anthropicRow() {
  return document.querySelector<HTMLElement>(
    "[data-key-selector-provider='anthropic']"
  )!
}

async function startAdding(container: HTMLElement) {
  await openPopover(container)
  const row = anthropicRow()
  fireEvent.click(row.querySelector("[data-provider-key-add]")!)
  const input = row.querySelector<HTMLInputElement>(
    "[data-provider-key-input]"
  )!
  expect(input).not.toBeNull()
  return { row, input }
}

describe("KeySelector All keys toggle", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.isPending = false
  })
  afterEach(() => cleanup())

  it("emits exactly one policy change per tap", async () => {
    // The master toggle sits inside a <label>, so a click on it used to reach
    // the label's activation behavior and fire a second change with the old
    // value — one tap, two saves, and the switch snapped back.
    const onChange = vi.fn()
    const { container } = render(() => (
      <Harness
        initial={{ keyMode: "all", keyProviders: [] }}
        onChangeSpy={onChange}
      />
    ))
    await openPopover(container)
    const tapMaster = () => {
      document
        .querySelector<HTMLElement>("[data-key-selector-all] [id$='-control']")!
        .dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            composed: true,
          })
        )
    }

    tapMaster()
    await flush()
    expect(onChange).toHaveBeenCalledTimes(1)
    // ALL → the configured keys, individually selectable.
    expect(onChange).toHaveBeenLastCalledWith({
      keyMode: "custom",
      keyProviders: ["openai"],
    })

    // And back, still one change per tap and no value bouncing.
    tapMaster()
    await flush()
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(onChange).toHaveBeenLastCalledWith({
      keyMode: "all",
      keyProviders: [],
    })
  })
})

describe("KeySelector inline add-key", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.isPending = false
    mocks.upsertMutateAsync.mockImplementation(async () => ({ keys: [] }))
  })

  afterEach(() => {
    cleanup()
  })

  it("gives the whole row to a focused paste box", async () => {
    const { container } = render(() => <Harness />)
    await openPopover(container)
    const row = anthropicRow()
    const addButton = row.querySelector<HTMLElement>("[data-provider-key-add]")!
    expect(addButton).toHaveTextContent("Add key")

    fireEvent.click(addButton)
    await flush()

    expect(row.querySelector("[data-provider-key-add]")).toBeNull()
    const input = row.querySelector<HTMLInputElement>(
      "[data-provider-key-input]"
    )!
    // The whole row is the paste box: the provider name is in the
    // placeholder, so nothing competes with it for width.
    expect(input).toHaveAttribute("placeholder", "Paste Anthropic key")
    expect(row.textContent).not.toContain("No key yet")
    expect(row.textContent).not.toContain("Anthropic")
    expect(document.activeElement).toBe(input)
    expect(row).toHaveAttribute("data-key-selector-editing", "true")
    // Pasting a key means using it, so there is no "Use" question here.
    expect(row.querySelector("[data-provider-key-enable]")).toBeNull()
    expect(row.querySelector("[data-provider-key-confirm]")).toHaveAttribute(
      "aria-label",
      "Save key"
    )
    // Configured rows keep their toggle and never show the form.
    const openaiRow = document.querySelector(
      "[data-key-selector-provider='openai']"
    )!
    expect(openaiRow.querySelector("[data-provider-key-add]")).toBeNull()
    expect(openaiRow.querySelector("input[role='switch']")).not.toBeNull()
  })

  it("saves on Enter and enables the provider for this agent", async () => {
    const onChange = vi.fn()
    const { container } = render(() => <Harness onChangeSpy={onChange} />)
    const { row, input } = await startAdding(container)

    fireEvent.input(input, { target: { value: "  sk-ant-secret  " } })
    fireEvent.keyDown(input, { key: "Enter" })
    await flush()

    expect(mocks.upsertMutateAsync).toHaveBeenCalledWith([
      { provider: "anthropic", key: "sk-ant-secret", enabled: true },
    ])
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Anthropic key saved")
    expect(onChange).toHaveBeenLastCalledWith({
      keyMode: "custom",
      keyProviders: ["openai", "anthropic"],
    })
    // The row hands back to the button once the save lands.
    expect(row.querySelector("[data-provider-key-input]")).toBeNull()
    expect(row.querySelector("[data-provider-key-add]")).not.toBeNull()
  })

  it("turns the provider on when the confirm button saves the key", async () => {
    const onChange = vi.fn()
    const { container } = render(() => <Harness onChangeSpy={onChange} />)
    const { row, input } = await startAdding(container)

    fireEvent.input(input, { target: { value: "sk-ant-secret" } })
    fireEvent.click(row.querySelector("[data-provider-key-confirm]")!)
    await flush()

    expect(mocks.upsertMutateAsync).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenLastCalledWith({
      keyMode: "custom",
      keyProviders: ["openai", "anthropic"],
    })
    expect(row.querySelector("[data-provider-key-add]")).not.toBeNull()
  })

  it("leaves an ALL-keys policy alone after saving", async () => {
    const onChange = vi.fn()
    const { container } = render(() => (
      <Harness
        initial={{ keyMode: "all", keyProviders: [] }}
        onChangeSpy={onChange}
      />
    ))
    const { input } = await startAdding(container)
    fireEvent.input(input, { target: { value: "sk-ant-secret" } })
    fireEvent.keyDown(input, { key: "Enter" })
    await flush()
    expect(mocks.upsertMutateAsync).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
  })

  it("restores the Add key button on Escape without closing the popover", async () => {
    const { container } = render(() => <Harness />)
    const { row, input } = await startAdding(container)

    fireEvent.input(input, { target: { value: "half-typed" } })
    fireEvent.keyDown(input, { key: "Escape" })
    await flush()

    expect(row.querySelector("[data-provider-key-input]")).toBeNull()
    expect(row.querySelector("[data-provider-key-add]")).toHaveTextContent(
      "Add key"
    )
    expect(mocks.upsertMutateAsync).not.toHaveBeenCalled()
    expect(
      document.querySelector("[data-key-selector-popover]")
    ).toBeInTheDocument()
  })

  it("shows a validation error inline while keeping the input mounted", async () => {
    const { container } = render(() => <Harness />)
    const { row, input } = await startAdding(container)

    fireEvent.input(input, { target: { value: "sk ant has spaces" } })
    await flush()

    const alert = row.querySelector("[role='alert']")
    expect(alert).toHaveTextContent(
      "API keys cannot contain spaces or line breaks."
    )
    expect(input).toHaveAttribute("aria-invalid", "true")
    expect(row.querySelector("[data-provider-key-confirm]")).toBeDisabled()
    expect(row.querySelector("[data-provider-key-input]")).toBe(input)

    // Enter cannot submit an invalid draft.
    fireEvent.keyDown(input, { key: "Enter" })
    await flush()
    expect(mocks.upsertMutateAsync).not.toHaveBeenCalled()

    // Fixing the draft clears the error in place.
    fireEvent.input(input, { target: { value: "sk-ant-fixed" } })
    await flush()
    expect(row.querySelector("[role='alert']")).toBeNull()
    expect(row.querySelector("[data-provider-key-input]")).toBe(input)
  })

  it("keeps the input open and reports a failed save inline", async () => {
    mocks.upsertMutateAsync.mockRejectedValueOnce(new Error("Key rejected"))
    const { container } = render(() => <Harness />)
    const { row, input } = await startAdding(container)

    fireEvent.input(input, { target: { value: "sk-ant-secret" } })
    fireEvent.keyDown(input, { key: "Enter" })
    await flush()

    expect(row.querySelector("[role='alert']")).toHaveTextContent(
      "Key rejected"
    )
    expect(mocks.toastError).toHaveBeenCalledWith("Key rejected")
    expect(row.querySelector("[data-provider-key-input]")).toBe(input)
  })

  it("disables the input and confirm while the mutation is pending", async () => {
    mocks.isPending = true
    const { container } = render(() => <Harness />)
    const { row, input } = await startAdding(container)
    fireEvent.input(input, { target: { value: "sk-ant-secret" } })
    expect(input).toBeDisabled()
    expect(row.querySelector("[data-provider-key-confirm]")).toBeDisabled()
  })
})
