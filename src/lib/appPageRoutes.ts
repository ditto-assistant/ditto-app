import { type Accessor, createSignal, onCleanup } from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { type FeaturesResponse, FLAG_APP_PAGE_URLS } from "@/api/features"
import {
  FEATURES_QUERY_KEY,
  featuresQueryKey,
  useCachedFeature,
} from "@/hooks/useFeatures"
import { useAuth } from "@/hooks/useAuth"
import type { LocalService } from "@/desktop/local-chat-model"
import type { Session } from "@/api/sessions"
import { isThreadWindow } from "@/desktop/threadWindow"

export type SidebarUrlState = "open" | "closed"

export interface MessagingRouteState {
  /** Normalized messaging provider / local service slug. */
  provider: string
  /** Selected conversation id (local conversation id or cloud session id), or null for list view. */
  conversationId: string | null
  /** Scoped account or connection id, when present. */
  connectionId: string | null
  /** Explicit backing source when known ("local" desktop channel vs "cloud" connector). */
  source?: "local" | "cloud" | null
}

export interface AppDetailRouteState {
  /** Canonical app slug/id in URL (e.g. "slack", "github", "google-workspace", "notion"). */
  appId: string
  /** Optional scoped connection/account id within the app detail view. */
  connectionId: string | null
}

export const MESSAGING_ROUTE_PROVIDERS: ReadonlySet<string> = new Set([
  "telegram",
  "whatsapp",
  "slack",
  "discord",
  "googlemessages",
  "groupme",
  "imessage",
])

const LOCAL_MESSAGING_PROVIDERS: ReadonlySet<LocalService> = new Set([
  "discord",
  "telegram",
  "imessage",
  "slack",
  "googlemessages",
])

const PROVIDER_ALIASES: Readonly<Record<string, string>> = {
  "google-messages": "googlemessages",
  google_messages: "googlemessages",
  "group-me": "groupme",
  group_me: "groupme",
  "i-message": "imessage",
  i_message: "imessage",
  "whats-app": "whatsapp",
  whats_app: "whatsapp",
}

/**
 * Normalize a messaging provider or local channel route segment into its
 * canonical provider slug, or null when unrecognized.
 */
export function normalizeMessagingRouteProvider(
  raw: string | null | undefined
): string | null {
  const value = (raw ?? "").trim().toLowerCase()
  if (!value) return null
  const normalized = PROVIDER_ALIASES[value] ?? value
  return MESSAGING_ROUTE_PROVIDERS.has(normalized) ? normalized : null
}

export function isLocalMessagingProvider(
  provider: string | null | undefined
): provider is LocalService {
  return (
    typeof provider === "string" &&
    LOCAL_MESSAGING_PROVIDERS.has(provider as LocalService)
  )
}

/** Subpaths under `/apps/*` owned by standalone routes in FullAppRouter. */
export const RESERVED_APP_SUBPATHS: ReadonlySet<string> = new Set([
  "invite",
  "tryout",
  "consent",
])

const INTERNAL_TO_CANONICAL_APP_SLUG: Readonly<Record<string, string>> = {
  __github: "github",
  __google_workspace: "google-workspace",
  __google: "google",
  __plaid_local: "plaid-local",
  __bittensor_discord: "bittensor-discord",
}

const CANONICAL_APP_SLUG_TO_INTERNAL: Readonly<Record<string, string>> = {
  github: "__github",
  __github: "__github",
  "google-workspace": "__google_workspace",
  google_workspace: "__google_workspace",
  __google_workspace: "__google_workspace",
  "youtube-analytics": "youtube-analytics",
  google: "__google",
  __google: "__google",
  obsidian: "obsidian",
  "plaid-local": "__plaid_local",
  plaid_local: "__plaid_local",
  __plaid_local: "__plaid_local",
  "bittensor-discord": "__bittensor_discord",
  bittensor_discord: "__bittensor_discord",
  __bittensor_discord: "__bittensor_discord",
}

/** Convert an internal AppsTabContent id into a clean, stable URL slug. */
export function canonicalAppDetailSlug(id: string): string {
  const trimmed = id.trim()
  if (!trimmed) return ""
  const lower = trimmed.toLowerCase()
  return INTERNAL_TO_CANONICAL_APP_SLUG[lower] ?? trimmed
}

/** Map a URL app slug to a built-in SettingsAppDialog id when it matches one. */
export function internalNativeAppIdFromSlug(slug: string): string | null {
  const trimmed = slug.trim().toLowerCase()
  return CANONICAL_APP_SLUG_TO_INTERNAL[trimmed] ?? null
}

/**
 * Active app-detail selection reflected to/from `/settings/apps/:appId` (and
 * `/apps/:appId` aliases) when `FLAG_APP_PAGE_URLS` is enabled.
 */
const [appDetailRouteState, setAppDetailRouteState] =
  createSignal<AppDetailRouteState | null>(null)

/**
 * Messaging conversation route hydrated from `/messages/:provider/:conversationId`
 * while local channels or cloud session lists finish loading.
 */
const [pendingMessagingRoute, setPendingMessagingRoute] =
  createSignal<MessagingRouteState | null>(null)

/**
 * Provider-scoped cloud sessions reported by a mounted messaging sidebar pane
 * (`BotThreads` / `UnifiedGoogleMessagesPane` / `UnifiedDiscordPane`), so URL
 * hydration can find chats that sit beyond page 1 of the global sessions list
 * and know when the provider lane has finished loading.
 */
interface ScopedProviderLaneSnapshot {
  sessions: readonly Session[]
  pending: boolean
}
const [scopedProviderLanes, setScopedProviderLanes] = createSignal<
  Partial<Record<string, ScopedProviderLaneSnapshot>>
>({})

export function reportScopedProviderLane(
  provider: string,
  snapshot: ScopedProviderLaneSnapshot | null
): void {
  const key = normalizeMessagingRouteProvider(provider)
  if (!key) return
  setScopedProviderLanes((prev) => {
    if (!snapshot) {
      if (!(key in prev)) return prev
      const next = { ...prev }
      delete next[key]
      return next
    }
    return { ...prev, [key]: snapshot }
  })
}

export const DESKTOP_SIDEBAR_STORAGE_KEY = "ditto.v2.desktopSidebarCollapsed"

export function loadDesktopSidebarCollapsed(): boolean {
  if (typeof window === "undefined") return false
  // A pop-out thread window opens on its chat alone.
  if (isThreadWindow()) return true
  try {
    return window.localStorage.getItem(DESKTOP_SIDEBAR_STORAGE_KEY) === "true"
  } catch {
    return false
  }
}

export function persistDesktopSidebarCollapsed(collapsed: boolean): void {
  // The main window's preference is not a pop-out's to change.
  if (isThreadWindow()) return
  try {
    window.localStorage.setItem(DESKTOP_SIDEBAR_STORAGE_KEY, String(collapsed))
  } catch {
    // A blocked localStorage only makes the preference session-scoped.
  }
}

const [desktopSidebarCollapsedState, setDesktopSidebarCollapsedSignal] =
  createSignal<boolean>(loadDesktopSidebarCollapsed())

/**
 * Explicit `?sidebar=open|closed` hydrated from the URL. When non-null, it
 * takes precedence over `localStorage` on shell mount and persists the state.
 */
const [sidebarUrlOverride, setSidebarUrlOverride] =
  createSignal<SidebarUrlState | null>(null)

export function setDesktopSidebarCollapsedState(
  collapsed: boolean,
  options?: { persist?: boolean; fromUrl?: boolean }
): void {
  setDesktopSidebarCollapsedSignal(collapsed)
  if (options?.persist !== false) {
    persistDesktopSidebarCollapsed(collapsed)
  }
  if (!options?.fromUrl) {
    setSidebarUrlOverride(null)
  }
}

export function applySidebarUrlState(state: SidebarUrlState | null): void {
  setSidebarUrlOverride(state)
  if (state === "open") {
    setDesktopSidebarCollapsedState(false, { persist: true, fromUrl: true })
  } else if (state === "closed") {
    setDesktopSidebarCollapsedState(true, { persist: true, fromUrl: true })
  }
}

/** Reset module-level route state (for unit tests). */
export function resetAppPageRouteState(): void {
  setAppDetailRouteState(null)
  setPendingMessagingRoute(null)
  setScopedProviderLanes({})
  setSidebarUrlOverride(null)
  setDesktopSidebarCollapsedSignal(loadDesktopSidebarCollapsed())
}

/** Fail-closed reactive check for `FLAG_APP_PAGE_URLS` (off by default). */
export function useAppPageUrlsEnabled(): Accessor<boolean> {
  return useCachedFeature(FLAG_APP_PAGE_URLS)
}

/**
 * True while the `/api/v5/features` query for the signed-in user is still in
 * flight with no settled data yet. Lets `ViewUrlSync` hold an incoming
 * `/messages/...` or `/settings/apps/:appId` URL until the flag resolves on a
 * cold reload instead of overwriting it before the flag arrives.
 */
export function useAppPageUrlsPending(): Accessor<boolean> {
  let authUser: ReturnType<typeof useAuth>["user"]
  let client: ReturnType<typeof useQueryClient> | undefined
  try {
    authUser = useAuth().user
    client = useQueryClient()
  } catch {
    return () => false
  }
  const [revision, setRevision] = createSignal(0, { ownedWrite: true })
  onCleanup(
    client.getQueryCache().subscribe((event) => {
      if (
        event.type !== "updated" &&
        event.type !== "added" &&
        event.type !== "removed"
      )
        return
      const eventKey = event.query?.queryKey
      if (!Array.isArray(eventKey)) return
      if (eventKey[0] !== FEATURES_QUERY_KEY) return
      if (eventKey[1] !== authUser()?.uid) return
      setRevision((n) => n + 1)
    })
  )
  return () => {
    void revision()
    const uid = authUser()?.uid
    if (!uid || !client) return false
    const state = client.getQueryState<FeaturesResponse>(featuresQueryKey(uid))
    if (!state) return false
    return state.status === "pending" || state.fetchStatus === "fetching"
      ? state.data === undefined
      : false
  }
}

export {
  appDetailRouteState,
  setAppDetailRouteState,
  pendingMessagingRoute,
  setPendingMessagingRoute,
  scopedProviderLanes,
  desktopSidebarCollapsedState,
  sidebarUrlOverride,
  setSidebarUrlOverride,
}
