import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  createContext,
  createEffect,
  createSignal,
  onCleanup,
  onSettled,
  useContext,
} from "solid-js"
import { queryData } from "@/lib/queryData"
import { normalizeUserHandle, type User } from "@/api/getUser"
import { updateUserPreferences } from "@/api/userPreferences"
import { useAuth } from "@/hooks/useAuth"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useUser } from "@/hooks/useUser"
import {
  Appearance,
  APPEARANCE_STORAGE_KEY,
  appearanceMetaColor,
  AppearancePatch,
  applyAppearance,
  DEFAULT_APPEARANCE,
  normalizeAppearance,
  readStoredAppearance,
  readStoredAppearanceMeta,
  resolveBase,
  writeStoredAppearance,
  writeStoredAppearanceMeta,
} from "@/lib/appearance"
import { syncNativeSystemBars } from "@/lib/systemBars"
import { observeAndroidNavigationSurface } from "@/lib/androidNavigationSurface"
import type { JSX } from "@solidjs/web"

interface AppearanceContextValue {
  appearance: () => Appearance
  /** Merge a partial appearance: applies instantly, persists, syncs (debounced). */
  setAppearance: (partial: AppearancePatch) => void
  /**
   * Set one custom-palette token, merged over the latest palette. Use this for
   * per-token edits instead of spreading `appearance().customPalette` into a
   * patch: that read can trail writes not yet flushed, so a second edit would
   * drop the first (ditto-app#3001).
   */
  setCustomPaletteColor: (key: string, value: string) => void
  /** Restore the default appearance. */
  resetAppearance: () => void
  /** Concrete light/dark scheme the active theme renders against. */
  effectiveTheme: () => "light" | "dark"
}

const AppearanceContext = createContext<AppearanceContextValue>()

interface AppearanceSyncInput {
  next: Appearance
  revision: number
}

function mirrorsLegacyTheme(theme: Appearance["theme"]) {
  return theme === "light" || theme === "dark" || theme === "system"
}

function timestampMs(value: Date | string | undefined | null): number {
  if (!value) return 0
  const ms = value instanceof Date ? value.getTime() : Date.parse(value)
  return Number.isFinite(ms) ? ms : 0
}

function timestampISO(
  value: Date | string | undefined | null
): string | undefined {
  const ms = timestampMs(value)
  return ms > 0 ? new Date(ms).toISOString() : undefined
}

function sameAppearance(a: Appearance, b: Appearance): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

function hasStoredAppearance(): boolean {
  try {
    return localStorage.getItem(APPEARANCE_STORAGE_KEY) !== null
  } catch {
    return false
  }
}

/**
 * Coming back to the app fires both `visibilitychange` and `focus`, in either
 * order. Events this close together are one return.
 */
const RETURN_EVENTS_WINDOW_MS = 1_000

export function AppearanceProvider(props: { children: JSX.Element }) {
  const { user: authUser } = useAuth()
  const user = useUser()
  const queryClient = useQueryClient()
  const prefersDark = useMediaQuery("(prefers-color-scheme: dark)")
  const storedMeta = readStoredAppearanceMeta()

  // Seeded synchronously from localStorage so first paint matches the
  // pre-hydration bootstrap in index.html (no flash).
  // Consecutive patches must merge even before deferred signal writes flush.
  let currentAppearance = readStoredAppearance()
  const [appearance, setAppearanceSignal] =
    createSignal<Appearance>(currentAppearance)
  const applyAppearanceSignal = (next: Appearance) => {
    currentAppearance = next
    setAppearanceSignal(next)
  }
  let lastAppliedServerUpdatedAt = storedMeta.serverUpdatedAt
  let lastAppliedServerUpdatedAtMs = timestampMs(storedMeta.serverUpdatedAt)
  let hasPendingLocal = storedMeta.pendingLocal === true
  let localRevision = hasPendingLocal ? 1 : 0
  let pendingLocalRevision = hasPendingLocal ? localRevision : 0
  let latestSyncedRevision = 0
  let lastRemoteSignature = ""

  // Silent backend sync — no success toast (appearance changes can be rapid,
  // e.g. dragging the hue slider). Keeps the user cache fresh on success.
  const syncMutation = useMutation(() => ({
    mutationFn: ({ next }: AppearanceSyncInput) =>
      updateUserPreferences({
        appearance: next,
        // Mirror into the legacy top-level `theme` so server-side readers and
        // older clients stay consistent. Only the legacy trio is valid there;
        // named presets leave it at their last value.
        ...(mirrorsLegacyTheme(next.theme) ? { theme: next.theme } : {}),
      }),
    onSuccess: (updatedUser, variables) => {
      if (variables.revision < latestSyncedRevision) return
      // The full response can predate a successful Enter or profile save.
      queryClient.setQueryData<User>(["user", authUser()?.uid], (current) => {
        if (!current) return normalizeUserHandle(updatedUser)
        const { appearance, appearanceUpdatedAt, theme } =
          updatedUser.preferences
        return {
          ...current,
          preferences: {
            ...current.preferences,
            appearance,
            appearanceUpdatedAt,
            ...(mirrorsLegacyTheme(variables.next.theme) ? { theme } : {}),
          },
        }
      })
      latestSyncedRevision = variables.revision
      const serverUpdatedAt = timestampISO(
        updatedUser.preferences.appearanceUpdatedAt
      )
      if (serverUpdatedAt) {
        lastAppliedServerUpdatedAt = serverUpdatedAt
        lastAppliedServerUpdatedAtMs = timestampMs(serverUpdatedAt)
      }
      if (localRevision === variables.revision) {
        pendingLocalRevision = 0
        hasPendingLocal = false
        writeStoredAppearanceMeta({
          serverUpdatedAt: lastAppliedServerUpdatedAt,
          pendingLocal: false,
        })
      }
    },
    onError: (error, variables) => {
      // Focus can retry the same revision while its original save is in flight.
      if (variables.revision <= latestSyncedRevision) return
      hasPendingLocal = true
      writeStoredAppearanceMeta({
        serverUpdatedAt: lastAppliedServerUpdatedAt,
        pendingLocal: true,
      })
      console.warn("[appearance] failed to sync preferences", error)
    },
  }))

  let syncTimer: ReturnType<typeof setTimeout> | undefined
  const scheduleSync = (next: Appearance, revision = localRevision) => {
    if (!authUser()) return
    if (syncTimer) clearTimeout(syncTimer)
    syncTimer = setTimeout(() => syncMutation.mutate({ next, revision }), 400)
  }

  let attemptedPendingLocalFlush = false
  createEffect(
    () => ({ user: authUser(), appearance: appearance() }),
    ({ user, appearance }) => {
      if (!user) return
      if (!hasPendingLocal) return
      if (attemptedPendingLocalFlush) return
      attemptedPendingLocalFlush = true
      const revision = pendingLocalRevision || localRevision || 1
      scheduleSync(appearance, revision)
    }
  )

  let lastProfileRefresh = { userID: "", at: -Infinity }
  const refreshProfile = () => {
    const userID = authUser()?.uid
    if (!userID) return
    // Invalidating again would cancel the first event's request and resend it.
    const now = performance.now()
    if (
      lastProfileRefresh.userID !== userID ||
      now - lastProfileRefresh.at >= RETURN_EVENTS_WINDOW_MS
    ) {
      lastProfileRefresh = { userID, at: now }
      queryClient.invalidateQueries({ queryKey: ["user", userID] })
    }
    if (hasPendingLocal || pendingLocalRevision > 0) {
      const revision = pendingLocalRevision || localRevision || 1
      scheduleSync(appearance(), revision)
    }
  }

  const handleVisibilityChange = () => {
    if (document.visibilityState === "visible") refreshProfile()
  }

  onSettled(() => {
    if (typeof window === "undefined") return
    window.addEventListener("focus", refreshProfile)
    document.addEventListener("visibilitychange", handleVisibilityChange)
    return () => {
      window.removeEventListener("focus", refreshProfile)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
    }
  })

  // Reconcile whenever the user profile changes. localStorage is only the
  // instant-paint cache; remote profile data wins unless a local write is still
  // pending confirmation.
  createEffect(
    () => queryData(user)?.preferences,
    (prefs) => {
      const remote = prefs?.appearance
      const remoteUpdatedAt = timestampISO(prefs?.appearanceUpdatedAt)
      const remoteUpdatedAtMs = timestampMs(remoteUpdatedAt)
      if (hasPendingLocal || pendingLocalRevision > 0) return
      if (remote && Object.keys(remote).length > 0) {
        if (
          remoteUpdatedAtMs > 0 &&
          remoteUpdatedAtMs < lastAppliedServerUpdatedAtMs
        )
          return
        const merged = normalizeAppearance({ ...appearance(), ...remote })
        const signature = `${remoteUpdatedAt ?? "untimed"}:${JSON.stringify(merged)}`
        if (signature === lastRemoteSignature) return
        lastRemoteSignature = signature
        if (remoteUpdatedAt) {
          lastAppliedServerUpdatedAt = remoteUpdatedAt
          lastAppliedServerUpdatedAtMs = remoteUpdatedAtMs
        }
        if (!sameAppearance(merged, appearance())) applyAppearanceSignal(merged)
        writeStoredAppearance(merged)
        writeStoredAppearanceMeta({
          serverUpdatedAt: lastAppliedServerUpdatedAt,
          pendingLocal: false,
        })
      } else if (prefs?.theme && !hasStoredAppearance()) {
        // Legacy user with only a top-level theme and no stored appearance yet.
        const merged = normalizeAppearance({
          ...appearance(),
          theme: prefs.theme,
        })
        applyAppearanceSignal(merged)
        writeStoredAppearance(merged)
      }
    }
  )

  onSettled(() => observeAndroidNavigationSurface())

  // Apply to the DOM whenever appearance or the OS color scheme changes
  // (the latter matters for theme === "system").
  createEffect(
    () => ({ next: appearance(), darkPreferred: !!prefersDark() }),
    ({ next, darkPreferred }) => {
      const base = resolveBase(next.theme, darkPreferred, next.customPalette)
      applyAppearance(document.documentElement, next, darkPreferred)
      void syncNativeSystemBars(
        base,
        appearanceMetaColor(next, darkPreferred)
      ).catch((error) => {
        console.warn("[appearance] failed to sync native system bars", error)
      })
    }
  )

  onCleanup(() => {
    if (syncTimer) clearTimeout(syncTimer)
  })

  const setAppearance = (partial: AppearancePatch) => {
    const next = normalizeAppearance({ ...currentAppearance, ...partial })
    localRevision += 1
    pendingLocalRevision = localRevision
    hasPendingLocal = true
    applyAppearanceSignal(next)
    writeStoredAppearance(next)
    writeStoredAppearanceMeta({
      serverUpdatedAt: lastAppliedServerUpdatedAt,
      pendingLocal: true,
    })
    scheduleSync(next, localRevision)
  }

  const setCustomPaletteColor = (key: string, value: string) =>
    setAppearance({
      customPalette: {
        ...(currentAppearance.customPalette ?? {}),
        [key]: value,
      },
    })

  const value: AppearanceContextValue = {
    appearance,
    setAppearance,
    setCustomPaletteColor,
    resetAppearance: () => setAppearance(DEFAULT_APPEARANCE),
    effectiveTheme: () =>
      resolveBase(
        appearance().theme,
        !!prefersDark(),
        appearance().customPalette
      ),
  }

  return <AppearanceContext value={value}>{props.children}</AppearanceContext>
}

export function useAppearance(): AppearanceContextValue {
  const context = useContext(AppearanceContext)
  if (!context) {
    throw new Error("useAppearance must be used within an AppearanceProvider")
  }
  return context
}
