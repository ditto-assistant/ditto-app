import { Check, Copy, RefreshCw } from "@/components/v2/V2AppIcons"
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  V2SettingsIntro,
  V2SettingsPage,
} from "@/components/v2/V2SettingsPrimitives"
import { msg, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { clearQueryCaches } from "@/lib/queryClient"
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
  const controlId = createUniqueId()
  const [selectedBaseURL, setSelectedBaseURL] = createSignal(getAPIBaseURL())

  const activeOption = () => getDevAPIBaseOptionByURL(getAPIBaseURL())
  const selectedOption = () => getDevAPIBaseOptionByURL(selectedBaseURL())
  const hasPendingChange = () => selectedBaseURL() !== getAPIBaseURL()
  const configuredBaseURL = () => getConfiguredDevAPIBaseURL()
  const buildDefaultBaseURL = () => getDefaultAPIBaseURL()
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
    <V2SettingsPage class="v2-settings-dev-page">
      <V2SettingsIntro
        class="v2-dev-intro"
        title={<T>API backend</T>}
        description={
          <Show
            when={isUnlocked()}
            fallback={
              <T>This build is pinned to a specific Ditto API backend.</T>
            }
          >
            <T>Choose the API used by this build.</T>
          </Show>
        }
      />
      <Show
        when={isUnlocked()}
        fallback={
          <p class="v2-dev-pinned">
            <span>{activeOption()?.label ?? t(msg("Custom"))}</span>
            <span>
              <T>Pinned build</T>
            </span>
          </p>
        }
      >
        <fieldset class="v2-dev-backends">
          <legend>
            <T>Backend</T>
          </legend>
          <div class="v2-dev-options">
            <For each={DEV_API_BASE_OPTIONS}>
              {(option) => {
                const isSelected = () => selectedBaseURL() === option.url
                const isActive = () => getAPIBaseURL() === option.url

                return (
                  <label class="v2-dev-option" data-selected={isSelected()}>
                    <input
                      type="radio"
                      name={`${controlId}-backend`}
                      value={option.url}
                      checked={isSelected()}
                      onChange={() => setSelectedBaseURL(option.url)}
                    />
                    <span class="v2-dev-option-copy">
                      <span class="v2-dev-option-name">{option.label}</span>
                      <code>{option.host}</code>
                    </span>
                    <Show when={isActive()}>
                      <span class="v2-dev-active">
                        <Check aria-hidden="true" />
                        <T>In use</T>
                      </span>
                    </Show>
                  </label>
                )
              }}
            </For>
          </div>
          <div class="v2-dev-actions">
            <p aria-live="polite">
              <Show
                when={hasPendingChange() && selectedOption()}
                fallback={<T>Changes take effect after reload.</T>}
              >
                {t(msg("Reload to use {{backend}}."), {
                  backend: selectedOption()?.label ?? "",
                })}
              </Show>
            </p>
            <div class="v2-dev-action-buttons">
              <Show when={configuredBaseURL()}>
                <Button variant="ghost" size="sm" onClick={resetSelection}>
                  <T>Use build default</T>
                </Button>
              </Show>
              <Button
                size="sm"
                onClick={applySelection}
                disabled={!hasPendingChange() || !selectedOption()}
              >
                <RefreshCw class="h-4 w-4" aria-hidden="true" />
                <T>Apply & Reload</T>
              </Button>
            </div>
          </div>
        </fieldset>

        <Show when={selectedOption()}>
          <div class="v2-dev-share">
            <label for={`${controlId}-link`}>
              <T>Backend link</T>
            </label>
            <div class="v2-dev-share-field">
              <Input
                id={`${controlId}-link`}
                value={shareURL()}
                aria-label={t(msg("Backend link"))}
                readOnly
                onFocus={(event) => event.currentTarget.select()}
              />
              <Button variant="outline" size="sm" onClick={copyShareURL}>
                <Copy class="h-4 w-4" aria-hidden="true" />
                <T>Copy link</T>
              </Button>
            </div>
          </div>
        </Show>
      </Show>
      <details class="v2-dev-details" open={!isUnlocked()}>
        <summary>
          <T>Connection details</T>
        </summary>
        <dl>
          <div>
            <dt>
              <T>Current endpoint</T>
            </dt>
            <dd>
              <code>{getAPIBaseURL()}</code>
            </dd>
          </div>
          <div>
            <dt>
              <T>Build default</T>
            </dt>
            <dd>
              <code>{buildDefaultBaseURL()}</code>
            </dd>
          </div>
        </dl>
      </details>
    </V2SettingsPage>
  )
}
