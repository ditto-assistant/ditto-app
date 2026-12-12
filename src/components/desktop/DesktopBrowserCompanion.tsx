import { createMemo, createSignal, onSettled, Show } from "solid-js"
import { FLAG_LOCAL_COMPUTERS } from "@/api/features"
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Plug,
  RefreshCw,
  ShieldCheck,
} from "@/components/shell/AppIcons"
import { Button } from "@/components/ui/button"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT } from "@/i18n"
import { toast } from "@/lib/toast"
import type { DesktopLocalBrowserCompanionStatus } from "@/types/desktop"

const EXTENSION_ID_PATTERN = /^[a-p]{32}$/

/**
 * HeyDitto Companion Chrome extension status & Native Messaging host controls
 * inside Settings › On this computer › Local browser (P4d, DITTO-3260).
 */
export default function DesktopBrowserCompanion() {
  const t = useT()
  const localComputersFlag = useFeature(FLAG_LOCAL_COMPUTERS)

  const api = () =>
    typeof window !== "undefined"
      ? window.dittoDesktop?.localBrowser
      : undefined

  const isAvailable = createMemo(
    () => localComputersFlag() && Boolean(api()?.companionStatus)
  )

  const [status, setStatus] =
    createSignal<DesktopLocalBrowserCompanionStatus | null>(null)
  const [busy, setBusy] = createSignal(false)
  const [showDevId, setShowDevId] = createSignal(false)
  const [customExtensionId, setCustomExtensionId] = createSignal("")
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null)

  const refresh = async () => {
    const browserApi = api()
    if (!browserApi?.companionStatus || !isAvailable()) return
    try {
      const res = await browserApi.companionStatus()
      if (res?.ok) {
        setStatus(res.value)
        if (
          res.value.extensionIdSource === "custom" &&
          res.value.extensionId &&
          !customExtensionId()
        ) {
          setCustomExtensionId(res.value.extensionId)
        }
        setErrorMessage(null)
      } else if (res && !res.ok) {
        setErrorMessage(
          res.error || t(msg("Could not read HeyDitto Companion status."))
        )
      }
    } catch {
      setErrorMessage(t(msg("Could not read HeyDitto Companion status.")))
    }
  }

  onSettled(() => {
    void refresh()
    const browserApi = api()
    if (!browserApi?.onCompanionStatus) return
    return browserApi.onCompanionStatus((next) => {
      setStatus(next)
    })
  })

  const handleInstall = async () => {
    const browserApi = api()
    if (!browserApi?.openCompanionInstallPage || busy()) return
    setBusy(true)
    setErrorMessage(null)
    try {
      const res = await browserApi.openCompanionInstallPage()
      if (!res?.ok) {
        const msgText =
          res?.error ||
          t(msg("Could not open the HeyDitto Companion Chrome Web Store page."))
        setErrorMessage(msgText)
        toast.error(msgText)
      } else {
        toast.success(t(msg("Opened HeyDitto Companion in Ditto Browser.")))
        void refresh()
      }
    } catch {
      const msgText = t(
        msg("Could not open the HeyDitto Companion Chrome Web Store page.")
      )
      setErrorMessage(msgText)
      toast.error(msgText)
    } finally {
      setBusy(false)
    }
  }

  const handleRegister = async (overrideId = "") => {
    const browserApi = api()
    if (!browserApi?.registerCompanionHost || busy()) return
    const cleanOverride = overrideId.trim()
    if (cleanOverride && !EXTENSION_ID_PATTERN.test(cleanOverride)) {
      setErrorMessage(
        t(
          msg(
            "Enter a valid 32-character Chrome extension ID (lowercase letters a–p)."
          )
        )
      )
      return
    }
    setBusy(true)
    setErrorMessage(null)
    try {
      const res = await browserApi.registerCompanionHost(
        cleanOverride || undefined
      )
      if (res?.ok) {
        setStatus(res.value)
        toast.success(t(msg("HeyDitto Companion native host registered.")))
      } else {
        const msgText =
          res?.error || t(msg("Could not register HeyDitto Companion host."))
        setErrorMessage(msgText)
        toast.error(msgText)
      }
    } catch {
      const msgText = t(msg("Could not register HeyDitto Companion host."))
      setErrorMessage(msgText)
      toast.error(msgText)
    } finally {
      setBusy(false)
    }
  }

  const handleUnregister = async () => {
    const browserApi = api()
    if (!browserApi?.unregisterCompanionHost || busy()) return
    setBusy(true)
    setErrorMessage(null)
    try {
      const res = await browserApi.unregisterCompanionHost()
      if (res?.ok) {
        setStatus(res.value)
        toast.success(t(msg("HeyDitto Companion native host unregistered.")))
      } else {
        const msgText =
          res?.error || t(msg("Could not unregister HeyDitto Companion host."))
        setErrorMessage(msgText)
        toast.error(msgText)
      }
    } catch {
      const msgText = t(msg("Could not unregister HeyDitto Companion host."))
      setErrorMessage(msgText)
      toast.error(msgText)
    } finally {
      setBusy(false)
    }
  }

  const controlLabel = createMemo(() => {
    const cur = status()
    if (!cur) return ""
    if (cur.localStopped) return t(msg("Stopped on this Mac"))
    if (cur.agentDriving && cur.controlState === "agent") {
      return t(msg("Agent driving"))
    }
    if (cur.controlState === "human") return t(msg("You have control"))
    if (cur.controlState === "paused") return t(msg("Paused"))
    return t(msg("Ready"))
  })

  return (
    <Show when={isAvailable()}>
      <section
        class="rounded-xl border border-border/70 bg-card/60 p-4"
        data-testid="desktop-browser-companion"
      >
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <Plug class="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <h3 class="text-sm font-semibold">
                <T>HeyDitto Companion extension</T>
              </h3>
            </div>
            <p class="mt-1 text-xs text-muted-foreground">
              <T>
                Adds Ditto chat to Chrome&apos;s side panel with live agent tab
                indicators and Take over, Hand back, and STOP controls. Native
                messaging carries state and control only. It never carries
                cookies or page contents.
              </T>
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy()}
            aria-label="Refresh companion status"
            title="Refresh companion status"
            data-testid="companion-refresh"
            onClick={() => void refresh()}
          >
            <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>

        <Show when={status()}>
          {(cur) => (
            <div class="mt-3 space-y-3">
              <div class="flex flex-wrap items-center gap-2 text-xs">
                <span
                  class="inline-flex items-center gap-1 rounded-full border border-border/70 px-2.5 py-0.5"
                  data-testid="companion-extension-badge"
                >
                  <Show
                    when={cur().installed}
                    fallback={
                      <AlertCircle
                        class="h-3.5 w-3.5 text-muted-foreground"
                        aria-hidden="true"
                      />
                    }
                  >
                    <CheckCircle2
                      class="h-3.5 w-3.5 text-emerald-500"
                      aria-hidden="true"
                    />
                  </Show>
                  {cur().installed ? (
                    <T>Extension installed</T>
                  ) : cur().publicationPending && !cur().extensionId ? (
                    <T>Chrome Web Store listing pending</T>
                  ) : (
                    <T>Extension not installed</T>
                  )}
                </span>

                <span
                  class="inline-flex items-center gap-1 rounded-full border border-border/70 px-2.5 py-0.5"
                  data-testid="companion-host-badge"
                >
                  <ShieldCheck
                    class={`h-3.5 w-3.5 ${
                      cur().nativeHostRegistered
                        ? "text-emerald-500"
                        : "text-muted-foreground"
                    }`}
                    aria-hidden="true"
                  />
                  {cur().nativeHostRegistered ? (
                    <T>Native host registered</T>
                  ) : (
                    <T>Native host not registered</T>
                  )}
                </span>

                <span
                  class="inline-flex items-center gap-1 rounded-full border border-border/70 px-2.5 py-0.5"
                  data-testid="companion-bridge-badge"
                >
                  {cur().bridgeConnected ? (
                    <T>Side panel connected</T>
                  ) : (
                    <T>Side panel standby</T>
                  )}
                  <Show when={cur().bridgeConnected && controlLabel()}>
                    <span>{" · "}</span>
                    <span>{controlLabel()}</span>
                  </Show>
                </span>
              </div>

              <div class="flex flex-wrap items-center gap-2">
                <Show when={cur().extensionId && !cur().installed}>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy()}
                    data-testid="companion-install-btn"
                    onClick={() => void handleInstall()}
                  >
                    <ExternalLink
                      class="mr-1.5 h-3.5 w-3.5"
                      aria-hidden="true"
                    />
                    <T>Install Companion extension</T>
                  </Button>
                </Show>

                <Show
                  when={cur().nativeHostRegistered}
                  fallback={
                    <Show when={cur().extensionId}>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy()}
                        data-testid="companion-register-btn"
                        onClick={() => void handleRegister()}
                      >
                        <T>Register native host</T>
                      </Button>
                    </Show>
                  }
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy()}
                    data-testid="companion-unregister-btn"
                    onClick={() => void handleUnregister()}
                  >
                    <T>Unregister native host</T>
                  </Button>
                </Show>

                <Show when={cur().publicationPending}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-testid="companion-toggle-dev-id"
                    onClick={() => setShowDevId((prev) => !prev)}
                  >
                    <T>Unpacked extension ID</T>
                  </Button>
                </Show>
              </div>

              <Show when={showDevId()}>
                <div class="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 bg-background/60 p-2.5">
                  <input
                    type="text"
                    value={customExtensionId()}
                    onInput={(e) => setCustomExtensionId(e.currentTarget.value)}
                    placeholder={t(msg("32-character extension ID (a-p)"))}
                    aria-label={t(msg("Unpacked Chrome extension ID"))}
                    class="min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-mono"
                    data-testid="companion-dev-id-input"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy()}
                    data-testid="companion-dev-id-register"
                    onClick={() => void handleRegister(customExtensionId())}
                  >
                    <T>Register</T>
                  </Button>
                </div>
              </Show>

              <Show when={errorMessage()}>
                <p
                  class="text-xs text-destructive"
                  role="alert"
                  data-testid="companion-error"
                >
                  {errorMessage()}
                </p>
              </Show>
            </div>
          )}
        </Show>
      </section>
    </Show>
  )
}
