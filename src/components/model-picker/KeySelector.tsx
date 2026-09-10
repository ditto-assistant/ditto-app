import { Check, KeyRound, Loader2, Plus } from "lucide-solid"
import {
  Component,
  createMemo,
  createSignal,
  For,
  onMount,
  Show,
} from "solid-js"
import { toast } from "sonner-solid"
import type { KeyStorageProvider, KeyStorageStatus } from "@/api/keyStorage"
import { KeyMode } from "@/api/modelPolicy"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { modalPortalMount } from "@/components/ui/dialog"
import { Switch } from "@/components/ui/switch"
import {
  useKeyStorageProviders,
  useUpsertUserKeys,
  useUserKeyStorage,
} from "@/hooks/useKeyStorage"
import { msg, useT } from "@/i18n"
import { validateProviderAPIKeyDraft } from "@/lib/provider-key-validation"
import { cn } from "@/lib/utils"

export interface KeySelectorValue {
  keyMode: KeyMode
  keyProviders: string[]
}

export interface KeySelectorProps {
  value: KeySelectorValue
  onChange: (next: KeySelectorValue) => void
  disabled?: boolean
  class?: string
}

interface ProviderKeyRow {
  provider: KeyStorageProvider
  status: KeyStorageStatus | undefined
}

/**
 * Key icon → popover listing the user's BYOK LLM providers with an "All keys"
 * master toggle and per-provider toggles (`keyMode: "custom"`). Rows without a
 * key show "+ Add key", which swaps in place for an autofocused paste box so a
 * provider connects in two keystrokes (the full form stays in Settings → API
 * keys).
 */
export const KeySelector: Component<KeySelectorProps> = (props) => {
  const t = useT()
  const providersQuery = useKeyStorageProviders()
  const keysQuery = useUserKeyStorage()
  const upsert = useUpsertUserKeys()
  const [open, setOpen] = createSignal(false)
  const [addingProvider, setAddingProvider] = createSignal<string | null>(null)

  const rows = createMemo<ProviderKeyRow[]>(() => {
    if (!providersQuery.isSuccess) return []
    const statuses = keysQuery.isSuccess ? (keysQuery.data?.keys ?? []) : []
    return (providersQuery.data?.providers ?? [])
      .filter((provider) => provider.category === "llm")
      .map((provider) => ({
        provider,
        status: statuses.find((status) => status.provider === provider.id),
      }))
      .sort((a, b) => {
        const aConfigured = a.status?.configured ? 0 : 1
        const bConfigured = b.status?.configured ? 0 : 1
        if (aConfigured !== bConfigured) return aConfigured - bConfigured
        return a.provider.displayName.localeCompare(b.provider.displayName)
      })
  })

  const configuredRows = () => rows().filter((row) => row.status?.configured)

  const allEnabled = () => props.value.keyMode === "all"
  const providerEnabled = (id: string) =>
    allEnabled() ? true : props.value.keyProviders.includes(id)

  const activeCount = () =>
    allEnabled()
      ? configuredRows().length
      : props.value.keyProviders.filter((id) =>
          configuredRows().some((row) => row.provider.id === id)
        ).length

  const setAll = (enabled: boolean) => {
    if (enabled) {
      props.onChange({ keyMode: "all", keyProviders: [] })
      return
    }
    props.onChange({
      keyMode: "custom",
      keyProviders: configuredRows().map((row) => row.provider.id),
    })
  }

  const toggleProvider = (id: string, enabled: boolean) => {
    const current = allEnabled()
      ? configuredRows().map((row) => row.provider.id)
      : props.value.keyProviders
    const next = enabled
      ? Array.from(new Set([...current, id]))
      : current.filter((entry) => entry !== id)
    props.onChange({ keyMode: "custom", keyProviders: next })
  }

  /**
   * After a key is stored, honour the "Use" checkbox: enable the provider for
   * this agent (no-op in ALL mode, which already covers it) or leave the
   * policy alone when the user only wanted to store the key.
   */
  const handleSaved = (providerID: string, enable: boolean) => {
    setAddingProvider(null)
    if (!enable || allEnabled()) return
    if (props.value.keyProviders.includes(providerID)) return
    props.onChange({
      keyMode: "custom",
      keyProviders: [...props.value.keyProviders, providerID],
    })
  }

  const saveKey = async (row: ProviderKeyRow, key: string, enable: boolean) => {
    await upsert.mutateAsync([
      { provider: row.provider.id, key, enabled: true },
    ])
    toast.success(
      t(msg("{{name}} key saved"), { name: row.provider.displayName })
    )
    handleSaved(row.provider.id, enable)
  }

  return (
    <Popover open={open()} onOpenChange={setOpen} placement="bottom-end">
      <PopoverTrigger
        class={cn(
          "relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
          !allEnabled() && "border-primary/50 text-foreground",
          props.class
        )}
        aria-label={t(msg("API keys"))}
        title={t(msg("Choose which of your API keys this agent may use"))}
        data-key-selector-trigger="true"
        disabled={props.disabled}
      >
        <KeyRound class="h-3.5 w-3.5" aria-hidden="true" />
        <span>
          {allEnabled()
            ? t(msg("All keys"))
            : t(msg("{{count}} keys"), { count: activeCount() })}
        </span>
      </PopoverTrigger>
      <PopoverPortal mount={modalPortalMount()}>
        <PopoverContent
          class="z-[60] w-80 max-w-[calc(100vw-1.5rem)] p-0"
          data-key-selector-popover="true"
        >
          <div class="flex items-center justify-between border-b px-3 py-2">
            <div class="flex flex-col">
              <span class="text-sm font-medium">{t(msg("Your API keys"))}</span>
              <span class="text-xs text-muted-foreground">
                {t(
                  msg(
                    "Keys you allow are used first; Ditto credits cover the rest."
                  )
                )}
              </span>
            </div>
          </div>
          <div class="max-h-[60vh] overflow-y-auto p-1">
            <label class="flex cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-2 hover:bg-accent/40">
              <span class="text-sm font-medium">{t(msg("All keys"))}</span>
              <span data-key-selector-all="true">
                <Switch
                  checked={allEnabled()}
                  onChange={(checked) => setAll(checked)}
                  disabled={props.disabled}
                  aria-label={t(msg("Use all configured keys"))}
                />
              </span>
            </label>
            <Show when={!allEnabled() && props.value.keyProviders.length === 0}>
              <p class="px-2 pb-1 text-xs text-muted-foreground">
                {t(msg("No keys selected — Ditto credits only."))}
              </p>
            </Show>
            <div class="my-1 border-t" />
            <Show
              when={providersQuery.isSuccess}
              fallback={
                <div class="flex items-center gap-2 px-2 py-3 text-xs text-muted-foreground">
                  <Loader2
                    class="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                  {t(msg("Loading providers…"))}
                </div>
              }
            >
              <For each={rows()}>
                {(row) => {
                  const editing = () => addingProvider() === row.provider.id
                  return (
                    <div
                      class="rounded-md px-2 py-1.5"
                      data-key-selector-provider={row.provider.id}
                      data-key-selector-editing={editing() ? "true" : undefined}
                    >
                      <div class="flex min-h-7 items-center justify-between gap-2">
                        <div
                          class={cn(
                            "flex min-w-0 flex-col",
                            editing() && "max-w-[38%] shrink-0"
                          )}
                        >
                          <span class="truncate text-sm">
                            {row.provider.displayName}
                          </span>
                          <span class="truncate text-[11px] text-muted-foreground">
                            {row.status?.configured
                              ? (row.status.keyHint ?? t(msg("Connected")))
                              : t(msg("No key yet"))}
                          </span>
                        </div>
                        <Show
                          when={row.status?.configured}
                          fallback={
                            <Show
                              when={editing()}
                              fallback={
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  class="h-7 gap-1 px-2 text-xs"
                                  disabled={props.disabled}
                                  data-provider-key-add={row.provider.id}
                                  onClick={() =>
                                    setAddingProvider(row.provider.id)
                                  }
                                >
                                  <Plus
                                    class="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                  {t(msg("Add key"))}
                                </Button>
                              }
                            >
                              <InlineProviderKeyForm
                                provider={row.provider}
                                isSaving={upsert.isPending}
                                onCancel={() => setAddingProvider(null)}
                                onSubmit={(key, enable) =>
                                  saveKey(row, key, enable)
                                }
                              />
                            </Show>
                          }
                        >
                          <Switch
                            checked={providerEnabled(row.provider.id)}
                            onChange={(checked) =>
                              toggleProvider(row.provider.id, checked)
                            }
                            disabled={props.disabled}
                            aria-label={t(msg("Use {{name}} key"), {
                              name: row.provider.displayName,
                            })}
                          />
                        </Show>
                      </div>
                    </div>
                  )
                }}
              </For>
              <Show when={rows().length === 0}>
                <p class="px-2 py-3 text-xs text-muted-foreground">
                  {t(msg("No BYOK providers are available right now."))}
                </p>
              </Show>
            </Show>
          </div>
        </PopoverContent>
      </PopoverPortal>
    </Popover>
  )
}

interface InlineProviderKeyFormProps {
  provider: KeyStorageProvider
  isSaving: boolean
  onSubmit: (key: string, enable: boolean) => Promise<void>
  onCancel: () => void
}

/**
 * In-row add-key control: an autofocused paste box, a "Use" checkbox that
 * enables the key for this agent on save, and an icon-only confirm button.
 * Enter saves, Escape hands the row back to "+ Add key". Key only; params and
 * base URL live in Settings.
 */
const InlineProviderKeyForm: Component<InlineProviderKeyFormProps> = (
  props
) => {
  const t = useT()
  const [draft, setDraft] = createSignal("")
  const [enable, setEnable] = createSignal(true)
  const [submitError, setSubmitError] = createSignal<string | null>(null)
  let inputRef: HTMLInputElement | undefined

  const validationError = () =>
    validateProviderAPIKeyDraft(props.provider.id, draft())
  const errorText = () => validationError() ?? submitError()
  const canSubmit = () =>
    draft().trim().length > 0 && !validationError() && !props.isSaving

  // Kobalte's focus scope moves focus into the popover on open and may do so
  // a frame later; claim it for the input once it exists (and once more after
  // that) so "press Add key, press paste" works with no extra click.
  const focusInput = () => {
    if (!inputRef?.isConnected || document.activeElement === inputRef) return
    inputRef.focus()
    inputRef.select()
  }
  onMount(() => {
    focusInput()
    queueMicrotask(focusInput)
    setTimeout(focusInput, 0)
  })

  const submit = async () => {
    if (!canSubmit()) return
    setSubmitError(null)
    try {
      await props.onSubmit(draft().trim(), enable())
    } catch (error) {
      const message =
        error instanceof Error ? error.message : t(msg("Failed to save key"))
      setSubmitError(message)
      toast.error(message)
      queueMicrotask(focusInput)
    }
  }

  return (
    <form
      class="flex min-w-0 flex-1 flex-col gap-1"
      data-provider-key-form={props.provider.id}
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <div class="flex min-w-0 items-center gap-1.5">
        <Input
          ref={(element) => {
            inputRef = element
          }}
          type="password"
          autocomplete="off"
          spellcheck={false}
          class="h-7 min-w-0 flex-1 px-2 text-xs"
          placeholder={t(msg("Paste {{name}} key"), {
            name: props.provider.displayName,
          })}
          aria-label={t(msg("{{name}} API key"), {
            name: props.provider.displayName,
          })}
          aria-invalid={!!errorText()}
          disabled={props.isSaving}
          value={draft()}
          data-provider-key-input={props.provider.id}
          onInput={(event) => {
            setSubmitError(null)
            setDraft(event.currentTarget.value)
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault()
              event.stopPropagation()
              props.onCancel()
            } else if (event.key === "Enter") {
              event.preventDefault()
              void submit()
            }
          }}
        />
        <label
          class="flex shrink-0 cursor-pointer items-center gap-1 text-[11px] text-muted-foreground"
          title={t(msg("Let this agent use the key right away"))}
        >
          <input
            type="checkbox"
            class="h-3.5 w-3.5 rounded border-border accent-primary"
            checked={enable()}
            disabled={props.isSaving}
            data-provider-key-enable={props.provider.id}
            onChange={(event) => setEnable(event.currentTarget.checked)}
          />
          {t(msg("Use"))}
        </label>
        <Button
          type="submit"
          size="sm"
          class="h-7 w-7 shrink-0 p-0"
          disabled={!canSubmit()}
          aria-label={t(msg("Save key"))}
          title={t(msg("Save key"))}
          data-provider-key-confirm={props.provider.id}
        >
          <Show
            when={props.isSaving}
            fallback={<Check class="h-3.5 w-3.5" aria-hidden="true" />}
          >
            <Loader2 class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          </Show>
        </Button>
      </div>
      <Show when={errorText()}>
        {(message) => (
          <p class="text-[11px] leading-tight text-destructive" role="alert">
            {message()}
          </p>
        )}
      </Show>
    </form>
  )
}
