/// <reference lib="dom" />
import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"

// DITTO-2731: "I have a Chutes key" puts this card in chat. The key goes from
// its masked field to PUT /api/v5/key-storage and nowhere else.
const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  pending: false,
  keys: [] as Array<{
    provider: string
    label: string
    configured: boolean
    enabled: boolean
  }>,
  report: vi.fn(),
  notifyError: vi.fn(),
}))

vi.mock("@/hooks/useKeyStorage", () => ({
  useUpsertUserKeys: () => ({
    mutate: mocks.mutate,
    get isPending() {
      return mocks.pending
    },
  }),
  useUserKeyStorage: () => ({
    get data() {
      return { keys: mocks.keys }
    },
    isSuccess: true,
    isRefetchError: false,
  }),
}))
vi.mock("./cardOutcome", () => ({ useCardOutcome: () => mocks.report }))
vi.mock("@/lib/errors/notifyError", () => ({ notifyError: mocks.notifyError }))

import { ProviderKeyCard } from "./ProviderKeyCard"
import {
  ProviderKeyCardSchema,
  type ProviderKeyCardValue,
} from "./providerKeyCardProtocol"

const card = (id = "chutes", name = "Chutes"): ProviderKeyCardValue =>
  ProviderKeyCardSchema.parse({
    kind: "provider_key_card",
    provider: { id, name, keyUrl: "https://chutes.ai/app/api" },
    binding: "bind-1",
  })

// The card itself is labelled "Chutes API key"; the field is exactly "API key".
const keyField = () => screen.getByLabelText("API key") as HTMLInputElement
const saveButton = () =>
  screen.getByRole("button", { name: /save/i }) as HTMLButtonElement

describe("ProviderKeyCard", () => {
  beforeEach(() => {
    mocks.mutate.mockReset()
    mocks.report.mockReset()
    mocks.notifyError.mockReset()
    mocks.pending = false
    mocks.keys = []
  })

  it("asks for the key in a masked field and links the provider's key page", () => {
    render(() => <ProviderKeyCard card={card()} />)
    expect(screen.getByText("Add your Chutes API key")).toBeTruthy()
    const field = keyField()
    expect(field.type).toBe("password")
    expect(field.getAttribute("autocomplete")).toBe("off")
    expect(saveButton().disabled).toBe(true)
    const link = screen.getByRole("link", { name: /get a chutes key/i })
    expect(link.getAttribute("href")).toBe("https://chutes.ai/app/api")
    expect(link.getAttribute("target")).toBe("_blank")
    expect(link.getAttribute("rel")).toContain("noopener")
  })

  it("saves through the key store, clears the field and tells the agent without the key", async () => {
    mocks.mutate.mockResolvedValue({ keys: [] })
    render(() => <ProviderKeyCard card={card()} />)
    fireEvent.input(keyField(), { target: { value: "  cpk_test_not_real  " } })
    flush()
    fireEvent.click(saveButton())
    await waitFor(() => {
      flush()
      expect(screen.getByText("Chutes key saved")).toBeTruthy()
    })
    expect(mocks.mutate).toHaveBeenCalledWith([
      { provider: "chutes", key: "cpk_test_not_real", enabled: true },
    ])
    expect(mocks.report).toHaveBeenCalledTimes(1)
    expect(mocks.report).toHaveBeenCalledWith("saved", undefined, {
      provider: "chutes",
      binding: "bind-1",
    })
    expect(JSON.stringify(mocks.report.mock.calls)).not.toContain("cpk_")
    expect(screen.queryByLabelText("API key")).toBeNull()

    // Replacing reopens an empty field.
    fireEvent.click(screen.getByRole("button", { name: /replace key/i }))
    flush()
    expect(keyField().value).toBe("")
  })

  it("keeps the draft and reports nothing when the save fails", async () => {
    mocks.mutate.mockRejectedValue(new Error("upstream said no"))
    render(() => <ProviderKeyCard card={card()} />)
    fireEvent.input(keyField(), { target: { value: "cpk_test_not_real" } })
    flush()
    fireEvent.click(saveButton())
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1))
    expect(mocks.report).not.toHaveBeenCalled()
    expect(keyField().value).toBe("cpk_test_not_real")
  })

  it("refuses a malformed key before saving", () => {
    render(() => (
      <ProviderKeyCard card={card("google-ai", "Google AI Studio")} />
    ))
    fireEvent.input(keyField(), { target: { value: "short" } })
    flush()
    expect(screen.getByText(/valid google ai studio api key/i)).toBeTruthy()
    expect(saveButton().disabled).toBe(true)
    expect(keyField().getAttribute("aria-invalid")).toBe("true")
  })

  it("says a saved key will be replaced, without showing any of it", () => {
    mocks.keys = [
      { provider: "chutes", label: "", configured: true, enabled: true },
    ]
    render(() => <ProviderKeyCard card={card()} />)
    expect(keyField().placeholder).toBe("Paste a replacement key")
    expect(
      screen.getByText(
        /a chutes key is already saved; saving a new one replaces it/i
      )
    ).toBeTruthy()
  })
})
