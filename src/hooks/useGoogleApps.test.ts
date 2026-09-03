import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  uid: "user-1",
  updateGoogleSettings: vi.fn(),
  disconnectGoogleAccount: vi.fn(),
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  },
  queryClient: {
    setQueryData: vi.fn(),
    invalidateQueries: vi.fn(),
  },
}))

vi.mock("@tanstack/solid-query", () => ({
  createMutation: (factory: () => unknown) => factory(),
  useQueryClient: () => mocks.queryClient,
}))

vi.mock("sonner-solid", () => ({
  toast: mocks.toast,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid }) }),
}))

vi.mock("@/api/apps", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/apps")>()
  return {
    ...actual,
    updateGoogleSettings: mocks.updateGoogleSettings,
    disconnectGoogleAccount: mocks.disconnectGoogleAccount,
  }
})

import {
  useDisconnectAllGoogleAccounts,
  useUpdateGoogleSettings,
} from "./useGoogleApps"

type GoogleSettingsUpdate = Parameters<typeof mocks.updateGoogleSettings>[1]

type GoogleStatus = Awaited<ReturnType<typeof mocks.updateGoogleSettings>>

interface CapturedMutation {
  mutationFn: (settings: GoogleSettingsUpdate) => Promise<{
    status: GoogleStatus
    uid: string
  }>
  onSuccess: (result: { status: GoogleStatus; uid: string }) => void
}

beforeEach(() => {
  mocks.uid = "user-1"
  mocks.updateGoogleSettings.mockReset()
  mocks.disconnectGoogleAccount.mockReset()
  mocks.queryClient.setQueryData.mockReset()
  mocks.queryClient.invalidateQueries.mockReset()
  mocks.toast.success.mockReset()
  mocks.toast.error.mockReset()
  mocks.toast.warning.mockReset()
})

describe("useUpdateGoogleSettings", () => {
  it("caches the validated PATCH result for the user who made the request", async () => {
    const status = {
      isConnected: true,
      gmailEnabled: true,
      calendarEnabled: false,
      docsEnabled: false,
      sheetsEnabled: false,
      driveEnabled: false,
      gcpProjectId: null,
      accounts: [],
    }
    const settings = { gmailEnabled: true }
    mocks.updateGoogleSettings.mockResolvedValue(status)
    const mutation = useUpdateGoogleSettings() as unknown as CapturedMutation

    const result = await mutation.mutationFn(settings)
    mocks.uid = "user-2"
    mutation.onSuccess(result)

    expect(mocks.updateGoogleSettings).toHaveBeenCalledWith("user-1", settings)
    expect(mocks.queryClient.setQueryData).toHaveBeenCalledWith(
      ["google-status", "user-1"],
      status
    )
  })
})

describe("useDisconnectAllGoogleAccounts", () => {
  it("disconnects every account and reports partial failures", async () => {
    mocks.disconnectGoogleAccount
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("revoke failed"))
    const mutation = useDisconnectAllGoogleAccounts() as unknown as {
      mutationFn: (accountIds: string[]) => Promise<{
        uid: string
        total: number
        disconnected: number
      }>
      onSuccess: (result: {
        uid: string
        total: number
        disconnected: number
      }) => void
    }

    const result = await mutation.mutationFn(["google-1", "google-2"])
    mutation.onSuccess(result)

    expect(mocks.disconnectGoogleAccount).toHaveBeenNthCalledWith(
      1,
      "user-1",
      "google-1"
    )
    expect(mocks.disconnectGoogleAccount).toHaveBeenNthCalledWith(
      2,
      "user-1",
      "google-2"
    )
    expect(result).toEqual({
      uid: "user-1",
      total: 2,
      disconnected: 1,
    })
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["google-status", "user-1"],
    })
    expect(mocks.toast.warning).toHaveBeenCalledOnce()
  })
})
