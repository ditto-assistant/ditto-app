/// <reference lib="dom" />
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import APIKeysTabContent from "./APIKeysTabContent"

const mocks = vi.hoisted(() => ({
  upsertMutateAsync: vi.fn(),
  updateMutateAsync: vi.fn(),
  deleteMutateAsync: vi.fn(),
  showConfirmationDialog: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock("sonner-solid", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
  },
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
  }),
}))

vi.mock("@/hooks/useKeyStorage", () => ({
  useKeyStorageProviders: () => ({
    data: {
      providers: [
        {
          id: "openai",
          displayName: "OpenAI",
          category: "llm",
          docsUrl: "https://platform.openai.com/api-keys",
        },
      ],
    },
    isLoading: false,
    isPending: false,
    isError: false,
  }),
  useUserKeyStorage: () => ({
    data: { keys: [] },
    isLoading: false,
    isPending: false,
    isError: false,
  }),
  useUpsertUserKeys: () => ({
    isPending: false,
    mutateAsync: mocks.upsertMutateAsync,
  }),
  useUpdateUserKeys: () => ({
    isPending: false,
    mutateAsync: mocks.updateMutateAsync,
  }),
  useDeleteUserKeys: () => ({
    isPending: false,
    mutateAsync: mocks.deleteMutateAsync,
  }),
}))

describe("APIKeysTabContent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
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

    fireEvent.input(input, { target: { value: "sk-test-key" } })
    fireEvent.click(save)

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
})
