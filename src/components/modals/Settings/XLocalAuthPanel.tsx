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
import { Switch } from "@/components/ui/switch"
import { T, type TranslateFn, useT } from "@/i18n"
import { SiTwitter } from "@/lib/brand-icons"
import {
  describeStorageBackend,
  describeXCapabilities,
  formatXAccountLabel,
  xLocalAuthClient,
  type XLocalDisconnectOutcome,
  type XLocalStatus,
  type XWriteApprovalMode,
} from "@/lib/xLocalAuth"
import {
  clearXLocalChatAccounts,
  noteXLocalStatusForChat,
} from "@/desktop/xLocalChatAccounts"

export interface XLocalAuthPanelProps {
  /** Optional status change callback so parent catalog rows stay in sync. */
  readonly onStatusChange?: (status: XLocalStatus | null) => void
}

function errorMessageForCode(code: string, t: TranslateFn): string {
  switch (code) {
    case "unavailable":
      return t(
        "OS keychain encryption is unavailable on this computer, so Ditto cannot store your X session securely."
      )
    case "cancelled":
      return t("X sign-in was cancelled.")
    case "timeout":
      return t(
        "X sign-in timed out. Try again and finish signing in inside the browser window."
      )
    case "requires_desktop":
      return t(
        "Connecting X requires Ditto Desktop so your x.com session stays in your computer's Keychain and never leaves your device."
      )
    case "approval_required":
      return t("X write approval is required before this action can run.")
    case "user_presence_unavailable":
      return t(
        "Hardware-backed user presence (Touch ID) is not available on this computer."
      )
    case "user_presence_denied":
      return t("Biometric confirmation was cancelled.")
    case "disallowed_host":
      return t("Blocked an unexpected endpoint host.")
    case "already_in_progress":
      return t(
        "An X sign-in window is already open. Finish or cancel it first."
      )
    case "not_connected":
      return t(
        "Your local X session is no longer connected. Reconnect X and try again."
      )
    case "stopped":
      return t(
        "Ditto Desktop is shutting down, so local X actions are stopped."
      )
    case "unauthorized":
      return t("Ditto Desktop refused this local X action.")
    default:
      return t("Could not complete this X action. Try again.")
  }
}

export const XLocalAuthPanel: Component<XLocalAuthPanelProps> = (props) => {
  const t = useT()
  const flagEnabled = useFeature(FLAG_X_LOCAL_AUTH)
  const [status, setStatus] = createSignal<XLocalStatus | null>(null)
  const [loading, setLoading] = createSignal(false)
  const [connecting, setConnecting] = createSignal(false)
  const [disconnecting, setDisconnecting] = createSignal(false)
  const [savingPolicy, setSavingPolicy] = createSignal(false)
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
      const res = await xLocalAuthClient.status()
      if (res.ok) {
        setStatus(res.value)
        props.onStatusChange?.(res.value)
        noteXLocalStatusForChat(res.value)
      } else {
        setErrorMessage(errorMessageForCode(res.code, t))
      }
    } catch {
      setErrorMessage(errorMessageForCode("failed", t))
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

  const capabilities = createMemo(() =>
    describeXCapabilities(status()?.policy, t)
  )

  const [connectAttempt, setConnectAttempt] = createSignal(0)

  const handleConnect = async () => {
    const attempt = connectAttempt() + 1
    setConnectAttempt(attempt)
    setConnecting(true)
    setErrorMessage(null)
    setDisconnectNotice(null)
    try {
      const res = await xLocalAuthClient.connect()
      if (attempt !== connectAttempt()) return
      if (res.ok) {
        setStatus(res.value)
        props.onStatusChange?.(res.value)
        noteXLocalStatusForChat(res.value)
      } else {
        setErrorMessage(errorMessageForCode(res.code, t))
      }
    } catch {
      if (attempt === connectAttempt()) {
        setErrorMessage(errorMessageForCode("failed", t))
      }
    } finally {
      if (attempt === connectAttempt()) {
        setConnecting(false)
      }
    }
  }

  const handleCancel = async () => {
    setConnectAttempt((n) => n + 1)
    try {
      const res = await xLocalAuthClient.cancel()
      if (!res.ok) {
        setErrorMessage(errorMessageForCode(res.code, t))
      }
    } catch {
      setErrorMessage(errorMessageForCode("failed", t))
    } finally {
      setConnecting(false)
    }
  }

  const busy = () =>
    connecting() || disconnecting() || savingPolicy() || loading()
  const selectAccount = async (id: string) => {
    setSavingPolicy(true)
    setErrorMessage(null)
    setDisconnectNotice(null)
    try {
      const result = await xLocalAuthClient.selectAccount(id)
      if (!result.ok) {
        setErrorMessage(errorMessageForCode(result.code, t))
        return
      }
      setStatus(result.value)
      props.onStatusChange?.(result.value)
      noteXLocalStatusForChat(result.value)
    } finally {
      setSavingPolicy(false)
    }
  }

  const handleDisconnect = async () => {
    setDisconnecting(true)
    setErrorMessage(null)
    setDisconnectNotice(null)
    try {
      const res = await xLocalAuthClient.disconnect(status()?.account?.id)
      if (res.ok) {
        // The session is gone: chat stops offering it now, even if the status
        // read below fails.
        clearXLocalChatAccounts()
        const outcome: XLocalDisconnectOutcome = res.value
        setDisconnectNotice(
          outcome.revokedRemotely
            ? t(
                "Disconnected and signed out your session on X. Other accounts stay connected."
              )
            : t(
                "Removed this local X session. X could not be reached to confirm remote logout — you can also sign out of this session in X Settings."
              )
        )
        await refreshStatus(true)
      } else {
        setErrorMessage(errorMessageForCode(res.code, t))
      }
    } catch {
      setErrorMessage(errorMessageForCode("failed", t))
    } finally {
      setDisconnecting(false)
    }
  }

  const handleUpdatePolicy = async (patch: {
    requireUserPresence?: boolean
    writeApprovalMode?: XWriteApprovalMode
  }) => {
    setSavingPolicy(true)
    setErrorMessage(null)
    try {
      const res = await xLocalAuthClient.updatePolicy({
        ...patch,
        accountId: status()?.account?.id,
      })
      if (res.ok) {
        setStatus(res.value)
        props.onStatusChange?.(res.value)
        noteXLocalStatusForChat(res.value)
      } else {
        setErrorMessage(errorMessageForCode(res.code, t))
      }
    } catch {
      setErrorMessage(errorMessageForCode("failed", t))
    } finally {
      setSavingPolicy(false)
    }
  }

  return (
    <Show when={flagEnabled()}>
      <div class="space-y-4" data-testid="x-local-auth-panel">
        <div class="flex items-start gap-3 rounded-xl border border-border bg-muted/30 p-3.5">
          <Lock class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <div class="space-y-1 text-xs text-muted-foreground">
            <p class="font-medium text-foreground">
              <T>Device-only X browser session</T>
            </p>
            <p>
              <T>
                Sign in directly to x.com inside an isolated local browser
                window. There is no X Developer App and no X API fees. Your
                session cookies stay sealed in this computer&apos;s Keychain and
                never reach Ditto servers.
              </T>
            </p>
            <Show when={status()}>
              {(current) => (
                <p class="text-[11px] text-muted-foreground/90">
                  {t("Storage: {{backend}}", {
                    backend: describeStorageBackend(
                      current().storageBackend,
                      t
                    ),
                  })}
                </p>
              )}
            </Show>
          </div>
        </div>

        <Show when={loading() && !status()}>
          <div class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            <span>
              <T>Checking local X session…</T>
            </span>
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
                    <For each={current().accounts}>
                      {(account) => (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy()}
                          onClick={() => void selectAccount(account.id)}
                        >
                          <T>Use saved account</T>{" "}
                          {formatXAccountLabel(account.username, t)}
                        </Button>
                      )}
                    </For>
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
                        ? t("Waiting for x.com sign-in…")
                        : t("Connect X on this computer")}
                    </Button>
                    <Show when={connecting()}>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleCancel()}
                      >
                        <T>Cancel</T>
                      </Button>
                    </Show>
                    <Show when={!current().supported}>
                      <p class="w-full text-xs text-muted-foreground">
                        <T>
                          Open Ditto Desktop to sign in locally to x.com with
                          device-only Keychain storage.
                        </T>
                      </p>
                    </Show>
                    <Show
                      when={current().supported && !current().vaultAvailable}
                    >
                      <p class="w-full text-xs text-destructive">
                        <T>
                          OS keychain encryption is unavailable on this
                          computer. Ditto refuses to save X session cookies in
                          plaintext.
                        </T>
                      </p>
                    </Show>
                  </div>
                }
              >
                <div class="space-y-3">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <Show when={(current().accounts?.length ?? 0) > 1}>
                      <label class="flex items-center gap-2 text-sm">
                        <T>Default X account</T>
                        <select
                          class="rounded-lg border border-border bg-background px-2 py-1.5"
                          disabled={busy()}
                          value={current().account!.id}
                          onChange={(event) => {
                            const id = event.currentTarget.value
                            event.currentTarget.value = current().account!.id
                            void selectAccount(id)
                          }}
                        >
                          <For each={current().accounts}>
                            {(account) => (
                              <option value={account.id}>
                                {formatXAccountLabel(account.username, t)}
                              </option>
                            )}
                          </For>
                        </select>
                      </label>
                    </Show>
                    <Show
                      when={connecting()}
                      fallback={
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy()}
                          onClick={() => void handleConnect()}
                        >
                          <T>Add X account</T>
                        </Button>
                      }
                    >
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void handleCancel()}
                      >
                        <T>Cancel sign-in</T>
                      </Button>
                    </Show>
                  </div>
                  <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3.5">
                    <div class="flex items-center gap-3">
                      <span class="flex h-9 w-9 items-center justify-center rounded-full border bg-muted text-foreground">
                        <SiTwitter class="h-4 w-4" />
                      </span>
                      <div>
                        <div class="flex items-center gap-2">
                          <span class="text-sm font-medium text-foreground">
                            {/* The twid fallback stores `id:<n>` when X
                                would not say the handle; never show it as
                                an @handle. */}
                            {formatXAccountLabel(
                              current().account!.username,
                              t
                            )}
                          </span>
                          <Badge variant="secondary" class="text-[11px]">
                            <T>Local Keychain</T>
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
                      disabled={busy()}
                      onClick={() => void handleDisconnect()}
                    >
                      <Show
                        when={disconnecting()}
                        fallback={<Unlink class="h-3.5 w-3.5" />}
                      >
                        <Loader2 class="h-3.5 w-3.5 animate-spin" />
                      </Show>
                      {disconnecting()
                        ? t("Disconnecting…")
                        : t("Disconnect X")}
                    </Button>
                  </div>

                  <div class="space-y-3 rounded-xl border border-border p-3.5 text-xs">
                    <div class="flex items-center justify-between gap-3">
                      <div class="space-y-0.5">
                        <p class="font-medium text-foreground">
                          <T>Allow autonomous X actions</T>
                        </p>
                        <p class="text-muted-foreground">
                          <T>
                            Off by default (approval card shown for every post,
                            media upload, and DM). Turn on if you want an agent
                            to run this X account unattended while Ditto Desktop
                            is open.
                          </T>
                        </p>
                      </div>
                      <Switch
                        aria-label={t("Allow autonomous X actions")}
                        checked={
                          current().policy.writeApprovalMode ===
                          "allow_autonomous"
                        }
                        disabled={busy()}
                        onChange={(checked) =>
                          void handleUpdatePolicy({
                            writeApprovalMode: checked
                              ? "allow_autonomous"
                              : "always_ask",
                          })
                        }
                      />
                    </div>

                    <div class="flex items-center justify-between gap-3 border-t border-border/60 pt-3">
                      <div class="space-y-0.5">
                        <p class="font-medium text-foreground">
                          <T>Require Touch ID before posting (optional)</T>
                        </p>
                        <p class="text-muted-foreground">
                          {current().userPresenceSupported
                            ? t(
                                "Prompt hardware-backed user presence before mutating X actions. Leave off for unattended/bot-run accounts."
                              )
                            : t(
                                "Touch ID hardware presence is not available on this device."
                              )}
                        </p>
                      </div>
                      <Switch
                        aria-label={t("Require Touch ID before posting")}
                        checked={current().policy.requireUserPresence}
                        disabled={busy() || !current().userPresenceSupported}
                        onChange={(checked) =>
                          void handleUpdatePolicy({
                            requireUserPresence: checked,
                          })
                        }
                      />
                    </div>
                  </div>
                </div>
              </Show>

              <div class="space-y-2">
                <div class="flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <Shield class="h-3.5 w-3.5 text-muted-foreground" />
                  <span>
                    <T>What this connection can do</T>
                  </span>
                </div>
                <ul class="space-y-2">
                  <For each={capabilities()}>
                    {(cap) => (
                      <li class="rounded-lg border border-border/80 bg-background p-2.5 text-xs">
                        <div class="flex flex-wrap items-center justify-between gap-2">
                          <span class="font-medium text-foreground">
                            {cap.label}
                          </span>
                          <Show when={cap.writeAction}>
                            <Badge variant="outline" class="text-[10px]">
                              {current().policy.writeApprovalMode ===
                              "allow_autonomous"
                                ? t("Autonomous allowed")
                                : t("Approval card required")}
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
