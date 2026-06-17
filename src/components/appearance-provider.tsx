import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  createContext,
  createEffect,
  createSignal,
  JSX,
  onCleanup,
  useContext,
} from "solid-js"
import { normalizeUserHandle } from "@/api/getUser"
import { updateUserPreferences } from "@/api/userPreferences"
import { useAuth } from "@/hooks/useAuth"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useStableUserData } from "@/hooks/useUser"
import {
  Appearance,
  APPEARANCE_STORAGE_KEY,
  AppearancePatch,
  applyAppearance,
  DEFAULT_APPEARANCE,
  normalizeAppearance,
  readStoredAppearance,
  resolveBase,
  writeStoredAppearance,
} from "@/lib/appearance"

interface AppearanceContextValue {
  appearance: () => Appearance
  /** Merge a partial appearance: applies instantly, persists, syncs (debounced). */
  setAppearance: (partial: AppearancePatch) => void
  /** Restore the default appearance. */
  resetAppearance: () => void
  /** Concrete light/dark scheme the active theme renders against. */
  effectiveTheme: () => "light" | "dark"
}

const AppearanceContext = createContext<AppearanceContextValue>()

export function AppearanceProvider(props: { children: JSX.Element }) {
  const { user: authUser } = useAuth()
  const { user: stableUser } = useStableUserData()
  const queryClient = useQueryClient()
  const prefersDark = useMediaQuery("(prefers-color-scheme: dark)")

  // Seeded synchronously from localStorage so first paint matches the
  // pre-hydration bootstrap in index.html (no flash).
  const [appearance, setAppearanceSignal] = createSignal<Appearance>(
    readStoredAppearance()
  )

  // Silent backend sync — no success toast (appearance changes can be rapid,
  // e.g. dragging the hue slider). Keeps the user cache fresh on success.
  const syncMutation = useMutation(() => ({
    mutationFn: (next: Appearance) =>
      updateUserPreferences({
        appearance: next,
        // Mirror into the legacy top-level `theme` so server-side readers and
        // older clients stay consistent. Only the legacy trio is valid there;
        // named presets (sepia/midnight/custom/...) leave it at its last value.
        ...(next.theme === "light" ||
        next.theme === "dark" ||
        next.theme === "system"
          ? { theme: next.theme }
          : {}),
      }),
    onSuccess: (updatedUser) => {
      queryClient.setQueryData(
        ["user", authUser()?.uid],
        normalizeUserHandle(updatedUser)
      )
    },
    onError: (error) => {
      console.warn("[appearance] failed to sync preferences", error)
    },
  }))

  // One-shot reconcile from backend once the user query first resolves, so
  // appearance roams across devices. localStorage is the instant-paint cache;
  // the backend is authoritative on load.
  let reconciled = false
  createEffect(() => {
    if (reconciled) return
    const profile = stableUser()
    if (!profile) return
    reconciled = true
    const prefs = profile.preferences
    const remote = prefs?.appearance
    if (remote && Object.keys(remote).length > 0) {
      const merged = normalizeAppearance({ ...appearance(), ...remote })
      setAppearanceSignal(merged)
      writeStoredAppearance(merged)
    } else if (prefs?.theme && !localStorage.getItem(APPEARANCE_STORAGE_KEY)) {
      // Legacy user with only a top-level theme and no stored appearance yet.
      const merged = normalizeAppearance({
        ...appearance(),
        theme: prefs.theme,
      })
      setAppearanceSignal(merged)
      writeStoredAppearance(merged)
    }
  })

  // Apply to the DOM whenever appearance or the OS color scheme changes
  // (the latter matters for theme === "system").
  createEffect(() => {
    applyAppearance(document.documentElement, appearance(), !!prefersDark())
  })

  let syncTimer: ReturnType<typeof setTimeout> | undefined
  const scheduleSync = (next: Appearance) => {
    if (!authUser()) return
    if (syncTimer) clearTimeout(syncTimer)
    syncTimer = setTimeout(() => syncMutation.mutate(next), 400)
  }
  onCleanup(() => {
    if (syncTimer) clearTimeout(syncTimer)
  })

  const setAppearance = (partial: AppearancePatch) => {
    const next = normalizeAppearance({ ...appearance(), ...partial })
    setAppearanceSignal(next)
    writeStoredAppearance(next)
    scheduleSync(next)
  }

  const value: AppearanceContextValue = {
    appearance,
    setAppearance,
    resetAppearance: () => setAppearance(DEFAULT_APPEARANCE),
    effectiveTheme: () => resolveBase(appearance().theme, !!prefersDark()),
  }

  return (
    <AppearanceContext.Provider value={value}>
      {props.children}
    </AppearanceContext.Provider>
  )
}

export function useAppearance(): AppearanceContextValue {
  const context = useContext(AppearanceContext)
  if (!context) {
    throw new Error("useAppearance must be used within an AppearanceProvider")
  }
  return context
}
