import { SolidQueryDevtools } from "@tanstack/solid-query-devtools"
import { PersistQueryClientProvider } from "@tanstack/solid-query-persist-client"
import { Component, lazy, Loading, onSettled } from "solid-js"
import { Portal } from "@solidjs/web"
import { AppToaster } from "@/components/ui/AppToaster"
import { ThemeProvider } from "@/components/theme-provider"
import UpdateNotification from "@/components/UpdateNotification"
import ConnectionWindowNotice from "@/components/ConnectionWindowNotice"
import PageLoader from "@/components/ui/loading/PageLoader"
import { AuthProvider } from "@/hooks/useAuth"
import { AppTranslationProvider } from "@/i18n"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import PinchTextScale from "@/components/PinchTextScale"
import { FontSizeProvider } from "@/hooks/useFontSize"
import useLazyLoadErrorHandler from "@/hooks/useLazyLoadErrorHandler"
import "@/lib/analytics" // Initialize Plausible analytics (auto-injects script)
// Capture explicit preview entry before auth routing drops the landing query.
import "@/lib/homeChatPreview"
import {
  applyPlatformClasses,
  getPlatformInfo,
  isDesktopApp,
  isNativePlatform,
} from "@/lib/platform"
import { getToasterLayout } from "@/lib/toasterLayout"
import { bootstrapUpdateService } from "@/lib/updateBootstrap"
import { finishComposioCallbackEarly } from "@/lib/composioConnectFlow"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import { installIOSViewportModel } from "@/lib/viewport/iosViewportModel"
import { DEFAULT_APPEARANCE, writeStoredAppearance } from "@/lib/appearance"
import { isContinuityDemoEnabled } from "@/lib/continuity"
import { persistOptions, queryClient } from "./lib/queryClient"
import type { JSX } from "@solidjs/web"

bootstrapUpdateService()
// A hosted app sign-in that returned to this page finishes before anything
// renders: the window it ran in should close, not load the whole app.
finishComposioCallbackEarly()

const AppErrorBoundary: Component<{ children: JSX.Element }> = (props) => {
  const { ErrorBoundaryWrapper, isOutdated } = useLazyLoadErrorHandler()
  if (isOutdated() && !isDesktopApp()) {
    return <UpdateNotification />
  }
  return <ErrorBoundaryWrapper>{props.children}</ErrorBoundaryWrapper>
}

// Component to keep top toasts inside the app chrome on native platforms.
const ToasterWrapper = () => {
  const { isPWA } = getPlatformInfo()
  const toasterLayout = getToasterLayout({
    isNative: isNativePlatform(),
    isPWA,
  })

  return (
    <Portal mount={getInteractiveOverlayRoot()}>
      <AppToaster offset={toasterLayout.offset} style={toasterLayout.style} />
    </Portal>
  )
}

const UpdateNotificationWrapper = () => {
  if (isDesktopApp()) return null
  return (
    <Portal mount={getInteractiveOverlayRoot()}>
      <UpdateNotification />
    </Portal>
  )
}

// Lazy-loaded app shells — only one of these downloads on first paint, decided
// by the entry pathname. /mcp*, /connect/* and the desktop sign-in handoff get
// the slim onboarding shell; everything else gets the full provider tree (chat, memories,
// threads, modals, etc.).
// Captured at module load: the tree is fixed for the session. Internal
// navigation from the onboarding shell to the main app uses a hard reload
// via OnboardingApp's `*` route fallback, so the right tree always mounts.
const FullApp = lazy(() => import("./FullApp"))
const OnboardingApp = lazy(() => import("./OnboardingApp"))
const StudioPrototype = import.meta.env.VITE_SIMULATOR
  ? lazy(() => import("./simulator/studio/StudioPrototype"))
  : null
const ContinueDemo =
  import.meta.env.DEV ||
  import.meta.env.VITE_SIMULATOR === "true" ||
  import.meta.env.MODE === "staging"
    ? lazy(() => import("./components/continuity/ContinueDemo"))
    : null

const isContinueDemoEntry =
  typeof window !== "undefined" &&
  window.location.pathname === "/continue-demo" &&
  isContinuityDemoEnabled({
    search: window.location.search,
    isDevelopment: import.meta.env.DEV,
    isSimulator: import.meta.env.VITE_SIMULATOR === "true",
    isStaging: import.meta.env.MODE === "staging",
  })

const isOnboardingEntry =
  typeof window !== "undefined" &&
  (window.location.pathname.startsWith("/mcp") ||
    window.location.pathname.startsWith("/connect/") ||
    window.location.pathname === "/oauth/desktop-sign-in")
const isStudioPrototypeEntry =
  import.meta.env.VITE_SIMULATOR &&
  typeof window !== "undefined" &&
  window.location.pathname === "/studio-prototype"

function applySnapshotThemeOverride() {
  if (!import.meta.env.VITE_SIMULATOR || typeof window === "undefined") return
  const theme = new URL(window.location.href).searchParams.get("snapshotTheme")
  if (theme === "light" || theme === "dark") {
    writeStoredAppearance({ ...DEFAULT_APPEARANCE, theme })
  }
}

function App() {
  applySnapshotThemeOverride()

  // Synthetic preview: no auth/profile queries or persistent account state.
  // The index.html appearance bootstrap supplies the normal theme tokens;
  // ThemeProvider itself would mount authenticated preference synchronization.
  if (isContinueDemoEntry && ContinueDemo) {
    return (
      <AppTranslationProvider>
        <Loading fallback={<PageLoader />}>
          <ContinueDemo />
        </Loading>
      </AppTranslationProvider>
    )
  }

  onSettled(() => {
    const { isIOS, isAndroid } = getPlatformInfo()
    applyPlatformClasses()

    // `interactive-widget=resizes-content` (index.html) makes Android Chrome
    // shrink the layout viewport for the keyboard, so the shell follows the
    // layout height and never chases the visual viewport's pan offset. Chasing
    // it moved the whole shell on every scroll with Gboard open (Pixel capture,
    // 2026-11-01). iOS ignores the meta; the iOS ViewportModel handles it.
    let timeoutId: ReturnType<typeof setTimeout> | null = null
    const updateHeight = () => {
      const vh = window.innerHeight * 0.01
      document.documentElement.style.setProperty("--vh", `${vh}px`)
    }
    // Android soft-keyboard detection. iOS gets keyboard state from the iOS
    // ViewportModel; Android has no equivalent, so the welcome hero used to stay
    // pinned (only the compose bar rose). Toggle the same body.kb-open class via
    // a visualViewport height delta so the home hero collapses up here too.
    let androidInitialHeight =
      window.visualViewport?.height ?? window.innerHeight
    const handleAndroidKeyboard = () => {
      if (
        isNativePlatform() &&
        document.body.classList.contains("native-keyboard-motion")
      )
        return
      const vv = window.visualViewport
      if (!vv) return
      // Track the tallest stable viewport as the no-keyboard baseline (covers
      // URL-bar show/hide and rotation without tripping the keyboard threshold).
      if (vv.height > androidInitialHeight) androidInitialHeight = vv.height
      const keyboardHeight = androidInitialHeight - vv.height
      const isKeyboardOpen = keyboardHeight > 150
      document.documentElement.style.setProperty(
        "--keyboard-height",
        isKeyboardOpen ? `${keyboardHeight}px` : "0px"
      )
      document.body.classList.toggle("kb-open", isKeyboardOpen)
    }
    if (isAndroid) {
      updateHeight()
      timeoutId = setTimeout(updateHeight, 500) // After-update hack
      window.addEventListener("resize", updateHeight)
      window.addEventListener("orientationchange", updateHeight)
      window.visualViewport?.addEventListener("resize", updateHeight)
      window.visualViewport?.addEventListener("resize", handleAndroidKeyboard)
      window.addEventListener("orientationchange", handleAndroidKeyboard)
    }

    // iOS: one ViewportModel owns the keyboard variables and the pan guard.
    // The native app keeps its own strategy inside it (see the module).
    const removeIOSViewportModel = isIOS
      ? installIOSViewportModel(
          isNativePlatform() ? "ios-native" : "ios-safari"
        )
      : undefined

    return () => {
      if (isAndroid) {
        if (timeoutId) clearTimeout(timeoutId)
        window.removeEventListener("resize", updateHeight)
        window.removeEventListener("orientationchange", updateHeight)
        window.visualViewport?.removeEventListener("resize", updateHeight)
        window.visualViewport?.removeEventListener(
          "resize",
          handleAndroidKeyboard
        )
        window.removeEventListener("orientationchange", handleAndroidKeyboard)
        document.body.classList.remove("kb-open")
        document.documentElement.style.removeProperty("--keyboard-height")
      }

      removeIOSViewportModel?.()
    }
  })

  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={persistOptions}
    >
      <AppTranslationProvider>
        <AuthProvider>
          <ThemeProvider>
            <FontSizeProvider>
              <ConfirmationDialogProvider>
                <AppErrorBoundary>
                  <Loading fallback={<PageLoader />}>
                    {isStudioPrototypeEntry && StudioPrototype ? (
                      <StudioPrototype />
                    ) : isOnboardingEntry ? (
                      <OnboardingApp />
                    ) : (
                      <FullApp />
                    )}
                  </Loading>
                </AppErrorBoundary>
                <PinchTextScale />
                <UpdateNotificationWrapper />
                <ToasterWrapper />
                <ConnectionWindowNotice />
              </ConfirmationDialogProvider>
            </FontSizeProvider>
          </ThemeProvider>
        </AuthProvider>
      </AppTranslationProvider>
      <ShowDevtools />
    </PersistQueryClientProvider>
  )
}

export default App

function ShowDevtools() {
  if (import.meta.env.DEV) return null
  if (import.meta.env.VITE_SIMULATOR) return null
  return (
    <SolidQueryDevtools initialIsOpen={false} buttonPosition="bottom-right" />
  )
}
