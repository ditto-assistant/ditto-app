import { Route, Router } from "@solidjs/router"
import { QueryClientProvider } from "@tanstack/solid-query"
import { Brain, Image, Network } from "lucide-solid"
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
import SettingsSkeleton from "@/components/modals/skeletons/SettingsSkeleton"
import TokenModal from "@/components/modals/TokenModal"
import { RouterErrorBoundary } from "@/components/RouterErrorBoundary"
import AppSkeleton from "@/components/skeletons/AppSkeleton"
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
import { queryClient } from "./lib/queryClient"

// Defer service worker registration to avoid blocking Firebase auth
// Firebase uses IndexedDB for auth persistence, and competing IndexedDB access
// from service worker registration can delay auth resolution by 20+ seconds
if (typeof window !== "undefined") {
  // Use requestIdleCallback to defer until browser is idle
  // Falls back to setTimeout for browsers without requestIdleCallback
  const deferInit = window.requestIdleCallback || ((cb) => setTimeout(cb, 1000))
  deferInit(() => {
    initUpdateService()
  })
}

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

// Note: All heavy modal components are loaded via LazyShow for instant skeleton display
// This prevents internal data fetches from blocking skeleton rendering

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
    <SettingsSkeleton />
  </Modal>
)

// Full skeleton modal for Personality which renders its own Modal internally
const PersonalitySkeletonModal = () => (
  <Modal id="personalityAssessments" title="How Well Does Ditto Know You?">
    <PersonalitySkeleton />
  </Modal>
)

// Skeleton for ImageViewer - shows placeholder for media content area
const ImageViewerSkeletonModal = () => (
  <Modal id="imageViewer" title="Image Preview">
    <div class="flex flex-col h-full items-center justify-center p-4 min-h-[400px]">
      {/* Media placeholder */}
      <div class="relative w-full max-w-md aspect-square bg-muted/60 rounded-lg animate-[pulse_2s_ease-in-out_infinite] flex items-center justify-center">
        <Image class="h-16 w-16 text-muted-foreground/40" />
      </div>
      {/* Controls placeholder */}
      <div class="flex gap-2 mt-4">
        <div class="h-9 w-9 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
        <div class="h-9 w-9 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
        <div class="h-9 w-9 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
      </div>
    </div>
  </Modal>
)

// Skeleton for MemoryNetwork - shows placeholder graph nodes structure
const MemoryNetworkSkeletonModal = () => (
  <Modal id="memoryNetwork" title="Memory Network">
    <div class="flex flex-col h-full min-h-[500px] bg-background p-4">
      {/* Graph visualization placeholder */}
      <div class="flex-1 relative flex items-center justify-center">
        {/* Central node */}
        <div class="absolute h-16 w-16 bg-muted/60 rounded-full animate-[pulse_2s_ease-in-out_infinite] flex items-center justify-center">
          <Network class="h-6 w-6 text-muted-foreground/40" />
        </div>
        {/* Orbiting nodes */}
        <div class="absolute top-1/4 left-1/4 h-10 w-10 bg-muted/60 rounded-full animate-[pulse_2s_ease-in-out_infinite]" />
        <div class="absolute top-1/4 right-1/4 h-10 w-10 bg-muted/60 rounded-full animate-[pulse_2s_ease-in-out_infinite]" />
        <div class="absolute bottom-1/4 left-1/3 h-8 w-8 bg-muted/60 rounded-full animate-[pulse_2s_ease-in-out_infinite]" />
        <div class="absolute bottom-1/4 right-1/3 h-8 w-8 bg-muted/60 rounded-full animate-[pulse_2s_ease-in-out_infinite]" />
        <div class="absolute top-1/3 left-1/6 h-6 w-6 bg-muted/60 rounded-full animate-[pulse_2s_ease-in-out_infinite]" />
        <div class="absolute bottom-1/3 right-1/6 h-6 w-6 bg-muted/60 rounded-full animate-[pulse_2s_ease-in-out_infinite]" />
        {/* Connection lines placeholder */}
        <div class="absolute inset-0 flex items-center justify-center">
          <div class="h-40 w-40 border-2 border-dashed border-muted/40 rounded-full animate-[pulse_2s_ease-in-out_infinite]" />
          <div class="absolute h-64 w-64 border border-dashed border-muted/30 rounded-full animate-[pulse_2s_ease-in-out_infinite]" />
        </div>
      </div>
      {/* Loading text */}
      <div class="flex items-center justify-center gap-2 text-muted-foreground">
        <div class="h-4 w-40 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
      </div>
    </div>
  </Modal>
)

/**
 * LazyShow - Load a component lazily with Show for fallback handling.
 * Uses createResource to load the module and Show to display the fallback
 * until the module is loaded.
 */
function LazyShow<T extends Component>(props: {
  load: () => Promise<{ default: T }>
  fallback: JSX.Element
  children: (Comp: T) => JSX.Element
}) {
  const [mod] = createResource(props.load)

  return (
    <Show when={mod()} fallback={props.fallback}>
      {(m) => props.children(m().default)}
    </Show>
  )
}

const modalRegistry: ModalRegistry = {
  imageViewer: {
    // ImageViewer - use LazyShow so only chunk load shows skeleton
    component: () => (
      <LazyShow
        load={() => import("@/components/modals/ImageViewer")}
        fallback={<ImageViewerSkeletonModal />}
      >
        {(ImageViewer) => <ImageViewer />}
      </LazyShow>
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
    // MemoryNetwork - use LazyShow so only chunk load shows skeleton
    component: () => (
      <LazyShow
        load={() => import("@/components/modals/MemoryNetwork")}
        fallback={<MemoryNetworkSkeletonModal />}
      >
        {(MemoryNetwork) => <MemoryNetwork />}
      </LazyShow>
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
                                                  fallback={<AppSkeleton />}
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
