import { Check, Copy, RefreshCw } from "@/components/v2/V2AppIcons"
import { createMemo, createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import {
  V2SettingsIntro,
  V2SettingsPage,
} from "@/components/v2/V2SettingsPrimitives"
import { msg, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { clearQueryCaches } from "@/lib/queryClient"
import { cn } from "@/lib/utils"
import {
  clearConfiguredDevAPIBaseURL,
  DEV_API_BASE_OPTIONS,
  DEV_API_BASE_QUERY_PARAMS,
  getAPIBaseURL,
  getConfiguredDevAPIBaseURL,
  getDefaultAPIBaseURL,
  getDevAPIBaseOptionByURL,
  isDevAPIBaseSelectionEnabled,
  setConfiguredDevAPIBaseURL,
} from "@/lib/apiBase"

function cleanDevAPIBaseQueryParams() {
  if (typeof window === "undefined") return

  const url = new URL(window.location.href)
  for (const key of DEV_API_BASE_QUERY_PARAMS) {
    url.searchParams.delete(key)
  }
  window.history.replaceState(
    {},
    document.title,
    `${url.pathname}${url.search}${url.hash}`
  )
}

function reloadAfterBackendChange() {
  cleanDevAPIBaseQueryParams()
  window.setTimeout(() => window.location.reload(), 150)
}

export default function DevTabContent() {
  const t = useT()
  // Backend changes always reload the page, so capture one internally
  // consistent snapshot for this render. A local/custom effective endpoint has
  // no matching named option and must not silently select Staging 1.
  const effectiveBaseURL = getAPIBaseURL()
  const activeOption = getDevAPIBaseOptionByURL(effectiveBaseURL)
  const configuredBaseURL = getConfiguredDevAPIBaseURL()
  const buildDefaultBaseURL = getDefaultAPIBaseURL()
  const [selectedBaseURL, setSelectedBaseURL] = createSignal<string | null>(
    activeOption?.url ?? null
  )

  const selectedOption = () => {
    const baseURL = selectedBaseURL()
    return baseURL ? getDevAPIBaseOptionByURL(baseURL) : undefined
  }
  const hasPendingChange = () => {
    const baseURL = selectedBaseURL()
    return baseURL !== null && baseURL !== effectiveBaseURL
  }
  const isUnlocked = () => isDevAPIBaseSelectionEnabled()

  const shareURL = createMemo(() => {
    if (!isUnlocked()) return ""
    const option = selectedOption()
    if (!option || typeof window === "undefined") return ""

    // Path-based deep link straight to Settings → Dev on the current origin,
    // carrying only the apiBase backend selector (the legacy
    // /login?redirect=…openModal=settings&openTab=dev query form is dropped).
    const url = new URL("/settings/dev", window.location.origin)
    url.searchParams.set("apiBase", option.queryValue)
    return url.toString()
  })

  const applySelection = () => {
    const option = selectedOption()
    if (!option) {
      toast.error(t(msg("Unsupported Ditto API backend")))
      return
    }

    try {
      setConfiguredDevAPIBaseURL(option.url)
      clearQueryCaches()
      toast.success(t(msg("Switching to {{host}}"), { host: option.host }))
      reloadAfterBackendChange()
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Unable to save backend"))
      )
    }
  }

  const resetSelection = () => {
    try {
      clearConfiguredDevAPIBaseURL()
      clearQueryCaches()
      toast.success(t(msg("Restoring build default backend")))
      reloadAfterBackendChange()
    } catch {
      toast.error(t(msg("Unable to clear backend setting")))
    }
  }

  const copyShareURL = async () => {
    const url = shareURL()
    if (!url) return

    if (await copyTextToClipboard(url)) {
      toast.success(t(msg("Copied backend link")))
    } else {
      toast.error(t(msg("Unable to copy link")))
    }
  }

  return (
    <V2SettingsPage>
      <V2SettingsIntro
        title={<T>API backend</T>}
        description={
          <Show
            when={isUnlocked()}
            fallback={
              <T>This build is pinned to a specific Ditto API backend.</T>
            }
          >
            <T>Connect this build to a specific Ditto API backend.</T>
          </Show>
        }
        action={
          <Badge variant={activeOption ? "success" : "outline"}>
            {activeOption?.label ?? t(msg("Custom"))}
          </Badge>
        }
      />

      <div class="rounded-md border border-border bg-muted/20 p-3">
        <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div class="min-w-0">
            <p class="text-sm font-medium">
              <T>Current endpoint</T>
            </p>
            <p class="truncate font-mono text-xs text-muted-foreground">
              {effectiveBaseURL}
            </p>
          </div>
          <Show when={isUnlocked() && configuredBaseURL}>
            <Button variant="outline" size="sm" onClick={resetSelection}>
              <RefreshCw class="h-4 w-4" />
              <T>Build Default</T>
            </Button>
          </Show>
        </div>
        <Separator class="my-3" />
        <div class="min-w-0">
          <p class="text-xs font-medium uppercase text-muted-foreground">
            <T>Build default</T>
          </p>
          <p class="truncate font-mono text-xs text-muted-foreground">
            {buildDefaultBaseURL}
          </p>
        </div>
      </div>

      <Show when={isUnlocked()}>
        <div class="grid gap-2">
          <For each={DEV_API_BASE_OPTIONS}>
            {(option) => {
              const isSelected = () => selectedBaseURL() === option.url
              const isActive = () => effectiveBaseURL === option.url

              return (
                <button
                  type="button"
                  onClick={() => setSelectedBaseURL(option.url)}
                  class={cn(
                    "flex w-full items-center justify-between gap-3 rounded-md border p-3 text-left transition-colors",
                    "hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isSelected()
                      ? "border-primary bg-primary/5"
                      : "border-border bg-background"
                  )}
                  aria-pressed={isSelected()}
                >
                  <div class="flex min-w-0 items-center gap-3">
                    <span
                      class={cn(
                        "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
                        isSelected()
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-muted-foreground/40"
                      )}
                    >
                      <Show when={isSelected()}>
                        <Check class="h-3.5 w-3.5" />
                      </Show>
                    </span>
                    <span class="min-w-0">
                      <span class="flex flex-wrap items-center gap-2">
                        <span class="text-sm font-medium">{option.label}</span>
                        <Show when={isActive()}>
                          <Badge variant="success">
                            <T>Connected</T>
                          </Badge>
                        </Show>
                      </span>
                      {/* The selected row tints its background, which lifts it
                          far enough that muted text lands at 3.3:1. The host is
                          the line that tells you which backend you picked, so
                          it takes the full foreground there. */}
                      <span
                        class={cn(
                          "block truncate font-mono text-xs",
                          isSelected()
                            ? "text-foreground"
                            : "text-muted-foreground"
                        )}
                      >
                        {option.host}
                      </span>
                    </span>
                  </div>
                </button>
              )
            }}
          </For>
        </div>

        <div class="flex flex-col gap-3 rounded-md border border-border p-3">
          <div class="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Input
              value={shareURL()}
              readOnly
              class="font-mono text-xs"
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button variant="outline" onClick={copyShareURL}>
              <Copy class="h-4 w-4" />
              <T>Copy Link</T>
            </Button>
          </div>
          <p class="text-xs text-muted-foreground">
            <T>
              The link uses <span class="font-mono">apiBase</span> and opens
              this tab after login.
            </T>
          </p>
        </div>

        <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            variant="outline"
            onClick={resetSelection}
            disabled={!configuredBaseURL}
          >
            <T>Reset</T>
          </Button>
          <Button onClick={applySelection} disabled={!hasPendingChange()}>
            <RefreshCw class="h-4 w-4" />
            <T>Apply & Reload</T>
          </Button>
        </div>
      </Show>
    </V2SettingsPage>
  )
}
