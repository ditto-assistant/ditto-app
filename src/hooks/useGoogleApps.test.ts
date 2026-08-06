import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  uid: "user-1",
  updateGoogleSettings: vi.fn(),
  queryClient: {
    setQueryData: vi.fn(),
  },
}))

vi.mock("@tanstack/solid-query", () => ({
  createMutation: (factory: () => unknown) => factory(),
  useQueryClient: () => mocks.queryClient,
}))

vi.mock("sonner-solid", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid }) }),
}))

vi.mock("@/api/apps", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/apps")>()
  return {
    ...actual,
    updateGoogleSettings: mocks.updateGoogleSettings,
  }
})

import { useUpdateGoogleSettings } from "./useGoogleApps"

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
  mocks.queryClient.setQueryData.mockReset()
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
