import { Route, Router } from "@solidjs/router"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { Brain } from "lucide-solid"
import {
  Component,
  createResource,
  JSX,
  lazy,
  onCleanup,
  onMount,
  Show,
  Suspense,
} from "solid-js"
import { Portal } from "solid-js/web"
import { Toaster } from "sonner-solid"
import ComposeModal from "@/components/modals/ComposeModal"
import LazyModal from "@/components/modals/LazyModal"
import MemoryNodeModal from "@/components/modals/MemoryNodeModal"
import Modal from "@/components/modals/Modal"
import MemoriesSkeleton from "@/components/modals/skeletons/MemoriesSkeleton"
import PersonalitySkeleton from "@/components/modals/skeletons/PersonalitySkeleton"
import TokenModal from "@/components/modals/TokenModal"
import { RouterErrorBoundary } from "@/components/RouterErrorBoundary"
import { ThemeProvider } from "@/components/theme-provider"
import UpdateNotification from "@/components/UpdateNotification"
import FullScreenSpinner from "@/components/ui/loading/LoadingSpinner"
import WhatsNew from "@/components/WhatsNew/WhatsNew"
import { ComposeProvider } from "@/contexts/ComposeContext"
import { MemorySyncProvider } from "@/contexts/MemorySyncContext"
import AuthenticatedRoute from "@/hooks/AuthenticatedRoute"
import { AuthProvider } from "@/hooks/useAuth"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import { FontSizeProvider } from "@/hooks/useFontSize"
import { ImageViewerProvider } from "@/hooks/useImageViewer"
import useLazyLoadErrorHandler from "@/hooks/useLazyLoadErrorHandler"
import { MemoryCountProvider } from "@/hooks/useMemoryCount"
import { MemoryNetworkProvider } from "@/hooks/useMemoryNetwork"
import {
  MemoryLinkHandler,
  MemoryNodeViewerProvider,
} from "@/hooks/useMemoryNodeViewer"
import { ModalProvider, ModalRegistry } from "@/hooks/useModal"
import { ModelPreferencesProvider } from "@/hooks/useModelPreferences"
import { PromptStorageProvider } from "@/hooks/usePromptStorage"
import { ReadAloudProvider } from "@/hooks/useReadAloud"
import { ServicesProvider } from "@/hooks/useServices"
import { applyPlatformClasses, getPlatformInfo } from "@/lib/platform"
import { initUpdateService } from "@/lib/updateService"
import Layout from "./components/ui/Layout"
import { ConversationProvider } from "./hooks/useConversationHistory"

initUpdateService()

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 5 * 60 * 1000, // 5 minutes
    },
  },
})

const AppErrorBoundary: Component<{ children: JSX.Element }> = (props) => {
  const { ErrorBoundaryWrapper, isOutdated } = useLazyLoadErrorHandler()
  if (isOutdated()) {
    return <UpdateNotification />
  }
  return <ErrorBoundaryWrapper>{props.children}</ErrorBoundaryWrapper>
}

// Lazy load route components
const Login = lazy(() => import("@/components/Login"))
const HomeScreen = lazy(() => import("@/components/HomeScreen"))

// Lazy load heavy modal CONTENT components (prefetched after initial load)
// Modal shells appear instantly with skeletons, content loads lazily
// Note: Settings, MemoriesDashboardContent, and PersonalityAssessmentOverlay
// are loaded via LazyShow/LazyModal load props for instant skeleton display
const ImageViewer = lazy(() => import("@/components/modals/ImageViewer"))
const MemoryNetwork = lazy(() => import("@/components/modals/MemoryNetwork"))

// Simple inline skeleton content - subtle opacity animation, no scaling
const SimpleSkeleton = () => (
  <div class="p-4 space-y-4">
    <div class="h-4 bg-muted/60 rounded w-3/4 animate-[pulse_2s_ease-in-out_infinite]" />
    <div class="h-4 bg-muted/60 rounded w-1/2 animate-[pulse_2s_ease-in-out_infinite]" />
    <div class="space-y-3 mt-6">
      <div class="h-12 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
      <div class="h-12 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
      <div class="h-12 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
    </div>
  </div>
)

// Full skeleton modal for Settings which renders its own Modal internally
const SettingsSkeletonModal = () => (
  <Modal id="settings" title="Settings">
    <SimpleSkeleton />
  </Modal>
)

// Full skeleton modal for Personality which renders its own Modal internally
const PersonalitySkeletonModal = () => (
  <Modal id="personalityAssessments" title="How Well Does Ditto Know You?">
    <PersonalitySkeleton />
  </Modal>
)

/**
 * LazyShow - Load a component without Suspense catching internal async operations.
 * Uses createResource with suspense:false so only the chunk load shows skeleton,
 * not the component's internal data fetches.
 */
function LazyShow<T extends Component>(props: {
  load: () => Promise<{ default: T }>
  fallback: JSX.Element
  children: (Comp: T) => JSX.Element
}) {
  const [mod] = createResource(props.load, { suspense: false })

  return (
    <Show when={mod()} fallback={props.fallback}>
      {(m) => props.children(m().default)}
    </Show>
  )
}

const modalRegistry: ModalRegistry = {
  imageViewer: {
    component: () => (
      <Suspense>
        <ImageViewer />
      </Suspense>
    ),
  },
  settings: {
    // Settings - use LazyShow so only chunk load shows skeleton, not internal data fetches
    component: () => (
      <LazyShow
        load={() => import("@/components/modals/Settings")}
        fallback={<SettingsSkeletonModal />}
      >
        {(Settings) => <Settings />}
      </LazyShow>
    ),
  },
  memories: {
    // Memories - use LazyShow since MemoriesDashboardOverlay renders its own Modal
    // with lifted state for layout mode and header buttons
    component: () => (
      <LazyShow
        load={() =>
          import(
            "@/components/modals/MemoriesDashboard/MemoriesDashboardOverlay"
          )
        }
        fallback={
          <Modal
            id="memories"
            title="Neural Memory Network"
            icon={<Brain class="h-5 w-5 text-cyan-500" />}
          >
            <MemoriesSkeleton />
          </Modal>
        }
      >
        {(MemoriesOverlay) => <MemoriesOverlay />}
      </LazyShow>
    ),
  },
  memoryNetwork: {
    component: () => (
      <Suspense>
        <MemoryNetwork />
      </Suspense>
    ),
  },
  memoryNodeViewer: {
    component: () => <MemoryNodeModal />,
  },
  personalityAssessments: {
    // Personality - use LazyShow so only chunk load shows skeleton, not internal data fetches
    component: () => (
      <LazyShow
        load={() =>
          import(
            "@/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay"
          )
        }
        fallback={<PersonalitySkeletonModal />}
      >
        {(PersonalityOverlay) => <PersonalityOverlay />}
      </LazyShow>
    ),
  },
  whatsNew: {
    component: () => <WhatsNew />,
  },
  tokenCheckout: {
    component: () => <TokenModal />,
  },
}

// Component to handle dynamic toast offset based on PWA vs web and screen size
const ToasterWrapper = () => {
  const { isPWA } = getPlatformInfo()
  const isSmallScreen = window.innerHeight < 700
  // PWA needs more offset to clear iOS safe area (status bar/notch)
  const offset = isPWA ? (isSmallScreen ? 120 : 120) : isSmallScreen ? 50 : 50

  return (
    <Portal mount={document.getElementById("toast-root")!}>
      <Toaster position="top-center" closeButton richColors offset={offset} />
    </Portal>
  )
}

function App() {
  // PWA viewport height fix - recalculate --vh CSS variable for Android PWA
  // where 100dvh doesn't update correctly after app refresh/update
  onMount(() => {
    // Apply platform-specific classes for CSS targeting (iOS vs Android viewport units)
    applyPlatformClasses()

    const updateHeight = () => {
      const vh = window.innerHeight * 0.01
      document.documentElement.style.setProperty("--vh", `${vh}px`)
    }

    // Initial calculation
    updateHeight()

    // After-update hack: recalculate after browser chrome settles
    const timeoutId = setTimeout(updateHeight, 500)

    // Event listeners for resize scenarios
    window.addEventListener("resize", updateHeight)
    window.addEventListener("orientationchange", updateHeight)

    // VisualViewport API (better for mobile keyboard and chrome adjustments)
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", updateHeight)
    }

    onCleanup(() => {
      clearTimeout(timeoutId)
      window.removeEventListener("resize", updateHeight)
      window.removeEventListener("orientationchange", updateHeight)
      if (window.visualViewport) {
        window.visualViewport.removeEventListener("resize", updateHeight)
      }
    })
  })

  // iOS-specific keyboard handling - separate from Android --vh fix
  // Detects keyboard open/close and adjusts layout to prevent viewport scrolling
  onMount(() => {
    const { isIOS } = getPlatformInfo()
    if (!isIOS || !window.visualViewport) return

    let initialHeight = window.visualViewport.height

    const handleKeyboard = () => {
      const vv = window.visualViewport
      if (!vv) return

      const keyboardHeight = initialHeight - vv.height
      const isKeyboardOpen = keyboardHeight > 150 // MIN_KEYBOARD_HEIGHT threshold

      // Set CSS variable for keyboard height
      document.documentElement.style.setProperty(
        "--ios-keyboard-height",
        isKeyboardOpen ? `${keyboardHeight}px` : "0px"
      )

      // Toggle class for CSS targeting
      document.body.classList.toggle("ios-keyboard-open", isKeyboardOpen)
    }

    window.visualViewport.addEventListener("resize", handleKeyboard)

    onCleanup(() => {
      window.visualViewport?.removeEventListener("resize", handleKeyboard)
      document.body.classList.remove("ios-keyboard-open")
    })
  })

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <MemoryCountProvider>
          <ModelPreferencesProvider>
            <ImageViewerProvider>
              <ThemeProvider defaultTheme="system" storageKey="ditto-ui-theme">
                <FontSizeProvider>
                  <ConfirmationDialogProvider>
                    <MemoryNetworkProvider>
                      <ConversationProvider>
                        <ServicesProvider>
                          <PromptStorageProvider>
                            <ComposeProvider>
                              <MemorySyncProvider>
                                <ReadAloudProvider>
                                  <MemoryNodeViewerProvider>
                                    <ModalProvider registry={modalRegistry}>
                                      <MemoryLinkHandler />
                                      <ComposeModal />
                                      <AppErrorBoundary>
                                        <Router>
                                          <Route
                                            path="/"
                                            component={(props) => (
                                              <RouterErrorBoundary>
                                                {props.children}
                                              </RouterErrorBoundary>
                                            )}
                                          >
                                            <Route
                                              path="/login"
                                              component={() => (
                                                <Layout class="login-layout">
                                                  <Suspense
                                                    fallback={
                                                      <FullScreenSpinner />
                                                    }
                                                  >
                                                    <Login />
                                                  </Suspense>
                                                </Layout>
                                              )}
                                            />
                                            <Route
                                              path="/"
                                              component={() => (
                                                <Suspense
                                                  fallback={
                                                    <FullScreenSpinner />
                                                  }
                                                >
                                                  <AuthenticatedRoute>
                                                    <Layout class="main-layout">
                                                      <HomeScreen />
                                                    </Layout>
                                                  </AuthenticatedRoute>
                                                </Suspense>
                                              )}
                                            />
                                          </Route>
                                        </Router>
                                      </AppErrorBoundary>
                                      <UpdateNotification />
                                      <ToasterWrapper />
                                    </ModalProvider>
                                  </MemoryNodeViewerProvider>
                                </ReadAloudProvider>
                              </MemorySyncProvider>
                            </ComposeProvider>
                          </PromptStorageProvider>
                        </ServicesProvider>
                      </ConversationProvider>
                    </MemoryNetworkProvider>
                  </ConfirmationDialogProvider>
                </FontSizeProvider>
              </ThemeProvider>
            </ImageViewerProvider>
          </ModelPreferencesProvider>
        </MemoryCountProvider>
      </AuthProvider>
    </QueryClientProvider>
  )
}

export default App
