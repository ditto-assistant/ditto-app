import { removesListItem } from "@/lib/doubleClick"
import {
  Component,
  createEffect,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import {
  BookOpen,
  Cloud,
  FolderPlus,
  Laptop,
  Loader2,
  RefreshCw,
  Terminal,
  Trash2,
} from "lucide-solid"
import {
  authObsidianAccount,
  connectObsidianVault,
  deleteObsidianConnection,
  type ObsidianAuthVaultOption,
  type ObsidianConnection,
  testObsidianConnection,
} from "@/api/obsidian"
import {
  SettingsAppDialog,
  SettingsAppSection,
  type SettingsAppStatus,
  SettingsAppStatusPill,
} from "@/components/modals/Settings/SettingsAppShell"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { toUserFacingError } from "@/lib/errors"
import type { DesktopObsidianStatus } from "@/types/desktopCapabilities"

export const ObsidianGlyph: Component<{ class?: string }> = (props) => (
  <div
    class={
      props.class ??
      "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-purple-500/10 text-purple-400"
    }
    aria-hidden="true"
  >
    <BookOpen class="h-5 w-5" />
  </div>
)

export interface ObsidianAppDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  connections: ObsidianConnection[]
  loading?: boolean
  onRefresh: () => void | Promise<void>
}

export const ObsidianAppDialog: Component<ObsidianAppDialogProps> = (props) => {
  const t = useT()
  const auth = useAuth()
  const desktopApi = window.dittoDesktop?.capabilities

  // Cloud Headless Sync two-step auth state.
  const [step, setStep] = createSignal<"idle" | "signin" | "vault">("idle")
  const [email, setEmail] = createSignal("")
  const [password, setPassword] = createSignal("")
  const [mfaRequired, setMfaRequired] = createSignal(false)
  const [mfaCode, setMfaCode] = createSignal("")
  const [sessionToken, setSessionToken] = createSignal("")
  const [accountEmail, setAccountEmail] = createSignal("")
  const [remoteVaults, setRemoteVaults] = createSignal<
    ObsidianAuthVaultOption[]
  >([])
  const [selectedVaultId, setSelectedVaultId] = createSignal("")
  const [vaultPassword, setVaultPassword] = createSignal("")
  const [cloudBusy, setCloudBusy] = createSignal(false)
  const [testingId, setTestingId] = createSignal<string | null>(null)
  const [removingId, setRemovingId] = createSignal<string | null>(null)
  const [cloudError, setCloudError] = createSignal<string | null>(null)
  const [cloudNotice, setCloudNotice] = createSignal<string | null>(null)

  // Local Desktop adapter state.
  const [localStatus, setLocalStatus] =
    createSignal<DesktopObsidianStatus | null>(null)
  const [localBusy, setLocalBusy] = createSignal(false)
  const [localNotice, setLocalNotice] = createSignal<string | null>(null)
  const [localError, setLocalError] = createSignal<string | null>(null)

  const clearSecrets = () => {
    setPassword("")
    setMfaCode("")
    setVaultPassword("")
    setSessionToken("")
  }
  onCleanup(clearSecrets)

  const refreshLocal = async () => {
    const uid = auth.user()?.uid
    if (!uid || !desktopApi?.obsidianStatus) return
    try {
      const res = await desktopApi.obsidianStatus(uid)
      if (auth.user()?.uid !== uid) return
      if (res.ok) {
        setLocalStatus(res.value)
        setLocalError(null)
      } else {
        setLocalError(t(msg("Could not read local Obsidian status.")))
      }
    } catch {
      if (auth.user()?.uid === uid) {
        setLocalError(t(msg("Could not read local Obsidian status.")))
      }
    }
  }

  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) {
        clearSecrets()
        setStep("idle")
        setMfaRequired(false)
        setCloudError(null)
        setCloudNotice(null)
        setLocalError(null)
        setLocalNotice(null)
        return
      }
      const startUid = auth.user()?.uid
      void refreshLocal()
      void Promise.resolve(props.onRefresh()).catch(() => {
        if (auth.user()?.uid === startUid && props.open) {
          setCloudError(t(msg("Could not check Obsidian cloud connections.")))
        }
      })
    }
  )

  const selectedVault = () =>
    remoteVaults().find((v) => v.id === selectedVaultId())

  const overallStatus = (): SettingsAppStatus => {
    const hasCloud = props.connections.length > 0
    const hasLocal = Boolean(
      localStatus()?.enabled && localStatus()?.cloudConnected
    )
    if (
      props.connections.some(
        (c) => c.status === "error" || c.status === "needs_reauth"
      )
    ) {
      return "attention"
    }
    if (hasCloud || hasLocal) return "connected"
    return "available"
  }

  const handleSignIn = async (e: Event) => {
    e.preventDefault()
    if (cloudBusy()) return
    const startUid = auth.user()?.uid
    setCloudBusy(true)
    setCloudError(null)
    setCloudNotice(null)
    try {
      const res = await authObsidianAccount({
        email: email().trim(),
        password: password(),
        mfa: mfaCode().trim(),
      })
      if (auth.user()?.uid !== startUid) return
      if (res.err) {
        setCloudError(toUserFacingError(res.err).message)
        return
      }
      if (res.ok.mfaRequired) {
        setMfaRequired(true)
        setCloudNotice(
          t(msg("Enter the 2FA code from your authenticator app."))
        )
        return
      }
      setPassword("")
      setMfaCode("")
      setMfaRequired(false)
      setSessionToken(res.ok.sessionToken)
      setAccountEmail(res.ok.accountEmail || email().trim())
      setRemoteVaults(res.ok.vaults)
      setSelectedVaultId(res.ok.vaults[0]?.id ?? "")
      setVaultPassword("")
      setStep("vault")
    } catch (err) {
      if (auth.user()?.uid === startUid) {
        setCloudError(toUserFacingError(err).message)
      }
    } finally {
      setCloudBusy(false)
    }
  }

  const handleConnectVault = async (e: Event) => {
    e.preventDefault()
    if (cloudBusy() || !selectedVaultId()) return
    const startUid = auth.user()?.uid
    setCloudBusy(true)
    setCloudError(null)
    setCloudNotice(null)
    try {
      const res = await connectObsidianVault({
        sessionToken: sessionToken(),
        vaultId: selectedVaultId(),
        vaultPassword: vaultPassword(),
      })
      if (auth.user()?.uid !== startUid) return
      if (res.err) {
        setCloudError(toUserFacingError(res.err).message)
        return
      }
      clearSecrets()
      setStep("idle")
      setCloudNotice(
        t(msg("Connected {{vault}} for Obsidian Cloud Sync."), {
          vault: res.ok.vaultName,
        })
      )
      await props.onRefresh()
    } catch (err) {
      if (auth.user()?.uid === startUid) {
        setCloudError(toUserFacingError(err).message)
      }
    } finally {
      setCloudBusy(false)
    }
  }

  const handleTest = async (id: string) => {
    const startUid = auth.user()?.uid
    setTestingId(id)
    setCloudError(null)
    setCloudNotice(null)
    try {
      const res = await testObsidianConnection(id)
      if (auth.user()?.uid !== startUid) return
      if (res.err) {
        setCloudError(toUserFacingError(res.err).message)
        return
      }
      setCloudNotice(
        t(msg("Synced {{vault}} (version {{version}})."), {
          vault: res.ok.vaultName,
          version: String(res.ok.lastSyncVersion),
        })
      )
      await props.onRefresh()
    } catch (err) {
      if (auth.user()?.uid === startUid) {
        setCloudError(toUserFacingError(err).message)
      }
    } finally {
      setTestingId(null)
    }
  }

  const handleDelete = async (id: string) => {
    const startUid = auth.user()?.uid
    setRemovingId(id)
    setCloudError(null)
    setCloudNotice(null)
    try {
      const res = await deleteObsidianConnection(id)
      if (auth.user()?.uid !== startUid) return
      if (res.err) {
        setCloudError(toUserFacingError(res.err).message)
        return
      }
      await props.onRefresh()
    } catch (err) {
      if (auth.user()?.uid === startUid) {
        setCloudError(toUserFacingError(err).message)
      }
    } finally {
      setRemovingId(null)
    }
  }

  const handleToggleLocal = async (enabled: boolean) => {
    const uid = auth.user()?.uid
    if (!uid || !desktopApi?.obsidianSetEnabled || localBusy()) return
    setLocalBusy(true)
    setLocalError(null)
    try {
      const res = await desktopApi.obsidianSetEnabled(
        uid,
        enabled,
        localStatus()?.mode
      )
      await refreshLocal()
      if (auth.user()?.uid === uid && !res.ok) {
        setLocalError(t(msg("Could not update local Obsidian access.")))
      }
    } catch {
      if (auth.user()?.uid === uid) {
        setLocalError(t(msg("Could not update local Obsidian access.")))
      }
    } finally {
      setLocalBusy(false)
    }
  }

  const handleInstallCli = async () => {
    const uid = auth.user()?.uid
    if (!uid || !desktopApi?.obsidianInstallCli || localBusy()) return
    setLocalBusy(true)
    setLocalError(null)
    setLocalNotice(null)
    try {
      const res = await desktopApi.obsidianInstallCli(uid)
      await refreshLocal()
      if (auth.user()?.uid !== uid) return
      if (res.ok) setLocalNotice(res.value.message)
      else setLocalError(t(msg("Could not register the Obsidian CLI.")))
    } catch {
      if (auth.user()?.uid === uid) {
        setLocalError(t(msg("Could not register the Obsidian CLI.")))
      }
    } finally {
      setLocalBusy(false)
    }
  }

  const handleAddLocalVault = async () => {
    const uid = auth.user()?.uid
    if (!uid || !desktopApi?.obsidianChooseVault || localBusy()) return
    setLocalBusy(true)
    setLocalError(null)
    try {
      const res = await desktopApi.obsidianChooseVault(uid)
      await refreshLocal()
      if (auth.user()?.uid === uid && !res.ok) {
        setLocalError(t(msg("Could not add that Obsidian vault.")))
      }
    } catch {
      if (auth.user()?.uid === uid) {
        setLocalError(t(msg("Could not add that Obsidian vault.")))
      }
    } finally {
      setLocalBusy(false)
    }
  }

  const handleRemoveLocalVault = async (vaultId: string) => {
    const uid = auth.user()?.uid
    if (!uid || !desktopApi?.obsidianRemoveVault || localBusy()) return
    setLocalBusy(true)
    setLocalError(null)
    try {
      const res = await desktopApi.obsidianRemoveVault(uid, vaultId)
      await refreshLocal()
      if (auth.user()?.uid === uid && !res.ok) {
        setLocalError(t(msg("Could not remove that Obsidian vault.")))
      }
    } catch {
      if (auth.user()?.uid === uid) {
        setLocalError(t(msg("Could not remove that Obsidian vault.")))
      }
    } finally {
      setLocalBusy(false)
    }
  }

  return (
    <SettingsAppDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      icon={<ObsidianGlyph />}
      name="Obsidian"
      description={
        <T>
          Connect Obsidian vaults as an MCP toolset via Cloud Headless Sync or
          locally in Ditto Desktop.
        </T>
      }
      status={overallStatus()}
    >
      <SettingsAppSection
        title={
          <span class="inline-flex items-center gap-1.5">
            <Cloud class="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <T>Cloud Headless Sync</T>
          </span>
        }
        description={
          <T>
            Works on web, mobile, and desktop using Obsidian Sync. Ditto never
            stores your Obsidian account password and encrypts sync keys with
            AES-256-GCM.
          </T>
        }
      >
        <Show when={cloudError()}>
          {(err) => (
            <div
              class="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              role="alert"
            >
              {err()}
            </div>
          )}
        </Show>
        <Show when={cloudNotice()}>
          {(note) => (
            <div
              class="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
              role="status"
            >
              {note()}
            </div>
          )}
        </Show>

        <Show when={props.connections.length > 0}>
          <div class="space-y-2">
            <For each={props.connections}>
              {(conn) => (
                <div class="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-2">
                      <span class="truncate text-sm font-medium">
                        {conn.vaultName}
                      </span>
                      <Badge variant="outline" class="text-[10px]">
                        {t(msg("v{{version}} E2EE"), {
                          version: String(conn.encryptionVersion),
                        })}
                      </Badge>
                    </div>
                    <p class="truncate text-xs text-muted-foreground">
                      {conn.region ? `${conn.region} · ` : ""}
                      {t(msg("Sync v{{version}}"), {
                        version: String(conn.lastSyncVersion),
                      })}
                    </p>
                  </div>
                  <div class="flex shrink-0 items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={testingId() === conn.id}
                      onClick={() => void handleTest(conn.id)}
                    >
                      <Show
                        when={testingId() === conn.id}
                        fallback={<RefreshCw class="h-3.5 w-3.5" />}
                      >
                        <Loader2 class="h-3.5 w-3.5 animate-spin" />
                      </Show>
                      <span class="ml-1">
                        <T>Test sync</T>
                      </span>
                    </Button>
                    <Button
                      ref={removesListItem}
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={removingId() === conn.id}
                      aria-label={t(msg("Disconnect {{vault}}"), {
                        vault: conn.vaultName,
                      })}
                      onClick={() => void handleDelete(conn.id)}
                    >
                      <Trash2 class="h-3.5 w-3.5 text-destructive" />
                    </Button>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>

        <Show when={step() === "idle"}>
          <Button
            type="button"
            variant={props.connections.length > 0 ? "outline" : "default"}
            onClick={() => {
              setCloudError(null)
              setCloudNotice(null)
              setStep("signin")
            }}
          >
            <T>Connect cloud vault</T>
          </Button>
        </Show>

        <Show when={step() === "signin"}>
          <form
            class="space-y-3 rounded-lg border border-border p-3"
            onSubmit={handleSignIn}
          >
            <div class="space-y-1">
              <label
                class="mb-2 block text-xs font-medium"
                for="obsidian-email"
              >
                <T>Obsidian account email</T>
              </label>
              <Input
                id="obsidian-email"
                type="email"
                required
                autocomplete="username"
                value={email()}
                onInput={(e) => setEmail(e.currentTarget.value)}
                placeholder="you@example.com"
              />
            </div>
            <div class="space-y-1">
              <label
                class="mb-2 block text-xs font-medium"
                for="obsidian-password"
              >
                <T>Obsidian account password</T>
              </label>
              <Input
                id="obsidian-password"
                type="password"
                required
                autocomplete="current-password"
                value={password()}
                onInput={(e) => setPassword(e.currentTarget.value)}
              />
            </div>
            <Show when={mfaRequired()}>
              <div class="space-y-1">
                <label
                  class="mb-2 block text-xs font-medium"
                  for="obsidian-mfa"
                >
                  <T>2FA code</T>
                </label>
                <Input
                  id="obsidian-mfa"
                  type="text"
                  inputmode="numeric"
                  autocomplete="one-time-code"
                  value={mfaCode()}
                  onInput={(e) => setMfaCode(e.currentTarget.value)}
                  placeholder="123456"
                />
              </div>
            </Show>
            <div class="flex items-center gap-2">
              <Button type="submit" disabled={cloudBusy()}>
                <Show when={cloudBusy()}>
                  <Loader2 class="mr-1.5 h-3.5 w-3.5 animate-spin" />
                </Show>
                <T>Continue</T>
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  clearSecrets()
                  setMfaRequired(false)
                  setStep("idle")
                }}
              >
                <T>Cancel</T>
              </Button>
            </div>
          </form>
        </Show>

        <Show when={step() === "vault"}>
          <form
            class="space-y-3 rounded-lg border border-border p-3"
            onSubmit={handleConnectVault}
          >
            <p class="text-xs text-muted-foreground">
              {t(
                msg(
                  "Signed in as {{email}}. Choose a synced vault to connect."
                ),
                {
                  email: accountEmail(),
                }
              )}
            </p>
            <Show
              when={remoteVaults().length > 0}
              fallback={
                <p class="text-xs text-muted-foreground">
                  <T>
                    No remote Obsidian Sync vaults were found on this account.
                  </T>
                </p>
              }
            >
              <div class="space-y-1">
                <label
                  class="mb-2 block text-xs font-medium"
                  for="obsidian-vault-select"
                >
                  <T>Remote vault</T>
                </label>
                <select
                  id="obsidian-vault-select"
                  class="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                  value={selectedVaultId()}
                  onChange={(e) => {
                    setSelectedVaultId(e.currentTarget.value)
                    setVaultPassword("")
                  }}
                >
                  <For each={remoteVaults()}>
                    {(v) => (
                      <option value={v.id}>
                        {v.name}
                        {v.shared ? ` (${t(msg("shared"))})` : ""}
                        {v.region ? ` · ${v.region}` : ""}
                      </option>
                    )}
                  </For>
                </select>
              </div>
              <Show
                when={selectedVault() && !selectedVault()!.managedEncryption}
              >
                <div class="space-y-1">
                  <label
                    class="mb-2 block text-xs font-medium"
                    for="obsidian-vault-password"
                  >
                    <T>Vault encryption password</T>
                  </label>
                  <Input
                    id="obsidian-vault-password"
                    type="password"
                    required
                    value={vaultPassword()}
                    onInput={(e) => setVaultPassword(e.currentTarget.value)}
                    placeholder={t(msg("End-to-end encryption password"))}
                  />
                </div>
              </Show>
            </Show>
            <div class="flex items-center gap-2">
              <Button
                type="submit"
                disabled={cloudBusy() || remoteVaults().length === 0}
              >
                <Show when={cloudBusy()}>
                  <Loader2 class="mr-1.5 h-3.5 w-3.5 animate-spin" />
                </Show>
                <T>Connect vault</T>
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  clearSecrets()
                  setStep("idle")
                }}
              >
                <T>Cancel</T>
              </Button>
            </div>
          </form>
        </Show>
      </SettingsAppSection>

      <SettingsAppSection
        title={
          <span class="inline-flex items-center gap-1.5">
            <Laptop class="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <T>Local Desktop (Obsidian CLI)</T>
          </span>
        }
        description={
          <T>
            Work directly with vaults on this computer in Ditto Desktop using
            the official Obsidian CLI or local vault files.
          </T>
        }
      >
        <Show
          when={desktopApi?.obsidianStatus}
          fallback={
            <p class="text-xs text-muted-foreground">
              <T>
                Open Ditto Desktop to detect the Obsidian CLI and connect local
                vaults on your computer.
              </T>
            </p>
          }
        >
          <Show when={localError()}>
            {(err) => (
              <div
                class="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                role="alert"
              >
                {err()}
              </div>
            )}
          </Show>
          <Show when={localNotice()}>
            {(note) => (
              <div
                class="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
                role="status"
              >
                {note()}
              </div>
            )}
          </Show>

          <div class="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="text-sm font-medium">
                  <T>Enable local Obsidian tools</T>
                </span>
                <SettingsAppStatusPill
                  status={
                    localStatus()?.enabled && localStatus()?.cloudConnected
                      ? "connected"
                      : localStatus()?.enabled
                        ? "pending"
                        : "available"
                  }
                  availableLabel={<T>Off</T>}
                />
              </div>
              <p class="text-xs text-muted-foreground">
                <Show
                  when={localStatus()?.cliInstalled}
                  fallback={
                    <T>
                      Obsidian CLI not detected yet; local vault files still
                      work automatically.
                    </T>
                  }
                >
                  {t(msg("Obsidian CLI detected at {{path}}"), {
                    path: localStatus()!.cliPath,
                  })}
                </Show>
              </p>
            </div>
            <Switch
              aria-label={t(msg("Enable local Obsidian tools"))}
              checked={localStatus()?.enabled ?? false}
              disabled={localBusy()}
              onChange={(checked) => void handleToggleLocal(checked)}
            />
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <Show
              when={
                !localStatus()?.cliInstalled || localStatus()?.canInstallCli
              }
            >
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={localBusy()}
                onClick={() => void handleInstallCli()}
              >
                <Terminal class="mr-1.5 h-3.5 w-3.5" />
                <T>Detect / install Obsidian CLI</T>
              </Button>
            </Show>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={localBusy()}
              onClick={() => void handleAddLocalVault()}
            >
              <FolderPlus class="mr-1.5 h-3.5 w-3.5" />
              <T>Add vault folder</T>
            </Button>
          </div>

          <Show when={(localStatus()?.vaults.length ?? 0) > 0}>
            <div class="space-y-1.5">
              <For each={localStatus()?.vaults ?? []}>
                {(vault) => (
                  <div class="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-xs">
                    <div class="min-w-0">
                      <div class="flex items-center gap-1.5">
                        <span class="truncate font-medium">{vault.name}</span>
                        <Badge variant="outline" class="text-[10px]">
                          {vault.source === "obsidian"
                            ? t(msg("Auto-detected"))
                            : t(msg("Added"))}
                        </Badge>
                      </div>
                      <p class="truncate text-muted-foreground">{vault.path}</p>
                    </div>
                    <Show when={vault.source === "custom"}>
                      <Button
                        ref={removesListItem}
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={t(msg("Remove {{vault}}"), {
                          vault: vault.name,
                        })}
                        onClick={() => void handleRemoveLocalVault(vault.id)}
                      >
                        <Trash2 class="h-3.5 w-3.5 text-muted-foreground" />
                      </Button>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </Show>
      </SettingsAppSection>
    </SettingsAppDialog>
  )
}
