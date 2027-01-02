import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { TranslationProvider } from "solid-translate"
import { afterEach, describe, expect, it, vi } from "vitest"
import HomeScreen from "./HomeScreen"

const mocks = vi.hoisted(() => {
  const stop = vi.fn()
  return { stop, refreshAfterCheckout: vi.fn(() => stop) }
})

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
  useLocation: () => ({ pathname: "/settings/usage" }),
}))
vi.mock("@/components/CodeThreadStatusBar", () => ({ default: () => null }))
vi.mock("@tanstack/solid-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
vi.mock("@/lib/checkoutReturnRefresh", () => ({
  refreshAfterCheckout: mocks.refreshAfterCheckout,
}))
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
  default: () => null,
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

const open = (url: string) => {
  window.history.replaceState({}, "", url)
  const view = render(() => (
    <TranslationProvider translations={{}}>
      <HomeScreen />
    </TranslationProvider>
  ))
  flush()
  return view
}

describe("HomeScreen after a Stripe checkout", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    window.history.replaceState({}, "", "/")
  })

  it.each(["?success=true&session_id=cs_1", "?tokenSuccess=true"])(
    "keeps re-reading the balance after returning with %s, until it unmounts",
    async (search) => {
      const view = open(`/settings/usage${search}`)
      await waitFor(() =>
        expect(mocks.refreshAfterCheckout).toHaveBeenCalledTimes(1)
      )
      expect(window.location.search).toBe("")
      expect(mocks.stop).not.toHaveBeenCalled()
      view.unmount()
      expect(mocks.stop).toHaveBeenCalledTimes(1)
    }
  )

  it.each(["", "?canceled=true", "?portalReturn=true"])(
    "does not for %j, where nothing was bought",
    async (search) => {
      open(`/settings/usage${search}`)
      await vi.dynamicImportSettled()
      expect(mocks.refreshAfterCheckout).not.toHaveBeenCalled()
    }
  )
})
