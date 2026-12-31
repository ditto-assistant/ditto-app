/// <reference lib="dom" />
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { KeyStorageProvider, KeyStorageStatus } from "@/api/keyStorage"
import APIKeysTabContent from "./APIKeysTabContent"

const mocks = vi.hoisted(() => ({
  upsertMutateAsync: vi.fn(),
  updateMutateAsync: vi.fn(),
  deleteMutateAsync: vi.fn(),
  showConfirmationDialog: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  providers: [] as KeyStorageProvider[],
  keys: [] as KeyStorageStatus[],
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
  },
}))

// The provider/key retention effects scope their stores by uid (#2628).
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "test-user" }) }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
  }),
}))

vi.mock("@/hooks/useCompanies", () => ({
  useCompanies: () => ({
    data: { companies: [] },
    isLoading: false,
    isPending: false,
    isSuccess: true,
    isError: false,
  }),
}))

vi.mock("@/hooks/useOrgInference", () => ({
  useUserKeyShares: () => ({
    data: { shares: [] },
    isLoading: false,
    isPending: false,
    isSuccess: true,
    isError: false,
  }),
  useShareUserKey: () => ({
    isPending: false,
    isSuccess: true,
    mutate: vi.fn(),
  }),
  useUnshareUserKey: () => ({
    isPending: false,
    isSuccess: true,
    mutate: vi.fn(),
  }),
}))

vi.mock("@/hooks/useKeyStorage", () => ({
  useKeyStorageProviders: () => ({
    data: {
      providers: mocks.providers,
    },
    isLoading: false,
    isPending: false,
    isSuccess: true,
    isError: false,
  }),
  useUserKeyStorage: () => ({
    data: { keys: mocks.keys },
    isLoading: false,
    isPending: false,
    isSuccess: true,
    isError: false,
  }),
  useUpsertUserKeys: () => ({
    isPending: false,
    isSuccess: true,
    mutate: mocks.upsertMutateAsync,
  }),
  useUpdateUserKeys: () => ({
    isPending: false,
    isSuccess: true,
    mutate: mocks.updateMutateAsync,
  }),
  useDeleteUserKeys: () => ({
    isPending: false,
    isSuccess: true,
    mutate: mocks.deleteMutateAsync,
  }),
}))

describe("APIKeysTabContent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.providers = [
      {
        id: "openai",
        displayName: "OpenAI",
        category: "llm",
        docsUrl: "https://platform.openai.com/api-keys",
        params: [],
        acceptsBaseUrl: false,
        keyPrefixHints: [],
      },
      {
        id: "google",
        displayName: "Gemini",
        category: "llm",
        docsUrl: "https://aistudio.google.com/apikey",
        params: [],
        acceptsBaseUrl: false,
        keyPrefixHints: [],
      },
    ]
    mocks.keys = []
    mocks.upsertMutateAsync.mockResolvedValue({ keys: [] })
  })

  it("keeps Save beside the API key entry and saves the provider draft", async () => {
    render(() => <APIKeysTabContent />)

    const keyGroup = await screen.findByRole("group", { name: "API key" })
    const input = within(keyGroup).getByPlaceholderText("Paste API key")
    const save = within(keyGroup).getByRole("button", { name: "Save" })

    // V2 treats buttons whose only direct element child is an SVG as
    // icon-only and clears their background. Keep the status icon wrapped so
    // this labeled primary action remains visible.
    expect(save.querySelector(":scope > svg")).toBeNull()

    await fireEvent.input(input, { target: { value: "sk-test-key" } })
    await fireEvent.click(save)

    await waitFor(() =>
      expect(mocks.upsertMutateAsync).toHaveBeenCalledWith([
        {
          provider: "openai",
          key: "sk-test-key",
          enabled: true,
        },
      ])
    )
  })

  it("focuses a requested harness provider and returns only after an enabled key is saved", async () => {
    const onProviderReady = vi.fn()
    mocks.upsertMutateAsync.mockResolvedValue({
      keys: [{ provider: "google", configured: true, enabled: true }],
    })
    render(() => (
      <APIKeysTabContent
        embedded
        focusProvider="google"
        onProviderReady={onProviderReady}
      />
    ))

    expect(
      await screen.findByRole("heading", { name: "Gemini" })
    ).toBeInTheDocument()
    expect(screen.getByRole("region", { name: "Gemini" })).toBeInTheDocument()
    const keyGroup = screen.getByRole("group", { name: "API key" })
    await fireEvent.input(
      within(keyGroup).getByPlaceholderText("Paste API key"),
      {
        target: { value: "example-key" },
      }
    )
    await fireEvent.click(
      within(keyGroup).getByRole("button", { name: "Save" })
    )
    await waitFor(() => expect(onProviderReady).toHaveBeenCalledWith("google"))
  })

  it.each([
    [
      "brave-search",
      "Brave Search",
      /uses several providers.*your account first/,
    ],
    ["desearch", "Desearch", /your account first/],
    ["parallel", "Parallel", /Chat doesn't use your own Parallel key/],
  ])("says how an own %s key is used", async (id, displayName, help) => {
    mocks.providers = [
      {
        id,
        displayName,
        category: "search",
        docsUrl: "https://example.com/keys",
        params: [],
        acceptsBaseUrl: false,
        keyPrefixHints: [],
      },
    ]
    render(() => <APIKeysTabContent embedded focusProvider={id} />)

    expect(
      await screen.findByRole("heading", { name: displayName })
    ).toBeInTheDocument()
    expect(screen.getByText(help)).toBeInTheDocument()
  })

  it("does not return to a job when the saved key remains disabled", async () => {
    const onProviderReady = vi.fn()
    mocks.upsertMutateAsync.mockResolvedValue({
      keys: [{ provider: "openai", configured: true, enabled: false }],
    })
    render(() => <APIKeysTabContent onProviderReady={onProviderReady} />)
    const keyGroup = await screen.findByRole("group", { name: "API key" })
    await fireEvent.input(
      within(keyGroup).getByPlaceholderText("Paste API key"),
      {
        target: { value: "sk-test-key" },
      }
    )
    await fireEvent.click(
      within(keyGroup).getByRole("button", { name: "Save" })
    )
    await waitFor(() => expect(mocks.upsertMutateAsync).toHaveBeenCalled())
    expect(onProviderReady).not.toHaveBeenCalled()
  })

  it("returns to the pending job when an existing provider key is enabled", async () => {
    const onProviderReady = vi.fn()
    mocks.keys = [
      {
        id: "",
        label: "",
        modelAllow: [],
        modelDeny: [],
        provider: "openai",
        configured: true,
        enabled: false,
      },
    ]
    mocks.updateMutateAsync.mockResolvedValue({
      keys: [{ provider: "openai", configured: true, enabled: true }],
    })
    render(() => <APIKeysTabContent onProviderReady={onProviderReady} />)
    await fireEvent.click(
      await screen.findByRole("checkbox", { name: "Enabled" })
    )
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(onProviderReady).toHaveBeenCalledWith("openai"))
  })

  it("uses a flat Settings group when embedded in Usage", async () => {
    const { container } = render(() => <APIKeysTabContent embedded />)

    const group = await screen.findByRole("region", { name: "API keys" })

    expect(group).toHaveClass("settings-group")
    expect(group).not.toHaveClass("rounded-lg", "shadow-sm")
    expect(group.querySelector(".settings-group-body")).toHaveClass("min-h-0")
    expect(container.querySelector('[data-slot="card"]')).toBeNull()
    expect(screen.getByPlaceholderText("Paste API key")).toBeInTheDocument()
  })

  it("retains the selected provider and unsaved key when its category is clicked again", async () => {
    render(() => <APIKeysTabContent embedded />)
    const providers = await screen.findByRole("region", {
      name: "Available providers",
    })
    await fireEvent.click(
      within(providers).getByRole("button", { name: /Gemini/ })
    )
    const input = screen.getByPlaceholderText("Paste API key")
    await fireEvent.input(input, { target: { value: "unsaved-dummy-key" } })
    await fireEvent.click(screen.getByRole("button", { name: "Models" }))

    expect(screen.getByRole("heading", { name: "Gemini" })).toBeInTheDocument()
    expect(input).toHaveValue("unsaved-dummy-key")
    expect(mocks.upsertMutateAsync).not.toHaveBeenCalled()
    expect(mocks.updateMutateAsync).not.toHaveBeenCalled()
    expect(mocks.deleteMutateAsync).not.toHaveBeenCalled()
  })

  it("requires a replacement key for connection changes and retains the saved parameters", async () => {
    mocks.providers[0].params = [
      { name: "account", label: "Account ID", placeholder: "", required: true },
    ]
    mocks.providers[0].acceptsBaseUrl = true
    mocks.keys = [
      {
        id: "",
        label: "",
        modelAllow: [],
        modelDeny: [],
        provider: "openai",
        configured: true,
        enabled: true,
        keyHint: "sk…test",
        templateParams: { account: "old-account" },
        baseUrlOverride: "https://old.example/v1",
      },
    ]
    const saved = {
      ...mocks.keys[0],
      templateParams: { account: "new-account" },
      baseUrlOverride: "https://new.example/v1",
    }
    mocks.upsertMutateAsync.mockResolvedValue({ keys: [saved] })
    render(() => <APIKeysTabContent />)

    const account = await screen.findByLabelText("Account ID")
    const baseURL = screen.getByLabelText("Base URL")
    const save = screen.getByRole("button", { name: "Save" })
    await fireEvent.input(account, { target: { value: "new-account" } })
    await fireEvent.input(baseURL, {
      target: { value: "https://new.example/v1/" },
    })
    expect(save).toBeDisabled()
    expect(
      screen.getByText("Paste a replacement key to save connection changes.")
    ).toBeInTheDocument()
    expect(mocks.updateMutateAsync).not.toHaveBeenCalled()

    await fireEvent.input(
      screen.getByPlaceholderText("Paste a replacement key"),
      {
        target: { value: "sk-replacement" },
      }
    )
    await fireEvent.click(save)
    await waitFor(() =>
      expect(mocks.upsertMutateAsync).toHaveBeenCalledWith([
        {
          provider: "openai",
          key: "sk-replacement",
          enabled: true,
          templateParams: { account: "new-account" },
          baseUrlOverride: "https://new.example/v1",
        },
      ])
    )
    await waitFor(() =>
      expect(
        screen.queryByText(
          "Paste a replacement key to save connection changes."
        )
      ).not.toBeInTheDocument()
    )
    expect(account).toHaveValue("new-account")
    expect(baseURL).toHaveValue("https://new.example/v1/")
    expect(mocks.updateMutateAsync).not.toHaveBeenCalled()
  })

  it.each(["template", "override"])(
    "rejects unsafe %s URLs inline before any save",
    async (mode) => {
      mocks.providers[0].id = "custom_openai"
      mocks.providers[0].acceptsBaseUrl = mode === "override"
      mocks.providers[0].params =
        mode === "template"
          ? [
              {
                name: "base_url",
                label: "Base URL",
                placeholder: "",
                required: true,
              },
            ]
          : []
      render(() => <APIKeysTabContent />)
      const url = await screen.findByLabelText("Base URL")
      await fireEvent.input(screen.getByPlaceholderText("Paste API key"), {
        target: { value: "synthetic-key" },
      })
      const save = screen.getByRole("button", { name: "Save" })
      for (const value of [
        "localhost:3400",
        "http://localhost:3400",
        "http://127.0.0.1/v1",
        "https://10.0.0.1/v1",
        "http://169.254.169.254",
        "http://[::1]/v1",
      ]) {
        await fireEvent.input(url, { target: { value } })
        expect(url).toHaveAttribute("aria-invalid", "true")
        expect(save).toBeDisabled()
        expect(screen.getByRole("alert")).toBeInTheDocument()
        await fireEvent.click(save)
        expect(mocks.upsertMutateAsync).not.toHaveBeenCalled()
        expect(mocks.updateMutateAsync).not.toHaveBeenCalled()
      }
      await fireEvent.input(url, {
        target: { value: "https://api.example.com/v1" },
      })
      expect(url).not.toHaveAttribute("aria-invalid", "true")
      expect(save).toBeEnabled()
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
      await fireEvent.click(save)
      await waitFor(() =>
        expect(mocks.upsertMutateAsync).toHaveBeenCalledWith([
          expect.objectContaining(
            mode === "template"
              ? { templateParams: { base_url: "https://api.example.com/v1" } }
              : { baseUrlOverride: "https://api.example.com/v1" }
          ),
        ])
      )
    }
  )

  it("does not report success when clearing a stored URL is unsupported", async () => {
    mocks.providers[0].acceptsBaseUrl = true
    mocks.keys = [
      {
        id: "",
        label: "",
        modelAllow: [],
        modelDeny: [],
        provider: "openai",
        configured: true,
        enabled: true,
        baseUrlOverride: "https://old.example/v1",
      },
    ]
    render(() => <APIKeysTabContent />)
    await fireEvent.input(await screen.findByLabelText("Base URL"), {
      target: { value: "" },
    })
    await fireEvent.input(
      screen.getByPlaceholderText("Paste a replacement key"),
      {
        target: { value: "sk-replacement" },
      }
    )
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
    expect(
      screen.getByText(
        "Enter a base URL, or remove this key before connecting without a custom URL."
      )
    ).toBeInTheDocument()
    expect(mocks.upsertMutateAsync).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })

  it("offers the optional QwenCloud Singapore preset, prefills the base URL, and leaves existing providers unchanged", async () => {
    mocks.providers.push({
      id: "qwencloud",
      displayName: "QwenCloud",
      category: "llm",
      docsUrl: "https://home.qwencloud.com/api-keys",
      params: [],
      acceptsBaseUrl: true,
      keyPrefixHints: ["sk-ws-", "sk-"],
    })
    mocks.upsertMutateAsync.mockResolvedValue({
      keys: [
        {
          id: "qc-1",
          label: "",
          modelAllow: [],
          modelDeny: [],
          provider: "qwencloud",
          configured: true,
          enabled: true,
          baseUrlOverride:
            "https://ap-southeast-1.maas.qwencloudapi.com/compatible-mode/v1",
        },
      ],
    })

    render(() => <APIKeysTabContent />)

    // Existing default provider (OpenAI) remains selected first with no preset UI.
    expect(
      await screen.findByRole("heading", { name: "OpenAI" })
    ).toBeInTheDocument()
    expect(
      screen.queryByTestId("provider-region-presets")
    ).not.toBeInTheDocument()

    // Select QwenCloud from the provider list.
    const providerList = screen.getByRole("region", {
      name: "Available providers",
    })
    await fireEvent.click(
      within(providerList).getByRole("button", { name: /QwenCloud/ })
    )

    expect(
      await screen.findByRole("heading", { name: "QwenCloud" })
    ).toBeInTheDocument()
    const presetPanel = screen.getByTestId("provider-region-presets")
    expect(
      within(presetPanel).getByText(/Singapore-issued QwenCloud API key/i)
    ).toBeInTheDocument()
    expect(within(presetPanel).getByText("qwen4-max")).toBeInTheDocument()
    expect(within(presetPanel).getByText("qwen3.7-plus")).toBeInTheDocument()
    expect(within(presetPanel).getByText("qwen3.8-flash")).toBeInTheDocument()
    expect(
      within(presetPanel).getByRole("link", { name: "Get API key" })
    ).toHaveAttribute("href", "https://home.qwencloud.com/api-keys")
    expect(
      within(presetPanel).getByRole("link", { name: "Docs" })
    ).toHaveAttribute(
      "href",
      "https://docs.qwencloud.com/developer-guides/getting-started/introduction"
    )
    expect(
      within(presetPanel).getByRole("link", { name: "Model catalog" })
    ).toHaveAttribute("href", "https://www.qwencloud.com/models")
    expect(
      within(presetPanel).getByRole("link", { name: "International" })
    ).toHaveAttribute("href", "https://www.qwencloud.com/")
    expect(
      within(presetPanel).getByRole("link", { name: "China" })
    ).toHaveAttribute("href", "https://www.qianwenai.com/")

    const baseURL = screen.getByLabelText("Base URL")
    expect(baseURL).toHaveValue("")

    const presetButton = within(presetPanel).getByRole("button", {
      name: "Use Singapore preset",
    })
    expect(presetButton).toHaveAttribute("aria-pressed", "false")

    await fireEvent.click(presetButton)
    expect(baseURL).toHaveValue(
      "https://ap-southeast-1.maas.qwencloudapi.com/compatible-mode/v1"
    )
    expect(
      within(presetPanel).getByRole("button", {
        name: "Singapore preset applied",
      })
    ).toHaveAttribute("aria-pressed", "true")

    await fireEvent.input(screen.getByPlaceholderText("Paste API key"), {
      target: { value: "sk-ws-singapore-test" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() =>
      expect(mocks.upsertMutateAsync).toHaveBeenCalledWith([
        {
          provider: "qwencloud",
          key: "sk-ws-singapore-test",
          enabled: true,
          baseUrlOverride:
            "https://ap-southeast-1.maas.qwencloudapi.com/compatible-mode/v1",
        },
      ])
    )
  })
})
