import { queryData } from "@/lib/queryData"
import "./UsageSettings.css"
import {
  ExternalLink,
  KeyRound,
  Loader2,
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
  Show,
  Switch,
} from "solid-js"
import { createStore, reconcile } from "solid-js"
import { toast } from "@/lib/toast"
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
  useDeleteUserKeys,
  useKeyStorageProviders,
  useUpdateUserKeys,
  useUpsertUserKeys,
  useUserKeyStorage,
} from "@/hooks/useKeyStorage"
import { validateProviderBaseURLDraft } from "@/lib/provider-url-validation"
import { validateProviderAPIKeyDraft } from "@/lib/provider-key-validation"
import {
  normalizeProviderBaseURL,
  providerPresetsFor,
} from "@/lib/provider-presets"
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
  // Saved, but no search reads a person's own Parallel key.
  if (provider.id === "parallel") {
    return msg(
      "Ditto already uses Parallel for search. Chat doesn't use your own Parallel key at the moment."
    )
  }
  return msg(
    "Ditto already includes web search and uses several providers for it. With your own key, chat uses your account first and can still fall back to Ditto's providers."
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
  const upsertMutation = useUpsertUserKeys()
  const updateMutation = useUpdateUserKeys()
  const deleteMutation = useDeleteUserKeys()
  const { showConfirmationDialog } = useConfirmationDialog()
  const [activeCategory, setActiveCategory] =
    createSignal<APIKeyCategory>("llm")
  const [selectedProviderID, setSelectedProviderID] = createSignal("")
  const [keyDraft, setKeyDraft] = createSignal("")
  const [enabledDraft, setEnabledDraft] = createSignal(true)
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
  const statusesByProvider = createMemo(() => {
    const statuses = new Map<string, KeyStorageStatus>()
    const keys = retained.keys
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
  const selectedPresets = createMemo(() =>
    providerPresetsFor(selectedProviderID())
  )
  const providerAcceptsBaseUrl = (provider?: KeyStorageProvider) =>
    Boolean(
      provider &&
      (provider.acceptsBaseUrl || providerPresetsFor(provider.id).length > 0)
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

  createEffect(
    () => ({
      requested: props.focusProvider,
      providers: providers(),
      visible: visibleProviders(),
      selected: selectedProviderID(),
    }),
    ({ requested, providers: available, visible, selected }) => {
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
    providerAcceptsBaseUrl(selectedProvider())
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
    if (providerAcceptsBaseUrl(provider) && baseUrlDraft().trim()) {
      extras.baseUrlOverride = normalizeProviderBaseURL(baseUrlDraft())
    }
    return extras
  }
  const connectionChanged = createMemo(() => {
    const provider = selectedProvider()
    const status = connectionBaseline()
    if (!provider || !selectedStatus()?.configured) return false
    return (
      (providerAcceptsBaseUrl(provider) &&
        normalizeProviderBaseURL(baseUrlDraft()) !==
          normalizeProviderBaseURL(status.baseUrlOverride ?? "")) ||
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
    const first = providers().find((provider) => provider.category === category)
    if (first) setSelectedProviderID(first.id)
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
          <T>API keys</T>
        </span>
      }
      description={
        activeCategory() === "search" ? (
          <T>
            Ditto includes Web, X, and TikTok search with a free daily allowance
            and uses several search providers. Add search keys to use your own
            provider accounts.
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
                        <T>API key</T>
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
                              : needsReplacementKey() || connectionResetError()
                                ? "api-key-connection-help"
                                : undefined
                          }
                          class={cn(
                            "flex-1",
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
                              <span aria-hidden="true" class="inline-flex">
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
                        when={needsReplacementKey() || connectionResetError()}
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
                        providerAcceptsBaseUrl(provider())
                      }
                    >
                      <div
                        class="space-y-3 rounded-md border bg-background/60 p-3"
                        data-testid="provider-connection-params"
                      >
                        <label class="block text-xs font-medium uppercase tracking-wide text-muted-foreground">
                          <T>Connection</T>
                        </label>
                        <Show when={selectedPresets().length > 0}>
                          <div
                            class="space-y-3"
                            data-testid="provider-region-presets"
                          >
                            <For each={selectedPresets()}>
                              {(preset) => {
                                const isPresetApplied = () =>
                                  normalizeProviderBaseURL(baseUrlDraft()) ===
                                  normalizeProviderBaseURL(preset.baseUrl)
                                return (
                                  <div class="space-y-2.5 rounded-md border bg-muted/30 p-3">
                                    <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                                      <div class="min-w-0">
                                        <div class="text-xs font-semibold text-foreground">
                                          <T>
                                            <Var>{t(preset.label)}</Var> preset
                                            (optional)
                                          </T>
                                        </div>
                                        <div class="text-xs text-muted-foreground">
                                          {preset.region}
                                        </div>
                                      </div>
                                      <Button
                                        type="button"
                                        variant={
                                          isPresetApplied()
                                            ? "secondary"
                                            : "outline"
                                        }
                                        size="sm"
                                        class="w-full sm:w-auto"
                                        aria-pressed={
                                          isPresetApplied() ? "true" : "false"
                                        }
                                        onClick={() => {
                                          setConnectionDraftDirty(true)
                                          setBaseUrlDraft(preset.baseUrl)
                                        }}
                                      >
                                        <Show
                                          when={isPresetApplied()}
                                          fallback={
                                            <T>
                                              Use <Var>{t(preset.label)}</Var>{" "}
                                              preset
                                            </T>
                                          }
                                        >
                                          <T>
                                            <Var>{t(preset.label)}</Var> preset
                                            applied
                                          </T>
                                        </Show>
                                      </Button>
                                    </div>
                                    <p class="text-xs text-muted-foreground">
                                      {t(preset.keyNote)}
                                    </p>
                                    <div class="space-y-1.5">
                                      <div class="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                                        <T>Suggested Qwen models</T>
                                      </div>
                                      <ul class="space-y-1 text-xs">
                                        <For each={preset.suggestedModels}>
                                          {(model) => (
                                            <li class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                                              <code class="rounded bg-background px-1.5 py-0.5 font-mono text-[11px] text-foreground border">
                                                {model.id}
                                              </code>
                                              <span class="text-muted-foreground">
                                                {t(model.summary)}
                                              </span>
                                            </li>
                                          )}
                                        </For>
                                      </ul>
                                    </div>
                                    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-xs">
                                      <a
                                        href={preset.apiKeysUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        class="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                                      >
                                        <T>Get API key</T>
                                      </a>
                                      <a
                                        href={preset.docsUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        class="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                                      >
                                        <T>Docs</T>
                                      </a>
                                      <a
                                        href={preset.modelsUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        class="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                                      >
                                        <T>Model catalog</T>
                                      </a>
                                      <span class="text-muted-foreground">
                                        <T>Platform:</T>{" "}
                                        <a
                                          href={preset.internationalUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          class="underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                                        >
                                          <T>International</T>
                                        </a>
                                        {" · "}
                                        <a
                                          href={preset.chinaUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          class="underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                                        >
                                          <T>China</T>
                                        </a>
                                      </span>
                                    </div>
                                  </div>
                                )
                              }}
                            </For>
                          </div>
                        </Show>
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
                                    [param.name]: event.currentTarget.value,
                                  }))
                                )}
                              />
                              <Show when={parameterURLErrors()[param.name]}>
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
                        <Show when={providerAcceptsBaseUrl(provider())}>
                          <div class="space-y-1">
                            <label class="text-sm" for="provider-base-url">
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
                              placeholder={
                                selectedPresets()[0]?.baseUrl ||
                                "https://gateway.example.com/v1"
                              }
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
                              <Show
                                when={selectedPresets().length > 0}
                                fallback={
                                  <T>
                                    Any public host that speaks the OpenAI
                                    chat-completions API, including another
                                    Ditto endpoint.
                                  </T>
                                }
                              >
                                <T>
                                  Optional. Leave blank to use the default
                                  Singapore OpenAI-compatible endpoint when
                                  configuring a key, or enter another regional
                                  base URL. To stop using a saved custom URL,
                                  remove this key first.
                                </T>
                              </Show>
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
