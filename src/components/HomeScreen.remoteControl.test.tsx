import { cleanup, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { TranslationProvider } from "solid-translate"
import { afterEach, expect, it, vi } from "vitest"
import { setMainSurface } from "@/hooks/useHomeScreen"
import HomeScreen from "./HomeScreen"

const mocks = vi.hoisted(() => ({
  tosLoading: () => true,
  tosAccepted: () => false,
  tosOpen: () => false,
  aiLoading: () => true,
  aiAccepted: () => false,
  aiOpen: () => false,
  check: vi.fn(),
  control: undefined as any,
  row: undefined as any,
  lookup: vi.fn(),
  enabled: vi.fn(),
  pending: false,
}))
vi.mock("@capacitor/app", () => ({
  App: {
    getState: async () => ({ isActive: true }),
    addListener: async () => ({ remove: vi.fn() }),
  },
}))
vi.mock("@capacitor-firebase/messaging", () => ({
  FirebaseMessaging: { checkPermissions: mocks.check },
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "qa" }) }),
}))
vi.mock("@/hooks/useTOSCheck", () => ({
  useTOSCheck: () => ({
    showTOS: () => mocks.tosOpen(),
    setShowTOS: vi.fn(),
    get loading() {
      return mocks.tosLoading()
    },
    get hasAccepted() {
      return mocks.tosAccepted()
    },
  }),
}))
vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({
    isLoading: () => mocks.aiLoading(),
    hasAccepted: () => mocks.aiAccepted(),
    isPromptOpen: () => mocks.aiOpen(),
    ensureAIDataConsent: vi.fn(),
  }),
}))
// Keep HomeScreen and the real notification dialog; isolate the unrelated shell.
vi.mock("@solidjs/router", () => ({ useLocation: () => ({ pathname: "/" }) }))
vi.mock("@/components/CodeThreadStatusBar", () => ({
  default: (props: { threadId: string }) => (
    <div data-testid="code-thread-status-bar">{props.threadId}</div>
  ),
}))
vi.mock("@tanstack/solid-query", async (original) => {
  const actual = await original<typeof import("@tanstack/solid-query")>()
  return { ...actual, useQueryClient: () => new actual.QueryClient() }
})
vi.mock("@/hooks/useModal", () => ({ ModalId: {}, useModal: () => ({}) }))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({}),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    ready: true,
    canWrite: true,
    kgID: "app_team",
  }),
  activeGraphCanChat: (graph: { canWrite: boolean; canChat?: boolean }) =>
    graph.canChat ?? graph.canWrite,
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sessions: () => (mocks.row ? [mocks.row] : []),
    activeThreadId: () => mocks.row?.id ?? "main",
  }),
}))
vi.mock("@/hooks/useRemoteSession", () => ({
  useRemoteSession: (target: () => unknown) => {
    mocks.lookup(target())
    mocks.enabled(!!target())
    return {
      control: () => mocks.control,
      query: { refetch: vi.fn(), isPending: mocks.pending },
    }
  },
}))
vi.mock("@/hooks/useWhatsNew", () => ({
  default: () => ({ openWhatsNew: vi.fn() }),
}))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => true }))
vi.mock("@/lib/prefetchModals", () => ({ prefetchModals: vi.fn() }))
vi.mock("@/lib/updateService", () => ({ getUpdateState: () => ({}) }))
vi.mock("@/components/files/FilesDirectory", () => ({
  FilesDirectoryProvider: (props: any) => props.children,
}))
vi.mock("@/components/shell/Shell", () => ({
  default: (props: any) => props.chatFeed,
}))
vi.mock("@/components/PendingOnboardingSetups", () => ({
  default: () => null,
}))
vi.mock("@/components/ChatFeed", () => ({
  default: (props: any) => props.sendMessage,
}))
vi.mock("@/components/ChatFeedErrorBoundary", () => ({
  ChatFeedErrorBoundary: (props: any) => props.children,
}))
vi.mock("@/components/SendMessage", () => ({
  default: () => <div data-testid="ditto-composer" />,
}))
vi.mock("@/components/RemoteControlComposer", () => ({
  default: (props: any) => (
    <div data-testid="remote-composer">
      {props.controlId}
      {!props.remote.control() && (
        <span
          data-testid={
            props.remote.query.isPending
              ? "remote-control-connecting"
              : "remote-control-unavailable"
          }
        />
      )}
    </div>
  ),
}))
vi.mock("@/components/modals/CameraModal", () => ({ default: () => null }))
vi.mock("@/components/onboarding/OnboardingGate", () => ({
  default: () => null,
}))

afterEach(() => {
  setMainSurface("chat")
  flush()
  cleanup()
})
it("shows a connecting state while remote control is loading", async () => {
  mocks.row = {
    id: "pending-remote",
    metadata: { inference: { session: "launch-pending" } },
  }
  mocks.control = undefined
  mocks.pending = true
  render(() => (
    <TranslationProvider translations={{}}>
      <HomeScreen />
    </TranslationProvider>
  ))
  // The remote composer loads on demand (DITTO-2802).
  expect(await screen.findByTestId("remote-control-connecting")).toBeTruthy()
  expect(screen.queryByTestId("remote-control-unavailable")).toBeNull()
  expect(screen.queryByTestId("ditto-composer")).toBeNull()
  mocks.pending = false
})
const row = {
  id: "external:inference-hash",
  metadata: {
    kind: "inference_endpoint",
    inference: { session: "host-launch" },
  },
}
it("uses the host launch id for lookup and turn delivery", async () => {
  mocks.row = row
  mocks.control = { placement: { kind: "local" } }
  render(() => (
    <TranslationProvider translations={{}}>
      <HomeScreen />
    </TranslationProvider>
  ))
  expect(mocks.lookup).toHaveBeenLastCalledWith({
    threadId: row.id,
    graphKgId: "app_team",
    controlId: "host-launch",
  })
  expect((await screen.findByTestId("remote-composer")).textContent).toBe(
    "host-launch"
  )
  expect(screen.queryByTestId("ditto-composer")).toBeNull()
})
it("never falls through to Ditto chat while remote control is unavailable", async () => {
  mocks.row = row
  mocks.control = undefined
  render(() => (
    <TranslationProvider translations={{}}>
      <HomeScreen />
    </TranslationProvider>
  ))
  expect(await screen.findByTestId("remote-control-unavailable")).toBeTruthy()
  expect(screen.queryByTestId("ditto-composer")).toBeNull()
})
it("keeps ordinary chats writable", () => {
  mocks.row = { id: "ordinary", metadata: {} }
  mocks.control = undefined
  render(() => (
    <TranslationProvider translations={{}}>
      <HomeScreen />
    </TranslationProvider>
  ))
  expect(screen.getByTestId("ditto-composer")).toBeTruthy()
})

it("keeps passive MCP history out of Router control", () => {
  mocks.row = {
    id: "passive-mcp",
    threadKind: "mcp_session",
    metadata: {
      kind: "inference_endpoint",
      inference: { session: "legacy-launch" },
    },
  }
  mocks.control = { placement: { kind: "local" } }
  render(() => (
    <TranslationProvider translations={{}}>
      <HomeScreen />
    </TranslationProvider>
  ))
  expect(mocks.enabled).toHaveBeenLastCalledWith(false)
  expect(screen.getByTestId("ditto-composer")).toBeTruthy()
  expect(screen.queryByTestId("remote-composer")).toBeNull()
})
it("controls a native MCP session with explicit launch identity", async () => {
  mocks.row = {
    id: "native-mcp",
    threadKind: "mcp_session",
    metadata: {
      inference: { session: "legacy-launch" },
      remoteControl: {
        sessionId: "native-launch",
        inference: "native",
        transport: "channels",
      },
    },
  }
  mocks.control = { placement: { kind: "local" } }
  render(() => (
    <TranslationProvider translations={{}}>
      <HomeScreen />
    </TranslationProvider>
  ))
  expect(mocks.enabled).toHaveBeenLastCalledWith(true)
  expect(mocks.lookup).toHaveBeenLastCalledWith({
    threadId: "native-mcp",
    graphKgId: "app_team",
    controlId: "native-launch",
  })
  expect((await screen.findByTestId("remote-composer")).textContent).toBe(
    "native-launch"
  )
  expect(screen.queryByTestId("ditto-composer")).toBeNull()
})

it("gates remote session lookup and CodeThreadStatusBar when a non-chat surface is active", () => {
  mocks.row = row
  mocks.control = { placement: { kind: "local" } }
  setMainSurface("agent-tasks")
  flush()
  render(() => (
    <TranslationProvider translations={{}}>
      <HomeScreen />
    </TranslationProvider>
  ))
  expect(mocks.enabled).toHaveBeenLastCalledWith(false)
  expect(mocks.lookup).toHaveBeenLastCalledWith(null)
  expect(screen.queryByTestId("code-thread-status-bar")).toBeNull()

  setMainSurface("chat")
  flush()
  expect(screen.getByTestId("code-thread-status-bar").textContent).toBe(row.id)
})
