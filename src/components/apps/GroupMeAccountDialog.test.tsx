import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { NativeApp } from "@/api/nativeApps"
import GroupMeAccountDialog from "./GroupMeAccountDialog"

const mocks = vi.hoisted(() => ({
  app: undefined as NativeApp | undefined,
  historyError: false,
  history: [] as import("@/api/connectors").Connection[],
  connect: vi.fn(async () => ({ ok: { connection: { id: "history" } } })),
  disconnect: vi.fn(async () => ({ ok: undefined })),
  refetch: vi.fn(),
  notify: vi.fn(),
}))
vi.mock("@/components/apps/ConnectionReach", () => ({
  AccountReach: (props: { mcp?: boolean }) => (
    <p data-testid={props.mcp ? "mcp-reach" : "account-reach"} />
  ),
  HistoryReach: (props: { app: string }) => (
    <p data-testid="history-reach">{props.app}</p>
  ),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    isSuccess: !mocks.historyError,
    isError: mocks.historyError,
    isPending: false,
    data: mocks.history,
    refetch: mocks.refetch,
  }),
}))
vi.mock("@/api/connectors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/connectors")>()),
  connectProvider: mocks.connect,
  disconnectConnection: mocks.disconnect,
}))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notify }))
beforeEach(() => {
  mocks.historyError = false
  mocks.history = []
  vi.clearAllMocks()
})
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

function makeApp(connected: boolean): NativeApp {
  return {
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
}

describe("unified GroupMe connection", () => {
  it.each([false, true])("has one account flow, connected=%s", (connected) => {
    mocks.app = makeApp(connected)
    render(() => <GroupMeAccountDialog onClose={() => {}} />)
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    expect(screen.queryByText("Chat history")).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Manage chat connection" })
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Manage GroupMe account" })
    ).toBeNull()
    // groupme_history_sync is retired: the switch only waits for an account.
    const sync = screen.getByRole("checkbox", {
      name: /Sync group messages to memory/,
    })
    if (connected) expect(sync).toBeEnabled()
    else expect(sync).toBeDisabled()
    if (connected) expect(screen.getByText("Synthetic owner")).toBeVisible()
    else
      expect(
        screen.getByRole("button", { name: "Connect GroupMe" })
      ).toBeVisible()
  })
})

it("uses the same personal account to enable sync when the sync flag is on", async () => {
  mocks.app = makeApp(true)
  render(() => <GroupMeAccountDialog onClose={() => {}} />)
  const toggle = screen.getByRole("checkbox", {
    name: /Sync group messages to memory/,
  })
  expect(toggle).toBeEnabled()
  expect(screen.getByTestId("account-reach")).toBeTruthy()
  expect(screen.getByTestId("history-reach")).toHaveTextContent("GroupMe")
  fireEvent.click(toggle)
  await waitFor(() =>
    expect(mocks.connect).toHaveBeenCalledWith("groupme", {
      nativeConnectionID: "owned-account",
    })
  )
  expect(mocks.refetch).toHaveBeenCalled()
  expect(mocks.disconnect).not.toHaveBeenCalled()
})
it("turns off only the history connection and keeps the personal account", async () => {
  mocks.app = makeApp(true)
  mocks.history = [
    {
      id: "history",
      provider: "groupme",
      status: "active",
      name: "GroupMe",
      graphId: "",
      agentId: "",
      messageCount: 3,
      lastError: "",
      logoKey: "groupme",
      isCatchingUp: false,
      displayName: "Synthetic owner",
    },
  ]
  render(() => <GroupMeAccountDialog onClose={() => {}} />)
  const toggle = screen.getByRole("checkbox", {
    name: /Sync group messages to memory/,
  })
  expect(toggle).toBeChecked()
  fireEvent.click(toggle)
  await waitFor(() => expect(mocks.disconnect).toHaveBeenCalledWith("history"))
  expect(screen.getByText("Synthetic owner")).toBeVisible()
  expect(mocks.connect).not.toHaveBeenCalled()
})
it("keeps the sync toggle disabled before the personal account is connected", () => {
  mocks.app = makeApp(false)
  render(() => <GroupMeAccountDialog onClose={() => {}} />)
  expect(
    screen.getByRole("checkbox", { name: /Sync group messages to memory/ })
  ).toBeDisabled()
  expect(mocks.connect).not.toHaveBeenCalled()
})

it("restores the saved sync state when enabling fails", async () => {
  mocks.app = makeApp(true)
  mocks.connect.mockRejectedValueOnce(new Error("Synthetic connect failure"))
  render(() => <GroupMeAccountDialog onClose={() => {}} />)
  const toggle = screen.getByRole("checkbox", {
    name: /Sync group messages to memory/,
  })
  fireEvent.click(toggle)
  await waitFor(() => expect(mocks.notify).toHaveBeenCalled())
  expect(toggle).not.toBeChecked()
  expect(toggle).toBeEnabled()
})

it("offers retry when sync settings cannot be loaded", () => {
  mocks.app = makeApp(true)
  mocks.historyError = true
  render(() => <GroupMeAccountDialog onClose={() => {}} />)
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Sync settings couldn't be loaded"
  )
  expect(
    screen.getByRole("checkbox", { name: /Sync group messages to memory/ })
  ).toBeDisabled()
  fireEvent.click(screen.getByRole("button", { name: "Try again" }))
  expect(mocks.refetch).toHaveBeenCalledOnce()
})
