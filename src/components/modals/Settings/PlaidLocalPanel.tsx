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
import { Input } from "@/components/ui/input"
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
  /** Optional load-error callback so parent catalog rows reflect failures. */
  readonly onLoadErrorChange?: (hasError: boolean) => void
}

function errorMessageForCode(code: string): string {
  switch (code) {
    case "unsupported_web":
      return "Connecting a bank account requires the Ditto Desktop or Mobile app so your Plaid tokens and transactions stay on this device."
    case "unavailable":
      return "OS keychain encryption is unavailable on this device, so Ditto cannot store financial credentials securely."
    case "server_relay_not_enabled":
      return "Plaid Link token relay is awaiting approval and not yet enabled on the backend. Save local Plaid credentials in your device keychain below or wait for relay rollout."
    case "cancelled":
      return "Bank connection was cancelled."
    case "timeout":
      return "Bank connection timed out. Try again."
    case "item_login_required":
      return "Your bank requires re-authentication. Your cached local data is still intact."
    case "sync_failed":
      return "Sync could not reach Plaid right now. Your existing cached data on this device was kept intact."
    case "exchange_failed":
      return "Could not exchange the Plaid Link token. Try connecting again."
    case "disconnect_failed":
      return "Plaid could not be reached to confirm remote revocation."
    case "disallowed_host":
      return "Blocked an unexpected Plaid endpoint host."
    default:
      return "Could not complete this local Plaid action. Try again."
  }
}

export const PlaidLocalPanel: Component<PlaidLocalPanelProps> = (props) => {
  const flagEnabled = useFeature(FLAG_PLAID_LOCAL_FIRST)
  const [status, setStatus] = createSignal<PlaidLocalStatus | null>(null)
  const [hasOrphanLocalData, setHasOrphanLocalData] = createSignal(false)
  const [loading, setLoading] = createSignal(false)
  const [connecting, setConnecting] = createSignal(false)
  const [savingByo, setSavingByo] = createSignal(false)
  const [syncing, setSyncing] = createSignal(false)
  const [disconnecting, setDisconnecting] = createSignal(false)
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null)
  const [notice, setNotice] = createSignal<string | null>(null)
  const [environment, setEnvironment] = createSignal<"sandbox" | "production">(
    "sandbox"
  )
  const [byoClientId, setByoClientId] = createSignal("")
  const [byoSecret, setByoSecret] = createSignal("")

  const statusRequest = { current: 0 }

  const refreshStatus = async (enabled: boolean) => {
    if (!enabled) {
      statusRequest.current += 1
      setLoading(false)
      setStatus(null)
      props.onStatusChange?.(null)
      props.onLoadErrorChange?.(false)
      return
    }
    const request = ++statusRequest.current
    setLoading(true)
    setErrorMessage(null)
    try {
      const res = await plaidLocalClient.status({ flagEnabled: true })
      if (request !== statusRequest.current) return
      if (res.ok) {
        setStatus(res.value)
        props.onStatusChange?.(res.value)
        props.onLoadErrorChange?.(false)
      } else {
        setStatus(null)
        props.onStatusChange?.(null)
        props.onLoadErrorChange?.(true)
        setErrorMessage(errorMessageForCode(res.code))
      }
    } catch {
      if (request !== statusRequest.current) return
      setStatus(null)
      props.onStatusChange?.(null)
      props.onLoadErrorChange?.(true)
      setErrorMessage(errorMessageForCode("default"))
    } finally {
      if (request === statusRequest.current) setLoading(false)
    }
  }

  createEffect(flagEnabled, (enabled) => {
    if (enabled) {
      setHasOrphanLocalData(false)
      void refreshStatus(true)
    } else {
      void refreshStatus(false)
      setErrorMessage(null)
      setNotice(null)
      setByoClientId("")
      setByoSecret("")
      const gen = statusRequest.current
      void plaidLocalClient.hasLocalData().then((hasData) => {
        if (gen === statusRequest.current && !flagEnabled()) {
          setHasOrphanLocalData(hasData)
        }
      })
    }
  })

  const handleSaveByoCredentials = async () => {
    if (!flagEnabled()) return
    const clientId = byoClientId().trim()
    const secret = byoSecret().trim()
    if (!clientId || !secret) {
      setErrorMessage("Enter both your Plaid client ID and secret.")
      return
    }
    setSavingByo(true)
    setErrorMessage(null)
    setNotice(null)
    try {
      const res = await plaidLocalClient.configureByoCredentials({
        flagEnabled: true,
        clientId,
        secret,
      })
      if (res.ok) {
        setByoClientId("")
        setByoSecret("")
        setNotice("Saved Plaid credentials strictly in your device keychain.")
        await refreshStatus(true)
      } else {
        setErrorMessage(errorMessageForCode(res.code))
      }
    } catch {
      setErrorMessage(errorMessageForCode("default"))
    } finally {
      setSavingByo(false)
    }
  }

  const handleConnect = async () => {
    if (!flagEnabled()) return
    setConnecting(true)
    setErrorMessage(null)
    setNotice(null)
    try {
      const clientId = byoClientId().trim()
      const secret = byoSecret().trim()
      const res = await plaidLocalClient.connect({
        flagEnabled: true,
        environment: environment(),
        ...(clientId && secret ? { byoCredentials: { clientId, secret } } : {}),
      })
      if (res.ok) {
        setByoClientId("")
        setByoSecret("")
        setStatus(res.value)
        props.onStatusChange?.(res.value)
        props.onLoadErrorChange?.(false)
        setNotice("Connected bank account locally in device keychain.")
      } else {
        setErrorMessage(errorMessageForCode(res.code))
      }
    } catch {
      setErrorMessage(errorMessageForCode("default"))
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
          res.value.hasMore
            ? `Synced initial batch locally (${res.value.accountCount} accounts, ${res.value.transactionCount} cached transactions). Sync again to fetch older history.`
            : `Synced locally (${res.value.accountCount} accounts, ${res.value.transactionCount} cached transactions).`
        )
        await refreshStatus(true)
      } else {
        setErrorMessage(
          res.cachePreserved
            ? `${errorMessageForCode(res.code)} Cached data (${res.cachedAccountCount} accounts, ${res.cachedTransactionCount} transactions) remains intact.`
            : errorMessageForCode(res.code)
        )
      }
    } catch {
      setErrorMessage(errorMessageForCode("default"))
    } finally {
      setSyncing(false)
    }
  }

  const handleDisconnect = async () => {
    setDisconnecting(true)
    setErrorMessage(null)
    setNotice(null)
    try {
      const res = await plaidLocalClient.disconnect()
      if (res.ok) {
        const outcome: PlaidLocalDisconnectOutcome = res.value
        setNotice(
          outcome.revokedRemotely
            ? "Disconnected bank, revoked Plaid access, and deleted all local tokens and cached transactions."
            : "Deleted all local tokens and cached transactions on this device. Plaid could not be reached to confirm remote revocation — you can also revoke access at my.plaid.com."
        )
        if (flagEnabled()) {
          await refreshStatus(true)
        } else {
          setHasOrphanLocalData(false)
          setStatus(null)
          props.onStatusChange?.(null)
        }
      } else {
        setErrorMessage(errorMessageForCode(res.code))
      }
    } catch {
      setErrorMessage(errorMessageForCode("default"))
    } finally {
      setDisconnecting(false)
    }
  }

  return (
    <Show
      when={flagEnabled()}
      fallback={
        <Show when={hasOrphanLocalData()}>
          <div
            class="space-y-3 rounded-xl border border-border p-4 text-sm"
            data-testid="plaid-local-teardown-panel"
          >
            <p class="font-medium text-foreground">
              Local Plaid data is still stored on this device
            </p>
            <p class="text-muted-foreground">
              The Plaid local-first feature is currently disabled, but you can
              still revoke your Plaid connection and delete all local tokens and
              cached transactions.
            </p>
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
            <Button
              type="button"
              variant="destructive"
              disabled={disconnecting()}
              onClick={() => void handleDisconnect()}
            >
              <Unlink class="mr-2 h-4 w-4" />
              Disconnect bank
            </Button>
          </div>
        </Show>
      }
    >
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
                  <span>Connected environment</span>
                  <span>
                    {current().connections[0]?.environment ?? "unknown"}
                  </span>
                </div>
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

        <Show
          when={
            status() &&
            !status()!.connected &&
            !status()!.serverRelayApproved &&
            status()!.keychainAvailable
          }
        >
          <div class="space-y-3 rounded-xl border border-border p-4 text-sm">
            <div class="space-y-1">
              <p class="font-medium text-foreground">
                Device-local Plaid credentials (Mode B)
              </p>
              <p class="text-muted-foreground">
                Until the stateless Ditto relay is approved, connect directly to
                Plaid using your own Plaid client ID and secret sealed in your
                device keychain.
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant={environment() === "sandbox" ? "default" : "outline"}
                onClick={() => setEnvironment("sandbox")}
              >
                Sandbox
              </Button>
              <Button
                type="button"
                size="sm"
                variant={environment() === "production" ? "default" : "outline"}
                onClick={() => setEnvironment("production")}
              >
                Production
              </Button>
            </div>
            <div class="grid gap-2">
              <Input
                type="text"
                placeholder="Plaid client ID"
                autocomplete="off"
                value={byoClientId()}
                onInput={(e) => setByoClientId(e.currentTarget.value)}
              />
              <Input
                type="password"
                placeholder="Plaid secret (sealed in OS keychain)"
                autocomplete="off"
                value={byoSecret()}
                onInput={(e) => setByoSecret(e.currentTarget.value)}
              />
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={savingByo() || connecting()}
                onClick={() => void handleSaveByoCredentials()}
              >
                {status()?.hasByoCredentials
                  ? "Update local credentials"
                  : "Save local credentials"}
              </Button>
            </div>
          </div>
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
              <>
                <Button
                  type="button"
                  disabled={
                    loading() ||
                    connecting() ||
                    savingByo() ||
                    status()?.keychainAvailable === false
                  }
                  onClick={() => void handleConnect()}
                >
                  <Show when={connecting()}>
                    <Loader2 class="mr-2 h-4 w-4 animate-spin" />
                  </Show>
                  Connect bank (local)
                </Button>
                <Show when={!status() && errorMessage()}>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={loading()}
                    onClick={() => void refreshStatus(true)}
                  >
                    Try again
                  </Button>
                </Show>
              </>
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
