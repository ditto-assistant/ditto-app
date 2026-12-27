import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { TranslationProvider } from "solid-translate"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ArchivedSpace } from "@/api/spaceArchive"
import HomeScreen from "./HomeScreen"

const [pathname, setPathname] = createSignal("/")
const [graphState, setGraphState] = createSignal<{
  ready: boolean
  canWrite: boolean
  status?: "ready" | "loading" | "missing"
  alias?: string
  kgID?: string
}>({ ready: true, canWrite: true, status: "ready", alias: "main", kgID: "" })
const [archivedSpace, setArchivedSpace] = createSignal<
  ArchivedSpace | undefined
>(undefined)
const [lookupFailed, setLookupFailed] = createSignal(false)
const [lookupChecking, setLookupChecking] = createSignal(false)

const mocks = vi.hoisted(() => ({
  retry: vi.fn(),
  restoreMutate: vi.fn(async () => ({})),
}))

vi.mock("@capacitor/app", () => ({
  App: {
    getState: async () => ({ isActive: true }),
    addListener: async () => ({ remove: vi.fn() }),
  },
}))
vi.mock("@capacitor-firebase/messaging", () => ({
  FirebaseMessaging: { checkPermissions: vi.fn() },
}))
vi.mock("@solidjs/router", () => ({
  useLocation: () => ({
    get pathname() {
      return pathname()
    },
  }),
}))
vi.mock("@/components/CodeThreadStatusBar", () => ({ default: () => null }))
vi.mock("@tanstack/solid-query", () => ({ useQueryClient: () => ({}) }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "qa" }) }),
}))
vi.mock("@/hooks/useTOSCheck", () => ({
  useTOSCheck: () => ({
    showTOS: () => false,
    setShowTOS: vi.fn(),
    loading: false,
    hasAccepted: true,
  }),
}))
vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({
    isLoading: () => false,
    hasAccepted: () => true,
    isPromptOpen: () => false,
    ensureAIDataConsent: vi.fn(),
  }),
}))
vi.mock("@/hooks/useModal", () => ({ ModalId: {}, useModal: () => ({}) }))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => graphState,
  activeGraphCanChat: (graph: { canWrite: boolean; canChat?: boolean }) =>
    graph.canChat ?? graph.canWrite,
}))
vi.mock("@/hooks/activeGraphParam", () => ({
  activeGraphAlias: () => "client-a",
}))
vi.mock("@/hooks/useSpaceArchive", () => ({
  useActiveArchivedSpaceLookup: () => ({
    space: archivedSpace,
    failed: lookupFailed,
    checking: lookupChecking,
    retry: mocks.retry,
  }),
  useRestoreSpace: () => ({
    isPending: false,
    mutate: mocks.restoreMutate,
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ sessions: () => [], activeThreadId: () => "main" }),
}))
vi.mock("@/hooks/useRemoteSession", () => ({
  useRemoteSession: () => ({
    control: () => undefined,
    query: { isPending: false, isError: false },
  }),
}))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => false }))
vi.mock("@/lib/prefetchModals", () => ({ prefetchModals: vi.fn() }))
vi.mock("@/components/files/LibraryImageRoute", () => ({
  LibraryImageRoute: () => null,
}))
vi.mock("@/components/files/FilesDirectory", () => ({
  FilesDirectoryProvider: (props: any) => props.children,
}))
vi.mock("@/components/shell/Shell", () => ({
  default: (props: any) => props.chatFeed,
}))
vi.mock("@/components/PendingOnboardingSetups", () => ({
  default: () => <div data-testid="pending-onboarding-setups" />,
}))
vi.mock("@/components/ChatFeed", () => ({
  default: (props: any) => (
    <div>
      <div data-testid="chat-feed" />
      {props.sendMessage}
    </div>
  ),
}))
vi.mock("@/components/ChatFeedErrorBoundary", () => ({
  ChatFeedErrorBoundary: (props: any) => props.children,
}))
vi.mock("@/components/SendMessage", () => ({
  default: () => <div data-testid="send-message" />,
}))
vi.mock("@/components/RemoteControlComposer", () => ({ default: () => null }))
vi.mock("@/components/modals/CameraModal", () => ({ default: () => null }))
vi.mock("@/components/onboarding/OnboardingGate", () => ({
  default: () => null,
}))
vi.mock("@/components/NativeNotificationPermissionPrompt", () => ({
  default: () => null,
}))

describe("HomeScreen archived Space recovery and pending setups", () => {
  beforeEach(() => {
    setPathname("/")
    setGraphState({
      ready: true,
      canWrite: true,
      status: "ready",
      alias: "main",
      kgID: "",
    })
    setArchivedSpace(undefined)
    setLookupFailed(false)
    setLookupChecking(false)
    flush()
    mocks.retry.mockClear()
    mocks.restoreMutate.mockClear()
  })

  afterEach(cleanup)

  it("shows PendingOnboardingSetups on legacy /chats and hides it on /chat/archive variants", () => {
    setPathname("/chats")
    flush()
    render(() => (
      <TranslationProvider translations={{}}>
        <HomeScreen />
      </TranslationProvider>
    ))
    expect(screen.getByTestId("pending-onboarding-setups")).toBeTruthy()

    for (const archivePath of [
      "/chat/archive",
      "/chat/archive/",
      "/chat/archive/old",
    ]) {
      setPathname(archivePath)
      flush()
      expect(screen.queryByTestId("pending-onboarding-setups")).toBeNull()
    }

    // A conversation whose thread ID starts with "archive" is not the archive route.
    setPathname("/chat/archived")
    flush()
    expect(screen.getByTestId("pending-onboarding-setups")).toBeTruthy()
  })

  it("keeps ChatFeed history mounted while offering Restore Space to managers", () => {
    setGraphState({
      ready: false,
      canWrite: false,
      status: "missing",
      alias: "client-a",
      kgID: "",
    })
    setArchivedSpace({
      appID: "app_archived_1",
      kgID: "kg_archived_1",
      name: "Client A",
      slug: "client-a",
      archivedAt: "2026-11-24T00:00:00Z",
      archivedBy: "qa",
      mode: "personal",
      canRestore: true,
      canRead: true,
      owned: true,
    })
    flush()

    render(() => (
      <TranslationProvider translations={{}}>
        <HomeScreen />
      </TranslationProvider>
    ))

    expect(screen.getByTestId("chat-feed")).toBeTruthy()
    expect(screen.queryByTestId("send-message")).toBeNull()
    expect(screen.getByText("Client A is archived")).toBeTruthy()
    const restoreBtn = screen.getByRole("button", { name: "Restore Space" })
    fireEvent.click(restoreBtn)
    expect(mocks.restoreMutate).toHaveBeenCalledWith({
      appID: "app_archived_1",
      label: "Client A",
      alias: "client-a",
    })
  })

  it("keeps ChatFeed history readable for non-managers with sending disabled and offers retry on failure", () => {
    setGraphState({
      ready: false,
      canWrite: false,
      status: "missing",
      alias: "client-a",
      kgID: "",
    })
    setArchivedSpace({
      appID: "app_archived_1",
      kgID: "kg_archived_1",
      name: "Client A",
      slug: "client-a",
      archivedAt: "2026-11-24T00:00:00Z",
      archivedBy: "qa",
      mode: "shared",
      canRestore: false,
      canRead: true,
      owned: false,
    })
    flush()

    render(() => (
      <TranslationProvider translations={{}}>
        <HomeScreen />
      </TranslationProvider>
    ))

    expect(screen.getByTestId("chat-feed")).toBeTruthy()
    expect(screen.queryByTestId("send-message")).toBeNull()
    expect(screen.getByText("Client A is archived")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Restore Space" })).toBeNull()

    setArchivedSpace(undefined)
    setLookupFailed(true)
    flush()
    const retryBtn = screen.getByRole("button", { name: "Try again" })
    fireEvent.click(retryBtn)
    expect(mocks.retry).toHaveBeenCalledTimes(1)
  })
})
