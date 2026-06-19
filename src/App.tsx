import { SolidQueryDevtools } from "@tanstack/solid-query-devtools"
import { PersistQueryClientProvider } from "@tanstack/solid-query-persist-client"
import { Component, JSX, lazy, onCleanup, onMount, Suspense } from "solid-js"
import { Portal } from "solid-js/web"
import { Toaster } from "sonner-solid"
import { ThemeProvider } from "@/components/theme-provider"
import UpdateNotification from "@/components/UpdateNotification"
import FullScreenSpinner from "@/components/ui/loading/LoadingSpinner"
import { AuthProvider } from "@/hooks/useAuth"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import { FontSizeProvider } from "@/hooks/useFontSize"
import useLazyLoadErrorHandler from "@/hooks/useLazyLoadErrorHandler"
import "@/lib/analytics" // Initialize Plausible analytics (auto-injects script)
import { applyPlatformClasses, getPlatformInfo } from "@/lib/platform"
import { initUpdateService } from "@/lib/updateService"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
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

// Lazy-loaded app shells — only one of these downloads on first paint, decided
// by the entry pathname. /mcp* and /connect/* routes get the slim onboarding
// shell; everything else gets the full provider tree (chat, memories,
// threads, modals, etc.).
// Captured at module load: the tree is fixed for the session. Internal
// navigation from the onboarding shell to the main app uses a hard reload
// via OnboardingApp's `*` route fallback, so the right tree always mounts.
const FullApp = lazy(() => import("./FullApp"))
const OnboardingApp = lazy(() => import("./OnboardingApp"))

const isOnboardingEntry =
  typeof window !== "undefined" &&
  (window.location.pathname.startsWith("/mcp") ||
    window.location.pathname.startsWith("/connect/"))

const MOBILE_KEYBOARD_DISMISSED_EVENT = "ditto:mobile-keyboard-dismissed"

function applySnapshotThemeOverride() {
  if (!import.meta.env.VITE_SIMULATOR || typeof window === "undefined") return
  const theme = new URL(window.location.href).searchParams.get("snapshotTheme")
  if (theme === "light" || theme === "dark") {
    localStorage.setItem("ditto-ui-theme", theme)
  }
}

function App() {
  applySnapshotThemeOverride()

  onMount(() => {
    const { isIOS, isAndroid } = getPlatformInfo()
    applyPlatformClasses()

    // --- Android PWA viewport height fix ---
    // Only needed on Android where 100dvh is unreliable
    // iOS uses dvh which handles keyboard automatically
    let timeoutId: ReturnType<typeof setTimeout> | null = null
    const updateHeight = () => {
      const viewportHeight = window.visualViewport?.height ?? window.innerHeight
      const vh = viewportHeight * 0.01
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
    // Detects keyboard open/close for CSS targeting. Gate the compressed state
    // on editable focus so toolbar/chrome viewport changes do not make the app
    // behave as if the software keyboard is present.
    let initialHeight = window.visualViewport?.height ?? window.innerHeight
    const hasEditableFocus = () => {
      const activeElement = document.activeElement
      if (!(activeElement instanceof HTMLElement)) return false
      if (activeElement.isContentEditable) return true
      return (
        activeElement instanceof HTMLInputElement ||
        activeElement instanceof HTMLTextAreaElement ||
        activeElement instanceof HTMLSelectElement
      )
    }
    const handleKeyboard = () => {
      const vv = window.visualViewport
      if (!vv) return

      const keyboardHeight = Math.max(0, initialHeight - vv.height)
      const isKeyboardOpen = hasEditableFocus() && keyboardHeight > 150

      if (!isKeyboardOpen) {
        initialHeight = Math.max(initialHeight, vv.height)
      }

      document.documentElement.style.setProperty(
        "--ios-keyboard-height",
        isKeyboardOpen ? `${keyboardHeight}px` : "0px"
      )
      document.documentElement.style.setProperty(
        "--ios-visual-viewport-height",
        `${vv.height}px`
      )
      document.documentElement.style.setProperty(
        "--ios-visual-viewport-offset-top",
        `${vv.offsetTop}px`
      )
      document.body.classList.toggle("ios-keyboard-open", isKeyboardOpen)
    }

    const clearKeyboardState = () => {
      document.documentElement.style.setProperty("--ios-keyboard-height", "0px")
      document.body.classList.remove("ios-keyboard-open")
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
      clearKeyboardState()
      handleKeyboardAfterFocusChange()
    }

    if (isIOS && window.visualViewport) {
      window.visualViewport.addEventListener("resize", handleKeyboard)
      window.visualViewport.addEventListener("scroll", handleKeyboard)
      window.addEventListener("focusin", handleKeyboard)
      window.addEventListener("focusout", handleKeyboardAfterFocusChange)
      window.addEventListener(
        MOBILE_KEYBOARD_DISMISSED_EVENT,
        handleKeyboardDismissed
      )
      handleKeyboard()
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
        window.visualViewport?.removeEventListener("scroll", handleKeyboard)
        window.removeEventListener("focusin", handleKeyboard)
        window.removeEventListener("focusout", handleKeyboardAfterFocusChange)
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
    })
  })

  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={persistOptions}
    >
      <AuthProvider>
        <ThemeProvider>
          <FontSizeProvider>
            <ConfirmationDialogProvider>
              <AppErrorBoundary>
                <Suspense fallback={<FullScreenSpinner />}>
                  {isOnboardingEntry ? <OnboardingApp /> : <FullApp />}
                </Suspense>
              </AppErrorBoundary>
              <UpdateNotificationWrapper />
              <ToasterWrapper />
            </ConfirmationDialogProvider>
          </FontSizeProvider>
        </ThemeProvider>
      </AuthProvider>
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
