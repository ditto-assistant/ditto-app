/// <reference lib="dom" />
import { render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, Loading } from "solid-js"
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { SettingsSurfaceContent } from "./Settings"
import { preloadSettingsPage, settingsPageTabs } from "./settingsPages"
import type { JSX } from "@solidjs/web"

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const state = vi.hoisted(() => ({
  uid: "feature-user-a",
  revision: (() => 0) as () => number,
  refresh: () => {},
  pendingByUser: new Map<string, Deferred<unknown>>(),
  fetch: vi.fn<(url: string) => Promise<unknown>>(),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Archive: Icon,
    Bot: Icon,
    Building2: Icon,
    CalendarClock: Icon,
    Code2: Icon,
    FlaskConical: Icon,
    Handshake: Icon,
    HardDrive: Icon,
    Import: Icon,
    Info: Icon,
    Keyboard: Icon,
    KeyRound: Icon,
    LayoutGrid: Icon,
    Luggage: Icon,
    Megaphone: Icon,
    Network: Icon,
    Palette: Icon,
    Plug: Icon,
    Rocket: Icon,
    Server: Icon,
    Skull: Icon,
    SlidersHorizontal: Icon,
    Terminal: Icon,
    UserCircle: Icon,
    Users: Icon,
    Volume2: Icon,
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => {
      state.revision()
      return state.uid ? { uid: state.uid } : undefined
    },
    signOut: vi.fn(),
  }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (url: string) => state.fetch(url),
}))
vi.mock("@solidjs/router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/components/billing/StoreSubscriptionNotice", () => ({
  MyStoreSubscriptionNotice: () => null,
  PreloadStoreSubscription: () => null,
}))
vi.mock("@/api/userContent", () => ({ deleteUserAccount: vi.fn() }))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  settingsSurfaceTab: () => {
    state.revision()
    return "general"
  },
  setSettingsSurfaceTab: vi.fn(),
}))
vi.mock("@/i18n", () => ({
  msg: (value: string) => value,
  T: (props: { children: JSX.Element }) => <>{props.children}</>,
  useT: () => (value: string) => value,
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/lib/apiBase", () => ({ isDevSettingsTabVisible: () => false }))
vi.mock("@/lib/scroll-reset-guard", () => ({
  installScrollResetGuard: () => ({
    dispose: vi.fn(),
    restoreRootScroll: vi.fn(),
    remember: vi.fn(),
    reset: vi.fn(),
  }),
}))
vi.mock("@/simulator/useSimulatorGate", () => ({
  useSimulatorGate: () => ({ gate: vi.fn(), isSimulator: false }),
}))
vi.mock("@/components/ui/buttons/ModalButton", () => ({
  ModalButton: (props: { children: JSX.Element }) => (
    <button>{props.children}</button>
  ),
}))

vi.mock("@/components/modals/Settings/AccountTabContent", () => ({
  default: () => (
    <input aria-label="Settings draft" value="retain this draft" />
  ),
}))
vi.mock("@/components/modals/Settings/AboutTabContent", () => ({
  default: () => null,
}))
vi.mock("@/components/modals/Settings/AgentIntegrationsTabContent", () => ({
  default: () => null,
}))
vi.mock("@/components/workflows/WorkflowsSurface", () => ({
  default: () => null,
}))
vi.mock("@/components/modals/Settings/AppsTabContent", () => ({
  default: () => null,
}))
vi.mock("@/components/modals/Settings/SkillsTabContent", () => ({
  default: () => null,
}))
vi.mock("@/components/modals/Settings/ArchivedTabContent", () => ({
  default: () => null,
}))
vi.mock("@/components/modals/Settings/DevTabContent", () => ({
  default: () => null,
}))
vi.mock("@/components/modals/Settings/DittoCodeTabContent", () => ({
  default: () => null,
}))
vi.mock("@/components/modals/Settings/FriendsTabContent", () => ({
  default: () => null,
}))
vi.mock("@/components/modals/Settings/ImportTabContent", () => ({
  default: () => null,
}))
vi.mock("@/components/modals/Settings/KnowledgeGraphsTabContent", () => ({
  default: () => null,
}))
vi.mock("@/components/modals/Settings/KeyboardShortcutsTabContent", () => ({
  default: () => null,
}))
vi.mock("@/components/modals/Settings/MCPKeysTabContent", () => ({
  default: () => null,
}))
vi.mock("@/components/modals/Settings/MCPServersTabContent", () => ({
  default: () => null,
}))
vi.mock("@/components/modals/Settings/PassportTabContent", () => ({
  default: () => null,
}))
vi.mock("@/components/modals/Settings/PreferencesTabContent", () => ({
  default: () => null,
}))
vi.mock("@/components/modals/Settings/StorageTabContent", () => ({
  default: () => null,
}))
vi.mock("@/components/modals/Settings/UsageTabContent", () => ({
  default: () => null,
}))
vi.mock("@/components/modals/Settings/VoiceSettingsContent", () => ({
  default: () => null,
}))
vi.mock("@/components/model-preferences/ModelPreferencesModal", () => ({
  default: () => null,
}))

// local_computers still gates a Settings page on the web ("On this
// computer"); the retired flags (apps, notifications, ...) gate nothing.
const enabledFeatures = {
  features: {
    local_computers: true,
  },
}

async function waitForPending(client: QueryClient, uid: string) {
  await waitFor(() =>
    expect(client.getQueryState(["features", uid])).toMatchObject({
      status: "pending",
      fetchStatus: "fetching",
    })
  )
}

async function waitForSuccess(client: QueryClient, uid: string) {
  await waitFor(() =>
    expect(client.getQueryState(["features", uid])).toMatchObject({
      status: "success",
      fetchStatus: "idle",
    })
  )
}

// The app loads pages while idle, so by the time one is opened it is ready.
beforeAll(async () => {
  await Promise.all(settingsPageTabs.map(preloadSettingsPage))
})

beforeEach(() => {
  state.uid = "feature-user-a"
  state.pendingByUser.clear()
  state.fetch.mockReset()
  state.fetch.mockImplementation((url) => {
    if (url !== "/api/v5/features")
      return Promise.reject(new Error(`Unexpected request ${url}`))
    return (
      state.pendingByUser.get(state.uid)?.promise ??
      Promise.resolve(enabledFeatures)
    )
  })
})

afterEach(() => {
  state.refresh = () => {}
})

describe("Settings feature projection", () => {
  it("fails closed during a real reset without suspending the current panel or leaking flags across users", async () => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    const [revision, setRevision] = createSignal(0)
    state.revision = revision
    state.refresh = () => setRevision((value) => value + 1)

    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={<p data-testid="settings-suspended">Loading</p>}>
          <SettingsSurfaceContent />
        </Loading>
      </QueryClientProvider>
    ))

    // The flag projection shows through the one web page still behind a
    // flag, On this computer (local_computers). Connectors is ungated and
    // opens on Apps whatever the flags say.
    const expectFlaggedConnectors = (on: boolean) => {
      expect(screen.getByRole("tab", { name: "Connectors" })).toHaveAttribute(
        "id",
        "settings-tab-apps"
      )
      expect(
        document.getElementById("settings-tab-local-computer") !== null
      ).toBe(on)
    }
    await waitFor(() => expectFlaggedConnectors(true))
    const draft = screen.getByRole("textbox", { name: "Settings draft" })
    draft.focus()
    const originalPanel = screen.getByRole("tabpanel")

    const resetPending = deferred<unknown>()
    state.pendingByUser.set("feature-user-a", resetPending)
    void client.resetQueries({ queryKey: ["features", "feature-user-a"] })
    await waitForPending(client, "feature-user-a")

    await waitFor(() => {
      expect(screen.queryByTestId("settings-suspended")).toBeNull()
      expectFlaggedConnectors(false)
      expect(screen.getByRole("tabpanel")).toBe(originalPanel)
      expect(screen.getByRole("textbox", { name: "Settings draft" })).toBe(
        draft
      )
      expect(document.activeElement).toBe(draft)
    })

    resetPending.resolve(enabledFeatures)
    await waitForSuccess(client, "feature-user-a")
    expectFlaggedConnectors(true)
    expect(document.activeElement).toBe(draft)

    const nextUserPending = deferred<unknown>()
    state.pendingByUser.set("feature-user-b", nextUserPending)
    state.uid = "feature-user-b"
    state.refresh()
    await waitForPending(client, "feature-user-b")

    await waitFor(() => {
      expect(screen.queryByTestId("settings-suspended")).toBeNull()
      expectFlaggedConnectors(false)
      expect(screen.getByRole("tabpanel")).toBe(originalPanel)
      expect(document.activeElement).toBe(draft)
    })

    nextUserPending.resolve(enabledFeatures)
    await waitForSuccess(client, "feature-user-b")
    expectFlaggedConnectors(true)
  })
})
