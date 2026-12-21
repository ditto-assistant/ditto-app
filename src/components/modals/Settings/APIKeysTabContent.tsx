import { queryData } from "@/lib/queryData"
import "./UsageSettings.css"
import {
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  Plug,
  ShieldCheck,
  Trash2,
} from "@/components/shell/AppIcons"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  deep,
  For,
  Match,
  onCleanup,
  Show,
  snapshot,
  Switch,
} from "solid-js"
import { createStore, reconcile } from "solid-js"
import { toast } from "@/lib/toast"
import type { ChatGPTDeviceLogin, ChatGPTSession } from "@/api/chatgpt"
import type { KeyStorageProvider, KeyStorageStatus } from "@/api/keyStorage"
import KeyShareControl from "@/components/modals/Settings/KeyShareControl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import {
  SettingsEmpty,
  SettingsGroup,
} from "@/components/shell/SettingsPrimitives"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { msg, T, useT, Var } from "@/i18n"
import {
  useChatGPTSession,
  useLogoutChatGPT,
  usePollChatGPTStatus,
  useStartChatGPTLogin,
} from "@/hooks/useChatGPT"
import {
  useDeleteUserKeys,
  useKeyStorageProviders,
  useUpdateUserKeys,
  useUpsertUserKeys,
  useUserKeyStorage,
} from "@/hooks/useKeyStorage"
import { isDesktopApp } from "@/lib/platform"
import { validateProviderBaseURLDraft } from "@/lib/provider-url-validation"
import { validateProviderAPIKeyDraft } from "@/lib/provider-key-validation"
import { notifyError } from "@/lib/errors/notifyError"
import { hasErrorStatus } from "@/types/errors"
import { cn } from "@/lib/utils"
import { ProviderMark } from "./ProviderMark"

const CATEGORY_LABELS: Record<KeyStorageProvider["category"], string> = {
  llm: msg("Models"),
  search: msg("Search"),
  "link-reader": msg("Link Readers"),
  storage: msg("Storage"),
}

type APIKeyCategory = Exclude<KeyStorageProvider["category"], "storage">

const CATEGORY_ORDER: APIKeyCategory[] = ["llm", "search", "link-reader"]

const MAX_CHATGPT_POLL_ERRORS = 3

const CHATGPT_PROVIDER: KeyStorageProvider = {
  id: "chatgpt",
  displayName: "ChatGPT",
  category: "llm",
  keyType: "oauth",
  docsUrl: "https://chatgpt.com/",
  keyPrefixHints: [],
  params: [],
  acceptsBaseUrl: false,
}

function safeVerificationURL(raw?: string): string {
  if (!raw) return ""
  try {
    const parsed = new URL(raw)
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href
    }
  } catch {
    // Reject malformed URLs before rendering or opening.
  }
  return ""
}

function openVerificationURL(raw?: string): void {
  const safe = safeVerificationURL(raw)
  if (!safe) return
  if (isDesktopApp()) {
    void window.dittoDesktop?.openExternal(safe)
    return
  }
  window.open(safe, "_blank", "noopener,noreferrer")
}

function chatGPTKeyStatus(
  session: ChatGPTSession | undefined,
  pendingLogin: ChatGPTDeviceLogin | null,
  t: ReturnType<typeof useT>
): KeyStorageStatus {
  const status =
    session?.status ?? (pendingLogin ? "pending" : "unauthenticated")
  return {
    id: "",
    label: "",
    modelAllow: [],
    modelDeny: [],
    provider: "chatgpt",
    configured: status === "authenticated",
    enabled: status === "authenticated",
    keyHint:
      session?.user?.email ||
      session?.user?.plan ||
      (status === "pending"
        ? t(msg("Waiting for approval"))
        : t(msg("ChatGPT subscription"))),
    keyType: status,
  }
}

function keyStatusLabel(status?: KeyStorageStatus) {
  if (status?.provider === "chatgpt") {
    if (status.configured) return msg("Connected")
    if (status.keyType === "pending") return msg("Pending")
    if (status.keyType === "expired") return msg("Expired")
    return msg("Not connected")
  }
  if (!status?.configured) return msg("Not connected")
  return status.enabled ? msg("Enabled") : msg("Disabled")
}

function providerHelpText(provider: KeyStorageProvider) {
  if (provider.category !== "search") return null
  if (provider.id === "desearch") {
    return msg(
      "Ditto includes a generous free daily Desearch allowance for Web, X, and TikTok search. Add your own Desearch key to keep searching after the daily allowance."
    )
  }
  return msg(
    "This search provider is only used when you bring your own key. Desearch remains the default Ditto-managed search provider."
  )
}

const ProviderRow: Component<{
  provider: KeyStorageProvider
  status?: KeyStorageStatus
  selected: boolean
  detailID: string
  onSelect: () => void
}> = (props) => {
  const t = useT()
  return (
    <button
      type="button"
      onClick={props.onSelect}
      aria-pressed={props.selected ? "true" : "false"}
      aria-controls={props.detailID}
      class={cn(
        "usage-provider-option flex cursor-pointer min-h-11 w-full min-w-0 items-center justify-between gap-3 rounded-md border px-3 py-2 text-left transition-colors",
        props.selected
          ? "border-primary/60 bg-accent text-foreground"
          : "border-foreground/50 bg-secondary hover:bg-accent"
      )}
    >
      <div class="flex min-w-0 items-center gap-3">
        <ProviderMark providerID={props.provider.id} />
        <div class="min-w-0">
          <div class="min-w-0 text-sm font-medium wrap-anywhere">
            {props.provider.displayName}
          </div>
          <div
            class={cn(
              "mt-0.5 truncate text-xs",
              props.selected ? "text-foreground" : "text-muted-foreground"
            )}
          >
            {props.status?.keyHint ||
              t(CATEGORY_LABELS[props.provider.category])}
          </div>
        </div>
      </div>
      <span
        class={cn(
          "shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium",
          props.status?.enabled
            ? "border-[var(--app-positive,var(--status-positive))]/30 bg-card text-[var(--app-positive,var(--status-positive))]"
            : "border-border bg-muted text-muted-foreground"
        )}
      >
        {t(keyStatusLabel(props.status))}
      </span>
    </button>
  )
}

const ChatGPTConnectionPanel: Component<{
  session?: ChatGPTSession
  pendingLogin: ChatGPTDeviceLogin | null
  busy: boolean
  pollingStopped: boolean
  onStart: () => void
  onLogout: () => void
  onCheck: () => void
  onCopy: () => void
}> = (props) => {
  const t = useT()
  const login = () => props.pendingLogin ?? props.session?.device ?? null
  const verificationURL = () =>
    safeVerificationURL(
      login()?.verificationUriComplete || login()?.verificationUrl
    )
  const isAuthenticated = () => props.session?.status === "authenticated"

  return (
    <div class="space-y-4">
      <Show
        when={isAuthenticated()}
        fallback={
          <div class="space-y-4">
            <div class="rounded-md border bg-background/60 p-3">
              <p class="text-sm text-muted-foreground">
                <T>
                  Connect your own ChatGPT account with OpenAI's device login.
                  Ditto stores the resulting tokens server-side and can send
                  prompts to models available on your ChatGPT plan.
                </T>
              </p>
            </div>
            <div class="flex flex-col gap-3 rounded-md border bg-background/60 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div class="text-sm font-medium">
                  <T>ChatGPT subscription</T>
                </div>
                <div class="mt-0.5 text-xs text-muted-foreground">
                  <T>Requires OpenAI consent in a new browser tab.</T>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={props.onStart}
                disabled={props.busy}
              >
                <Show
                  when={!props.busy}
                  fallback={
                    <span aria-hidden="true" class="inline-flex">
                      <Loader2 class="h-4 w-4 animate-spin" />
                    </span>
                  }
                >
                  <span aria-hidden="true" class="inline-flex">
                    <Plug class="h-4 w-4" />
                  </span>
                </Show>
                <T>Connect</T>
              </Button>
            </div>
            <Show when={login()}>
              {(device) => (
                <div class="rounded-md border bg-background/60 p-3">
                  <div class="mb-2 flex items-center justify-between gap-3">
                    <div>
                      <div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        <T>Device code</T>
                      </div>
                      <div class="mt-1 font-mono text-lg font-semibold tracking-wide">
                        {device().userCode}
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={props.onCopy}
                    >
                      <span aria-hidden="true" class="inline-flex">
                        <Copy class="h-4 w-4" />
                      </span>
                      <T>Copy</T>
                    </Button>
                  </div>
                  <Show when={props.pollingStopped}>
                    <p role="status" class="mb-2 text-xs text-muted-foreground">
                      <T>
                        Automatic status checks paused after repeated errors.
                        Click Check to try again.
                      </T>
                    </p>
                  </Show>
                  <div class="flex flex-wrap gap-2">
                    <Show when={verificationURL()}>
                      {(url) => (
                        <a
                          href={url()}
                          target="_blank"
                          rel="noopener noreferrer"
                          class="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm font-medium hover:bg-muted"
                        >
                          <ExternalLink class="h-4 w-4" />
                          <T>Open OpenAI</T>
                        </a>
                      )}
                    </Show>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={props.onCheck}
                      disabled={props.busy}
                    >
                      <Show
                        when={!props.busy}
                        fallback={
                          <span aria-hidden="true" class="inline-flex">
                            <Loader2 class="h-4 w-4 animate-spin" />
                          </span>
                        }
                      >
                        <span aria-hidden="true" class="inline-flex">
                          <ShieldCheck class="h-4 w-4" />
                        </span>
                      </Show>
                      <T>Check</T>
                    </Button>
                  </div>
                </div>
              )}
            </Show>
          </div>
        }
      >
        <div class="space-y-4">
          <div class="rounded-md border bg-background/60 p-3">
            <div class="flex items-center gap-2 text-sm font-medium text-[var(--app-positive,var(--status-positive))]">
              <ShieldCheck class="h-4 w-4" />
              <T>Connected</T>
            </div>
            <div class="mt-2 text-sm text-muted-foreground">
              {props.session?.user?.email ||
                props.session?.user?.name ||
                t(msg("ChatGPT account connected"))}
              <Show when={props.session?.user?.plan}>
                {(plan) => <span> · {plan()}</span>}
              </Show>
            </div>
          </div>
          <div class="flex justify-end">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              class="text-destructive hover:text-destructive"
              onClick={props.onLogout}
              disabled={props.busy}
            >
              <span aria-hidden="true" class="inline-flex">
                <Trash2 class="h-4 w-4" />
              </span>
              <T>Disconnect</T>
            </Button>
          </div>
        </div>
      </Show>
    </div>
  )
}

const APIKeysTabContent: Component<{
  embedded?: boolean
  focusProvider?: string
  onProviderFocused?: () => void
  onProviderReady?: (provider: string) => void
}> = (props) => {
  const t = useT()
  const { user: authUser } = useAuth()
  const providersQuery = useKeyStorageProviders()
  const keysQuery = useUserKeyStorage()
  const chatGPTSessionQuery = useChatGPTSession()
  const startChatGPTLoginMutation = useStartChatGPTLogin()
  const pollChatGPTStatusMutation = usePollChatGPTStatus()
  const logoutChatGPTMutation = useLogoutChatGPT()
  const upsertMutation = useUpsertUserKeys()
  const updateMutation = useUpdateUserKeys()
  const deleteMutation = useDeleteUserKeys()
  const { showConfirmationDialog } = useConfirmationDialog()
  const [activeCategory, setActiveCategory] =
    createSignal<APIKeyCategory>("llm")
  const [selectedProviderID, setSelectedProviderID] = createSignal("")
  const [keyDraft, setKeyDraft] = createSignal("")
  const [enabledDraft, setEnabledDraft] = createSignal(true)
  const [pendingChatGPTLogin, setPendingChatGPTLogin] =
    createSignal<ChatGPTDeviceLogin | null>(null)
  const [chatGPTPollStopped, setChatGPTPollStopped] = createSignal(false)
  const [retainedChatGPT, setRetainedChatGPT] = createSignal<
    ChatGPTSession | undefined
  >(undefined)
  // Registry providers (backend#2439) may need connection parameters (e.g.
  // Cloudflare account + gateway id) and custom hosts accept a base URL.
  const [paramsDraft, setParamsDraft] = createSignal<Record<string, string>>({})
  const [baseUrlDraft, setBaseUrlDraft] = createSignal("")
  const [connectionDraftDirty, setConnectionDraftDirty] = createSignal(false)
  const [connectionBaseline, setConnectionBaseline] = createSignal<{
    templateParams: Record<string, string>
    baseUrlOverride: string
  }>({ templateParams: {}, baseUrlOverride: "" })
  const detailID = createUniqueId()
  let detailHeading: HTMLHeadingElement | undefined
  let focusedProviderID = ""

  const [retained, setRetained] = createStore<{
    providers: KeyStorageProvider[]
    keys: KeyStorageStatus[]
  }>({ providers: [], keys: [] })
  const [providersLoaded, setProvidersLoaded] = createSignal(false)
  const [keysLoaded, setKeysLoaded] = createSignal(false)
  let retainedUserID: string | undefined
  createEffect(
    () => authUser()?.uid,
    (nextUserID) => {
      if (retainedUserID !== nextUserID || !nextUserID) {
        retainedUserID = nextUserID
        setRetained((state) => {
          state.keys = []
        })
        setKeysLoaded(false)
        setKeyDraft("")
        setParamsDraft({})
        setBaseUrlDraft("")
        setEnabledDraft(true)
        setConnectionDraftDirty(false)
        setPendingChatGPTLogin(null)
        setChatGPTPollStopped(false)
        setRetainedChatGPT(undefined)
      }
    }
  )
  createEffect(
    () => {
      const data = queryData(chatGPTSessionQuery)
      return {
        error: chatGPTSessionQuery.error,
        data: data === undefined ? undefined : snapshot(deep(data)),
      }
    },
    ({ error, data }) => {
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
        setRetainedChatGPT(undefined)
        return
      }
      if (data !== undefined) {
        setRetainedChatGPT(data)
      }
    }
  )
  createEffect(
    () => {
      const data = queryData(providersQuery)
      return data === undefined ? undefined : deep(data)
    },
    (data) => {
      if (data !== undefined) {
        setRetained((state) => {
          reconcile(data.providers, (item) => item.id)(state.providers)
        })
        setProvidersLoaded(true)
      }
    }
  )
  createEffect(
    () => {
      const data = queryData(keysQuery)
      return {
        error: keysQuery.error,
        data: data === undefined ? undefined : deep(data),
      }
    },
    ({ error, data }) => {
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
        setRetained((state) => {
          state.keys = []
        })
        setKeysLoaded(false)
        return
      }
      if (data !== undefined) {
        setRetained((state) => {
          reconcile(data.keys, (item) => item.provider)(state.keys)
        })
        setKeysLoaded(true)
      }
    }
  )

  const providers = () => retained.providers
  const allProviders = createMemo(() => [CHATGPT_PROVIDER, ...providers()])
  const statusesByProvider = createMemo(() => {
    const statuses = new Map<string, KeyStorageStatus>()
    const keys = retained.keys
    for (const status of keys) {
      statuses.set(status.provider, status)
    }
    statuses.set(
      "chatgpt",
      chatGPTKeyStatus(retainedChatGPT(), pendingChatGPTLogin(), t)
    )
    return statuses
  })
  const visibleProviders = createMemo(() => {
    const visible = providers().filter(
      (provider) => provider.category === activeCategory()
    )
    if (activeCategory() !== "llm") return visible
    const openAIIndex = visible.findIndex(
      (provider) => provider.id === "openai"
    )
    if (openAIIndex >= 0) {
      return [
        ...visible.slice(0, openAIIndex + 1),
        CHATGPT_PROVIDER,
        ...visible.slice(openAIIndex + 1),
      ]
    }
    return [...visible, CHATGPT_PROVIDER]
  })
  const selectedProvider = createMemo(() =>
    allProviders().find((provider) => provider.id === selectedProviderID())
  )
  const selectedStatus = createMemo(() =>
    statusesByProvider().get(selectedProviderID())
  )
  const isBusy = () =>
    upsertMutation.isPending ||
    updateMutation.isPending ||
    deleteMutation.isPending
  const chatGPTBusy = () =>
    startChatGPTLoginMutation.isPending ||
    pollChatGPTStatusMutation.isPending ||
    logoutChatGPTMutation.isPending
  const activePendingChatGPTLogin = createMemo(() => {
    const session = retainedChatGPT()
    const login =
      pendingChatGPTLogin() ??
      (session?.status === "pending" ? (session.device ?? null) : null)
    if (!login) return null
    const expiresAtMs = Date.parse(login.expiresAt)
    if (Number.isFinite(expiresAtMs) && expiresAtMs <= Date.now()) {
      return null
    }
    return login
  })
  const keyDraftValidationError = createMemo(() => {
    const provider = selectedProvider()
    if (!provider || !keyDraft().trim()) return null
    return validateProviderAPIKeyDraft(provider.id, keyDraft())
  })

  createEffect(
    () => ({
      requested: props.focusProvider,
      loaded: providersLoaded(),
      providers: allProviders(),
      visible: visibleProviders(),
      selected: selectedProviderID(),
    }),
    ({ requested, loaded, providers: available, visible, selected }) => {
      if (
        requested &&
        available.some((provider) => provider.id === requested)
      ) {
        props.onProviderFocused?.()
        setActiveCategory("llm")
        setSelectedProviderID(requested)
        if (focusedProviderID !== requested) {
          focusedProviderID = requested
          requestAnimationFrame(() => {
            detailHeading
              ?.closest(".usage-provider-disclosure")
              ?.scrollIntoView({ block: "start" })
            detailHeading?.focus({ preventScroll: true })
          })
        }
        return
      }
      if (!loaded) return
      const first = visible[0]
      if (!selected && first) {
        setSelectedProviderID(first.id)
      }
    }
  )

  createEffect(selectedProviderID, () => {
    setKeyDraft("")
  })

  // Prefill connection parameters from the stored key when one exists.
  let initializedProviderID = ""
  createEffect(
    () => ({
      providerID: selectedProviderID(),
      status: selectedStatus() ? deep(selectedStatus()!) : undefined,
      dirty: connectionDraftDirty(),
    }),
    ({ providerID, status, dirty }) => {
      const providerChanged = providerID !== initializedProviderID
      if (providerChanged) {
        initializedProviderID = providerID
        setConnectionDraftDirty(false)
      }
      if (providerChanged || !dirty) {
        setParamsDraft({ ...(status?.templateParams ?? {}) })
        setBaseUrlDraft(status?.baseUrlOverride ?? "")
        setConnectionBaseline({
          templateParams: { ...(status?.templateParams ?? {}) },
          baseUrlOverride: status?.baseUrlOverride ?? "",
        })
      }
    }
  )
  const missingParams = createMemo(() => {
    const provider = selectedProvider()
    if (!provider) return []
    return provider.params
      .filter((p) => p.required && !(paramsDraft()[p.name] ?? "").trim())
      .map((p) => p.label || p.name)
  })
  const parameterURLErrors = createMemo(() => {
    const errors: Record<string, string | null> = {}
    for (const param of selectedProvider()?.params ?? []) {
      if (param.name === "base_url")
        errors[param.name] = validateProviderBaseURLDraft(
          paramsDraft()[param.name] ?? ""
        )
    }
    return errors
  })
  const overrideURLError = createMemo(() =>
    selectedProvider()?.acceptsBaseUrl
      ? validateProviderBaseURLDraft(baseUrlDraft())
      : null
  )
  const connectionURLError = () =>
    overrideURLError() || Object.values(parameterURLErrors()).find(Boolean)
  const connectionExtras = () => {
    const provider = selectedProvider()
    const extras: {
      templateParams?: Record<string, string>
      baseUrlOverride?: string
    } = {}
    if (provider && provider.params.length > 0) {
      const params: Record<string, string> = {}
      for (const p of provider.params) {
        const v = (paramsDraft()[p.name] ?? "").trim()
        if (v) params[p.name] = v
      }
      extras.templateParams = params
    }
    if (provider?.acceptsBaseUrl && baseUrlDraft().trim()) {
      extras.baseUrlOverride = baseUrlDraft().trim().replace(/\/+$/, "")
    }
    return extras
  }
  const connectionChanged = createMemo(() => {
    const provider = selectedProvider()
    const status = connectionBaseline()
    if (!provider || !selectedStatus()?.configured) return false
    const normalizeURL = (value: string) => value.trim().replace(/\/+$/, "")
    return (
      (provider.acceptsBaseUrl &&
        normalizeURL(baseUrlDraft()) !==
          normalizeURL(status.baseUrlOverride ?? "")) ||
      provider.params.some(
        (param) =>
          (paramsDraft()[param.name] ?? "").trim() !==
          (status.templateParams?.[param.name] ?? "").trim()
      )
    )
  })
  const needsReplacementKey = () => connectionChanged() && !keyDraft().trim()
  const connectionResetError = () =>
    selectedStatus()?.configured &&
    connectionBaseline().baseUrlOverride.trim() &&
    !baseUrlDraft().trim()
      ? t(
          msg(
            "Enter a base URL, or remove this key before connecting without a custom URL."
          )
        )
      : ""

  // Keep the Enabled checkbox in sync with the stored state. Tracks the
  // resolved status (not just the provider id) so it updates when the key
  // query finishes loading after a provider has already been auto-selected.
  createEffect(
    () => selectedStatus()?.enabled,
    (enabled) => {
      setEnabledDraft(enabled ?? true)
    }
  )

  const selectCategory = (category: APIKeyCategory) => {
    if (category === activeCategory()) return
    setActiveCategory(category)
    const first =
      providers().find((provider) => provider.category === category) ??
      (category === "llm" ? CHATGPT_PROVIDER : undefined)
    if (first) setSelectedProviderID(first.id)
  }

  createEffect(
    () => ({
      login: activePendingChatGPTLogin(),
      stopped: chatGPTPollStopped(),
    }),
    ({ login, stopped }) => {
      if (!login || stopped) return
      let consecutiveErrors = 0
      let inFlight = false
      let disposed = false
      const interval = window.setInterval(
        async () => {
          if (disposed || inFlight || pollChatGPTStatusMutation.isPending) {
            return
          }
          const expiresAtMs = Date.parse(login.expiresAt)
          if (Number.isFinite(expiresAtMs) && expiresAtMs <= Date.now()) {
            window.clearInterval(interval)
            setPendingChatGPTLogin(null)
            setChatGPTPollStopped(true)
            toast.error(t(msg("ChatGPT device code expired")))
            return
          }
          inFlight = true
          try {
            const session = await pollChatGPTStatusMutation.mutate()
            if (disposed) return
            consecutiveErrors = 0
            setRetainedChatGPT(session)
            if (session.status === "authenticated") {
              window.clearInterval(interval)
              setPendingChatGPTLogin(null)
              toast.success(t(msg("ChatGPT connected")))
            } else if (session.status === "expired") {
              window.clearInterval(interval)
              setPendingChatGPTLogin(null)
              setChatGPTPollStopped(true)
              toast.error(t(msg("ChatGPT device code expired")))
            }
          } catch (error) {
            if (disposed) return
            consecutiveErrors += 1
            if (consecutiveErrors >= MAX_CHATGPT_POLL_ERRORS) {
              window.clearInterval(interval)
              setPendingChatGPTLogin(null)
              setChatGPTPollStopped(true)
              notifyError(error, t, {
                operation: t(
                  msg(
                    "Stopped checking ChatGPT login after repeated errors. Click Check to retry."
                  )
                ),
                where: "Settings / API Keys",
              })
            } else {
              notifyError(error, t, {
                operation: t(msg("Couldn't check ChatGPT login status")),
                where: "Settings / API Keys",
              })
            }
          } finally {
            inFlight = false
          }
        },
        Math.max(login.interval, 2) * 1000
      )
      onCleanup(() => {
        disposed = true
        window.clearInterval(interval)
      })
    }
  )

  const startChatGPTLogin = async () => {
    try {
      setChatGPTPollStopped(false)
      const login = await startChatGPTLoginMutation.mutate()
      setPendingChatGPTLogin(login)
      openVerificationURL(
        login.verificationUriComplete || login.verificationUrl
      )
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't start ChatGPT login")),
        where: "Settings / API Keys",
      })
    }
  }

  const pollChatGPTStatus = async () => {
    try {
      setChatGPTPollStopped(false)
      const session = await pollChatGPTStatusMutation.mutate()
      setRetainedChatGPT(session)
      if (session.status === "authenticated") {
        setPendingChatGPTLogin(null)
        toast.success(t(msg("ChatGPT connected")))
      } else if (session.status === "expired") {
        setPendingChatGPTLogin(null)
        toast.error(t(msg("ChatGPT device code expired")))
      } else {
        toast.info(t(msg("Still waiting for OpenAI approval")))
      }
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't check ChatGPT login status")),
        where: "Settings / API Keys",
      })
    }
  }

  const logoutChatGPT = () => {
    showConfirmationDialog({
      title: t(msg("Disconnect ChatGPT?")),
      content: t(
        msg("This removes the stored ChatGPT session from your account.")
      ),
      confirmLabel: t(msg("Disconnect")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: async () => {
        try {
          const session = await logoutChatGPTMutation.mutate()
          setPendingChatGPTLogin(null)
          setChatGPTPollStopped(false)
          setRetainedChatGPT(session)
          toast.success(t(msg("ChatGPT disconnected")))
        } catch (error) {
          notifyError(error, t, {
            operation: t(msg("Couldn't disconnect ChatGPT")),
            where: "Settings / API Keys",
          })
        }
      },
    })
  }

  const copyChatGPTCode = async () => {
    const code =
      pendingChatGPTLogin()?.userCode || retainedChatGPT()?.device?.userCode
    if (!code) return
    try {
      await navigator.clipboard.writeText(code)
      toast.success(t(msg("Code copied")))
    } catch {
      toast.error(t(msg("Couldn't copy code")))
    }
  }

  const saveSelectedProvider = async () => {
    const provider = selectedProvider()
    if (!provider) return
    const key = keyDraft().trim()
    const urlError = connectionURLError()
    if (urlError) {
      toast.error(t(urlError))
      return
    }
    if (needsReplacementKey()) {
      toast.error(t(msg("Paste a replacement key to save connection changes.")))
      return
    }
    if (connectionResetError()) {
      toast.error(connectionResetError())
      return
    }
    try {
      if (key) {
        const validationError = validateProviderAPIKeyDraft(provider.id, key)
        if (validationError) {
          toast.error(validationError)
          return
        }
        if (missingParams().length > 0) {
          toast.error(
            t(msg("Fill in {{fields}} first"), {
              fields: missingParams().join(", "),
            })
          )
          return
        }
        const extras = connectionExtras()
        const saved = await upsertMutation.mutate([
          {
            provider: provider.id,
            key,
            enabled: enabledDraft(),
            ...extras,
          },
        ])
        if (selectedProviderID() === provider.id) {
          // The invalidation runs in the background. Retain the saved draft
          // instead of resetting it to the preceding query response.
          setConnectionDraftDirty(true)
          setConnectionBaseline({
            templateParams: extras.templateParams ?? {},
            baseUrlOverride: extras.baseUrlOverride ?? "",
          })
          if (keyDraft().trim() === key) setKeyDraft("")
        }
        setRetained((state) => {
          reconcile(saved.keys, (item) => item.provider)(state.keys)
        })
        toast.success(
          t(msg("{{name}} key saved"), { name: provider.displayName })
        )
        if (
          enabledDraft() &&
          saved.keys.some(
            (status) =>
              status.provider === provider.id &&
              status.configured &&
              status.enabled
          )
        )
          props.onProviderReady?.(provider.id)
        return
      }
      if (selectedStatus()?.configured) {
        const updated = await updateMutation.mutate([
          {
            provider: provider.id,
            enabled: enabledDraft(),
          },
        ])
        toast.success(
          t(msg("{{name}} updated"), { name: provider.displayName })
        )
        if (
          enabledDraft() &&
          updated.keys.some(
            (status) =>
              status.provider === provider.id &&
              status.configured &&
              status.enabled
          )
        )
          props.onProviderReady?.(provider.id)
        return
      }
      toast.error(t(msg("Paste an API key first")))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't save the provider key")),
        where: "Settings / API Keys",
      })
    }
  }

  const removeSelectedProvider = () => {
    const provider = selectedProvider()
    if (!provider) return
    showConfirmationDialog({
      title: t(msg("Remove {{name}}?"), { name: provider.displayName }),
      content: t(
        msg("This removes the stored encrypted key from your account.")
      ),
      confirmLabel: t(msg("Remove")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: async () => {
        try {
          await deleteMutation.mutate([provider.id])
          setKeyDraft("")
          toast.success(
            t(msg("{{name}} key removed"), { name: provider.displayName })
          )
        } catch (error) {
          toast.error(
            error instanceof Error
              ? error.message
              : t(msg("Failed to remove key"))
          )
        }
      },
    })
  }

  return (
    <SettingsGroup
      class={cn(
        "api-keys-settings min-w-0",
        props.focusProvider && "is-harness-setup"
      )}
      bodyClass={cn(
        "flex min-w-0 flex-col overflow-hidden",
        props.embedded ? "min-h-0" : "h-full min-h-0"
      )}
      title={
        <span class="flex items-center gap-2">
          <KeyRound class="h-4 w-4 text-muted-foreground" />
          <T>API Keys</T>
        </span>
      }
      description={
        activeCategory() === "search" ? (
          <T>
            Desearch powers Ditto-managed Web, X, and TikTok search with a free
            daily allowance. Add search keys for more quota or alternate
            providers.
          </T>
        ) : (
          <T>
            Optional: use your own provider account for matching operations.
            Your provider's rates, quotas, and charges apply; Ditto adds no
            markup or credit charge.
          </T>
        )
      }
    >
      <div class="settings-toolbar min-w-0 overflow-x-auto">
        <div
          class="usage-provider-categories flex min-w-0 rounded-md border bg-muted/30 p-1"
          role="group"
          aria-label={t(msg("Provider category"))}
        >
          <For each={CATEGORY_ORDER}>
            {(category) => (
              <button
                type="button"
                onClick={() => selectCategory(category)}
                aria-pressed={activeCategory() === category ? "true" : "false"}
                class={cn(
                  "min-h-11 cursor-pointer flex-1 rounded px-3 py-1.5 text-sm font-medium transition-colors",
                  activeCategory() === category
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {t(CATEGORY_LABELS[category])}
              </button>
            )}
          </For>
        </div>
      </div>

      <Switch>
        <Match
          when={
            (providersQuery.isPending && !providersLoaded()) ||
            (keysQuery.isPending && !keysLoaded())
          }
        >
          <div class="usage-provider-layout grid min-w-0 gap-4 p-4 md:p-6">
            <Skeleton class="h-80 rounded-lg" />
            <Skeleton class="h-80 rounded-lg" />
          </div>
        </Match>
        <Match
          when={
            (providersQuery.isError && !providersLoaded()) ||
            (keysQuery.isError && !keysLoaded())
          }
        >
          <SettingsEmpty
            class="flex-1"
            title={<T>Couldn't load API keys</T>}
            description={<T>Check your connection and try again.</T>}
            action={
              <Button
                variant="outline"
                onClick={() => {
                  if (providersQuery.isError) void providersQuery.refetch()
                  if (keysQuery.isError) void keysQuery.refetch()
                }}
              >
                <T>Try again</T>
              </Button>
            }
          />
        </Match>
        <Match when={true}>
          <div class="usage-provider-layout grid min-h-0 min-w-0 flex-1 gap-4 p-4 md:p-6">
            <div
              class="usage-provider-list min-h-0 min-w-0 overflow-y-auto"
              role="region"
              aria-label={t(msg("Available providers"))}
              tabindex={0}
              data-scroll-reset-guard
            >
              <div class="flex flex-col gap-2">
                <For each={visibleProviders()}>
                  {(provider) => (
                    <ProviderRow
                      provider={provider}
                      status={statusesByProvider().get(provider.id)}
                      selected={selectedProviderID() === provider.id}
                      detailID={detailID}
                      onSelect={() => {
                        setSelectedProviderID(provider.id)
                        if (window.matchMedia("(max-width: 660px)").matches) {
                          detailHeading?.focus()
                        }
                      }}
                    />
                  )}
                </For>
              </div>
            </div>

            <Show when={selectedProvider()}>
              {(provider) => (
                <div
                  id={detailID}
                  role="region"
                  aria-label={provider().displayName}
                  class="usage-provider-detail min-h-0 min-w-0 overflow-y-auto rounded-lg border bg-card/70"
                  data-scroll-reset-guard
                >
                  <div class="usage-provider-heading flex min-w-0 items-start justify-between gap-3 border-b p-4">
                    <div class="min-w-0">
                      <div class="flex min-w-0 flex-wrap items-center gap-2">
                        <ProviderMark providerID={provider().id} />
                        <h3
                          ref={(element) => {
                            detailHeading = element
                          }}
                          tabindex={-1}
                          class="truncate text-base font-semibold focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          {provider().displayName}
                        </h3>
                        <span
                          class={cn(
                            "rounded-full border px-2 py-0.5 text-[11px] font-medium",
                            selectedStatus()?.enabled
                              ? "border-[var(--app-positive,var(--status-positive))]/30 bg-card text-[var(--app-positive,var(--status-positive))]"
                              : "border-border bg-muted text-muted-foreground"
                          )}
                        >
                          {t(keyStatusLabel(selectedStatus()))}
                        </span>
                      </div>
                      <div class="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span>{t(CATEGORY_LABELS[provider().category])}</span>
                        <Show when={selectedStatus()?.keyHint}>
                          {(hint) => (
                            <span>
                              <Show
                                when={provider().id === "chatgpt"}
                                fallback={
                                  <T>
                                    Stored: <Var>{hint()}</Var>
                                  </T>
                                }
                              >
                                <T>
                                  Account: <Var>{hint()}</Var>
                                </T>
                              </Show>
                            </span>
                          )}
                        </Show>
                      </div>
                      <Show when={provider().id === "chatgpt"}>
                        <p class="mt-2 max-w-xl text-sm text-muted-foreground">
                          <T>
                            Connected ChatGPT accounts add subscription models
                            to Settings → Models.
                          </T>
                        </p>
                      </Show>
                      <Show when={providerHelpText(provider())}>
                        {(helpText) => (
                          <p class="mt-2 max-w-xl text-sm text-muted-foreground">
                            {t(helpText())}
                          </p>
                        )}
                      </Show>
                    </div>
                    <a
                      href={provider().docsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                      aria-label={t(msg("{{name}} key settings"), {
                        name: provider().displayName,
                      })}
                    >
                      <ExternalLink class="h-4 w-4" />
                    </a>
                  </div>

                  <div class="space-y-4 p-4">
                    <Show
                      when={provider().id === "chatgpt"}
                      fallback={
                        <>
                          <div
                            role="group"
                            aria-labelledby="provider-api-key-label"
                            class="rounded-md border bg-background/60 p-3"
                          >
                            <label
                              id="provider-api-key-label"
                              for="provider-api-key-input"
                              class="mb-2 block text-xs font-medium uppercase tracking-wide text-muted-foreground"
                            >
                              <T>API Key</T>
                            </label>
                            <div class="flex flex-col gap-2 sm:flex-row sm:items-start">
                              <Input
                                id="provider-api-key-input"
                                type="text"
                                autocomplete="off"
                                autocapitalize="off"
                                autocorrect="off"
                                spellcheck={false}
                                data-1p-ignore="true"
                                data-lpignore="true"
                                aria-invalid={
                                  keyDraftValidationError() ? "true" : "false"
                                }
                                aria-describedby={
                                  keyDraftValidationError()
                                    ? "api-key-validation-error"
                                    : needsReplacementKey() ||
                                        connectionResetError()
                                      ? "api-key-connection-help"
                                      : undefined
                                }
                                class={cn(
                                  "flex-1",
                                  keyDraft()
                                    ? "[-webkit-text-security:disc]"
                                    : "",
                                  keyDraftValidationError()
                                    ? "border-destructive focus-visible:ring-destructive/30"
                                    : ""
                                )}
                                value={keyDraft()}
                                placeholder={
                                  selectedStatus()?.configured
                                    ? t(msg("Paste a replacement key"))
                                    : t(msg("Paste API key"))
                                }
                                onInput={(event) =>
                                  setKeyDraft(event.currentTarget.value)
                                }
                              />
                              <Button
                                type="button"
                                class="w-full sm:w-auto"
                                onClick={saveSelectedProvider}
                                disabled={
                                  isBusy() ||
                                  !!keyDraftValidationError() ||
                                  needsReplacementKey() ||
                                  !!connectionResetError() ||
                                  !!connectionURLError()
                                }
                              >
                                <Show
                                  when={!isBusy()}
                                  fallback={
                                    <span
                                      aria-hidden="true"
                                      class="inline-flex"
                                    >
                                      <Loader2 class="h-4 w-4 animate-spin" />
                                    </span>
                                  }
                                >
                                  <span aria-hidden="true" class="inline-flex">
                                    <ShieldCheck class="h-4 w-4" />
                                  </span>
                                </Show>
                                <T>Save</T>
                              </Button>
                            </div>
                            <Show when={keyDraftValidationError()}>
                              {(errorMessage) => (
                                <p
                                  id="api-key-validation-error"
                                  class="mt-2 text-xs text-destructive"
                                >
                                  {errorMessage()}
                                </p>
                              )}
                            </Show>
                            <Show
                              when={
                                needsReplacementKey() || connectionResetError()
                              }
                            >
                              <p
                                id="api-key-connection-help"
                                role="status"
                                class="mt-2 text-xs text-muted-foreground"
                              >
                                {connectionResetError() ||
                                  t(
                                    msg(
                                      "Paste a replacement key to save connection changes."
                                    )
                                  )}
                              </p>
                            </Show>
                          </div>

                          <Show
                            when={
                              provider().params.length > 0 ||
                              provider().acceptsBaseUrl
                            }
                          >
                            <div
                              class="space-y-3 rounded-md border bg-background/60 p-3"
                              data-testid="provider-connection-params"
                            >
                              <label class="block text-xs font-medium uppercase tracking-wide text-muted-foreground">
                                <T>Connection</T>
                              </label>
                              <For each={provider().params}>
                                {(param) => (
                                  <div class="space-y-1">
                                    <label
                                      class="text-sm"
                                      for={`provider-param-${param.name}`}
                                    >
                                      {param.label || param.name}
                                      <Show when={!param.required}>
                                        <span class="ml-1 text-xs text-muted-foreground">
                                          <T>(optional)</T>
                                        </span>
                                      </Show>
                                    </label>
                                    <Input
                                      id={`provider-param-${param.name}`}
                                      aria-invalid={
                                        parameterURLErrors()[param.name]
                                          ? "true"
                                          : "false"
                                      }
                                      aria-describedby={
                                        parameterURLErrors()[param.name]
                                          ? `provider-param-${param.name}-error`
                                          : undefined
                                      }
                                      type="text"
                                      autocomplete="off"
                                      spellcheck={false}
                                      value={paramsDraft()[param.name] ?? ""}
                                      placeholder={param.placeholder}
                                      onInput={(event) => (
                                        setConnectionDraftDirty(true),
                                        setParamsDraft((d) => ({
                                          ...d,
                                          [param.name]:
                                            event.currentTarget.value,
                                        }))
                                      )}
                                    />
                                    <Show
                                      when={parameterURLErrors()[param.name]}
                                    >
                                      {(error) => (
                                        <p
                                          id={`provider-param-${param.name}-error`}
                                          role="alert"
                                          class="text-xs text-destructive"
                                        >
                                          {t(error())}
                                        </p>
                                      )}
                                    </Show>
                                  </div>
                                )}
                              </For>
                              <Show when={provider().acceptsBaseUrl}>
                                <div class="space-y-1">
                                  <label
                                    class="text-sm"
                                    for="provider-base-url"
                                  >
                                    <T>Base URL</T>
                                  </label>
                                  <Input
                                    id="provider-base-url"
                                    aria-invalid={
                                      overrideURLError() ? "true" : "false"
                                    }
                                    aria-describedby={
                                      overrideURLError()
                                        ? "provider-base-url-error"
                                        : undefined
                                    }
                                    type="url"
                                    autocomplete="off"
                                    spellcheck={false}
                                    value={baseUrlDraft()}
                                    placeholder="https://gateway.example.com/v1"
                                    onInput={(event) => (
                                      setConnectionDraftDirty(true),
                                      setBaseUrlDraft(event.currentTarget.value)
                                    )}
                                  />
                                  <Show when={overrideURLError()}>
                                    {(error) => (
                                      <p
                                        id="provider-base-url-error"
                                        role="alert"
                                        class="text-xs text-destructive"
                                      >
                                        {t(error())}
                                      </p>
                                    )}
                                  </Show>
                                  <p class="text-xs text-muted-foreground">
                                    <T>
                                      Any public host that speaks the OpenAI
                                      chat-completions API, including another
                                      Ditto endpoint.
                                    </T>
                                  </p>
                                </div>
                              </Show>
                            </div>
                          </Show>

                          <div class="flex flex-col gap-3 rounded-md border bg-background/60 p-3 sm:flex-row sm:items-center sm:justify-between">
                            <label class="flex items-center gap-3 text-sm font-medium">
                              <input
                                type="checkbox"
                                checked={enabledDraft()}
                                onChange={(event) =>
                                  setEnabledDraft(event.currentTarget.checked)
                                }
                                class="h-4 w-4 rounded border-border accent-primary"
                              />
                              <T>Enabled</T>
                            </label>
                            <Show when={selectedStatus()?.configured}>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                class="text-destructive hover:text-destructive"
                                onClick={removeSelectedProvider}
                                disabled={isBusy()}
                              >
                                <Trash2 class="h-4 w-4" />
                                <T>Remove</T>
                              </Button>
                            </Show>
                          </div>

                          <KeyShareControl
                            provider={provider().id}
                            configured={!!selectedStatus()?.configured}
                          />
                        </>
                      }
                    >
                      <ChatGPTConnectionPanel
                        session={retainedChatGPT()}
                        pendingLogin={pendingChatGPTLogin()}
                        busy={chatGPTBusy()}
                        pollingStopped={chatGPTPollStopped()}
                        onStart={startChatGPTLogin}
                        onLogout={logoutChatGPT}
                        onCheck={pollChatGPTStatus}
                        onCopy={copyChatGPTCode}
                      />
                    </Show>
                  </div>
                </div>
              )}
            </Show>
          </div>
        </Match>
      </Switch>
    </SettingsGroup>
  )
}

export default APIKeysTabContent
