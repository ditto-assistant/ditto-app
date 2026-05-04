import { Route, Router } from "@solidjs/router"
import { SolidQueryDevtools } from "@tanstack/solid-query-devtools"
import { PersistQueryClientProvider } from "@tanstack/solid-query-persist-client"
import {
  Brain,
  Briefcase,
  Image,
  Settings as SettingsIcon,
  UserCheck,
} from "lucide-solid"
import {
  Component,
  createEffect,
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
import KeyboardShortcutsModal from "@/components/modals/KeyboardShortcutsModal"
import MemoryNodeModal from "@/components/modals/MemoryNodeModal"
import Modal from "@/components/modals/Modal"
import MemoriesSkeleton from "@/components/modals/skeletons/MemoriesSkeleton"
import PersonalitySkeleton from "@/components/modals/skeletons/PersonalitySkeleton"
import SettingsSkeleton from "@/components/modals/skeletons/SettingsSkeleton"
import { RouterErrorBoundary } from "@/components/RouterErrorBoundary"
import AppSkeleton from "@/components/skeletons/AppSkeleton"
import { ThemeProvider } from "@/components/theme-provider"
import UpdateNotification from "@/components/UpdateNotification"
import FullScreenSpinner from "@/components/ui/loading/LoadingSpinner"
import WhatsNew from "@/components/WhatsNew/WhatsNew"
import LiveMode from "@/components/LiveMode"
import FeedbackCommentModalHost from "@/components/chat-message/FeedbackCommentModalHost"
import { BookmarkProvider } from "@/contexts/BookmarkContext"
import { ComposeProvider } from "@/contexts/ComposeContext"
import { LiveModeProvider } from "@/contexts/LiveModeContext"
import AuthenticatedRoute from "@/hooks/AuthenticatedRoute"
import { AuthProvider } from "@/hooks/useAuth"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import { FontSizeProvider } from "@/hooks/useFontSize"
import { ImageViewerProvider } from "@/hooks/useImageViewer"
import useLazyLoadErrorHandler from "@/hooks/useLazyLoadErrorHandler"
import { MemoryNetworkProvider } from "@/hooks/useMemoryNetwork"
import {
  MemoryLinkHandler,
  MemoryNodeViewerProvider,
} from "@/hooks/useMemoryNodeViewer"
import { ModalId, ModalProvider, ModalRegistry } from "@/hooks/useModal"
import { useRegionStatus } from "@/hooks/useRegionStatus"
import { ReadAloudProvider } from "@/hooks/useReadAloud"
import { SettingsSidebarProvider } from "@/hooks/useSettingsSidebar"
import { SubjectLinkHandler } from "@/hooks/useSubjectViewer"
import { ThreadProvider } from "@/hooks/useThreads"
import { NewThreadModal } from "@/components/threads/NewThreadModal"
import { track } from "@/lib/analytics"
import "@/lib/analytics" // Initialize Plausible analytics (auto-injects script)
import { LazyShow } from "@/lib/LazyShow"
import { applyPlatformClasses, getPlatformInfo } from "@/lib/platform"
import { initUpdateService } from "@/lib/updateService"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import Layout from "./components/ui/Layout"
import { ConversationProvider } from "./hooks/useConversationHistory"
import { persistOptions, queryClient } from "./lib/queryClient"

// Defer service worker registration to avoid blocking Firebase auth
// Firebase uses IndexedDB for auth persistence, and competing IndexedDB access
// from service worker registration can delay auth resolution by 20+ seconds
if (typeof window !== "undefined") {
  // Clear any existing service workers that might be causing cache loops in dev
  if ("serviceWorker" in navigator && import.meta.env.DEV) {
    navigator.serviceWorker.getRegistrations().then((registrations) => {
      for (const registration of registrations) {
        registration.unregister()
        console.log("Unregistered service worker to break cache loop")
      }
    })
  }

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
const DeviceAuth = lazy(() => import("@/screens/DeviceAuth"))
const OAuthConsent = lazy(() => import("@/screens/OAuthConsent"))
const GoogleOAuthCallback = lazy(() => import("@/screens/GoogleOAuthCallback"))
const RegionBlocked = lazy(() => import("@/screens/RegionBlocked"))

// Full skeleton modal for Settings which renders its own Modal internally
const SettingsSkeletonModal = () => (
  <Modal
    id={ModalId.settings}
    title="Settings"
    icon={<SettingsIcon class="h-5 w-5 text-green-500" />}
  >
    <SettingsSkeleton />
  </Modal>
)

// Full skeleton modal for Personality which renders its own Modal internally
const PersonalitySkeletonModal = () => (
  <Modal
    id={ModalId.personalityAssessments}
    title="Ditto's Personality"
    icon={<UserCheck class="h-5 w-5 text-purple-500" />}
  >
    <PersonalitySkeleton />
  </Modal>
)

// Skeleton for ImageViewer - shows placeholder for media content area
const ImageViewerSkeletonModal = () => (
  <Modal
    id={ModalId.imageViewer}
    title="Image Preview"
    headerRightContent={
      <div class="h-9 w-9 bg-muted/60 rounded animate-skeleton-pulse" />
    }
  >
    <div class="flex flex-col h-full items-center justify-center p-4 min-h-[400px]">
      {/* Media placeholder */}
      <div class="relative w-full max-w-md aspect-square bg-muted/60 rounded-lg animate-skeleton-pulse flex items-center justify-center">
        <Image class="h-16 w-16 text-muted-foreground/40" />
      </div>
      {/* Controls placeholder */}
      <div class="flex gap-2 mt-4">
        <div class="h-9 w-9 bg-muted/60 rounded animate-skeleton-pulse" />
        <div class="h-9 w-9 bg-muted/60 rounded animate-skeleton-pulse" />
        <div class="h-9 w-9 bg-muted/60 rounded animate-skeleton-pulse" />
      </div>
    </div>
  </Modal>
)

const modalRegistry: ModalRegistry = {
  [ModalId.imageViewer]: {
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
  [ModalId.settings]: {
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
  [ModalId.memories]: {
    // Memories - use LazyShow since MemoriesDashboardOverlay renders its own Modal
    // with lifted state for layout mode and header buttons
    component: () => (
      <LazyShow
        load={() =>
          import("@/components/modals/MemoriesDashboard/MemoriesDashboardOverlay")
        }
        fallback={
          <Modal
            id={ModalId.memories}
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
  [ModalId.memoryNodeViewer]: {
    component: () => <MemoryNodeModal />,
  },
  [ModalId.personalityAssessments]: {
    // Personality - use LazyShow so only chunk load shows skeleton, not internal data fetches
    component: () => (
      <LazyShow
        load={() =>
          import("@/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay")
        }
        fallback={<PersonalitySkeletonModal />}
      >
        {(PersonalityOverlay) => <PersonalityOverlay />}
      </LazyShow>
    ),
  },
  [ModalId.whatsNew]: {
    component: () => <WhatsNew />,
  },
  [ModalId.artifacts]: {
    component: () => (
      <LazyShow
        load={() => import("@/components/ArtifactsModal")}
        cacheKey="artifacts-modal"
        fallback={
          <Modal
            id={ModalId.artifacts}
            title="Artifacts"
            icon={<Briefcase class="h-5 w-5 text-primary" />}
            initialSize={{ width: 1120, height: 760 }}
            fullScreen={true}
            mobileDock="top"
            mobileDockSize="50dvh"
            mobileDockBreakpoint="(max-width: 900px)"
            dockBackgroundInteractive={true}
            useGradientTitle={false}
          >
            <div class="flex flex-col gap-4 p-4 min-h-[400px]">
              <div class="h-10 w-48 bg-muted/60 rounded animate-skeleton-pulse" />
              <div class="flex gap-4 flex-1">
                <div class="w-48 space-y-2">
                  <div class="h-8 bg-muted/60 rounded animate-skeleton-pulse" />
                  <div class="h-8 bg-muted/60 rounded animate-skeleton-pulse" />
                  <div class="h-8 bg-muted/60 rounded animate-skeleton-pulse" />
                </div>
                <div class="flex-1 grid grid-cols-2 gap-3">
                  <div class="h-32 bg-muted/60 rounded-lg animate-skeleton-pulse" />
                  <div class="h-32 bg-muted/60 rounded-lg animate-skeleton-pulse" />
                  <div class="h-32 bg-muted/60 rounded-lg animate-skeleton-pulse" />
                  <div class="h-32 bg-muted/60 rounded-lg animate-skeleton-pulse" />
                </div>
              </div>
            </div>
          </Modal>
        }
      >
        {(ArtifactsModalComponent) => <ArtifactsModalComponent />}
      </LazyShow>
    ),
  },
  [ModalId.newThread]: {
    component: () => <NewThreadModal />,
  },
  [ModalId.keyboardShortcuts]: {
    component: () => <KeyboardShortcutsModal />,
  },
  [ModalId.tokenCheckout]: {
    component: () => (
      <LazyShow
        load={() => import("@/components/billing/TopUpModalContainer")}
        fallback={<div />}
      >
        {(TopUpContainer) => <TopUpContainer />}
      </LazyShow>
    ),
  },
}

/**
 * Region gate for authenticated routes.
 * Tier 1 blocked users see RegionBlocked page.
 * Everyone else passes through; Tier 2 model filtering is handled server-side.
 */
const RegionGate: Component<{ children: JSX.Element }> = (props) => {
  const region = useRegionStatus()

  let hasTracked = false
  createEffect(() => {
    if (hasTracked || region.isLoading) return
    hasTracked = true
    if (region.isBlocked) {
      track("Region Blocked", { country: region.countryCode })
    }
  })

  return (
    <Show
      when={!region.isBlocked}
      fallback={
        <Suspense fallback={<FullScreenSpinner />}>
          <RegionBlocked />
        </Suspense>
      }
    >
      {props.children}
    </Show>
  )
}

// Component to handle dynamic toast offset based on PWA vs web and screen size
const ToasterWrapper = () => {
  const { isPWA } = getPlatformInfo()
  const isSmallScreen = window.innerHeight < 700
  // PWA needs more offset to clear iOS safe area (status bar/notch)
  const offset = isPWA ? (isSmallScreen ? 120 : 120) : isSmallScreen ? 50 : 50

  return (
    <Portal mount={getInteractiveOverlayRoot()}>
      <Toaster position="top-center" closeButton richColors offset={offset} />
    </Portal>
  )
}

const UpdateNotificationWrapper = () => {
  return (
    <Portal mount={getInteractiveOverlayRoot()}>
      <UpdateNotification />
    </Portal>
  )
}

function App() {
  onMount(() => {
    const { isIOS, isAndroid } = getPlatformInfo()
    applyPlatformClasses()

    // --- Android PWA viewport height fix ---
    // Only needed on Android where 100dvh is unreliable
    // iOS uses dvh which handles keyboard automatically
    let timeoutId: ReturnType<typeof setTimeout> | null = null
    const updateHeight = () => {
      const vh = window.innerHeight * 0.01
      document.documentElement.style.setProperty("--vh", `${vh}px`)
    }
    if (isAndroid) {
      updateHeight()
      timeoutId = setTimeout(updateHeight, 500) // After-update hack
      window.addEventListener("resize", updateHeight)
      window.addEventListener("orientationchange", updateHeight)
      window.visualViewport?.addEventListener("resize", updateHeight)
    }

    // --- iOS keyboard handling ---
    // Detects keyboard open/close for CSS targeting (ios-keyboard-open class)
    let initialHeight = window.visualViewport?.height ?? 0
    const handleKeyboard = () => {
      const vv = window.visualViewport
      if (!vv) return

      const keyboardHeight = initialHeight - vv.height
      const isKeyboardOpen = keyboardHeight > 150

      document.documentElement.style.setProperty(
        "--ios-keyboard-height",
        isKeyboardOpen ? `${keyboardHeight}px` : "0px"
      )
      document.body.classList.toggle("ios-keyboard-open", isKeyboardOpen)
    }
    if (isIOS && window.visualViewport) {
      window.visualViewport.addEventListener("resize", handleKeyboard)
    }

    onCleanup(() => {
      if (isAndroid) {
        if (timeoutId) clearTimeout(timeoutId)
        window.removeEventListener("resize", updateHeight)
        window.removeEventListener("orientationchange", updateHeight)
        window.visualViewport?.removeEventListener("resize", updateHeight)
      }

      if (isIOS) {
        window.visualViewport?.removeEventListener("resize", handleKeyboard)
        document.body.classList.remove("ios-keyboard-open")
      }
    })
  })

  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={persistOptions}
    >
      <AuthProvider>
        <ImageViewerProvider>
          <ThemeProvider>
            <FontSizeProvider>
              <ConfirmationDialogProvider>
                <MemoryNetworkProvider>
                  <SettingsSidebarProvider>
                    <ThreadProvider>
                      <ConversationProvider>
                        <LiveModeProvider>
                          <ComposeProvider>
                            <ReadAloudProvider>
                              <MemoryNodeViewerProvider>
                                <ModalProvider registry={modalRegistry}>
                                  <BookmarkProvider>
                                    <MemoryLinkHandler />
                                    <SubjectLinkHandler />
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
                                            path="/device"
                                            component={() => (
                                              <Suspense
                                                fallback={<FullScreenSpinner />}
                                              >
                                                <AuthenticatedRoute>
                                                  <Layout class="device-auth-layout">
                                                    <DeviceAuth />
                                                  </Layout>
                                                </AuthenticatedRoute>
                                              </Suspense>
                                            )}
                                          />
                                          <Route
                                            path="/google/callback"
                                            component={() => (
                                              <Suspense
                                                fallback={<FullScreenSpinner />}
                                              >
                                                <GoogleOAuthCallback />
                                              </Suspense>
                                            )}
                                          />
                                          <Route
                                            path="/oauth/consent"
                                            component={() => (
                                              <Suspense
                                                fallback={<FullScreenSpinner />}
                                              >
                                                <Layout class="oauth-consent-layout">
                                                  <OAuthConsent />
                                                </Layout>
                                              </Suspense>
                                            )}
                                          />
                                          <Route
                                            path="/"
                                            component={() => (
                                              <Suspense
                                                fallback={<AppSkeleton />}
                                              >
                                                <AuthenticatedRoute>
                                                  <RegionGate>
                                                    <Layout class="main-layout">
                                                      <HomeScreen />
                                                    </Layout>
                                                  </RegionGate>
                                                </AuthenticatedRoute>
                                              </Suspense>
                                            )}
                                          />
                                        </Route>
                                      </Router>
                                    </AppErrorBoundary>
                                    <FeedbackCommentModalHost />
                                    <UpdateNotificationWrapper />
                                    <ToasterWrapper />
                                  </BookmarkProvider>
                                </ModalProvider>
                              </MemoryNodeViewerProvider>
                            </ReadAloudProvider>
                          </ComposeProvider>
                          <LiveMode />
                        </LiveModeProvider>
                      </ConversationProvider>
                    </ThreadProvider>
                  </SettingsSidebarProvider>
                </MemoryNetworkProvider>
              </ConfirmationDialogProvider>
            </FontSizeProvider>
          </ThemeProvider>
        </ImageViewerProvider>
      </AuthProvider>
      <SolidQueryDevtools initialIsOpen={false} buttonPosition="bottom-left" />
    </PersistQueryClientProvider>
  )
}

export default App
