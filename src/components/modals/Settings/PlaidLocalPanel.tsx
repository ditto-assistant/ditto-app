import { Component, createEffect, createSignal, For, Show } from "solid-js"
import {
  AlertTriangle,
  Check,
  Loader2,
  Lock,
  RefreshCw,
  Shield,
  Unlink,
} from "@/components/shell/AppIcons"
import { FLAG_PLAID_LOCAL_FIRST } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  describePlaidStorageBackend,
  PLAID_LOCAL_READ_ONLY_CAPABILITIES,
  plaidLocalClient,
  type PlaidLocalDisconnectOutcome,
  type PlaidLocalStatus,
} from "@/lib/plaidLocal"

export interface PlaidLocalPanelProps {
  /** Optional status callback so Settings → Connectors stays in sync. */
  readonly onStatusChange?: (status: PlaidLocalStatus | null) => void
}

function errorMessageForCode(code: string): string {
  switch (code) {
    case "unsupported_web":
      return "Connecting a bank account requires the Ditto Desktop or Mobile app so your Plaid tokens and transactions stay on this device."
    case "unavailable":
      return "OS keychain encryption is unavailable on this device, so Ditto cannot store financial credentials securely."
    case "server_relay_not_enabled":
      return "Plaid Link token relay is awaiting approval and not yet enabled on the backend. Configure local Plaid credentials on this device or wait for relay rollout."
    case "cancelled":
      return "Bank connection was cancelled."
    case "timeout":
      return "Bank connection timed out. Try again."
    case "item_login_required":
      return "Your bank requires re-authentication. Your cached local data is still intact."
    case "sync_failed":
      return "Sync could not reach Plaid right now. Your existing cached data on this device was kept intact."
    case "disallowed_host":
      return "Blocked an unexpected Plaid endpoint host."
    default:
      return "Could not complete this local Plaid action. Try again."
  }
}

export const PlaidLocalPanel: Component<PlaidLocalPanelProps> = (props) => {
  const flagEnabled = useFeature(FLAG_PLAID_LOCAL_FIRST)
  const [status, setStatus] = createSignal<PlaidLocalStatus | null>(null)
  const [loading, setLoading] = createSignal(false)
  const [connecting, setConnecting] = createSignal(false)
  const [syncing, setSyncing] = createSignal(false)
  const [disconnecting, setDisconnecting] = createSignal(false)
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null)
  const [notice, setNotice] = createSignal<string | null>(null)

  const refreshStatus = async (enabled: boolean) => {
    if (!enabled) {
      setStatus(null)
      props.onStatusChange?.(null)
      return
    }
    setLoading(true)
    setErrorMessage(null)
    try {
      const res = await plaidLocalClient.status({ flagEnabled: true })
      if (res.ok) {
        setStatus(res.value)
        props.onStatusChange?.(res.value)
      } else {
        setStatus(null)
        props.onStatusChange?.(null)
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
      setNotice(null)
      props.onStatusChange?.(null)
    }
  })

  const handleConnect = async () => {
    if (!flagEnabled()) return
    setConnecting(true)
    setErrorMessage(null)
    setNotice(null)
    try {
      const res = await plaidLocalClient.connect({ flagEnabled: true })
      if (res.ok) {
        setStatus(res.value)
        props.onStatusChange?.(res.value)
        setNotice("Connected bank account locally in device keychain.")
      } else {
        setErrorMessage(errorMessageForCode(res.code))
      }
    } finally {
      setConnecting(false)
    }
  }

  const handleSync = async () => {
    if (!flagEnabled()) return
    setSyncing(true)
    setErrorMessage(null)
    setNotice(null)
    try {
      const res = await plaidLocalClient.sync({ flagEnabled: true })
      if (res.ok) {
        setNotice(
          `Synced locally (${res.value.accountCount} accounts, ${res.value.transactionCount} cached transactions).`
        )
        await refreshStatus(true)
      } else {
        setErrorMessage(
          res.cachePreserved
            ? `${errorMessageForCode(res.code)} Cached data (${res.cachedAccountCount} accounts, ${res.cachedTransactionCount} transactions) remains intact.`
            : errorMessageForCode(res.code)
        )
      }
    } finally {
      setSyncing(false)
    }
  }

  const handleDisconnect = async () => {
    if (!flagEnabled()) return
    setDisconnecting(true)
    setErrorMessage(null)
    setNotice(null)
    try {
      const res = await plaidLocalClient.disconnect({ flagEnabled: true })
      if (res.ok) {
        const outcome: PlaidLocalDisconnectOutcome = res.value
        setNotice(
          outcome.revokedRemotely
            ? "Disconnected bank, revoked Plaid access, and deleted all local tokens and cached transactions."
            : "Deleted all local tokens and cached transactions on this device. Plaid could not be reached to confirm remote revocation — you can also revoke access at my.plaid.com."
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
      <div class="space-y-4" data-testid="plaid-local-panel">
        <div class="rounded-xl border border-border bg-muted/30 p-4">
          <div class="flex items-start gap-3">
            <Shield class="mt-0.5 h-4 w-4 shrink-0 text-foreground" />
            <div class="space-y-1 text-sm">
              <p class="font-medium text-foreground">
                Data stays on this device
              </p>
              <p class="text-muted-foreground">
                Your Plaid access tokens live only in your device&apos;s OS
                Keychain, and your accounts and transactions are stored in an
                AES-256-GCM encrypted local SQLite database. Nothing is saved to
                Ditto cloud.
              </p>
            </div>
          </div>
        </div>

        <div class="space-y-2 rounded-xl border border-border p-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-sm font-medium text-foreground">
              Read-only financial access
            </span>
            <Badge variant="outline">Read-only · Local-first</Badge>
          </div>
          <ul class="space-y-1.5 text-sm text-muted-foreground">
            <For each={PLAID_LOCAL_READ_ONLY_CAPABILITIES}>
              {(item) => (
                <li class="flex items-start gap-2">
                  <Check class="mt-0.5 h-4 w-4 shrink-0 text-foreground" />
                  <span>{item}</span>
                </li>
              )}
            </For>
          </ul>
        </div>

        <Show when={status()}>
          {(current) => (
            <div class="space-y-2 rounded-xl border border-border p-4 text-sm">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="flex items-center gap-2 font-medium text-foreground">
                  <Lock class="h-4 w-4" />
                  Device storage
                </span>
                <span class="text-muted-foreground">
                  {describePlaidStorageBackend(current().storageBackend)}
                </span>
              </div>
              <Show when={current().connected}>
                <div class="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
                  <span>Local encrypted cache</span>
                  <span>
                    {current().cachedAccountCount} account(s) ·{" "}
                    {current().cachedTransactionCount} transaction(s)
                  </span>
                </div>
              </Show>
            </div>
          )}
        </Show>

        <Show when={errorMessage()}>
          {(msg) => (
            <div
              class="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-foreground"
              role="alert"
            >
              <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0" />
              <span>{msg()}</span>
            </div>
          )}
        </Show>

        <Show when={notice()}>
          {(msg) => (
            <div
              class="rounded-xl border border-border bg-muted/40 p-3 text-sm text-foreground"
              role="status"
            >
              {msg()}
            </div>
          )}
        </Show>

        <div class="flex flex-wrap items-center gap-2">
          <Show
            when={status()?.connected}
            fallback={
              <Button
                type="button"
                disabled={
                  loading() ||
                  connecting() ||
                  status()?.keychainAvailable === false
                }
                onClick={() => void handleConnect()}
              >
                <Show when={connecting()}>
                  <Loader2 class="mr-2 h-4 w-4 animate-spin" />
                </Show>
                Connect bank (local)
              </Button>
            }
          >
            <Button
              type="button"
              variant="outline"
              disabled={syncing() || disconnecting()}
              onClick={() => void handleSync()}
            >
              <RefreshCw
                class={`mr-2 h-4 w-4 ${syncing() ? "animate-spin" : ""}`}
              />
              Sync now
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={disconnecting() || syncing()}
              onClick={() => void handleDisconnect()}
            >
              <Unlink class="mr-2 h-4 w-4" />
              Disconnect bank
            </Button>
          </Show>
        </div>
      </div>
    </Show>
  )
}
