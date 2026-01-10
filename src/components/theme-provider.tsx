import {
  createContext,
  createEffect,
  createMemo,
  createSignal,
  JSX,
  onMount,
  useContext,
} from "solid-js"
import { useUser, useUserPreferences } from "@/hooks/useUser"

type Theme = "dark" | "light" | "system"

type ThemeProviderProps = {
  children: JSX.Element
  defaultTheme?: Theme
  storageKey?: string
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

export function ThemeProvider(props: ThemeProviderProps) {
  const defaultTheme = props.defaultTheme || "system"
  const storageKey = props.storageKey || "ditto-ui-theme"

  // Get user preferences from API
  const userData = useUser()
  const updatePreferences = useUserPreferences()

  // Local theme state - only used when user manually changes theme before preferences load
  const [localTheme, setLocalTheme] = createSignal<Theme>(
    (localStorage.getItem(storageKey) as Theme) || defaultTheme
  )

  // Derive effective theme: user preferences take priority over local state
  const theme = createMemo(
    () => userData.data?.preferences?.theme || localTheme()
  )

  // Resolve "system" to actual light/dark value
  const effectiveTheme = createMemo(() => {
    const currentTheme = theme()
    if (currentTheme === "system") {
      return window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
    }
    return currentTheme
  })

  // Apply theme class to document and update theme-color meta tag
  createEffect(() => {
    const root = window.document.documentElement

    root.classList.remove("light", "dark")

    let resolvedTheme: "light" | "dark"
    if (theme() === "system") {
      resolvedTheme = window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
    } else {
      resolvedTheme = theme() as "light" | "dark"
    }

    root.classList.add(resolvedTheme)

    // Update theme-color meta tag for iOS safe area
    const themeColorMeta = document.querySelector('meta[name="theme-color"]')
    if (themeColorMeta) {
      // Light mode: pure white to match the gradient's base color
      // Dark mode: dark background
      // This affects the iOS status bar and home indicator safe area colors
      themeColorMeta.setAttribute(
        "content",
        resolvedTheme === "light" ? "#ffffff" : "#121212"
      )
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
      // Update local state for immediate feedback
      setLocalTheme(newTheme)

      // Persist to localStorage as fallback
      localStorage.setItem(storageKey, newTheme)

      // Update user preferences in the API
      const user = userData.data
      if (user) {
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

  if (context === undefined)
    throw new Error("useTheme must be used within a ThemeProvider")

  return context
}
