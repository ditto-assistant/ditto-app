import { SolidQueryDevtools } from "@tanstack/solid-query-devtools"
import { PersistQueryClientProvider } from "@tanstack/solid-query-persist-client"
import { Component, lazy, Loading, onSettled } from "solid-js"
import { Portal } from "@solidjs/web"
import { AppToaster } from "@/components/ui/AppToaster"
import { ThemeProvider } from "@/components/theme-provider"
import UpdateNotification from "@/components/UpdateNotification"
import PageLoader from "@/components/ui/loading/PageLoader"
import { AuthProvider } from "@/hooks/useAuth"
import { AppTranslationProvider } from "@/i18n"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import PinchTextScale from "@/components/PinchTextScale"
import { FontSizeProvider } from "@/hooks/useFontSize"
import useLazyLoadErrorHandler from "@/hooks/useLazyLoadErrorHandler"
import "@/lib/analytics" // Initialize Plausible analytics (auto-injects script)
import {
  applyPlatformClasses,
  getPlatformInfo,
  isNativePlatform,
} from "@/lib/platform"
import { getToasterLayout } from "@/lib/toasterLayout"
import { initUpdateService } from "@/lib/updateService"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import { DEFAULT_APPEARANCE, writeStoredAppearance } from "@/lib/appearance"
import {
  evaluateIOSKeyboardState,
  getEditableElement,
  MOBILE_KEYBOARD_DISMISSED_EVENT,
} from "@/lib/iosKeyboardState"
import { persistOptions, queryClient } from "./lib/queryClient"
import type { JSX } from "@solidjs/web"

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
  } else {
    // Use requestIdleCallback to defer until browser is idle.
    // Falls back to setTimeout for browsers without requestIdleCallback.
    const deferInit =
      window.requestIdleCallback || ((cb) => setTimeout(cb, 1000))
    deferInit(() => {
      initUpdateService()
    })
  }
}

const AppErrorBoundary: Component<{ children: JSX.Element }> = (props) => {
  const { ErrorBoundaryWrapper, isOutdated } = useLazyLoadErrorHandler()
  if (isOutdated()) {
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
  return (
    <Portal mount={getInteractiveOverlayRoot()}>
      <UpdateNotification />
    </Portal>
  )
}

// Lazy-loaded app shells — only one of these downloads on first paint, decided
// by the entry pathname. /mcp* and /connect/* routes get the slim onboarding
// shell; everything else gets the full provider tree (chat, memories,
// threads, modals, etc.).
// Captured at module load: the tree is fixed for the session. Internal
// navigation from the onboarding shell to the main app uses a hard reload
// via OnboardingApp's `*` route fallback, so the right tree always mounts.
const FullApp = lazy(() => import("./FullApp"))
const OnboardingApp = lazy(() => import("./OnboardingApp"))
const StudioPrototype = import.meta.env.VITE_SIMULATOR
  ? lazy(() => import("./simulator/studio/StudioPrototype"))
  : null

const isOnboardingEntry =
  typeof window !== "undefined" &&
  (window.location.pathname.startsWith("/mcp") ||
    window.location.pathname.startsWith("/connect/"))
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

  onSettled(() => {
    const { isIOS, isAndroid } = getPlatformInfo()
    applyPlatformClasses()

    // Android Chrome resizes and pans the visual viewport independently of
    // the layout viewport. Keep the dock on its visible bottom on both events;
    // iOS follows the same geometry in its keyboard handler below.
    let timeoutId: ReturnType<typeof setTimeout> | null = null
    const updateHeight = () => {
      const viewportHeight = window.visualViewport?.height ?? window.innerHeight
      const vh = viewportHeight * 0.01
      document.documentElement.style.setProperty("--vh", `${vh}px`)
      document.documentElement.style.setProperty(
        "--android-visual-viewport-offset-top",
        `${window.visualViewport?.offsetTop ?? 0}px`
      )
    }
    // Android soft-keyboard detection. iOS gets keyboard state from the richer
    // handler below; Android has no equivalent, so the welcome hero used to stay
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
      window.visualViewport?.addEventListener("scroll", updateHeight)
      window.visualViewport?.addEventListener("resize", handleAndroidKeyboard)
      window.addEventListener("orientationchange", handleAndroidKeyboard)
    }

    // --- iOS keyboard handling ---
    // Detects keyboard open/close for CSS targeting. Gate the compressed state
    // on editable focus so toolbar/chrome viewport changes do not make the app
    // behave as if the software keyboard is present.
    let initialHeight = window.visualViewport?.height ?? window.innerHeight
    let dismissedKeyboardFocus: HTMLElement | null = null
    const handleKeyboard = () => {
      if (
        isNativePlatform() &&
        document.body.classList.contains("native-keyboard-motion")
      )
        return
      const vv = window.visualViewport
      if (!vv) return

      const keyboardState = evaluateIOSKeyboardState({
        initialHeight,
        viewportHeight: vv.height,
        activeElement: document.activeElement,
        dismissedKeyboardFocus,
      })
      initialHeight = keyboardState.nextInitialHeight
      dismissedKeyboardFocus = keyboardState.dismissedKeyboardFocus

      document.documentElement.style.setProperty(
        "--ios-keyboard-height",
        keyboardState.isKeyboardOpen
          ? `${keyboardState.keyboardHeight}px`
          : "0px"
      )
      document.documentElement.style.setProperty(
        "--ios-visual-viewport-height",
        `${vv.height}px`
      )
      document.documentElement.style.setProperty(
        "--ios-visual-viewport-offset-top",
        `${vv.offsetTop}px`
      )
      document.body.classList.toggle(
        "ios-keyboard-open",
        keyboardState.isKeyboardOpen
      )
      // Platform-neutral mirror so cross-platform CSS (e.g. the home/welcome
      // hero collapsing up) can react to the keyboard without an iOS gate.
      document.body.classList.toggle("kb-open", keyboardState.isKeyboardOpen)
    }

    const clearKeyboardState = () => {
      // Native iOS owns the state and safe-area padding for the entire closing
      // animation. A dismissal intent must not snap that padding ahead of it.
      if (
        isIOS &&
        isNativePlatform() &&
        document.body.classList.contains("native-keyboard-motion")
      )
        return
      document.documentElement.style.setProperty("--ios-keyboard-height", "0px")
      document.body.classList.remove("ios-keyboard-open")
      document.body.classList.remove("kb-open")
    }

    let keyboardFocusRaf: number | undefined
    const handleKeyboardAfterFocusChange = () => {
      if (keyboardFocusRaf !== undefined) {
        cancelAnimationFrame(keyboardFocusRaf)
      }
      keyboardFocusRaf = requestAnimationFrame(() => {
        keyboardFocusRaf = undefined
        handleKeyboard()
      })
    }
    const handleKeyboardDismissed = () => {
      dismissedKeyboardFocus = getEditableElement(document.activeElement)
      clearKeyboardState()
      handleKeyboardAfterFocusChange()
    }
    const handlePotentialKeyboardReopen = (event: Event) => {
      if (!dismissedKeyboardFocus) return
      if (!(event.target instanceof Element)) return
      if (!getEditableElement(event.target)) return
      dismissedKeyboardFocus = null
      handleKeyboardAfterFocusChange()
    }

    if (isIOS && window.visualViewport) {
      window.visualViewport.addEventListener("resize", handleKeyboard)
      window.visualViewport.addEventListener("scroll", handleKeyboard)
      window.addEventListener("focusin", handleKeyboard)
      window.addEventListener("focusout", handleKeyboardAfterFocusChange)
      window.addEventListener("pointerdown", handlePotentialKeyboardReopen, {
        capture: true,
      })
      window.addEventListener(
        MOBILE_KEYBOARD_DISMISSED_EVENT,
        handleKeyboardDismissed
      )
      handleKeyboard()
    }

    return () => {
      if (isAndroid) {
        if (timeoutId) clearTimeout(timeoutId)
        window.removeEventListener("resize", updateHeight)
        window.removeEventListener("orientationchange", updateHeight)
        window.visualViewport?.removeEventListener("resize", updateHeight)
        window.visualViewport?.removeEventListener("scroll", updateHeight)
        window.visualViewport?.removeEventListener(
          "resize",
          handleAndroidKeyboard
        )
        window.removeEventListener("orientationchange", handleAndroidKeyboard)
        document.body.classList.remove("kb-open")
        document.documentElement.style.removeProperty("--keyboard-height")
        document.documentElement.style.removeProperty(
          "--android-visual-viewport-offset-top"
        )
      }

      if (isIOS) {
        window.visualViewport?.removeEventListener("resize", handleKeyboard)
        window.visualViewport?.removeEventListener("scroll", handleKeyboard)
        window.removeEventListener("focusin", handleKeyboard)
        window.removeEventListener("focusout", handleKeyboardAfterFocusChange)
        window.removeEventListener(
          "pointerdown",
          handlePotentialKeyboardReopen,
          { capture: true }
        )
        window.removeEventListener(
          MOBILE_KEYBOARD_DISMISSED_EVENT,
          handleKeyboardDismissed
        )
        if (keyboardFocusRaf !== undefined) {
          cancelAnimationFrame(keyboardFocusRaf)
        }
        document.body.classList.remove("ios-keyboard-open")
        document.documentElement.style.removeProperty("--ios-keyboard-height")
        document.documentElement.style.removeProperty(
          "--ios-visual-viewport-height"
        )
        document.documentElement.style.removeProperty(
          "--ios-visual-viewport-offset-top"
        )
      }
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
