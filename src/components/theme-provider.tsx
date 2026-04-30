import {
  createContext,
  createEffect,
  createMemo,
  createSignal,
  JSX,
  onMount,
  useContext,
} from "solid-js"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useUser, useUserPreferences } from "@/hooks/useUser"
import { useAuth } from "@/hooks/useAuth"

type Theme = "dark" | "light" | "system"

type ThemeProviderProps = {
  children: JSX.Element
}

type ThemeProviderState = {
  theme: () => Theme
  effectiveTheme: () => "dark" | "light" // Resolved theme (never "system")
  setTheme: (theme: Theme) => void
}

const initialState: ThemeProviderState = {
  theme: () => "system",
  effectiveTheme: () => "light",
  setTheme: () => null,
}

const ThemeProviderContext = createContext<ThemeProviderState>(initialState)
const defaultTheme = "dark"
const storageKey = "ditto-ui-theme"

export function ThemeProvider(props: ThemeProviderProps) {
  const { user: authUser } = useAuth()
  const user = useUser()
  const updatePreferences = useUserPreferences()
  const prefersDark = useMediaQuery("(prefers-color-scheme: dark)")

  // Local theme state - the source of truth for immediate UI updates
  const [localTheme, setLocalTheme] = createSignal<Theme>(
    (localStorage.getItem(storageKey) as Theme) || defaultTheme
  )

  // Sync from backend: disabled for now to prevent "snap-back" during debugging
  createEffect(() => {
    // We only sync from remote on INITIAL LOAD if we don't have a local override
    if (user.isLoading) return
    const remoteTheme = user.data?.preferences?.theme
    if (remoteTheme && !localStorage.getItem(storageKey)) {
      setLocalTheme(remoteTheme)
    }
  })

  // Expose the local state as the public theme
  const theme = createMemo(() => localTheme())

  // Resolve "system" to actual light/dark value (reactive to OS changes)
  const effectiveTheme = createMemo(() => {
    const currentTheme = theme()
    if (currentTheme === "system") {
      return prefersDark() ? "dark" : "light"
    }
    return currentTheme
  })

  // Apply theme class to document and update theme-color meta tag
  createEffect(() => {
    const root = window.document.documentElement
    const resolved = effectiveTheme()

    root.classList.remove("light", "dark")
    root.classList.add(resolved)

    // Update theme-color meta tag for PWA/Mobile status bars
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) {
      const themeColor = resolved === "dark" ? "#f3efe6" : "#ffffff"
      meta.setAttribute("content", themeColor)
    }
  })

  // Initialize font size from local storage
  onMount(() => {
    const savedFontSize = localStorage.getItem("fontSizePreference")
    if (savedFontSize) {
      const fontSizeVar =
        savedFontSize === "small"
          ? "var(--font-size-small) !important"
          : savedFontSize === "large"
            ? "var(--font-size-large) !important"
            : "var(--font-size-medium) !important"
      document.documentElement.style.setProperty(
        "--font-size-default",
        fontSizeVar
      )
      // Force update across all elements with attribute
      document.body.setAttribute("data-font-size", savedFontSize)
    }
  })

  const value: ThemeProviderState = {
    theme,
    effectiveTheme,
    setTheme: (newTheme: Theme) => {
      // 1. Update local state immediately (Optimistic UI)
      setLocalTheme(newTheme)
      
      // 2. Persist to storage
      localStorage.setItem(storageKey, newTheme)

      // 3. Sync to backend (if logged in)
      const currentAuthUser = authUser()
      if (currentAuthUser) {
        updatePreferences.mutate({ theme: newTheme })
      }
    },
  }

  return (
    <ThemeProviderContext.Provider value={value}>
      {props.children}
    </ThemeProviderContext.Provider>
  )
}

export const useTheme = () => {
  const context = useContext(ThemeProviderContext)
  if (!context) {
    throw new Error("useTheme must be used within a ThemeProvider")
  }
  return context
}
