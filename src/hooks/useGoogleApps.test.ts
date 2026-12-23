import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  uid: "user-1",
  updateGoogleSettings: vi.fn(),
  disconnectGoogleAccount: vi.fn(),
  fetchWithDittoHeaders: vi.fn(),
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
  useMutation: (factory: () => unknown) => factory(),
  useQueryClient: () => mocks.queryClient,
}))

vi.mock("@/lib/toast", () => ({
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

vi.mock("@/lib/fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/fetch")>()),
  fetchWithDittoHeaders: mocks.fetchWithDittoHeaders,
}))

import {
  getNotification,
  resetNotificationsForTest,
} from "@/components/notifications/notificationList"
import { resetErrorInboxForTest } from "@/lib/errors/errorInbox"
import { DittoBackendError } from "@/types/errors"
import {
  useDisconnectAllGoogleAccounts,
  useDisconnectGoogleAccount,
  useUpdateGoogleSettings,
} from "./useGoogleApps"

// DITTO-2816: the raw provider text a refused disconnect carries.
const RAW = "googleapis.com/oauth2 revoke 10.0.4.17 invalid_grant"

function expectNoRawText() {
  for (const fn of [mocks.toast.error, mocks.toast.warning]) {
    for (const call of fn.mock.calls) {
      expect(JSON.stringify(call)).not.toContain("invalid_grant")
    }
  }
}

function expectReferencedError(id: string, ref: string, title: RegExp) {
  const entry = getNotification(`err:${id}`)
  expect(entry?.error?.ref).toBe(ref)
  expect(entry?.title).toMatch(title)
  expect(`${entry?.title} ${entry?.body}`).not.toMatch(
    /invalid_grant|10\.0\.4\.17|HTTP \d/
  )
}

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
  mocks.fetchWithDittoHeaders.mockReset()
  resetNotificationsForTest()
  resetErrorInboxForTest()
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
      error: expect.any(Error),
    })
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["google-status", "user-1"],
    })
    expect(mocks.toast.warning).toHaveBeenCalledOnce()
  })
})

describe("disconnect failures (DITTO-2816)", () => {
  it("shows a refused Google disconnect with its reference, not the body", async () => {
    mocks.fetchWithDittoHeaders.mockResolvedValue(
      new Response(
        JSON.stringify({ status: 502, message: RAW, ref: "req-google-2816" }),
        { status: 502, headers: { "content-type": "application/json" } }
      )
    )
    const actual =
      await vi.importActual<typeof import("@/api/apps")>("@/api/apps")
    mocks.disconnectGoogleAccount.mockImplementation(
      actual.disconnectGoogleAccount
    )
    const mutation = useDisconnectGoogleAccount() as unknown as {
      mutationFn: (accountId: string) => Promise<void>
      onError: (error: Error, accountId: string) => void
    }

    const error = await mutation.mutationFn("google-1").then(
      () => undefined,
      (e: Error) => e
    )
    expect(error).toBeInstanceOf(Error)
    mutation.onError(error!, "google-1")

    expectReferencedError(
      "google-disconnect:google-1",
      "req-google-2816",
      /^Couldn't disconnect Google/
    )
    expectNoRawText()
  })

  it.each(["all refused", "mutation threw"])(
    "shows a failed bulk Google disconnect with a reference (%s)",
    async (path) => {
      const refused = new DittoBackendError({
        status: 500,
        message: RAW,
        ref: "req-google-all-2816",
      })
      const mutation = useDisconnectAllGoogleAccounts() as unknown as {
        mutationFn: (ids: string[]) => Promise<{
          uid: string
          total: number
          disconnected: number
        }>
        onSuccess: (result: {
          uid: string
          total: number
          disconnected: number
        }) => void
        onError: (error: Error) => void
      }
      if (path === "all refused") {
        mocks.disconnectGoogleAccount.mockRejectedValue(refused)
        mutation.onSuccess(await mutation.mutationFn(["google-1", "google-2"]))
      } else {
        mutation.onError(refused)
      }

      expectReferencedError(
        "google-disconnect-all",
        "req-google-all-2816",
        /^Couldn't disconnect your old Google Workspace connections/
      )
      expectNoRawText()
    }
  )
})
