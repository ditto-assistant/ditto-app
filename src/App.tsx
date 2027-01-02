import { SolidQueryDevtools } from "@tanstack/solid-query-devtools"
import { PersistQueryClientProvider } from "@tanstack/solid-query-persist-client"
import { Component, lazy, Loading, onSettled } from "solid-js"
import { Portal } from "@solidjs/web"
import { AppToaster } from "@/components/ui/AppToaster"
import { ContextMenuProvider } from "@/components/ui/context-menu"
import { ThemeProvider } from "@/components/theme-provider"
import UpdateNotification from "@/components/UpdateNotification"
import ConnectionWindowNotice from "@/components/ConnectionWindowNotice"
import PageLoader from "@/components/ui/loading/PageLoader"
import { FeatureSessionProvider } from "@/hooks/FeatureSessionProvider"
import { AuthProvider } from "@/hooks/useAuth"
import { AppTranslationProvider } from "@/i18n"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import PinchTextScale from "@/components/PinchTextScale"
import { FontSizeProvider } from "@/hooks/useFontSize"
import useLazyLoadErrorHandler from "@/hooks/useLazyLoadErrorHandler"
import "@/lib/analytics" // Initialize first-party analytics
import {
  applyPlatformClasses,
  getPlatformInfo,
  isDesktopApp,
  isNativePlatform,
} from "@/lib/platform"
import { getToasterLayout } from "@/lib/toasterLayout"
import { bootstrapUpdateService } from "@/lib/updateBootstrap"
import { getAPIBaseURL } from "@/lib/apiBase"
import { finishComposioCallbackEarly } from "@/lib/composioConnectFlow"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import { isAndroidRenderingStabilityEnabled } from "@/lib/androidRenderingStability"
import { createAndroidViewportKeyboardTracker } from "@/lib/androidViewportKeyboard"
import { installIOSViewportModel } from "@/lib/viewport/iosViewportModel"
import { DEFAULT_APPEARANCE, writeStoredAppearance } from "@/lib/appearance"
import { clearLegacyHomeSessions } from "@/lib/mainFeedSnapshot"
import { ONBOARDING_ENTRY } from "@/lib/onboardingEntry"
import { startTemporaryChatCleanup } from "@/lib/temporaryChatExpiry"
import { keepInvalidationsThroughRestore } from "./lib/invalidationsDuringRestore"
import { persistOptions, queryClient } from "./lib/queryClient"
import type { JSX } from "@solidjs/web"

bootstrapUpdateService()
// A hosted app sign-in that returned to this page finishes before anything
// renders: the window it ran in should close, not load the whole app.
finishComposioCallbackEarly()
startTemporaryChatCleanup()
const savedCacheRestored = keepInvalidationsThroughRestore(queryClient)

// The update prompt is mounted once, by UpdateNotificationWrapper below. This
// used to also swap the tree for a second UpdateNotification when
// `isOutdated()` was true, but a component body runs once in Solid, so that
// branch could never be taken after a crash.
const AppErrorBoundary: Component<{ children: JSX.Element }> = (props) => {
  const { ErrorBoundaryWrapper } = useLazyLoadErrorHandler()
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
const isOnboardingEntry =
  typeof window !== "undefined" &&
  ONBOARDING_ENTRY.test(window.location.pathname)
const isStudioPrototypeEntry =
  import.meta.env.VITE_SIMULATOR &&
  typeof window !== "undefined" &&
  window.location.pathname === "/studio-prototype"

const FullApp = lazy(() => import("./FullApp"))
const OnboardingApp = lazy(() => import("./OnboardingApp"))
const StudioPrototype = import.meta.env.VITE_SIMULATOR
  ? lazy(() => import("./simulator/studio/StudioPrototype"))
  : null

function applySnapshotThemeOverride() {
  if (!import.meta.env.VITE_SIMULATOR || typeof window === "undefined") return
  const theme = new URL(window.location.href).searchParams.get("snapshotTheme")
  if (theme === "light" || theme === "dark") {
    writeStoredAppearance({ ...DEFAULT_APPEARANCE, theme })
  }
}

function App() {
  applySnapshotThemeOverride()

  // Not needed for the first screen, so it stays out of the startup bundle.
  onSettled(() => {
    let disposed = false
    let uninstall: (() => void) | undefined
    let unguard: (() => void) | undefined
    void import("@/lib/guardDoubleClicks").then(
      ({ guardDoubleClicks }) => {
        if (!disposed) unguard = guardDoubleClicks()
      },
      // Without it, the buttons with a guard of their own still have that.
      () => {}
    )
    void import("@/lib/connectionRecovery").then(
      ({ checkServerReady, installConnectionRecovery }) => {
        if (!disposed)
          uninstall = installConnectionRecovery(queryClient, (signal) =>
            checkServerReady(`${getAPIBaseURL()}/api/v4/health`, signal)
          )
      },
      // Without it, failed reads still have their own Retry.
      () => {}
    )
    return () => {
      disposed = true
      uninstall?.()
      unguard?.()
    }
  })

  onSettled(() => {
    clearLegacyHomeSessions()
    const { isIOS, isAndroid } = getPlatformInfo()
    applyPlatformClasses()

    // `interactive-widget=resizes-content` (index.html) makes Android Chrome
    // shrink the layout viewport for the keyboard, so the shell follows the
    // layout height and never chases the visual viewport's pan offset. Chasing
    // it moved the whole shell on every scroll with Gboard open (Pixel capture,
    // 2026-11-01). iOS ignores the meta; the iOS ViewportModel handles it.
    //
    // Android needs no JS height variable: with that meta every viewport unit
    // and `100%` already follow the keyboard (Pixel 8 Pro, 2026-11-11: vh, dvh,
    // svh, lvh and % all 923 -> 579 -> 923px). Writing an inherited custom
    // property on <html> (`--vh`, `--keyboard-height`) restyled the whole
    // document on every keyboard change: ~300ms per write at 4x CPU on a long
    // thread, twice per close, which held the composer behind the closed
    // keyboard. Only the `kb-open` class is still toggled here.
    //
    // Android soft-keyboard detection. iOS gets keyboard state from the iOS
    // ViewportModel; Android has no equivalent, so the welcome hero used to stay
    // pinned (only the compose bar rose). Toggle the same body.kb-open class via
    // a visualViewport height delta so the home hero collapses up here too.
    let androidInitialHeight =
      window.visualViewport?.height ?? window.innerHeight
    const androidKeyboardTracker = createAndroidViewportKeyboardTracker(
      window.visualViewport?.width ?? window.innerWidth,
      androidInitialHeight
    )
    const updateAndroidKeyboard = (orientationChanged: boolean) => {
      if (
        isNativePlatform() &&
        document.body.classList.contains("native-keyboard-motion")
      )
        return
      const vv = window.visualViewport
      if (!vv) return
      if (isAndroidRenderingStabilityEnabled()) {
        const next = androidKeyboardTracker.update({
          width: vv.width,
          height: vv.height,
          orientationChanged,
        })
        androidInitialHeight = next.baselineHeight
        document.body.classList.toggle("kb-open", next.keyboardOpen)
        return
      }
      // Track the tallest stable viewport as the no-keyboard baseline (covers
      // URL-bar show/hide and rotation without tripping the keyboard threshold).
      if (vv.height > androidInitialHeight) androidInitialHeight = vv.height
      androidKeyboardTracker.update({
        width: vv.width,
        height: vv.height,
        orientationChanged,
      })
      const keyboardHeight = androidInitialHeight - vv.height
      const isKeyboardOpen = keyboardHeight > 150
      document.body.classList.toggle("kb-open", isKeyboardOpen)
    }
    let orientationPending = false
    let orientationPendingTimer: number | undefined
    const handleAndroidKeyboard = () => {
      const orientationChanged = orientationPending
      orientationPending = false
      window.clearTimeout(orientationPendingTimer)
      orientationPendingTimer = undefined
      updateAndroidKeyboard(orientationChanged)
    }
    const handleAndroidOrientation = () => {
      orientationPending = true
      window.clearTimeout(orientationPendingTimer)
      orientationPendingTimer = window.setTimeout(() => {
        orientationPending = false
        orientationPendingTimer = undefined
      }, 1000)
    }
    if (isAndroid) {
      window.visualViewport?.addEventListener("resize", handleAndroidKeyboard)
      window.addEventListener("orientationchange", handleAndroidOrientation)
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
        window.clearTimeout(orientationPendingTimer)
        orientationPendingTimer = undefined
        window.visualViewport?.removeEventListener(
          "resize",
          handleAndroidKeyboard
        )
        window.removeEventListener(
          "orientationchange",
          handleAndroidOrientation
        )
        document.body.classList.remove("kb-open")
      }

      removeIOSViewportModel?.()
    }
  })

  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={persistOptions}
      onSuccess={savedCacheRestored}
      onError={savedCacheRestored}
    >
      <AppTranslationProvider>
        <AuthProvider>
          <FeatureSessionProvider>
            <ThemeProvider>
              <FontSizeProvider>
                <ConfirmationDialogProvider>
                  <ContextMenuProvider>
                    <AppErrorBoundary>
                      <Loading fallback={<PageLoader boot />}>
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
                  </ContextMenuProvider>
                </ConfirmationDialogProvider>
              </FontSizeProvider>
            </ThemeProvider>
          </FeatureSessionProvider>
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
