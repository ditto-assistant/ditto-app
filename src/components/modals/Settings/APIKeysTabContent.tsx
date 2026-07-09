import {
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  LogIn,
  ShieldCheck,
  Trash2,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import type { ChatGPTDeviceLogin, ChatGPTSession } from "@/api/chatgpt"
import { toast } from "sonner-solid"
import type { KeyStorageProvider, KeyStorageStatus } from "@/api/keyStorage"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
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
import { cn } from "@/lib/utils"
import { getModelIcon, VENDOR_COLORS } from "@/lib/vendor-utils"

const CATEGORY_LABELS: Record<KeyStorageProvider["category"], string> = {
  llm: "Models",
  search: "Search",
  "link-reader": "Link Readers",
  storage: "Storage",
}

type APIKeyCategory = Exclude<KeyStorageProvider["category"], "storage">

const CATEGORY_ORDER: APIKeyCategory[] = ["llm", "search", "link-reader"]

function keyStatusLabel(status?: KeyStorageStatus) {
  if (status?.provider === "chatgpt" && status.configured) {
    return "Connected"
  }
  if (status?.provider === "chatgpt" && status.keyType === "pending") {
    return "Pending"
  }
  if (status?.provider === "chatgpt" && status.keyType === "expired") {
    return "Expired"
  }
  if (!status?.configured) return "Not connected"
  return status.enabled ? "Enabled" : "Disabled"
}

function providerHelpText(provider: KeyStorageProvider) {
  if (provider.category !== "search") return null
  if (provider.id === "desearch") {
    return "Ditto includes a generous free daily Desearch allowance for Web, X, and TikTok search. Add your own Desearch key to keep searching after the daily allowance."
  }
  return "This search provider is only used when you bring your own key. Desearch remains the default Ditto-managed search provider."
}

const ProviderRow: Component<{
  provider: KeyStorageProvider
  status?: KeyStorageStatus
  selected: boolean
  onSelect: () => void
}> = (props) => (
  <button
    type="button"
    onClick={props.onSelect}
    class={cn(
      "flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left transition-colors",
      props.selected
        ? "border-primary/60 bg-accent text-foreground"
        : "border-border bg-card/70 hover:bg-muted/60"
    )}
  >
    <div class="flex min-w-0 items-center gap-3">
      <ProviderMark providerID={props.provider.id} />
      <div class="min-w-0">
        <div class="truncate text-sm font-medium">
          {props.provider.displayName}
        </div>
        <div class="mt-0.5 truncate text-xs text-muted-foreground">
          {props.status?.keyHint || CATEGORY_LABELS[props.provider.category]}
        </div>
      </div>
    </div>
    <span
      class={cn(
        "shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium",
        props.status?.enabled
          ? "border-[var(--status-positive)]/30 bg-[var(--status-positive)]/10 text-[var(--status-positive)]"
          : "border-border bg-muted text-muted-foreground"
      )}
    >
      {keyStatusLabel(props.status)}
    </span>
  </button>
)

const ProviderMark: Component<{ providerID: string }> = (props) => (
  <span
    class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-primary-foreground"
    style={{
      "background-color":
        VENDOR_COLORS[props.providerID] || "var(--muted-foreground)",
    }}
  >
    {getModelIcon(props.providerID, props.providerID, "h-4 w-4") ?? (
      <KeyRound class="h-4 w-4" />
    )}
  </span>
)

const CHATGPT_PROVIDER: KeyStorageProvider = {
  id: "chatgpt",
  displayName: "ChatGPT",
  category: "llm",
  keyType: "oauth",
  docsUrl: "https://chatgpt.com/",
}

function chatGPTKeyStatus(
  session: ChatGPTSession | undefined,
  pendingLogin: ChatGPTDeviceLogin | null
): KeyStorageStatus {
  const status =
    session?.status ?? (pendingLogin ? "pending" : "unauthenticated")
  return {
    provider: "chatgpt",
    configured: status === "authenticated",
    enabled: status === "authenticated",
    keyHint:
      session?.user?.email ||
      session?.user?.plan ||
      (status === "pending" ? "Waiting for approval" : "ChatGPT subscription"),
    keyType: status,
  }
}

const ChatGPTConnectionPanel: Component<{
  session?: ChatGPTSession
  pendingLogin: ChatGPTDeviceLogin | null
  busy: boolean
  onStart: () => void
  onLogout: () => void
  onCheck: () => void
  onCopy: () => void
}> = (props) => {
  const login = () => props.pendingLogin ?? props.session?.device ?? null
  const verificationURL = () =>
    login()?.verificationUriComplete || login()?.verificationUrl || ""
  const isAuthenticated = () => props.session?.status === "authenticated"

  return (
    <div class="space-y-4">
      <Show
        when={isAuthenticated()}
        fallback={
          <div class="space-y-4">
            <div class="rounded-md border bg-background/60 p-3">
              <p class="text-sm text-muted-foreground">
                Connect your own ChatGPT account with OpenAI's device login.
                Ditto stores the resulting tokens server-side and can send
                prompts to models available on your ChatGPT plan.
              </p>
            </div>
            <div class="flex flex-col gap-3 rounded-md border bg-background/60 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div class="text-sm font-medium">ChatGPT subscription</div>
                <div class="mt-0.5 text-xs text-muted-foreground">
                  Requires OpenAI consent in a new browser tab.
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
                  fallback={<Loader2 class="h-4 w-4 animate-spin" />}
                >
                  <LogIn class="h-4 w-4" />
                </Show>
                Connect
              </Button>
            </div>
            <Show when={login()}>
              {(device) => (
                <div class="rounded-md border bg-background/60 p-3">
                  <div class="mb-2 flex items-center justify-between gap-3">
                    <div>
                      <div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        Device code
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
                      <Copy class="h-4 w-4" />
                      Copy
                    </Button>
                  </div>
                  <div class="flex flex-wrap gap-2">
                    <a
                      href={verificationURL()}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm font-medium hover:bg-muted"
                    >
                      <ExternalLink class="h-4 w-4" />
                      Open OpenAI
                    </a>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={props.onCheck}
                      disabled={props.busy}
                    >
                      <Show
                        when={!props.busy}
                        fallback={<Loader2 class="h-4 w-4 animate-spin" />}
                      >
                        <ShieldCheck class="h-4 w-4" />
                      </Show>
                      Check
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
            <div class="flex items-center gap-2 text-sm font-medium text-[var(--status-positive)]">
              <ShieldCheck class="h-4 w-4" />
              Connected
            </div>
            <div class="mt-2 text-sm text-muted-foreground">
              {props.session?.user?.email ||
                props.session?.user?.name ||
                "ChatGPT account connected"}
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
              <Trash2 class="h-4 w-4" />
              Disconnect
            </Button>
          </div>
        </div>
      </Show>
    </div>
  )
}

const APIKeysTabContent: Component<{ embedded?: boolean }> = (props) => {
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

  const providers = () =>
    providersQuery.isLoading || providersQuery.isPending
      ? []
      : (providersQuery.data?.providers ?? [])
  const statusesByProvider = createMemo(() => {
    const statuses = new Map<string, KeyStorageStatus>()
    const keys =
      keysQuery.isLoading || keysQuery.isPending
        ? []
        : (keysQuery.data?.keys ?? [])
    for (const status of keys) {
      statuses.set(status.provider, status)
    }
    statuses.set(
      "chatgpt",
      chatGPTKeyStatus(chatGPTSessionQuery.data, pendingChatGPTLogin())
    )
    return statuses
  })
  const visibleProviders = createMemo(() => {
    const visible = providers().filter(
      (provider) => provider.category === activeCategory()
    )
    return activeCategory() === "llm" ? [CHATGPT_PROVIDER, ...visible] : visible
  })
  const selectedProvider = createMemo(() =>
    visibleProviders().find((provider) => provider.id === selectedProviderID())
  )
  const selectedStatus = createMemo(() =>
    statusesByProvider().get(selectedProviderID())
  )
  const isBusy = () =>
    upsertMutation.isPending ||
    updateMutation.isPending ||
    deleteMutation.isPending ||
    startChatGPTLoginMutation.isPending ||
    pollChatGPTStatusMutation.isPending ||
    logoutChatGPTMutation.isPending

  createEffect(() => {
    const first = visibleProviders()[0]
    if (!selectedProviderID() && first) {
      setSelectedProviderID(first.id)
    }
  })

  createEffect(
    on(selectedProviderID, () => {
      setKeyDraft("")
    })
  )

  // Keep the Enabled checkbox in sync with the stored state. Tracks the
  // resolved status (not just the provider id) so it updates when the key
  // query finishes loading after a provider has already been auto-selected.
  createEffect(
    on(
      () => selectedStatus()?.enabled,
      (enabled) => setEnabledDraft(enabled ?? true)
    )
  )

  const selectCategory = (category: APIKeyCategory) => {
    setActiveCategory(category)
    const first = visibleProviders()[0]
    if (first) setSelectedProviderID(first.id)
  }

  createEffect(() => {
    const login = pendingChatGPTLogin()
    if (!login) return
    const interval = window.setInterval(
      async () => {
        if (pollChatGPTStatusMutation.isPending) return
        try {
          const session = await pollChatGPTStatusMutation.mutateAsync()
          if (session.status === "authenticated") {
            setPendingChatGPTLogin(null)
            toast.success("ChatGPT connected")
          } else if (session.status === "expired") {
            setPendingChatGPTLogin(null)
            toast.error("ChatGPT device code expired")
          }
        } catch (error) {
          toast.error(
            error instanceof Error ? error.message : "Failed to check ChatGPT"
          )
        }
      },
      Math.max(login.interval, 2) * 1000
    )
    onCleanup(() => window.clearInterval(interval))
  })

  const startChatGPTLogin = async () => {
    try {
      const login = await startChatGPTLoginMutation.mutateAsync()
      setPendingChatGPTLogin(login)
      window.open(
        login.verificationUriComplete || login.verificationUrl,
        "_blank",
        "noopener,noreferrer"
      )
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to start ChatGPT login"
      )
    }
  }

  const pollChatGPTStatus = async () => {
    try {
      const session = await pollChatGPTStatusMutation.mutateAsync()
      if (session.status === "authenticated") {
        setPendingChatGPTLogin(null)
        toast.success("ChatGPT connected")
      } else if (session.status === "expired") {
        setPendingChatGPTLogin(null)
        toast.error("ChatGPT device code expired")
      } else {
        toast.info("Still waiting for OpenAI approval")
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to check ChatGPT"
      )
    }
  }

  const logoutChatGPT = () => {
    showConfirmationDialog({
      title: "Disconnect ChatGPT?",
      content: "This removes the stored ChatGPT session from your account.",
      confirmLabel: "Disconnect",
      cancelLabel: "Cancel",
      variant: "destructive",
      onConfirm: async () => {
        try {
          await logoutChatGPTMutation.mutateAsync()
          setPendingChatGPTLogin(null)
          toast.success("ChatGPT disconnected")
        } catch (error) {
          toast.error(
            error instanceof Error
              ? error.message
              : "Failed to disconnect ChatGPT"
          )
        }
      },
    })
  }

  const copyChatGPTCode = async () => {
    const code =
      pendingChatGPTLogin()?.userCode ||
      chatGPTSessionQuery.data?.device?.userCode
    if (!code) return
    try {
      await navigator.clipboard.writeText(code)
      toast.success("Code copied")
    } catch {
      toast.error("Couldn't copy code")
    }
  }

  const saveSelectedProvider = async () => {
    const provider = selectedProvider()
    if (!provider) return
    const key = keyDraft().trim()
    try {
      if (key) {
        await upsertMutation.mutateAsync([
          {
            provider: provider.id,
            key,
            enabled: enabledDraft(),
          },
        ])
        setKeyDraft("")
        toast.success(`${provider.displayName} key saved`)
        return
      }
      if (selectedStatus()?.configured) {
        await updateMutation.mutateAsync([
          {
            provider: provider.id,
            enabled: enabledDraft(),
          },
        ])
        toast.success(`${provider.displayName} updated`)
        return
      }
      toast.error("Paste an API key first")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to save key")
    }
  }

  const removeSelectedProvider = () => {
    const provider = selectedProvider()
    if (!provider) return
    showConfirmationDialog({
      title: `Remove ${provider.displayName}?`,
      content: "This removes the stored encrypted key from your account.",
      confirmLabel: "Remove",
      cancelLabel: "Cancel",
      variant: "destructive",
      onConfirm: async () => {
        try {
          await deleteMutation.mutateAsync([provider.id])
          setKeyDraft("")
          toast.success(`${provider.displayName} key removed`)
        } catch (error) {
          toast.error(
            error instanceof Error ? error.message : "Failed to remove key"
          )
        }
      },
    })
  }

  return (
    <div
      class={
        props.embedded
          ? "flex min-h-[560px] flex-col overflow-hidden rounded-lg border bg-card/80 shadow-sm"
          : "flex h-full min-h-0 flex-col bg-background"
      }
    >
      <div class="border-b px-4 py-4 md:px-6">
        <div class="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 class="flex items-center gap-2 text-lg font-semibold tracking-tight">
              <KeyRound class="h-5 w-5 text-primary" />
              API Keys
            </h2>
            <p class="mt-1 max-w-2xl text-sm text-muted-foreground">
              {activeCategory() === "search"
                ? "Desearch powers Ditto-managed Web, X, and TikTok search with a free daily allowance. Add search keys for more quota or alternate providers."
                : "Store encrypted provider keys for BYOK model routing. Enabled model keys add their catalog to Settings → Models."}
            </p>
          </div>
          <div class="flex rounded-md border bg-muted/30 p-1">
            <For each={CATEGORY_ORDER}>
              {(category) => (
                <button
                  type="button"
                  onClick={() => selectCategory(category)}
                  class={cn(
                    "rounded px-3 py-1.5 text-sm font-medium transition-colors",
                    activeCategory() === category
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {CATEGORY_LABELS[category]}
                </button>
              )}
            </For>
          </div>
        </div>
      </div>

      <Switch>
        <Match
          when={
            providersQuery.isLoading ||
            providersQuery.isPending ||
            keysQuery.isLoading ||
            keysQuery.isPending
          }
        >
          <div class="grid gap-4 p-4 md:grid-cols-[300px_1fr] md:p-6">
            <Skeleton class="h-80 rounded-lg" />
            <Skeleton class="h-80 rounded-lg" />
          </div>
        </Match>
        <Match when={providersQuery.isError || keysQuery.isError}>
          <div class="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
            Couldn't load API keys. Check your connection and try again.
          </div>
        </Match>
        <Match when={true}>
          <div class="grid min-h-0 flex-1 gap-4 overflow-hidden p-4 md:grid-cols-[300px_1fr] md:p-6">
            <div class="min-h-0 overflow-y-auto" data-scroll-reset-guard>
              <div class="flex flex-col gap-2">
                <For each={visibleProviders()}>
                  {(provider) => (
                    <ProviderRow
                      provider={provider}
                      status={statusesByProvider().get(provider.id)}
                      selected={selectedProviderID() === provider.id}
                      onSelect={() => setSelectedProviderID(provider.id)}
                    />
                  )}
                </For>
              </div>
            </div>

            <Show when={selectedProvider()}>
              {(provider) => (
                <div
                  class="min-h-0 overflow-y-auto rounded-lg border bg-card/70"
                  data-scroll-reset-guard
                >
                  <div class="flex items-start justify-between gap-4 border-b p-4">
                    <div class="min-w-0">
                      <div class="flex items-center gap-2">
                        <ProviderMark providerID={provider().id} />
                        <h3 class="truncate text-base font-semibold">
                          {provider().displayName}
                        </h3>
                        <span
                          class={cn(
                            "rounded-full border px-2 py-0.5 text-[11px] font-medium",
                            selectedStatus()?.enabled
                              ? "border-[var(--status-positive)]/30 bg-[var(--status-positive)]/10 text-[var(--status-positive)]"
                              : "border-border bg-muted text-muted-foreground"
                          )}
                        >
                          {keyStatusLabel(selectedStatus())}
                        </span>
                      </div>
                      <div class="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span>{CATEGORY_LABELS[provider().category]}</span>
                        <Show when={selectedStatus()?.keyHint}>
                          {(hint) => (
                            <span>
                              {provider().id === "chatgpt"
                                ? "Account"
                                : "Stored"}
                              : {hint()}
                            </span>
                          )}
                        </Show>
                      </div>
                      <Show when={providerHelpText(provider())}>
                        {(helpText) => (
                          <p class="mt-2 max-w-xl text-sm text-muted-foreground">
                            {helpText()}
                          </p>
                        )}
                      </Show>
                      <Show
                        when={
                          provider().category === "llm" &&
                          provider().id !== "chatgpt"
                        }
                      >
                        <p class="mt-2 max-w-xl text-sm text-muted-foreground">
                          Enabled keys make this provider's native model list
                          visible in Settings → Models. OpenRouter is always
                          shown first.
                        </p>
                      </Show>
                      <Show when={provider().id === "chatgpt"}>
                        <p class="mt-2 max-w-xl text-sm text-muted-foreground">
                          Connected ChatGPT accounts add subscription models to
                          Settings → Models.
                        </p>
                      </Show>
                    </div>
                    <a
                      href={provider().docsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                      aria-label={`${provider().displayName} key settings`}
                    >
                      <ExternalLink class="h-4 w-4" />
                    </a>
                  </div>

                  <div class="space-y-4 p-4">
                    <Show
                      when={provider().id === "chatgpt"}
                      fallback={
                        <>
                          <div class="rounded-md border bg-background/60 p-3">
                            <label class="mb-2 block text-xs font-medium uppercase tracking-wide text-muted-foreground">
                              API Key
                            </label>
                            <Input
                              type="text"
                              autocomplete="off"
                              autocapitalize="off"
                              autocorrect="off"
                              spellcheck={false}
                              data-1p-ignore="true"
                              data-lpignore="true"
                              class={
                                keyDraft() ? "[-webkit-text-security:disc]" : ""
                              }
                              value={keyDraft()}
                              placeholder={
                                selectedStatus()?.configured
                                  ? "Paste a replacement key"
                                  : "Paste API key"
                              }
                              onInput={(event) =>
                                setKeyDraft(event.currentTarget.value)
                              }
                            />
                          </div>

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
                              Enabled
                            </label>
                            <div class="flex gap-2">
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
                                  Remove
                                </Button>
                              </Show>
                              <Button
                                type="button"
                                size="sm"
                                onClick={saveSelectedProvider}
                                disabled={isBusy()}
                              >
                                <Show
                                  when={!isBusy()}
                                  fallback={
                                    <Loader2 class="h-4 w-4 animate-spin" />
                                  }
                                >
                                  <ShieldCheck class="h-4 w-4" />
                                </Show>
                                Save
                              </Button>
                            </div>
                          </div>
                        </>
                      }
                    >
                      <ChatGPTConnectionPanel
                        session={chatGPTSessionQuery.data}
                        pendingLogin={pendingChatGPTLogin()}
                        busy={isBusy()}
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
    </div>
  )
}

export default APIKeysTabContent
