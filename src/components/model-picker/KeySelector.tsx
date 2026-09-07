import { Check, KeyRound, Loader2, Plus } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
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
 * master toggle and per-provider toggles (`keyMode: "custom"`), plus an inline
 * add-key form so a missing provider can be connected without leaving the
 * picker (the full form stays in Settings → API keys).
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

  const handleSaved = (providerID: string) => {
    setAddingProvider(null)
    if (!allEnabled() && !props.value.keyProviders.includes(providerID)) {
      props.onChange({
        keyMode: "custom",
        keyProviders: [...props.value.keyProviders, providerID],
      })
    }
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
                {(row) => (
                  <div
                    class="rounded-md px-2 py-1.5"
                    data-key-selector-provider={row.provider.id}
                  >
                    <div class="flex items-center justify-between gap-3">
                      <div class="flex min-w-0 flex-col">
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
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            class="h-7 gap-1 px-2 text-xs"
                            disabled={props.disabled}
                            aria-expanded={addingProvider() === row.provider.id}
                            onClick={() =>
                              setAddingProvider((current) =>
                                current === row.provider.id
                                  ? null
                                  : row.provider.id
                              )
                            }
                          >
                            <Plus class="h-3.5 w-3.5" aria-hidden="true" />
                            {t(msg("Add key"))}
                          </Button>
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
                    <Show when={addingProvider() === row.provider.id}>
                      <ProviderKeyForm
                        provider={row.provider}
                        isSaving={upsert.isPending}
                        onCancel={() => setAddingProvider(null)}
                        onSubmit={async (key) => {
                          try {
                            await upsert.mutateAsync([
                              { provider: row.provider.id, key, enabled: true },
                            ])
                            toast.success(
                              t(msg("{{name}} key saved"), {
                                name: row.provider.displayName,
                              })
                            )
                            handleSaved(row.provider.id)
                          } catch (error) {
                            toast.error(
                              error instanceof Error
                                ? error.message
                                : t(msg("Failed to save key"))
                            )
                          }
                        }}
                      />
                    </Show>
                  </div>
                )}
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

interface ProviderKeyFormProps {
  provider: KeyStorageProvider
  isSaving: boolean
  onSubmit: (key: string) => void | Promise<void>
  onCancel: () => void
}

/** Minimal inline add-key form (key only; params/base URL live in Settings). */
export const ProviderKeyForm: Component<ProviderKeyFormProps> = (props) => {
  const t = useT()
  const [draft, setDraft] = createSignal("")
  const validationError = () =>
    validateProviderAPIKeyDraft(props.provider.id, draft())
  const canSubmit = () =>
    draft().trim().length > 0 && !validationError() && !props.isSaving

  return (
    <form
      class="mt-2 flex flex-col gap-1.5"
      data-provider-key-form={props.provider.id}
      onSubmit={(event) => {
        event.preventDefault()
        if (!canSubmit()) return
        void props.onSubmit(draft().trim())
      }}
    >
      <Input
        type="password"
        autocomplete="off"
        spellcheck={false}
        class="h-8 text-xs"
        placeholder={t(msg("Paste your {{name}} API key"), {
          name: props.provider.displayName,
        })}
        aria-label={t(msg("{{name}} API key"), {
          name: props.provider.displayName,
        })}
        aria-invalid={!!validationError()}
        value={draft()}
        onInput={(event) => setDraft(event.currentTarget.value)}
      />
      <Show when={validationError()}>
        {(message) => (
          <p class="text-[11px] text-destructive" role="alert">
            {message()}
          </p>
        )}
      </Show>
      <div class="flex justify-end gap-1.5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          class="h-7 px-2 text-xs"
          onClick={props.onCancel}
        >
          {t(msg("Cancel"))}
        </Button>
        <Button
          type="submit"
          size="sm"
          class="h-7 gap-1 px-2.5 text-xs"
          disabled={!canSubmit()}
        >
          <Show
            when={props.isSaving}
            fallback={<Check class="h-3.5 w-3.5" aria-hidden="true" />}
          >
            <Loader2 class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          </Show>
          {t(msg("Save key"))}
        </Button>
      </div>
    </form>
  )
}
