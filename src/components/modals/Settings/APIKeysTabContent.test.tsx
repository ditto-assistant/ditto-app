/// <reference lib="dom" />
import { flush } from "solid-js"
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatGPTDeviceLogin, ChatGPTSession } from "@/api/chatgpt"
import type { KeyStorageProvider, KeyStorageStatus } from "@/api/keyStorage"
import APIKeysTabContent from "./APIKeysTabContent"

const mocks = vi.hoisted(() => ({
  upsertMutateAsync: vi.fn(),
  updateMutateAsync: vi.fn(),
  deleteMutateAsync: vi.fn(),
  startChatGPTMutate: vi.fn(),
  pollChatGPTMutate: vi.fn(),
  logoutChatGPTMutate: vi.fn(),
  showConfirmationDialog: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  providers: [] as KeyStorageProvider[],
  keys: [] as KeyStorageStatus[],
  chatGPTSession: { status: "unauthenticated" } as ChatGPTSession,
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    info: mocks.toastInfo,
  },
}))

vi.mock("@/hooks/useChatGPT", () => ({
  useChatGPTSession: () => ({
    get data() {
      return mocks.chatGPTSession
    },
    isLoading: false,
    isPending: false,
    isSuccess: true,
    isError: false,
  }),
  useStartChatGPTLogin: () => ({
    isPending: false,
    isSuccess: true,
    mutate: mocks.startChatGPTMutate,
  }),
  usePollChatGPTStatus: () => ({
    isPending: false,
    isSuccess: true,
    mutate: mocks.pollChatGPTMutate,
  }),
  useLogoutChatGPT: () => ({
    isPending: false,
    isSuccess: true,
    mutate: mocks.logoutChatGPTMutate,
  }),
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
    mocks.chatGPTSession = { status: "unauthenticated" }
    mocks.upsertMutateAsync.mockResolvedValue({ keys: [] })
  })

  it("keeps Save beside the API key entry and saves the provider draft", async () => {
    render(() => <APIKeysTabContent />)

    const keyGroup = await screen.findByRole("group", { name: "API Key" })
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
    const keyGroup = screen.getByRole("group", { name: "API Key" })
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

  it("does not return to a job when the saved key remains disabled", async () => {
    const onProviderReady = vi.fn()
    mocks.upsertMutateAsync.mockResolvedValue({
      keys: [{ provider: "openai", configured: true, enabled: false }],
    })
    render(() => <APIKeysTabContent onProviderReady={onProviderReady} />)
    const keyGroup = await screen.findByRole("group", { name: "API Key" })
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

    const group = await screen.findByRole("region", { name: "API Keys" })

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

  it("stops ChatGPT device polling after 3 consecutive errors", async () => {
    vi.useFakeTimers()
    try {
      const openSpy = vi.spyOn(window, "open").mockReturnValue(null)
      const login: ChatGPTDeviceLogin = {
        status: "pending",
        userCode: "ABCD-1234",
        verificationUrl: "https://auth.openai.com/codex/device",
        interval: 2,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      }
      mocks.startChatGPTMutate.mockResolvedValue(login)
      mocks.pollChatGPTMutate.mockRejectedValue(new Error("network down"))

      render(() => <APIKeysTabContent focusProvider="chatgpt" />)
      flush()
      const connect = screen.getByRole("button", { name: "Connect" })
      await fireEvent.click(connect)
      await Promise.resolve()
      flush()

      expect(mocks.startChatGPTMutate).toHaveBeenCalledTimes(1)
      expect(openSpy).toHaveBeenCalledWith(
        "https://auth.openai.com/codex/device",
        "_blank",
        "noopener,noreferrer"
      )

      // Advance past 5 poll intervals; polling must stop at 3 consecutive errors.
      for (let i = 0; i < 5; i += 1) {
        await vi.advanceTimersByTimeAsync(2000)
        flush()
      }

      expect(mocks.pollChatGPTMutate).toHaveBeenCalledTimes(3)
      openSpy.mockRestore()
    } finally {
      vi.useRealTimers()
    }
  })

  it("resumes ChatGPT polling from an existing pending session device", async () => {
    vi.useFakeTimers()
    try {
      mocks.chatGPTSession = {
        status: "pending",
        device: {
          status: "pending",
          userCode: "WXYZ-9999",
          verificationUrl: "https://auth.openai.com/codex/device",
          interval: 2,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
      }
      mocks.pollChatGPTMutate.mockResolvedValue({
        status: "authenticated",
        user: {
          accountId: "acct_1",
          email: "alice@example.com",
          plan: "plus",
        },
      })

      render(() => <APIKeysTabContent focusProvider="chatgpt" />)
      flush()
      expect(screen.getByText("WXYZ-9999")).toBeInTheDocument()

      await vi.advanceTimersByTimeAsync(2000)
      flush()

      expect(mocks.pollChatGPTMutate).toHaveBeenCalledTimes(1)
      expect(mocks.toastSuccess).toHaveBeenCalledWith("ChatGPT connected")
      expect(screen.getAllByText(/alice@example\.com/).length).toBeGreaterThan(
        0
      )
    } finally {
      vi.useRealTimers()
    }
  })
})
