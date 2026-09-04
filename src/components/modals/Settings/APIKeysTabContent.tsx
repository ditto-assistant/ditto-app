import {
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
  Show,
  Switch,
} from "solid-js"
import { toast } from "sonner-solid"
import type { KeyStorageProvider, KeyStorageStatus } from "@/api/keyStorage"
import { startOpenRouterOAuth } from "@/api/openRouterAuth"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { msg, T, useT, Var } from "@/i18n"
import {
  useDeleteUserKeys,
  useKeyStorageProviders,
  useUpdateUserKeys,
  useUpsertUserKeys,
  useUserKeyStorage,
} from "@/hooks/useKeyStorage"
import { validateProviderAPIKeyDraft } from "@/lib/provider-key-validation"
import { cn } from "@/lib/utils"
import { getModelIcon, VENDOR_COLORS } from "@/lib/vendor-utils"

const CATEGORY_LABELS: Record<KeyStorageProvider["category"], string> = {
  llm: msg("Models"),
  search: msg("Search"),
  "link-reader": msg("Link Readers"),
  storage: msg("Storage"),
}

type APIKeyCategory = Exclude<KeyStorageProvider["category"], "storage">

const CATEGORY_ORDER: APIKeyCategory[] = ["llm", "search", "link-reader"]

function keyStatusLabel(status?: KeyStorageStatus) {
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
  onSelect: () => void
}> = (props) => {
  const t = useT()
  return (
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
            {props.status?.keyHint ||
              t(CATEGORY_LABELS[props.provider.category])}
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
        {t(keyStatusLabel(props.status))}
      </span>
    </button>
  )
}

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

const APIKeysTabContent: Component<{ embedded?: boolean }> = (props) => {
  const t = useT()
  const providersQuery = useKeyStorageProviders()
  const keysQuery = useUserKeyStorage()
  const upsertMutation = useUpsertUserKeys()
  const updateMutation = useUpdateUserKeys()
  const deleteMutation = useDeleteUserKeys()
  const { showConfirmationDialog } = useConfirmationDialog()
  const [activeCategory, setActiveCategory] =
    createSignal<APIKeyCategory>("llm")
  const [selectedProviderID, setSelectedProviderID] = createSignal("")
  const [keyDraft, setKeyDraft] = createSignal("")
  const [enabledDraft, setEnabledDraft] = createSignal(true)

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
    return statuses
  })
  const visibleProviders = createMemo(() =>
    providers().filter((provider) => provider.category === activeCategory())
  )
  const selectedProvider = createMemo(() =>
    providers().find((provider) => provider.id === selectedProviderID())
  )
  const selectedStatus = createMemo(() =>
    statusesByProvider().get(selectedProviderID())
  )
  const isBusy = () =>
    upsertMutation.isPending ||
    updateMutation.isPending ||
    deleteMutation.isPending
  const keyDraftValidationError = createMemo(() => {
    const provider = selectedProvider()
    if (!provider || !keyDraft().trim()) return null
    return validateProviderAPIKeyDraft(provider.id, keyDraft())
  })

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
    const first = providers().find((provider) => provider.category === category)
    if (first) setSelectedProviderID(first.id)
  }

  const saveSelectedProvider = async () => {
    const provider = selectedProvider()
    if (!provider) return
    const key = keyDraft().trim()
    try {
      if (key) {
        const validationError = validateProviderAPIKeyDraft(provider.id, key)
        if (validationError) {
          toast.error(validationError)
          return
        }
        await upsertMutation.mutateAsync([
          {
            provider: provider.id,
            key,
            enabled: enabledDraft(),
          },
        ])
        setKeyDraft("")
        toast.success(
          t(msg("{{name}} key saved"), { name: provider.displayName })
        )
        return
      }
      if (selectedStatus()?.configured) {
        await updateMutation.mutateAsync([
          {
            provider: provider.id,
            enabled: enabledDraft(),
          },
        ])
        toast.success(
          t(msg("{{name}} updated"), { name: provider.displayName })
        )
        return
      }
      toast.error(t(msg("Paste an API key first")))
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t(msg("Failed to save key"))
      )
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
          await deleteMutation.mutateAsync([provider.id])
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

  const connectOpenRouter = async () => {
    try {
      await startOpenRouterOAuth(
        "connect",
        `${window.location.pathname}${window.location.search}`
      )
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Could not start OpenRouter sign-in"
      )
    }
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
              <T>API Keys</T>
            </h2>
            <p class="mt-1 max-w-2xl text-sm text-muted-foreground">
              {activeCategory() === "search" ? (
                <T>
                  Desearch powers Ditto-managed Web, X, and TikTok search with a
                  free daily allowance. Add search keys for more quota or
                  alternate providers.
                </T>
              ) : (
                <T>
                  Every provider is available out of the box through Ditto
                  billing. Add an encrypted key to route matching supported
                  operations through your provider account. Your provider's
                  rates, quotas, and charges apply; Ditto adds no markup or
                  token charge.
                </T>
              )}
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
                  {t(CATEGORY_LABELS[category])}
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
            <T>Couldn't load API keys. Check your connection and try again.</T>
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
                          {t(keyStatusLabel(selectedStatus()))}
                        </span>
                      </div>
                      <div class="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span>{t(CATEGORY_LABELS[provider().category])}</span>
                        <Show when={selectedStatus()?.keyHint}>
                          {(hint) => (
                            <span>
                              <T>
                                Stored: <Var>{hint()}</Var>
                              </T>
                            </span>
                          )}
                        </Show>
                      </div>
                      <Show when={providerHelpText(provider())}>
                        {(helpText) => (
                          <p class="mt-2 max-w-xl text-sm text-muted-foreground">
                            {t(helpText())}
                          </p>
                        )}
                      </Show>
                      <Show when={provider().category === "llm"}>
                        <p class="mt-2 max-w-xl text-sm text-muted-foreground">
                          <T>
                            This provider's models are already available and
                            billed in Ditto tokens. Enable your own key to route
                            matching supported operations through your account.
                            Your provider's rates, quotas, and charges apply;
                            Ditto adds no markup or token charge.
                          </T>
                        </p>
                      </Show>
                    </div>
                    <a
                      href={provider().docsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                      aria-label={t(msg("{{name}} key settings"), {
                        name: provider().displayName,
                      })}
                    >
                      <ExternalLink class="h-4 w-4" />
                    </a>
                  </div>

                  <div class="space-y-4 p-4">
                    <div class="rounded-md border bg-background/60 p-3">
                      <label class="mb-2 block text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        <T>API Key</T>
                      </label>
                      <Show when={provider().id === "openrouter"}>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          class="mb-3 w-full justify-center"
                          onClick={connectOpenRouter}
                          disabled={isBusy()}
                        >
                          <LogIn class="h-4 w-4" />
                          Sign in with OpenRouter
                        </Button>
                      </Show>
                      <Input
                        type="text"
                        autocomplete="off"
                        autocapitalize="off"
                        autocorrect="off"
                        spellcheck={false}
                        data-1p-ignore="true"
                        data-lpignore="true"
                        aria-invalid={!!keyDraftValidationError()}
                        aria-describedby={
                          keyDraftValidationError()
                            ? "api-key-validation-error"
                            : undefined
                        }
                        class={cn(
                          keyDraft() ? "[-webkit-text-security:disc]" : "",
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
                        <T>Enabled</T>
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
                            <T>Remove</T>
                          </Button>
                        </Show>
                        <Button
                          type="button"
                          size="sm"
                          onClick={saveSelectedProvider}
                          disabled={isBusy() || !!keyDraftValidationError()}
                        >
                          <Show
                            when={!isBusy()}
                            fallback={<Loader2 class="h-4 w-4 animate-spin" />}
                          >
                            <ShieldCheck class="h-4 w-4" />
                          </Show>
                          <T>Save</T>
                        </Button>
                      </div>
                    </div>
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
