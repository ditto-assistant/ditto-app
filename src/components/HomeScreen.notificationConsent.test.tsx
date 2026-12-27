import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { TranslationProvider } from "solid-translate"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import HomeScreen from "./HomeScreen"
import { resetNativeNotificationPromptForTests } from "./NativeNotificationPermissionPrompt"

const mocks = vi.hoisted(() => ({
  tosLoading: () => true,
  tosAccepted: () => false,
  tosOpen: () => false,
  aiLoading: () => true,
  aiAccepted: () => false,
  aiOpen: () => false,
  check: vi.fn(),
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
vi.mock("@tanstack/solid-query", () => ({ useQueryClient: () => ({}) }))
vi.mock("@/hooks/useModal", () => ({ ModalId: {}, useModal: () => ({}) }))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({}),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ready: true, canWrite: true }),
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
vi.mock("@/hooks/useWhatsNew", () => ({
  default: () => ({ openWhatsNew: vi.fn() }),
}))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => true }))
vi.mock("@/lib/prefetchModals", () => ({ prefetchModals: vi.fn() }))
vi.mock("@/lib/updateService", () => ({ getUpdateState: () => ({}) }))
vi.mock("@/components/files/LibraryImageRoute", () => ({
  LibraryImageRoute: () => null,
}))
vi.mock("@/components/files/FilesDirectory", () => ({
  FilesDirectoryProvider: (props: any) => props.children,
}))
vi.mock("@/components/shell/Shell", () => ({ default: () => null }))
vi.mock("@/components/PendingOnboardingSetups", () => ({ default: () => null }))
vi.mock("@/components/ChatFeed", () => ({ default: () => null }))
vi.mock("@/components/ChatFeedErrorBoundary", () => ({
  ChatFeedErrorBoundary: (props: any) => props.children,
}))
vi.mock("@/components/SendMessage", () => ({ default: () => null }))
vi.mock("@/components/RemoteControlComposer", () => ({ default: () => null }))
vi.mock("@/components/modals/CameraModal", () => ({ default: () => null }))
vi.mock("@/components/onboarding/OnboardingGate", () => ({
  default: () => null,
}))

beforeEach(() => {
  localStorage.clear()
  resetNativeNotificationPromptForTests()
  mocks.check.mockResolvedValue({ receive: "prompt" })
})
afterEach(cleanup)

it("waits for loaded, accepted consent and both dialogs to close without spending the launch prompt", async () => {
  const [tosLoading, setTosLoading] = createSignal(true)
  const [tosAccepted, setTosAccepted] = createSignal(false)
  const [tosOpen, setTosOpen] = createSignal(false)
  const [aiLoading, setAiLoading] = createSignal(true)
  const [aiAccepted, setAiAccepted] = createSignal(false)
  const [aiOpen, setAiOpen] = createSignal(false)
  Object.assign(mocks, {
    tosLoading,
    tosAccepted,
    tosOpen,
    aiLoading,
    aiAccepted,
    aiOpen,
  })
  render(() => (
    <TranslationProvider translations={{}}>
      <HomeScreen />
    </TranslationProvider>
  ))
  await waitFor(() => expect(mocks.check).toHaveBeenCalled())
  flush()
  expect(screen.queryByRole("dialog")).toBeNull()

  setTosLoading(false)
  setAiLoading(false)
  flush()
  expect(screen.queryByRole("dialog")).toBeNull()
  setTosOpen(true)
  setTosAccepted(true)
  flush()
  expect(screen.queryByRole("dialog")).toBeNull()
  // Terms save first. AI consent may still be pending or fail at this point.
  setTosOpen(false)
  flush()
  expect(screen.queryByRole("dialog")).toBeNull()
  setAiOpen(true)
  setAiAccepted(true)
  flush()
  expect(screen.queryByRole("dialog")).toBeNull()
  setTosOpen(true)
  setAiOpen(false)
  flush()
  expect(screen.queryByRole("dialog")).toBeNull()
  setTosOpen(false)
  expect(
    await screen.findByRole("button", { name: "Allow notifications" })
  ).toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "Not now" }))
  setTosOpen(true)
  setTosOpen(false)
  flush()
  expect(screen.queryByRole("dialog")).toBeNull()
})
