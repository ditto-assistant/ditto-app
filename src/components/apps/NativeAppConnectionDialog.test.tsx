import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import NativeAppConnectionDialog from "./NativeAppConnectionDialog"
import type { NativeApp } from "@/api/nativeApps"

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  confirm: vi.fn(),
  manageChat: vi.fn(),
  uid: "owner",
  checking: "",
  activity: (() => "") as () => string,
}))
vi.mock("@/components/apps/ConnectionReach", () => ({
  AccountReach: (props: { mcp?: boolean }) => (
    <p data-testid={props.mcp ? "mcp-reach" : "account-reach"} />
  ),
  HistoryReach: (props: { app: string }) => (
    <p data-testid="history-reach">{props.app}</p>
  ),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: mocks.manageChat,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid }) }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ requestConfirmation: mocks.confirm }),
}))
vi.mock("@/hooks/useNativeApps", () => ({
  useRefreshNativeApps: () => vi.fn(),
  useConnectNativeApp: () => ({
    connect: mocks.connect,
    busyApp: () => (mocks.activity() === "busy" ? "teamsnap" : ""),
    checkApp: () => (mocks.activity() === "paused" ? "teamsnap" : ""),
    isChecking: (
      _app: string,
      _provider: string,
      intent: { connectionId?: string }
    ) => !!mocks.checking && intent.connectionId === mocks.checking,
    isConnecting: () => false,
  }),
}))
const fixture = (): NativeApp => ({
  id: "teamsnap",
  name: "TeamSnap Classic",
  description: "TeamSnap Classic",
  version: "1",
  source: "ditto",
  enabled: true,
  iconUrl: "",
  categories: [],
  connectionStatus: "connected",
  statusUnavailable: false,
  capabilities: [],
  providers: [
    {
      id: "teamsnap-native",
      authModel: "user_oauth",
      canConnect: true,
      supportedAccess: ["read", "read_write"],
    },
  ],
  connections: [
    {
      id: "account-a",
      provider: "teamsnap-native",
      label: "Pilot account",
      status: "connected",
      isDefault: true,
      access: "read",
      canEnableEditing: true,
    },
  ],
})
const mount = (initial = fixture()) => {
  const [app, setApp] = createSignal(initial)
  render(() => (
    <NativeAppConnectionDialog
      app={app()}
      open
      onOpenChange={() => {}}
      onRetry={() => {}}
    />
  ))
  return setApp
}
beforeEach(() => {
  mocks.connect.mockReset()
  mocks.confirm.mockReset().mockResolvedValue(true)
  mocks.uid = "owner"
  mocks.checking = ""
  mocks.activity = () => ""
})
afterEach(cleanup)

describe("native app editing access", () => {
  it("keeps a read-only grant connected and updates its access only from server metadata", async () => {
    const setApp = mount()
    expect(screen.getByText("Read only")).toBeTruthy()
    // Only an app whose history is saved says where it goes.
    expect(screen.getByTestId("account-reach")).toBeTruthy()
    expect(screen.queryByTestId("history-reach")).toBeNull()
    expect(screen.getByText("Connected", { exact: true })).toBeTruthy()
    await fireEvent.click(
      screen.getByRole("button", { name: "Enable editing" })
    )
    await waitFor(() =>
      expect(mocks.connect).toHaveBeenCalledWith(
        "teamsnap",
        "teamsnap-native",
        { connectionId: "account-a", access: "read_write" }
      )
    )
    expect(mocks.confirm.mock.calls[0][0]).toMatchObject({
      confirmLabel: "Enable editing",
      title: "Enable editing for Pilot account?",
    })
    expect(mocks.confirm.mock.calls[0][0].content).toContain(
      "create and edit events and locations"
    )
    expect(screen.getByText("Read only")).toBeTruthy()
    expect(screen.getByText("Default account")).toBeTruthy()
    const upgraded = fixture()
    upgraded.connections[0].access = "read_write"
    upgraded.connections[0].canEnableEditing = false
    setApp(upgraded)
    await screen.findByText("Read and write access")
    expect(screen.queryByRole("button", { name: "Enable editing" })).toBeNull()
    expect(screen.getByText("Default account")).toBeTruthy()
  })
  it("cancelling editing authorization leaves the read grant usable", async () => {
    mocks.confirm.mockResolvedValue(false)
    mount()
    await fireEvent.click(
      screen.getByRole("button", { name: "Enable editing" })
    )
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())
    expect(mocks.connect).not.toHaveBeenCalled()
    expect(screen.getByText("Read only")).toBeTruthy()
    expect(screen.getByText("Connected", { exact: true })).toBeTruthy()
  })
  it.each(["flag", "owner", "provider"])(
    "rechecks %s after the confirmation",
    async (change) => {
      let answer!: (value: boolean) => void
      mocks.confirm.mockImplementation(
        () =>
          new Promise<boolean>((resolve) => {
            answer = resolve
          })
      )
      const setApp = mount()
      await fireEvent.click(
        screen.getByRole("button", { name: "Enable editing" })
      )
      const paused = fixture()
      if (change === "flag") paused.enabled = false
      if (change === "provider") paused.providers[0].supportedAccess = ["read"]
      if (change === "owner") mocks.uid = "other-owner"
      setApp(paused)
      flush()
      answer(true)
      await Promise.resolve()
      expect(mocks.connect).not.toHaveBeenCalled()
      if (change !== "owner")
        expect(
          screen.queryByRole("button", { name: "Enable editing" })
        ).toBeNull()
      if (change === "flag")
        expect(
          screen.queryByRole("button", { name: "Connect another account" })
        ).toBeNull()
      expect(screen.getByRole("button", { name: "Disconnect" })).toBeTruthy()
    }
  )
  it.each(["unknown", "no-upgrade", "legacy-provider"])(
    "does not infer editing access for %s",
    (mode) => {
      const app = fixture()
      if (mode === "unknown") delete app.connections[0].access
      if (mode === "no-upgrade") app.connections[0].canEnableEditing = false
      if (mode === "legacy-provider") delete app.providers[0].supportedAccess
      mount(app)
      expect(
        screen.queryByRole("button", { name: "Enable editing" })
      ).toBeNull()
      expect(screen.queryByText("Read and write access")).toBeNull()
    }
  )
  it("Check connection resumes only its named account without asking for another grant", async () => {
    mocks.checking = "account-a"
    const app = fixture()
    app.connections.push({
      ...app.connections[0],
      id: "account-b",
      label: "Second account",
      isDefault: false,
    })
    mount(app)
    expect(
      screen.getAllByRole("button", { name: "Check connection" })
    ).toHaveLength(1)
    expect(
      screen.getAllByRole("button", { name: "Enable editing" })
    ).toHaveLength(1)
    await fireEvent.click(
      screen.getByRole("button", { name: "Check connection" })
    )
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(mocks.connect).toHaveBeenCalledWith("teamsnap", "teamsnap-native", {
      connectionId: "account-a",
      access: "read_write",
    })
  })
  it.each([true, false])(
    "new connections explicitly request editing only with advertised support=%s",
    async (support) => {
      const app = fixture()
      app.connections = []
      app.connectionStatus = "available"
      if (!support) delete app.providers[0].supportedAccess
      mount(app)
      await fireEvent.click(
        screen.getByRole("button", { name: "Connect TeamSnap Classic" })
      )
      expect(mocks.connect).toHaveBeenCalledWith(
        "teamsnap",
        "teamsnap-native",
        support ? { access: "read_write" } : {}
      )
      expect(mocks.confirm).not.toHaveBeenCalled()
      expect(
        screen.queryByRole("checkbox", { name: /Write access/ }) !== null
      ).toBe(support)
    }
  )
  it("keeps an unchecked choice through metadata refetch, denied OAuth and explicit retry", async () => {
    const app = fixture()
    app.connections = []
    const setApp = mount(app)
    const checkbox = screen.getByRole("checkbox", {
      name: /Write access/,
    }) as HTMLInputElement
    expect(checkbox.checked).toBe(true)
    await fireEvent.click(checkbox)
    expect(checkbox.checked).toBe(false)
    mocks.connect.mockResolvedValue(false)
    await fireEvent.click(
      screen.getByRole("button", { name: "Connect TeamSnap Classic" })
    )
    setApp({ ...app, providers: app.providers.map((p) => ({ ...p })) })
    await waitFor(() =>
      expect(
        (
          screen.getByRole("checkbox", {
            name: /Write access/,
          }) as HTMLInputElement
        ).checked
      ).toBe(false)
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Connect TeamSnap Classic" })
    )
    expect(mocks.connect.mock.calls).toEqual([
      ["teamsnap", "teamsnap-native", { access: "read" }],
      ["teamsnap", "teamsnap-native", { access: "read" }],
    ])
    expect(mocks.confirm).not.toHaveBeenCalled()
  })
  it.each(["busy", "paused"] as const)(
    "locks the displayed permission during %s authorization",
    async (phase) => {
      const app = fixture()
      app.connections = []
      const [activity, setActivity] = createSignal("")
      mocks.activity = activity
      mount(app)
      await fireEvent.click(
        screen.getByRole("checkbox", { name: /Write access/ })
      )
      setActivity(phase)
      await waitFor(() =>
        expect(
          (
            screen.getByRole("checkbox", {
              name: /Write access/,
            }) as HTMLInputElement
          ).disabled
        ).toBe(true)
      )
      await fireEvent.change(
        screen.getByRole("checkbox", { name: /Write access/ }),
        { target: { checked: true } }
      )
      if (phase === "paused") {
        await fireEvent.click(
          screen.getByRole("button", { name: "Connect TeamSnap Classic" })
        )
        expect(mocks.connect).toHaveBeenCalledWith(
          "teamsnap",
          "teamsnap-native",
          { access: "read" }
        )
      }
    }
  )
  it("allows another app's read-only choice while the first app has a paused attempt", async () => {
    const [activity] = createSignal("paused")
    mocks.activity = activity
    const app = fixture()
    app.connections = []
    const setApp = mount(app)
    expect(
      (
        screen.getByRole("checkbox", {
          name: /Write access/,
        }) as HTMLInputElement
      ).disabled
    ).toBe(true)
    setApp({ ...app, id: "other-app", name: "Other app" })
    const choice = (await screen.findByRole("checkbox", {
      name: /Write access/,
    })) as HTMLInputElement
    await waitFor(() => expect(choice.disabled).toBe(false))
    await fireEvent.click(choice)
    expect(choice.checked).toBe(false)
    await fireEvent.click(
      screen.getByRole("button", { name: "Connect Other app" })
    )
    expect(mocks.connect).toHaveBeenCalledWith("other-app", "teamsnap-native", {
      access: "read",
    })
    expect(mocks.confirm).not.toHaveBeenCalled()
  })
  it("does not inherit another owner's read-only choice", async () => {
    const app = fixture()
    app.connections = []
    const setApp = mount(app)
    await fireEvent.click(
      screen.getByRole("checkbox", { name: /Write access/ })
    )
    mocks.uid = "another-owner"
    setApp({ ...app, providers: app.providers.map((p) => ({ ...p })) })
    await waitFor(() =>
      expect(
        (
          screen.getByRole("checkbox", {
            name: /Write access/,
          }) as HTMLInputElement
        ).checked
      ).toBe(true)
    )
  })
})

describe("existing chat connection management", () => {
  it("shows a management link without auth or unlink controls even when metadata advertises connect", async () => {
    const app = fixture()
    app.providers[0].authModel = "chat_connection"
    mount(app)
    expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Connect another account" })
    ).toBeNull()
    expect(screen.queryByRole("button", { name: "Enable editing" })).toBeNull()
    await fireEvent.click(
      screen.getByRole("button", { name: "Manage chat connection" })
    )
    expect(mocks.manageChat).toHaveBeenCalledWith("apps")
    expect(mocks.connect).not.toHaveBeenCalled()
  })
})

it("keeps independent provider actions available in a mixed chat app", async () => {
  const app = fixture()
  app.providers.push({
    id: "shared-chat",
    authModel: "chat_connection",
    canConnect: false,
  })
  app.connections.push({
    id: "shared",
    provider: "shared-chat",
    label: "Existing chat",
    status: "connected",
    isDefault: true,
  })
  mount(app)
  expect(screen.getAllByRole("button", { name: "Disconnect" })).toHaveLength(1)
  expect(screen.getByRole("button", { name: "Enable editing" })).toBeTruthy()
  expect(
    screen.getByRole("button", { name: "Manage chat connection" })
  ).toBeTruthy()
})

it("hands the exact app to Chat management after closing its native dialog", async () => {
  const initial = fixture()
  initial.id = "telegram"
  initial.providers[0].authModel = "chat_connection"
  const [app, setApp] = createSignal<NativeApp | undefined>(initial)
  const manage = vi.fn()
  render(() => (
    <NativeAppConnectionDialog
      app={app()}
      open
      onRetry={() => {}}
      onOpenChange={() => setApp(undefined)}
      onManageChat={manage}
    />
  ))
  await fireEvent.click(
    screen.getByRole("button", { name: "Manage chat connection" })
  )
  expect(manage).toHaveBeenCalledWith("telegram")
})
