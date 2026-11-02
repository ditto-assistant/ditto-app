import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { KeyStorageStatus } from "@/api/keyStorage"
import type { ProviderCatalogID } from "@/lib/provider-catalogs"
import { ModelBillingSource } from "./ModelBillingSource"

const mocks = vi.hoisted(() => ({
  readKeys: () => ({
    keys: [] as KeyStorageStatus[],
    pending: false,
    error: false,
  }),
  readUser: () => ({ balance: 60_000_000_000, pending: false, error: false }),
  mutate: vi.fn(),
  requestSettings: vi.fn(),
  refetchKeys: vi.fn(),
  refetchUser: vi.fn(),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: mocks.requestSettings,
}))
vi.mock("@/hooks/useKeyStorage", () => ({
  useUserKeyStorage: () => ({
    get data() {
      if (mocks.readKeys().pending) throw new Error("Read pending keys")
      return { keys: mocks.readKeys().keys }
    },
    get isPending() {
      return mocks.readKeys().pending
    },
    get isError() {
      return mocks.readKeys().error
    },
    refetch: mocks.refetchKeys,
  }),
  useUpdateUserKeys: () => ({ mutate: mocks.mutate }),
}))
vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    get data() {
      if (mocks.readUser().pending) throw new Error("Read pending profile")
      return { balance: mocks.readUser().balance }
    },
    get isPending() {
      return mocks.readUser().pending
    },
    get isError() {
      return mocks.readUser().error
    },
    refetch: mocks.refetchUser,
  }),
}))

function setup(
  initialKeys: KeyStorageStatus[] = [],
  provider: ProviderCatalogID = "openrouter"
) {
  const [keyState, setKeyState] = createSignal({
    keys: initialKeys,
    pending: false,
    error: false,
  })
  const [userState, setUserState] = createSignal({
    balance: 60_000_000_000,
    pending: false,
    error: false,
  })
  const [selectedProvider, setProvider] = createSignal(provider)
  mocks.readKeys = keyState
  mocks.readUser = userState
  return {
    setKeyState,
    setUserState,
    setProvider,
    mount: () =>
      render(() => <ModelBillingSource provider={selectedProvider()} />),
  }
}
const key = (provider: string, enabled: boolean): KeyStorageStatus => ({
  id: "",
  label: "",
  modelAllow: [],
  modelDeny: [],
  provider,
  enabled,
  configured: true,
})
const dittoButton = () => screen.getByRole("button", { name: /Ditto balance/ })
const keyButton = () => screen.getByRole("button", { name: /Your key/ })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.mutate.mockResolvedValue({ keys: [] })
  mocks.refetchKeys.mockResolvedValue({ isError: false })
  mocks.refetchUser.mockResolvedValue({ isError: false })
})

describe("ModelBillingSource", () => {
  it("shows balance routing without a saved key and never writes on mount", () => {
    setup().mount()
    expect(
      screen.getByRole("group", { name: "Payment for OpenRouter" })
    ).toBeInTheDocument()
    expect(dittoButton()).toHaveTextContent("$60.00")
    expect(dittoButton()).toHaveAttribute("aria-pressed", "true")
    expect(keyButton()).toBeEnabled()
    expect(keyButton()).toHaveTextContent("Add key in Usage")
    expect(keyButton()).not.toHaveAttribute("aria-pressed")
    fireEvent.click(dittoButton())
    flush()
    expect(mocks.mutate).not.toHaveBeenCalled()
  })

  it("opens provider key setup in Models and closes a containing picker without changing billing", () => {
    setup()
    const onConfigureKey = vi.fn()
    render(() => (
      <ModelBillingSource
        provider="openrouter"
        compact
        onConfigureKey={onConfigureKey}
      />
    ))
    flush()
    fireEvent.click(keyButton())
    flush()
    expect(onConfigureKey).toHaveBeenCalledOnce()
    // Provider keys live on Models now (DITTO-2127).
    expect(mocks.requestSettings).toHaveBeenCalledExactlyOnceWith("models")
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(mocks.refetchKeys).not.toHaveBeenCalled()
  })

  it("shows saved enabled keys and disabled keys without changing either", () => {
    const state = setup([key("openrouter", true), key("openai", false)])
    state.mount()
    expect(keyButton()).toHaveAttribute("aria-pressed", "true")
    state.setProvider("openai")
    flush()
    expect(dittoButton()).toHaveAttribute("aria-pressed", "true")
    expect(keyButton()).toBeEnabled()
    expect(mocks.mutate).not.toHaveBeenCalled()
  })

  it("disables only the selected provider key and waits for both refreshes", async () => {
    const state = setup([key("openrouter", true), key("openai", true)])
    let finishProfile!: (result: { isError: boolean }) => void
    mocks.refetchUser.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishProfile = resolve
        })
    )
    mocks.refetchKeys.mockImplementation(async () => {
      state.setKeyState({
        keys: [key("openrouter", false), key("openai", true)],
        pending: false,
        error: false,
      })
      flush()
      return { isError: false }
    })
    state.mount()
    fireEvent.click(dittoButton())
    flush()
    await waitFor(() => expect(mocks.refetchUser).toHaveBeenCalled())
    expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith([
      { provider: "openrouter", enabled: false },
    ])
    expect(dittoButton()).toBeDisabled()
    expect(keyButton()).toHaveAttribute("aria-pressed", "true")
    finishProfile({ isError: false })
    await waitFor(() =>
      expect(dittoButton()).toHaveAttribute("aria-pressed", "true")
    )
    expect(dittoButton()).toBeEnabled()
    state.setProvider("openai")
    flush()
    expect(keyButton()).toHaveAttribute("aria-pressed", "true")
  })

  it("enables only the selected provider's existing key", async () => {
    const state = setup(
      [key("openrouter", false), key("openai", false)],
      "openai"
    )
    mocks.refetchKeys.mockImplementation(async () => {
      state.setKeyState({
        keys: [key("openrouter", false), key("openai", true)],
        pending: false,
        error: false,
      })
      flush()
      return { isError: false }
    })
    state.mount()
    fireEvent.click(keyButton())
    flush()
    await waitFor(() =>
      expect(keyButton()).toHaveAttribute("aria-pressed", "true")
    )
    expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith([
      { provider: "openai", enabled: true },
    ])
  })

  it("uses the stored Claude key ID for the Anthropic catalog", async () => {
    setup([key("claude", true)], "anthropic").mount()
    fireEvent.click(dittoButton())
    flush()
    await waitFor(() =>
      expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith([
        { provider: "claude", enabled: false },
      ])
    )
  })

  it("does not confuse a custom catalog alias with the direct provider key", async () => {
    setup(
      [
        { ...key("custom-openai", true), catalogSlug: "openai" },
        key("openai", false),
      ],
      "openai"
    ).mount()
    expect(dittoButton()).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(keyButton())
    flush()
    await waitFor(() =>
      expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith([
        { provider: "openai", enabled: true },
      ])
    )
  })

  it.each(["keys", "profile"])(
    "does not claim a route while %s is pending",
    (query) => {
      const state = setup()
      if (query === "keys") {
        state.setKeyState({ keys: [], pending: true, error: false })
        flush()
      } else {
        state.setUserState({
          balance: 60_000_000_000,
          pending: true,
          error: false,
        })
        flush()
      }
      state.mount()
      expect(dittoButton()).toHaveAttribute("aria-pressed", "false")
      expect(keyButton()).not.toHaveAttribute("aria-pressed", "true")
      expect(dittoButton()).toBeDisabled()
      expect(screen.getByRole("status")).toHaveTextContent("Loading billing")
    }
  )

  it("offers retry after load failure without assuming Ditto routing", async () => {
    const state = setup()
    state.setKeyState({ keys: [], pending: false, error: true })
    flush()
    mocks.refetchKeys.mockImplementation(async () => {
      state.setKeyState({ keys: [], pending: false, error: false })
      flush()
      return { isError: false }
    })
    state.mount()
    expect(dittoButton()).toHaveAttribute("aria-pressed", "false")
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not load billing settings"
    )
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    flush()
    await waitFor(() =>
      expect(dittoButton()).toHaveAttribute("aria-pressed", "true")
    )
    expect(mocks.mutate).not.toHaveBeenCalled()
  })

  it("reports an unconfirmed change without falsely claiming it was saved", async () => {
    setup([key("openrouter", true)]).mount()
    mocks.mutate.mockRejectedValue(new Error("Request failed"))
    fireEvent.click(dittoButton())
    flush()
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Could not confirm billing change"
      )
    )
    expect(keyButton()).toHaveAttribute("aria-pressed", "false")
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled()
    expect(mocks.refetchKeys).not.toHaveBeenCalled()
  })

  it("does not assert an unconfirmed route if a successful save cannot refresh", async () => {
    setup([key("openrouter", true)]).mount()
    mocks.refetchKeys.mockResolvedValue({ isError: true })
    fireEvent.click(dittoButton())
    flush()
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Retry to confirm")
    )
    expect(dittoButton()).toHaveAttribute("aria-pressed", "false")
    expect(keyButton()).toHaveAttribute("aria-pressed", "false")
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled()
  })

  it("does not show the previous provider's failed mutation under a new provider", async () => {
    const state = setup([key("openrouter", true), key("openai", false)])
    let fail!: (error: Error) => void
    mocks.mutate.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject
        })
    )
    state.mount()
    fireEvent.click(dittoButton())
    flush()
    state.setProvider("openai")
    flush()
    fail(new Error("Failed"))
    await waitFor(() => expect(dittoButton()).toBeEnabled())
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(dittoButton()).toHaveAttribute("aria-pressed", "true")
  })
})
