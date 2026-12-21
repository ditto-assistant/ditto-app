import { Check } from "lucide-solid"
import { Component, createSignal, createUniqueId, Show } from "solid-js"
import { useUpdateUserKeys, useUserKeyStorage } from "@/hooks/useKeyStorage"
import { useUser } from "@/hooks/useUser"
import { openProviderKeys } from "@/lib/providerKeys"
import { msg, T, useT } from "@/i18n"
import { formatDollarBalance } from "@/lib/billingFormat"
import {
  type ProviderCatalogID,
  providerCatalogLabel,
} from "@/lib/provider-catalogs"
import { cn } from "@/lib/utils"

type BillingSource = "ditto" | "key"

interface ModelBillingSourceProps {
  provider: ProviderCatalogID
  /** Keep payment choices inline on dense model settings surfaces. */
  compact?: boolean
  /** Close a containing picker before navigating to provider key settings. */
  onConfigureKey?: () => void
  class?: string
}

/** The provider's existing key preference, shared across its model surfaces. */
export const ModelBillingSource: Component<ModelBillingSourceProps> = (
  props
) => {
  const t = useT()
  const keys = useUserKeyStorage()
  const user = useUser()
  const update = useUpdateUserKeys()
  const labelId = createUniqueId()
  const descriptionId = createUniqueId()
  const [busy, setBusy] = createSignal(false)
  const [pendingSource, setPendingSource] = createSignal<{
    provider: ProviderCatalogID
    source: BillingSource
  }>()
  const [actionError, setActionError] = createSignal<{
    provider: ProviderCatalogID
    message: string
    needsRefresh: boolean
  }>()

  const loading = () => keys.isPending || user.isPending
  const loadError = () => keys.isError || user.isError
  const keyData = () => (keys.isPending || keys.isError ? undefined : keys.data)
  const profile = () => (user.isPending || user.isError ? undefined : user.data)
  const ready = () => keyData() !== undefined && profile() !== undefined
  const status = () => {
    if (!ready()) return undefined
    const storedProvider =
      props.provider === "anthropic" ? "claude" : props.provider
    const statuses = keyData()?.keys ?? []
    return (
      statuses.find((key) => key.provider === storedProvider) ??
      statuses.find((key) => key.provider === props.provider)
    )
  }
  const currentError = () =>
    actionError()?.provider === props.provider ? actionError() : undefined
  const selectedSource = (): BillingSource | undefined => {
    if (currentError()?.needsRefresh) return undefined
    if (busy() && pendingSource()?.provider === props.provider) {
      return pendingSource()?.source
    }
    if (!ready()) return undefined
    return status()?.configured && status()?.enabled ? "key" : "ditto"
  }
  const refetch = async () => {
    const results = await Promise.all([keys.refetch(), user.refetch()])
    if (results.some((result) => result.isError)) throw new Error("refresh")
  }
  const retry = async () => {
    if (busy()) return
    const provider = props.provider
    setBusy(true)
    setPendingSource(undefined)
    try {
      await refetch()
      setActionError(undefined)
    } catch {
      setActionError({
        provider,
        message: t(msg("Could not load billing settings. Try again.")),
        needsRefresh: true,
      })
    } finally {
      setBusy(false)
    }
  }
  const select = async (source: BillingSource) => {
    if (!ready() || busy() || currentError()?.needsRefresh) return
    const key = status()
    if (!key?.configured || selectedSource() === source) return
    const provider = props.provider
    setPendingSource({ provider, source: selectedSource()! })
    setActionError(undefined)
    setBusy(true)
    let saved = false
    try {
      await update.mutate([
        { provider: key.provider, enabled: source === "key" },
      ])
      saved = true
      await refetch()
    } catch {
      setActionError({
        provider,
        message: saved
          ? t(
              msg(
                "Saved, but billing settings could not refresh. Retry to confirm."
              )
            )
          : t(msg("Could not confirm billing change. Retry to check.")),
        needsRefresh: true,
      })
    } finally {
      setBusy(false)
      setPendingSource(undefined)
    }
  }
  const disabled = () => !ready() || busy() || !!currentError()?.needsRefresh
  const buttonClass = (source: BillingSource) =>
    cn(
      "flex min-h-11 min-w-0 flex-1 rounded-lg border px-3 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-60",
      props.compact
        ? "flex-row flex-wrap items-center justify-start gap-x-2 gap-y-0.5 py-1.5"
        : "flex-col items-start justify-center gap-0.5 py-2",
      selectedSource() === source
        ? "border-primary/50 bg-primary/10 text-foreground"
        : "border-border text-muted-foreground hover:bg-muted/50"
    )

  return (
    <Show
      when={props.provider !== "chatgpt"}
      fallback={
        <div
          class={cn(
            "flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-muted-foreground",
            props.class
          )}
        >
          <span>
            <T>
              Included with your connected ChatGPT subscription — no Ditto
              credit charge.
            </T>
          </span>
          <button
            type="button"
            class="min-h-11 shrink-0 rounded-md px-2 font-medium text-foreground underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-primary"
            onClick={() => {
              props.onConfigureKey?.()
              openProviderKeys()
            }}
          >
            <T>Manage connection</T>
          </button>
        </div>
      }
    >
      <div
        class={cn(
          "min-w-0",
          props.compact
            ? "model-billing-source-compact flex flex-wrap items-center gap-x-3 gap-y-1"
            : "space-y-2",
          props.class
        )}
      >
        <p
          id={labelId}
          class={cn(
            "text-xs text-muted-foreground",
            props.compact && "shrink-0"
          )}
        >
          {t(msg("Payment for {{provider}}"), {
            provider: providerCatalogLabel(props.provider),
          })}
        </p>
        <p id={descriptionId} class="sr-only">
          <T>
            Applies to all models using this provider. Your saved key is kept
            when using Ditto balance.
          </T>
        </p>
        <div
          role="group"
          aria-labelledby={labelId}
          aria-describedby={descriptionId}
          aria-busy={busy() || loading() ? "true" : "false"}
          class={cn(
            "flex min-w-0 gap-2",
            props.compact && "flex-1 basis-80 flex-wrap"
          )}
        >
          <button
            type="button"
            class={buttonClass("ditto")}
            aria-pressed={selectedSource() === "ditto" ? "true" : "false"}
            disabled={disabled()}
            onClick={() => void select("ditto")}
          >
            <span
              class={cn(
                "flex min-w-0 items-center gap-2",
                props.compact ? "shrink-0" : "w-full justify-between"
              )}
            >
              <T>Ditto balance</T>
              <Show when={selectedSource() === "ditto"}>
                <Check class="size-4 shrink-0" aria-hidden="true" />
              </Show>
            </span>
            <span class="text-xs tabular-nums text-muted-foreground">
              {ready() ? formatDollarBalance(profile()?.balance) : "—"}
            </span>
          </button>
          <button
            type="button"
            class={buttonClass("key")}
            aria-pressed={
              status()?.configured
                ? selectedSource() === "key"
                  ? "true"
                  : "false"
                : undefined
            }
            disabled={disabled()}
            onClick={() => {
              if (status()?.configured) void select("key")
              else {
                props.onConfigureKey?.()
                openProviderKeys()
              }
            }}
          >
            <span
              class={cn(
                "flex min-w-0 items-center gap-2",
                props.compact ? "shrink-0" : "w-full justify-between"
              )}
            >
              <T>Your key</T>
              <Show when={selectedSource() === "key"}>
                <Check class="size-4 shrink-0" aria-hidden="true" />
              </Show>
            </span>
            <span class="text-xs text-muted-foreground">
              {ready()
                ? status()?.configured
                  ? t(msg("Billed by provider"))
                  : t(msg("Add your key"))
                : "—"}
            </span>
          </button>
        </div>
        {/* The status line keeps its height while idle, so a key or balance
          refetch does not push the provider keys below it (DITTO-2127). */}
        <p
          role="status"
          class={cn(
            "min-h-4 text-xs text-muted-foreground",
            props.compact && "basis-full"
          )}
        >
          {busy()
            ? t(msg("Updating billing…"))
            : loading()
              ? t(msg("Loading billing…"))
              : ""}
        </p>
        <Show when={currentError() || loadError()}>
          <div
            class={cn(
              "flex min-w-0 flex-wrap items-center gap-x-2 text-xs",
              props.compact && "basis-full"
            )}
          >
            <p role="alert" class="min-w-0 flex-1 text-destructive">
              {currentError()?.message ||
                t(msg("Could not load billing settings. Try again."))}
            </p>
            <Show when={loadError() || currentError()?.needsRefresh}>
              <button
                type="button"
                class="min-h-11 shrink-0 rounded-md px-2 underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-primary"
                disabled={busy()}
                onClick={() => void retry()}
              >
                <T>Retry</T>
              </button>
            </Show>
          </div>
        </Show>
      </div>
    </Show>
  )
}
