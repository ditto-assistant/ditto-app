import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { NativeApp } from "@/api/nativeApps"
import GroupMeAccountDialog from "./GroupMeAccountDialog"

const mocks = vi.hoisted(() => ({ app: undefined as NativeApp | undefined }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "owner" }) }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ requestConfirmation: vi.fn() }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({ requestConnections: vi.fn() }))
vi.mock("@/hooks/useNativeApps", () => ({
  useNativeApps: () => ({
    isSuccess: true,
    isPending: false,
    isPlaceholderData: false,
    data: { apps: [mocks.app] },
    refetch: vi.fn(),
  }),
  useRefreshNativeApps: () => vi.fn(),
  useConnectNativeApp: () => ({
    connect: vi.fn(),
    busyApp: () => "",
    checkApp: () => "",
    isConnecting: () => false,
    isChecking: () => false,
  }),
}))
afterEach(cleanup)

describe("unified GroupMe connection", () => {
  it.each([false, true])("has one account flow, connected=%s", (connected) => {
    mocks.app = {
      id: "groupme",
      name: "GroupMe",
      description: "",
      version: "1",
      source: "ditto",
      enabled: true,
      iconUrl: "",
      categories: [],
      connectionStatus: connected ? "connected" : "available",
      statusUnavailable: false,
      capabilities: [],
      providers: [
        {
          id: "groupme-native",
          authModel: "user_oauth",
          canConnect: true,
          supportedAccess: ["read", "read_write"],
        },
      ],
      connections: connected
        ? [
            {
              id: "owned-account",
              provider: "groupme-native",
              label: "Synthetic owner",
              status: "connected",
              isDefault: true,
              access: "read_write",
            },
          ]
        : [],
    }
    render(() => <GroupMeAccountDialog onClose={() => {}} />)
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    expect(screen.queryByText("Chat history")).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Manage chat connection" })
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Manage GroupMe account" })
    ).toBeNull()
    expect(
      screen.getByRole("checkbox", { name: /Sync group messages to memory/ })
    ).toBeDisabled()
    if (connected) expect(screen.getByText("Synthetic owner")).toBeVisible()
    else
      expect(
        screen.getByRole("button", { name: "Connect GroupMe" })
      ).toBeVisible()
  })
})
