import { Route, Router } from "@solidjs/router"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { Component, JSX, lazy, onCleanup, onMount, Suspense } from "solid-js"
import { Portal } from "solid-js/web"
import { Toaster } from "sonner-solid"
import ComposeModal from "@/components/modals/ComposeModal"
import MemoryNodeModal from "@/components/modals/MemoryNodeModal"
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

// Lazy load heavy modals (prefetched after initial load)
const ImageViewer = lazy(() => import("@/components/modals/ImageViewer"))
const Settings = lazy(() => import("@/components/modals/Settings"))
const MemoriesDashboardOverlay = lazy(
  () => import("@/components/modals/MemoriesDashboard/MemoriesDashboardOverlay")
)
const MemoryNetwork = lazy(() => import("@/components/modals/MemoryNetwork"))
const PersonalityAssessmentOverlay = lazy(
  () =>
    import(
      "@/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay"
    )
)

const modalRegistry: ModalRegistry = {
  imageViewer: {
    component: () => (
      <Suspense>
        <ImageViewer />
      </Suspense>
    ),
  },
  settings: {
    component: () => (
      <Suspense>
        <Settings />
      </Suspense>
    ),
  },
  memories: {
    component: () => (
      <Suspense>
        <MemoriesDashboardOverlay />
      </Suspense>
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
    component: () => (
      <Suspense>
        <PersonalityAssessmentOverlay />
      </Suspense>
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
