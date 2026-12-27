/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush, Show } from "solid-js"
import { TranslationProvider } from "solid-translate"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  setConversationalOnboarding,
  useShellChrome,
} from "@/components/onboarding/conversationalOnboardingState"
import TermsSendHoldSync from "@/components/onboarding/TermsSendHoldSync"
import { EmptyThread } from "@/components/shell/HomeSurface"
import {
  clearAllTermsConsentSnapshots,
  writeTermsConsentSnapshot,
} from "@/lib/tosConsentSnapshot"
import HomeScreen from "./HomeScreen"

/**
 * Verifies that a brand-new, unconsented account never flashes the full app
 * shell (left sidebar, "What's on your mind?" suggestion chips, or the
 * composer's "You're out of usage" paywall) while onboarding/consent state
 * resolves asynchronously, and that returning consented users still render the
 * shell immediately with no extra delay or remount.
 */

const state = vi.hoisted(() => ({
  uid: null as unknown as () => string | null,
  setUid: (_uid: string | null) => {},
  fetchAPI: vi.fn(),
  navigate: vi.fn(),
  openNewChat: vi.fn(),
  openMainAgent: vi.fn(),
  shellMounts: 0,
}))

const [uid, setUid] = createSignal<string | null>("new-tao-user")
state.uid = uid
state.setUid = setUid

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
  useLocation: () => ({ pathname: "/", search: "" }),
  useNavigate: () => state.navigate,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: () => false,
    user: () => {
      const current = state.uid()
      return current ? { uid: current, providerData: [] } : null
    },
  }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: state.fetchAPI,
  fetchDittoAPI: vi.fn(),
}))
vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({
    isLoading: () => false,
    hasAccepted: () => false,
    isPromptOpen: () => false,
    ensureAIDataConsent: vi.fn(),
  }),
}))
vi.mock("@/hooks/useModal", () => ({ ModalId: {}, useModal: () => ({}) }))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openNewChat: state.openNewChat,
    openMainAgent: state.openMainAgent,
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    ready: true,
    canWrite: true,
    status: "ready",
    alias: "main",
    kgID: "",
  }),
  activeGraphCanChat: () => true,
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sessions: () => [],
    activeThreadId: () => null,
    sidebarAgents: () => [],
  }),
}))
vi.mock("@/hooks/useConversationHistory", () => ({
  useOptionalConversationHistory: () => ({
    invalidateConversation: vi.fn(),
  }),
}))
vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    message: () => "",
    setMessage: vi.fn(),
    focusMainInput: vi.fn(),
    departingPrompt: () => null,
  }),
}))
vi.mock("@/hooks/useRemoteSession", () => ({
  useRemoteSession: () => ({
    control: () => undefined,
    query: { isPending: false, isError: false },
  }),
}))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => false }))
vi.mock("@/lib/prefetchModals", () => ({ prefetchModals: vi.fn() }))
vi.mock("@/components/CodeThreadStatusBar", () => ({ default: () => null }))
vi.mock("@/components/PendingOnboardingSetups", () => ({ default: () => null }))
vi.mock("@/components/files/LibraryImageRoute", () => ({
  LibraryImageRoute: () => null,
}))
vi.mock("@/components/files/FilesDirectory", () => ({
  FilesDirectoryProvider: (props: { children: unknown }) =>
    props.children as never,
}))
vi.mock("@/components/ChatFeedErrorBoundary", () => ({
  ChatFeedErrorBoundary: (props: { children: unknown }) =>
    props.children as never,
}))
vi.mock("@/components/RemoteControlComposer", () => ({ default: () => null }))
vi.mock("@/components/modals/CameraModal", () => ({ default: () => null }))
vi.mock("@/components/NativeNotificationPermissionPrompt", () => ({
  default: () => null,
}))
// Mirrors the real Shell's sidebar chrome gate and ChatFeed's EmptyThread + sendMessage slot.
vi.mock("@/components/shell/Shell", () => ({
  default: (props: { chatFeed: unknown }) => {
    state.shellMounts += 1
    const chrome = useShellChrome()
    return (
      <div data-testid="app-shell">
        <Show when={chrome.shows("sidebar")}>
          <aside data-testid="left-sidebar">
            Personal Space · Your agents · Connect apps
          </aside>
        </Show>
        <main id="main-content">{props.chatFeed as never}</main>
      </div>
    )
  },
}))
vi.mock("@/components/ChatFeed", () => ({
  default: (props: { sendMessage: unknown }) => (
    <div>
      <EmptyThread />
      {props.sendMessage as never}
    </div>
  ),
}))
// Simulates a zero-credit account (like a fresh Sign in with TAO wallet) whose
// SendMessage renders the out-of-usage paywall card whenever it mounts.
vi.mock("@/components/SendMessage", () => ({
  default: () => (
    <div data-testid="composer-usage-limit-card">
      You’re out of usage · Buy credits · Add your own API key
    </div>
  ),
}))
vi.mock("@/components/onboarding/ConversationalWelcome", () => ({
  default: (props: { phase: string }) => (
    <div data-testid="consent-card" data-phase={props.phase}>
      First, a quick yes:
    </div>
  ),
}))
vi.mock("@/components/onboarding/WelcomeModal", () => ({
  WelcomeGateModal: (props: { needsTerms: boolean; onClosed: () => void }) => (
    <div
      data-testid="welcome-modal"
      data-needs-terms={String(props.needsTerms)}
    >
      <button type="button" onClick={props.onClosed}>
        Accept welcome
      </button>
    </div>
  ),
}))

const CURRENT_TOS = {
  id: 2,
  version: "2.0",
  content: "Terms body",
  published_at: "2026-12-01T00:00:00Z",
}

const EMPTY_PROFILE = {
  exists: false,
  role: "",
  roleDetail: "",
  acquisition: {},
  lastTouch: {},
  steps: {},
  startedAt: null,
  completedAt: null,
  dismissedAt: null,
  revision: 0,
  credits: null,
}

type Resolver = (body: unknown) => void
type Rejecter = (error: unknown) => void

function createNetworkRouter() {
  const pending = new Map<
    string,
    Array<{ resolve: Resolver; reject: Rejecter }>
  >()
  state.fetchAPI.mockImplementation((url: string) => {
    const deferred = Promise.withResolvers<unknown>()
    const list = pending.get(url) ?? []
    list.push({ resolve: deferred.resolve, reject: deferred.reject })
    pending.set(url, list)
    return deferred.promise
  })
  return {
    resolve(url: string, body: unknown) {
      const list = pending.get(url)
      if (!list?.length) throw new Error(`No pending request for ${url}`)
      pending.delete(url)
      for (const item of list) item.resolve(body)
    },
    reject(url: string, error: unknown) {
      const list = pending.get(url)
      if (!list?.length) throw new Error(`No pending request for ${url}`)
      pending.delete(url)
      for (const item of list) item.reject(error)
    },
    has(url: string) {
      return (pending.get(url)?.length ?? 0) > 0
    },
  }
}

function mountApp(client?: QueryClient) {
  const queryClient =
    client ??
    new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
  const view = render(() => (
    <QueryClientProvider client={queryClient}>
      <TranslationProvider translations={{}}>
        <TermsSendHoldSync />
        <HomeScreen />
      </TranslationProvider>
    </QueryClientProvider>
  ))
  return { ...view, queryClient }
}

/**
 * Watches the rendered subtree from frame 0 to fail if any forbidden main-shell
 * element ever appears on any intermediate tick before the consent gate.
 */
function watchForShellFlash(container: HTMLElement) {
  const flashes: string[] = []
  const inspect = () => {
    if (container.querySelector('[data-testid="left-sidebar"]'))
      flashes.push("left-sidebar")
    if (container.querySelector('[data-testid="chat-empty-hero"]'))
      flashes.push("chat-empty-hero")
    if (container.querySelector('[data-testid="composer-usage-limit-card"]'))
      flashes.push("composer-usage-limit-card")
  }
  inspect()
  const observer = new MutationObserver(inspect)
  observer.observe(container, { childList: true, subtree: true })
  return {
    flashes,
    stop: () => observer.disconnect(),
  }
}

beforeEach(() => {
  localStorage.clear()
  clearAllTermsConsentSnapshots()
  setConversationalOnboarding(null, { teardown: true })
  state.fetchAPI.mockReset()
  state.navigate.mockReset()
  state.openNewChat.mockReset()
  state.openMainAgent.mockReset()
  state.shellMounts = 0
  setUid("new-tao-user")
  flush()
})

afterEach(() => {
  cleanup()
  setConversationalOnboarding(null, { teardown: true })
  localStorage.clear()
  clearAllTermsConsentSnapshots()
  flush()
})

describe("HomeScreen onboarding consent gate hold", () => {
  it("never renders the main shell, sidebar, suggestion chips, or usage paywall before conversational consent for a new unconsented account", async () => {
    const net = createNetworkRouter()
    const { container } = mountApp()
    const flashWatch = watchForShellFlash(container)

    try {
      // Frame 0: while Terms, features, and onboarding profile are still in flight,
      // render only the neutral loading state and never mount <Shell>.
      expect(state.shellMounts).toBe(0)
      expect(screen.getByRole("status", { name: "Loading" })).toBeVisible()
      expect(screen.queryByTestId("app-shell")).toBeNull()
      expect(screen.queryByTestId("left-sidebar")).toBeNull()
      expect(screen.queryByTestId("chat-empty-hero")).toBeNull()
      expect(screen.queryByTestId("composer-usage-limit-card")).toBeNull()

      // Terms settle as never accepted while features, onboarding profile, and
      // conversation count are still in flight (the 1.4s repro window).
      await waitFor(() => {
        expect(net.has("/api/v2/terms-of-service")).toBe(true)
        expect(net.has("/api/v2/users/new-tao-user/tos-status")).toBe(true)
      })
      net.resolve("/api/v2/terms-of-service", CURRENT_TOS)
      net.resolve("/api/v2/users/new-tao-user/tos-status", {
        has_accepted: false,
        ever_accepted: false,
      })
      await waitFor(() => {
        expect(net.has("/api/v2/users/new-tao-user/conversation-count")).toBe(
          true
        )
      })
      expect(screen.getByRole("status", { name: "Loading" })).toBeVisible()
      expect(state.shellMounts).toBe(0)
      expect(screen.queryByTestId("app-shell")).toBeNull()
      expect(screen.queryByTestId("left-sidebar")).toBeNull()
      expect(screen.queryByTestId("chat-empty-hero")).toBeNull()
      expect(screen.queryByTestId("composer-usage-limit-card")).toBeNull()

      // Now features, onboarding profile, and conversation count settle.
      net.resolve("/api/v5/features", {
        features: { conversational_onboarding: true },
      })
      net.resolve("/api/v5/onboarding/profile", EMPTY_PROFILE)
      net.resolve("/api/v2/users/new-tao-user/conversation-count", { count: 0 })

      // First visible shell paint is the conversational consent screen directly:
      // consent card + locked composer, no sidebar, no chips, no usage paywall.
      const card = await screen.findByTestId("consent-card")
      expect(card).toHaveAttribute("data-phase", "consent")
      expect(screen.getByTestId("composer-awaiting-consent")).toBeVisible()
      expect(screen.queryByTestId("left-sidebar")).toBeNull()
      expect(screen.queryByTestId("chat-empty-hero")).toBeNull()
      expect(screen.queryByTestId("composer-usage-limit-card")).toBeNull()
      expect(state.openNewChat).toHaveBeenCalledTimes(1)
      expect(state.shellMounts).toBe(1)
      expect(flashWatch.flashes).toEqual([])
    } finally {
      flashWatch.stop()
    }
  })

  it("holds the shell behind a neutral backdrop when the legacy WelcomeGateModal collects consent", async () => {
    setUid("new-legacy-user")
    flush()
    const net = createNetworkRouter()
    const { container } = mountApp()
    const flashWatch = watchForShellFlash(container)

    try {
      expect(state.shellMounts).toBe(0)
      expect(screen.getByRole("status", { name: "Loading" })).toBeVisible()
      await waitFor(() => {
        expect(net.has("/api/v2/terms-of-service")).toBe(true)
        expect(net.has("/api/v2/users/new-legacy-user/tos-status")).toBe(true)
        expect(net.has("/api/v5/features")).toBe(true)
        expect(net.has("/api/v5/onboarding/profile")).toBe(true)
      })
      net.resolve("/api/v2/terms-of-service", CURRENT_TOS)
      net.resolve("/api/v2/users/new-legacy-user/tos-status", {
        has_accepted: false,
        ever_accepted: false,
      })
      net.resolve("/api/v5/features", {
        features: { conversational_onboarding: false },
      })
      net.resolve("/api/v5/onboarding/profile", EMPTY_PROFILE)
      await waitFor(() => {
        expect(
          net.has("/api/v2/users/new-legacy-user/conversation-count")
        ).toBe(true)
      })
      net.resolve("/api/v2/users/new-legacy-user/conversation-count", {
        count: 0,
      })

      const modal = await screen.findByTestId("welcome-modal")
      expect(modal).toHaveAttribute("data-needs-terms", "true")
      expect(screen.getByTestId("consent-gate")).toBeVisible()
      expect(screen.queryByRole("status", { name: "Loading" })).toBeNull()
      expect(screen.queryByTestId("app-shell")).toBeNull()
      expect(state.shellMounts).toBe(0)
      expect(flashWatch.flashes).toEqual([])
    } finally {
      flashWatch.stop()
    }
  })

  it("keeps the shell unmounted while redirecting an unconsented account to /onboarding", async () => {
    setUid("reaccept-redirect-user")
    flush()
    const net = createNetworkRouter()
    const { container } = mountApp()
    const flashWatch = watchForShellFlash(container)

    try {
      expect(state.shellMounts).toBe(0)
      expect(screen.getByRole("status", { name: "Loading" })).toBeVisible()
      await waitFor(() => {
        expect(net.has("/api/v2/terms-of-service")).toBe(true)
        expect(net.has("/api/v2/users/reaccept-redirect-user/tos-status")).toBe(
          true
        )
        expect(net.has("/api/v5/features")).toBe(true)
        expect(net.has("/api/v5/onboarding/profile")).toBe(true)
      })
      net.resolve("/api/v2/terms-of-service", CURRENT_TOS)
      net.resolve("/api/v2/users/reaccept-redirect-user/tos-status", {
        has_accepted: false,
        ever_accepted: true,
        tos_version: "1.0",
      })
      net.resolve("/api/v5/features", {
        features: { conversational_onboarding: false },
      })
      net.resolve("/api/v5/onboarding/profile", {
        ...EMPTY_PROFILE,
        exists: true,
        completedAt: "2026-09-01T00:00:00Z",
      })

      await waitFor(() => {
        expect(state.navigate).toHaveBeenCalledWith("/onboarding?return=%2F", {
          replace: true,
        })
      })
      expect(state.shellMounts).toBe(0)
      expect(screen.queryByTestId("app-shell")).toBeNull()
      expect(flashWatch.flashes).toEqual([])
    } finally {
      flashWatch.stop()
    }
  })

  it("holds the shell and opens directly on the reconsent card when an account owes a newer Terms version", async () => {
    setUid("reconsent-user")
    writeTermsConsentSnapshot("reconsent-user", "owed")
    flush()
    const net = createNetworkRouter()
    const { container } = mountApp()
    const flashWatch = watchForShellFlash(container)

    try {
      expect(state.shellMounts).toBe(0)
      expect(screen.getByRole("status", { name: "Loading" })).toBeVisible()
      await waitFor(() => {
        expect(net.has("/api/v2/terms-of-service")).toBe(true)
        expect(net.has("/api/v2/users/reconsent-user/tos-status")).toBe(true)
        expect(net.has("/api/v5/features")).toBe(true)
        expect(net.has("/api/v5/onboarding/profile")).toBe(true)
      })
      net.resolve("/api/v2/terms-of-service", CURRENT_TOS)
      net.resolve("/api/v2/users/reconsent-user/tos-status", {
        has_accepted: false,
        ever_accepted: true,
        tos_version: "1.0",
      })
      net.resolve("/api/v5/features", {
        features: { conversational_onboarding: true },
      })
      net.resolve("/api/v5/onboarding/profile", {
        ...EMPTY_PROFILE,
        exists: true,
        completedAt: "2026-09-01T00:00:00Z",
      })

      const card = await screen.findByTestId("consent-card")
      expect(card).toHaveAttribute("data-phase", "reconsent")
      expect(screen.getByTestId("composer-awaiting-consent")).toBeVisible()
      expect(screen.queryByTestId("chat-empty-hero")).toBeNull()
      expect(screen.queryByTestId("composer-usage-limit-card")).toBeNull()
      expect(state.openNewChat).toHaveBeenCalledTimes(1)
      expect(state.shellMounts).toBe(1)
      expect(
        flashWatch.flashes.filter(
          (tag) =>
            tag === "chat-empty-hero" || tag === "composer-usage-limit-card"
        )
      ).toEqual([])
    } finally {
      flashWatch.stop()
    }
  })

  it("renders the full shell on frame 0 for a returning consented user and never remounts on background refetch", async () => {
    setUid("returning-user")
    writeTermsConsentSnapshot("returning-user", "consented", "2.0")
    flush()
    const net = createNetworkRouter()
    const { queryClient } = mountApp()

    // Frame 0: straight to the full shell before any network call settles.
    const initialShell = screen.getByTestId("app-shell")
    expect(initialShell).toBeVisible()
    expect(screen.getByTestId("left-sidebar")).toBeVisible()
    expect(screen.getByTestId("chat-empty-hero")).toBeVisible()
    expect(screen.queryByRole("status", { name: "Loading" })).toBeNull()

    await waitFor(() => {
      expect(net.has("/api/v2/terms-of-service")).toBe(true)
      expect(net.has("/api/v2/users/returning-user/tos-status")).toBe(true)
      expect(net.has("/api/v5/features")).toBe(true)
      expect(net.has("/api/v5/onboarding/profile")).toBe(true)
    })
    net.resolve("/api/v2/terms-of-service", CURRENT_TOS)
    net.resolve("/api/v2/users/returning-user/tos-status", {
      has_accepted: true,
      ever_accepted: true,
      tos_version: "2.0",
    })
    net.resolve("/api/v5/features", {
      features: { conversational_onboarding: true },
    })
    net.resolve("/api/v5/onboarding/profile", {
      ...EMPTY_PROFILE,
      exists: true,
      completedAt: "2026-10-01T00:00:00Z",
    })

    await waitFor(() =>
      expect(
        queryClient.getQueryState(["tosStatus", "returning-user"])?.status
      ).toBe("success")
    )
    // Background refetch must keep the exact same shell DOM node mounted.
    void queryClient.refetchQueries({
      queryKey: ["tosStatus", "returning-user"],
    })
    flush()
    expect(screen.getByTestId("app-shell")).toBe(initialShell)
    expect(state.shellMounts).toBe(1)
    expect(screen.queryByRole("status", { name: "Loading" })).toBeNull()
  })

  it("renders the full shell on frame 0 when the query cache already holds accepted Terms (no localStorage hint)", () => {
    setUid("cached-consented-user")
    flush()
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(["termsOfService", undefined], CURRENT_TOS)
    client.setQueryData(["tosStatus", "cached-consented-user"], {
      has_accepted: true,
      ever_accepted: true,
      tos_version: "2.0",
    })
    createNetworkRouter()
    mountApp(client)

    expect(state.shellMounts).toBe(1)
    expect(screen.getByTestId("app-shell")).toBeVisible()
    expect(screen.getByTestId("left-sidebar")).toBeVisible()
    expect(screen.getByTestId("chat-empty-hero")).toBeVisible()
    expect(screen.queryByRole("status", { name: "Loading" })).toBeNull()
  })

  it("holds the shell again when switching in-app from a consented account to a brand-new unconsented account", async () => {
    setUid("consented-a")
    writeTermsConsentSnapshot("consented-a", "consented", "2.0")
    flush()
    const net = createNetworkRouter()
    const { container } = mountApp()

    expect(screen.getByTestId("app-shell")).toBeVisible()
    expect(screen.getByTestId("left-sidebar")).toBeVisible()

    // Switch to brand-new unconsented account B.
    setUid("fresh-b")
    flush()
    const flashWatch = watchForShellFlash(container)
    try {
      expect(screen.getByRole("status", { name: "Loading" })).toBeVisible()
      expect(screen.queryByTestId("app-shell")).toBeNull()

      await waitFor(() => {
        expect(net.has("/api/v2/terms-of-service")).toBe(true)
        expect(net.has("/api/v2/users/fresh-b/tos-status")).toBe(true)
        expect(net.has("/api/v5/features")).toBe(true)
        expect(net.has("/api/v5/onboarding/profile")).toBe(true)
      })
      net.resolve("/api/v2/terms-of-service", CURRENT_TOS)
      net.resolve("/api/v2/users/fresh-b/tos-status", {
        has_accepted: false,
        ever_accepted: false,
      })
      net.resolve("/api/v5/features", {
        features: { conversational_onboarding: true },
      })
      net.resolve("/api/v5/onboarding/profile", EMPTY_PROFILE)
      await waitFor(() => {
        expect(net.has("/api/v2/users/fresh-b/conversation-count")).toBe(true)
      })
      net.resolve("/api/v2/users/fresh-b/conversation-count", { count: 0 })

      const card = await screen.findByTestId("consent-card")
      expect(card).toHaveAttribute("data-phase", "consent")
      expect(screen.getByTestId("composer-awaiting-consent")).toBeVisible()
      expect(flashWatch.flashes).toEqual([])
    } finally {
      flashWatch.stop()
    }
  })

  it("opens Home with TermsReadHint instead of hanging forever if the Terms request fails", async () => {
    setUid("offline-user")
    flush()
    const net = createNetworkRouter()
    mountApp()

    expect(screen.getByRole("status", { name: "Loading" })).toBeVisible()
    await waitFor(() => {
      expect(net.has("/api/v2/users/offline-user/tos-status")).toBe(true)
    })
    net.reject("/api/v2/users/offline-user/tos-status", new Error("HTTP 500"))

    expect(await screen.findByTestId("terms-read-hint")).toBeVisible()
    expect(screen.queryByTestId("composer-usage-limit-card")).toBeNull()
  })

  it("offers no composer offline to an account not known to have agreed", async () => {
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
    try {
      setUid("unknown-offline")
      flush()
      const net = createNetworkRouter()
      mountApp()
      await waitFor(() => {
        expect(net.has("/api/v2/users/unknown-offline/tos-status")).toBe(true)
      })
      net.reject(
        "/api/v2/users/unknown-offline/tos-status",
        new Error("Failed to fetch")
      )
      expect((await screen.findByTestId("offline-hint")).textContent).toBe(
        "You're offline"
      )
      expect(screen.queryByTestId("composer-usage-limit-card")).toBeNull()
    } finally {
      onLine.mockRestore()
    }
  })

  it("keeps the composer for a returning account opened offline, and blames the connection", async () => {
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
    try {
      writeTermsConsentSnapshot("returning-offline", "consented", "2.0")
      setUid("returning-offline")
      flush()
      const net = createNetworkRouter()
      mountApp()
      await waitFor(() => {
        expect(net.has("/api/v2/users/returning-offline/tos-status")).toBe(true)
      })
      net.reject(
        "/api/v2/users/returning-offline/tos-status",
        new Error("Failed to fetch")
      )

      expect(await screen.findByTestId("offline-hint")).toBeVisible()
      const composer = screen.getByTestId("composer-usage-limit-card")
      expect(screen.queryByTestId("terms-read-hint")).toBeNull()
      expect(screen.getByTestId("composer-usage-limit-card")).toBe(composer)

      // Back online, the hint shows the read has failed: the same composer stays.
      onLine.mockReturnValue(true)
      window.dispatchEvent(new Event("online"))
      flush()
      expect(await screen.findByTestId("terms-read-hint")).toBeVisible()
      expect(screen.queryByTestId("offline-hint")).toBeNull()
      expect(screen.getByTestId("composer-usage-limit-card")).toBe(composer)
    } finally {
      onLine.mockRestore()
    }
  })
})
