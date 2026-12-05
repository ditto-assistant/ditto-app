import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
import {
  AlertTriangle,
  Check,
  Loader2,
  Lock,
  Shield,
  Unlink,
} from "@/components/shell/AppIcons"
import { FLAG_X_LOCAL_AUTH } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { SiTwitter } from "@/lib/brand-icons"
import {
  describeStorageBackend,
  describeXCapabilities,
  xLocalAuthClient,
  type XLocalDisconnectOutcome,
  type XLocalStatus,
} from "@/lib/xLocalAuth"

export interface XLocalAuthPanelProps {
  /** Optional override for tests. */
  readonly clientId?: string
  /** Optional status change callback so parent catalog rows stay in sync. */
  readonly onStatusChange?: (status: XLocalStatus | null) => void
}

function errorMessageForCode(code: string): string {
  switch (code) {
    case "unavailable":
      return "OS keychain encryption is unavailable on this device, so Ditto cannot store your X token securely."
    case "missing_client_id":
      return "X OAuth client ID is not configured in this build."
    case "cancelled":
      return "X sign-in was cancelled."
    case "access_denied":
      return "X access was not granted."
    case "timeout":
      return "X sign-in timed out. Try again and approve in your browser."
    case "unsupported_web":
      return "Connecting X requires the Ditto Desktop or Mobile app so your token stays in device Keychain storage and never leaves your device."
    case "disallowed_host":
      return "Blocked an unexpected OAuth endpoint host."
    default:
      return "Could not complete X sign-in. Try again."
  }
}

export const XLocalAuthPanel: Component<XLocalAuthPanelProps> = (props) => {
  const flagEnabled = useFeature(FLAG_X_LOCAL_AUTH)
  const [status, setStatus] = createSignal<XLocalStatus | null>(null)
  const [loading, setLoading] = createSignal(false)
  const [connecting, setConnecting] = createSignal(false)
  const [disconnecting, setDisconnecting] = createSignal(false)
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null)
  const [disconnectNotice, setDisconnectNotice] = createSignal<string | null>(
    null
  )

  const refreshStatus = async (enabled: boolean) => {
    if (!enabled) {
      setStatus(null)
      props.onStatusChange?.(null)
      return
    }
    setLoading(true)
    setErrorMessage(null)
    try {
      const res = await xLocalAuthClient.status(
        props.clientId ? { clientId: props.clientId } : undefined
      )
      if (res.ok) {
        setStatus(res.value)
        props.onStatusChange?.(res.value)
      } else {
        setErrorMessage(errorMessageForCode(res.code))
      }
    } finally {
      setLoading(false)
    }
  }

  createEffect(flagEnabled, (enabled) => {
    if (enabled) {
      void refreshStatus(true)
    } else {
      setStatus(null)
      setErrorMessage(null)
      setDisconnectNotice(null)
      props.onStatusChange?.(null)
    }
  })

  const capabilities = createMemo(() => {
    const s = status()
    return describeXCapabilities(
      s?.connected && s.scopes.length > 0 ? s.scopes : undefined
    )
  })

  const handleConnect = async () => {
    setConnecting(true)
    setErrorMessage(null)
    setDisconnectNotice(null)
    try {
      const res = await xLocalAuthClient.connect(
        props.clientId ? { clientId: props.clientId } : undefined
      )
      if (res.ok) {
        setStatus(res.value)
        props.onStatusChange?.(res.value)
      } else {
        setErrorMessage(errorMessageForCode(res.code))
      }
    } finally {
      setConnecting(false)
    }
  }

  const handleCancel = async () => {
    await xLocalAuthClient.cancel()
    setConnecting(false)
  }

  const handleDisconnect = async () => {
    setDisconnecting(true)
    setErrorMessage(null)
    setDisconnectNotice(null)
    try {
      const res = await xLocalAuthClient.disconnect(
        props.clientId ? { clientId: props.clientId } : undefined
      )
      if (res.ok) {
        const outcome: XLocalDisconnectOutcome = res.value
        setDisconnectNotice(
          outcome.revokedRemotely
            ? "Disconnected and revoked your token with X. All local X actions stopped immediately."
            : "Removed your local X token and stopped all local X actions. X could not be reached to confirm remote revocation — you can also revoke access in X Settings."
        )
        await refreshStatus(true)
      } else {
        setErrorMessage(errorMessageForCode(res.code))
      }
    } finally {
      setDisconnecting(false)
    }
  }

  return (
    <Show when={flagEnabled()}>
      <div class="space-y-4" data-testid="x-local-auth-panel">
        <div class="flex items-start gap-3 rounded-xl border border-border bg-muted/30 p-3.5">
          <Lock class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <div class="space-y-1 text-xs text-muted-foreground">
            <p class="font-medium text-foreground">
              Device-only X token storage
            </p>
            <p>
              Ditto connects directly to X from this device using OAuth 2.0 PKCE
              and seals your token in your OS keychain. Ditto servers never
              receive, log, or store your X access or refresh token.
            </p>
            <Show when={status()}>
              {(current) => (
                <p class="text-[11px] text-muted-foreground/90">
                  Storage: {describeStorageBackend(current().storageBackend)}
                </p>
              )}
            </Show>
          </div>
        </div>

        <Show when={loading() && !status()}>
          <div class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            <span>Checking local X connection…</span>
          </div>
        </Show>

        <Show when={errorMessage()}>
          {(err) => (
            <div
              class="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
              role="alert"
            >
              <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0" />
              <span>{err()}</span>
            </div>
          )}
        </Show>

        <Show when={disconnectNotice()}>
          {(notice) => (
            <div
              class="flex items-start gap-2 rounded-lg border border-border bg-muted/40 p-3 text-xs text-foreground"
              role="status"
            >
              <Check class="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              <span>{notice()}</span>
            </div>
          )}
        </Show>

        <Show when={status()}>
          {(current) => (
            <>
              <Show
                when={current().connected && current().account}
                fallback={
                  <div class="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      class="gap-2"
                      disabled={
                        connecting() ||
                        !current().supported ||
                        !current().vaultAvailable
                      }
                      onClick={() => void handleConnect()}
                    >
                      <Show
                        when={connecting()}
                        fallback={<SiTwitter class="h-3.5 w-3.5" />}
                      >
                        <Loader2 class="h-3.5 w-3.5 animate-spin" />
                      </Show>
                      {connecting()
                        ? "Waiting for X…"
                        : "Connect X on this device"}
                    </Button>
                    <Show when={connecting()}>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleCancel()}
                      >
                        Cancel
                      </Button>
                    </Show>
                    <Show when={!current().supported}>
                      <p class="w-full text-xs text-muted-foreground">
                        Open Ditto Desktop or Ditto Mobile to connect your X
                        account with device-only Keychain storage.
                      </p>
                    </Show>
                    <Show
                      when={current().supported && !current().vaultAvailable}
                    >
                      <p class="w-full text-xs text-destructive">
                        OS keychain encryption is unavailable on this device.
                        Ditto refuses to save X tokens in plaintext.
                      </p>
                    </Show>
                  </div>
                }
              >
                <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3.5">
                  <div class="flex items-center gap-3">
                    <span class="flex h-9 w-9 items-center justify-center rounded-full border bg-muted text-foreground">
                      <SiTwitter class="h-4 w-4" />
                    </span>
                    <div>
                      <div class="flex items-center gap-2">
                        <span class="text-sm font-medium text-foreground">
                          @{current().account!.username}
                        </span>
                        <Badge variant="secondary" class="text-[11px]">
                          Local Keychain
                        </Badge>
                      </div>
                      <p class="text-xs text-muted-foreground">
                        {current().account!.name}
                      </p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    class="gap-1.5"
                    disabled={disconnecting()}
                    onClick={() => void handleDisconnect()}
                  >
                    <Show
                      when={disconnecting()}
                      fallback={<Unlink class="h-3.5 w-3.5" />}
                    >
                      <Loader2 class="h-3.5 w-3.5 animate-spin" />
                    </Show>
                    {disconnecting() ? "Disconnecting…" : "Disconnect X"}
                  </Button>
                </div>
              </Show>

              <div class="space-y-2">
                <div class="flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <Shield class="h-3.5 w-3.5 text-muted-foreground" />
                  <span>What this connection can do</span>
                </div>
                <ul class="space-y-2">
                  <For each={capabilities()}>
                    {(cap) => (
                      <li class="rounded-lg border border-border/80 bg-background p-2.5 text-xs">
                        <div class="flex flex-wrap items-center justify-between gap-2">
                          <span class="font-medium text-foreground">
                            {cap.label}
                          </span>
                          <Show when={cap.approvalGated}>
                            <Badge variant="outline" class="text-[10px]">
                              Approval card required
                            </Badge>
                          </Show>
                        </div>
                        <p class="mt-1 text-muted-foreground">{cap.detail}</p>
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            </>
          )}
        </Show>
      </div>
    </Show>
  )
}
