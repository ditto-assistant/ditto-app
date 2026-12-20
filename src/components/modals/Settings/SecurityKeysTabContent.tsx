import { createSignal, For, onSettled, Show } from "solid-js"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { queryData } from "@/lib/queryData"
import { useAuth } from "@/hooks/useAuth"
import { toUserFacingError } from "@/lib/errors"
import { toast } from "@/lib/toast"
import {
  formatPasskeyError,
  getDesktopSecurityKeyServerStatus,
  isBundledDesktopPasskeyUnsupported,
  listPasskeys,
  registerNewPasskey,
  removePasskeyWithStepUp,
  renamePasskey,
  type UserPasskey,
} from "@/api/passkeys"
import { isNativePlatform } from "@/lib/platform"
import { shareableAppOrigin } from "@/lib/spaceLink"
import { isWebAuthnSupported } from "@/lib/webauthn"
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Switch } from "@/components/ui/switch"
import { ModalButton } from "@/components/ui/buttons/ModalButton"
import {
  Check,
  KeyRound,
  Link2,
  Pencil,
  Trash2,
} from "@/components/shell/AppIcons"
import { msg, T, useT } from "@/i18n"
import { LockedSubjectsSettings } from "@/components/subjects/LockedSubjectsSettings"
import type { DesktopSecurityKeyBridgeStatus } from "@/types/desktop"

const PASSKEYS_QUERY_KEY = ["v5-passkeys"] as const
const DESKTOP_SK_STATUS_QUERY_KEY = ["v5-desktop-security-keys-status"] as const

function CopyDeepLinkButton(props: { sectionId: string; label: string }) {
  const [copied, setCopied] = createSignal(false)

  const copyLink = async () => {
    if (typeof window === "undefined") return
    const url = `${shareableAppOrigin()}/settings?id=${encodeURIComponent(props.sectionId)}`
    try {
      await navigator.clipboard?.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard unavailable in restricted contexts.
    }
  }

  return (
    <button
      type="button"
      onClick={() => void copyLink()}
      aria-label={props.label}
      title={props.label}
      class="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      data-testid={`copy-link-${props.sectionId}`}
    >
      <Show when={copied()} fallback={<Link2 size={14} />}>
        <Check size={14} />
      </Show>
    </button>
  )
}

function formatPasskeyDate(iso?: string | null): string {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  })
}

export default function SecurityKeysTabContent() {
  const t = useT()
  const auth = useAuth()
  const queryClient = useQueryClient()
  const desktopApi = window.dittoDesktop?.securityKeyBridge
  const nativeMobile = isNativePlatform()
  const bundledDesktopPasskeysUnsupported = isBundledDesktopPasskeyUnsupported()
  const passkeyManagementDisabled =
    nativeMobile || bundledDesktopPasskeysUnsupported
  const webAuthnAvailable = !passkeyManagementDisabled && isWebAuthnSupported()
  const canOpenWindow =
    bundledDesktopPasskeysUnsupported &&
    !!window.dittoDesktop?.openPasskeySettings
  const openPasskeySettings = async () => {
    if (canOpenWindow) {
      try {
        if (await window.dittoDesktop?.openPasskeySettings?.()) return
      } catch {
        /* Browser fallback below. */
      }
    }
    await openPasskeysInBrowser()
  }
  const openPasskeysInBrowser = async () => {
    const url = `${shareableAppOrigin()}/settings/security-keys`
    if (window.dittoDesktop?.openExternal) {
      try {
        const result = await window.dittoDesktop.openExternal(url)
        if (!result?.ok) {
          toast.error(t(msg("Could not open heyditto.ai in your browser.")))
        }
      } catch {
        toast.error(t(msg("Could not open heyditto.ai in your browser.")))
      }
    } else {
      window.open(url, "_blank", "noopener,noreferrer")
    }
  }

  // Desktop hardware security key bridge state (only when running inside Ditto Desktop).
  const [desktopStatus, setDesktopStatus] =
    createSignal<DesktopSecurityKeyBridgeStatus>()
  const [desktopStatusError, setDesktopStatusError] = createSignal(false)
  const [toggleBusy, setToggleBusy] = createSignal(false)
  const [toggleError, setToggleError] = createSignal(false)

  const loadDesktopStatus = async () => {
    if (!desktopApi) return
    setDesktopStatusError(false)
    try {
      const result = await desktopApi.status()
      if (result?.ok) {
        setDesktopStatus(result.value)
      } else {
        setDesktopStatusError(true)
      }
    } catch {
      setDesktopStatusError(true)
    }
  }

  onSettled(() => {
    if (!desktopApi) return
    void loadDesktopStatus()
    return desktopApi.onStatus((next) => {
      setDesktopStatusError(false)
      setDesktopStatus(next)
    })
  })

  // Server-side status (useful when viewing Settings from web/mobile to see if Ditto Desktop is linked).
  const serverStatusQuery = useQuery(() => ({
    queryKey: [...DESKTOP_SK_STATUS_QUERY_KEY, auth.user()?.uid ?? ""],
    enabled: Boolean(auth.user()?.uid) && !desktopApi,
    queryFn: async () => {
      const res = await getDesktopSecurityKeyServerStatus()
      if (res.err) throw res.err
      return res.ok
    },
    staleTime: 15_000,
  }))

  // Passkeys registered on this Ditto account.
  const passkeysQuery = useQuery(() => ({
    queryKey: [...PASSKEYS_QUERY_KEY, auth.user()?.uid ?? ""],
    enabled: Boolean(auth.user()?.uid),
    queryFn: async () => {
      const res = await listPasskeys()
      if (res.err) throw res.err
      return res.ok.passkeys
    },
    staleTime: 30_000,
  }))

  // Browser registration uses the real HTTPS origin. Re-read the signed-in
  // account on return, including when the list is still within staleTime.
  onSettled(() => {
    if (!bundledDesktopPasskeysUnsupported) return
    const refresh = () => {
      if (auth.user()?.uid) void passkeysQuery.refetch()
    }
    window.addEventListener("focus", refresh)
    return () => window.removeEventListener("focus", refresh)
  })

  const [addingPasskey, setAddingPasskey] = createSignal(false)
  const [passkeyError, setPasskeyError] = createSignal("")
  const [editingId, setEditingId] = createSignal<string | null>(null)
  const [editingName, setEditingName] = createSignal("")
  const [mutatingId, setMutatingId] = createSignal<string | null>(null)

  const handleToggleHardwareKeys = async (enabled: boolean) => {
    if (!desktopApi || toggleBusy()) return
    setToggleBusy(true)
    setToggleError(false)
    try {
      const res = await desktopApi.setEnabled(enabled)
      if (res?.ok) {
        setDesktopStatus(res.value)
      } else {
        setToggleError(true)
      }
    } catch {
      setToggleError(true)
    } finally {
      setToggleBusy(false)
    }
  }

  const handleAddPasskey = async () => {
    if (addingPasskey() || !webAuthnAvailable) return
    setAddingPasskey(true)
    setPasskeyError("")
    try {
      const res = await registerNewPasskey()
      if (res.err) {
        setPasskeyError(formatPasskeyError(res.err, t).message)
        return
      }
      toast.success(t(msg("Passkey added.")))
      await queryClient.invalidateQueries({
        queryKey: [...PASSKEYS_QUERY_KEY],
      })
    } catch (err) {
      setPasskeyError(formatPasskeyError(err, t).message)
    } finally {
      setAddingPasskey(false)
    }
  }

  const startRename = (pk: UserPasskey) => {
    setEditingId(pk.id)
    setEditingName(pk.name)
    setPasskeyError("")
  }

  const commitRename = async (passkeyId: string) => {
    const trimmed = editingName().trim()
    if (!trimmed || mutatingId()) return
    setMutatingId(passkeyId)
    setPasskeyError("")
    try {
      const res = await renamePasskey(passkeyId, trimmed)
      if (res.err) {
        setPasskeyError(toUserFacingError(res.err, t).message)
        return
      }
      setEditingId(null)
      toast.success(t(msg("Passkey renamed.")))
      await queryClient.invalidateQueries({
        queryKey: [...PASSKEYS_QUERY_KEY],
      })
    } finally {
      setMutatingId(null)
    }
  }

  const handleDeletePasskey = async (passkeyId: string) => {
    if (mutatingId() || passkeyManagementDisabled) return
    setMutatingId(passkeyId)
    setPasskeyError("")
    try {
      const res = await removePasskeyWithStepUp(passkeyId)
      if (res.err) {
        setPasskeyError(formatPasskeyError(res.err, t).message)
        return
      }
      if (editingId() === passkeyId) setEditingId(null)
      toast.success(t(msg("Passkey removed.")))
      await queryClient.invalidateQueries({
        queryKey: [...PASSKEYS_QUERY_KEY],
      })
    } finally {
      setMutatingId(null)
    }
  }

  const passkeys = () => queryData(passkeysQuery) ?? []
  const serverStatus = () => queryData(serverStatusQuery)
  const hardwareKeysLabel = () => t(msg("Use hardware security keys"))

  const desktopUnsupported = () =>
    Boolean(desktopStatus() && !desktopStatus()!.supported)

  return (
    <SettingsPage class="space-y-6" data-testid="security-keys-settings">
      <SettingsGroup title={t(msg("Security key"))}>
        <div class="space-y-2" data-testid="hardware-security-keys-section">
          <SettingsRow
            title={
              <span class="inline-flex items-center gap-1.5">
                <span>{hardwareKeysLabel()}</span>
                <CopyDeepLinkButton
                  sectionId="security-keys"
                  label={t(msg("Copy link to Security key settings"))}
                />
              </span>
            }
            description={t(
              msg(
                "Allow Ditto to use a security key (such as a YubiKey) connected to your computer. You'll be asked to approve each use."
              )
            )}
            action={
              <Switch
                aria-label={hardwareKeysLabel()}
                checked={
                  desktopApi
                    ? Boolean(
                        desktopStatus()?.supported && desktopStatus()?.enabled
                      )
                    : Boolean(serverStatus()?.connected)
                }
                disabled={
                  !desktopApi ||
                  toggleBusy() ||
                  !desktopStatus() ||
                  desktopUnsupported()
                }
                class="min-h-11 min-w-11 justify-center"
                onChange={(enabled) => void handleToggleHardwareKeys(enabled)}
              />
            }
          />

          <Show when={desktopApi}>
            <Show when={desktopStatusError() && !desktopStatus()}>
              <div
                role="alert"
                class="flex items-center justify-between gap-3 text-sm text-destructive"
              >
                <span>
                  <T>
                    Couldn&apos;t load desktop security key status. Try again.
                  </T>
                </span>
                <ModalButton
                  size="sm"
                  variant="secondary"
                  onClick={() => void loadDesktopStatus()}
                >
                  <T>Retry</T>
                </ModalButton>
              </div>
            </Show>
            <p
              class="text-sm text-muted-foreground"
              role="status"
              data-testid="hardware-security-keys-status"
            >
              <Show when={desktopUnsupported()}>
                <T>
                  Hardware security keys are available on macOS and Windows.
                  Linux is not supported yet.
                </T>
              </Show>
              <Show when={desktopStatus()?.supported}>
                <Show
                  when={desktopStatus()?.enabled}
                  fallback={
                    <T>
                      Off — cloud browser sessions cannot request your security
                      key.
                    </T>
                  }
                >
                  <Show when={desktopStatus()?.state === "connected"}>
                    <T>
                      Connected · ready for cloud browser sessions (approval
                      required for each use)
                    </T>
                  </Show>
                  <Show when={desktopStatus()?.state === "connecting"}>
                    <T>Connecting to Ditto…</T>
                  </Show>
                  <Show when={desktopStatus()?.state === "disconnected"}>
                    <T>Disconnected · retrying automatically</T>
                  </Show>
                </Show>
              </Show>
            </p>
            <Show
              when={
                desktopStatus()?.supported &&
                desktopStatus()?.enabled &&
                !desktopStatus()?.helperAvailable
              }
            >
              <p role="alert" class="text-xs text-muted-foreground">
                <T>
                  The native security key helper is not built in this desktop
                  shell yet.
                </T>
              </p>
            </Show>
          </Show>

          <Show when={!desktopApi}>
            <p
              class="text-sm text-muted-foreground"
              role="status"
              data-testid="hardware-security-keys-web-status"
            >
              <Show
                when={!serverStatusQuery.isPending}
                fallback={<T>Checking Ditto Desktop connection status…</T>}
              >
                <Show
                  when={serverStatus()?.connected}
                  fallback={
                    <T>
                      Open Ditto Desktop on macOS or Windows to connect a
                      hardware security key to your cloud computer browser.
                    </T>
                  }
                >
                  {t(
                    msg(
                      "Connected via Ditto Desktop ({{platform}}). You'll be asked to approve each use on your computer."
                    ),
                    { platform: serverStatus()?.platform || "desktop" }
                  )}
                </Show>
              </Show>
            </p>
          </Show>

          <Show when={toggleError()}>
            <p role="alert" class="text-sm text-destructive">
              <T>Couldn't update this setting. Try again.</T>
            </p>
          </Show>
        </div>
      </SettingsGroup>

      <SettingsGroup title={t(msg("Passkeys"))}>
        <div class="space-y-3" data-testid="passkeys-section">
          <SettingsRow
            title={
              <span class="inline-flex items-center gap-1.5">
                <span>
                  <T>Passkeys</T>
                </span>
                <CopyDeepLinkButton
                  sectionId="passkeys"
                  label={t(msg("Copy link to Passkeys settings"))}
                />
              </span>
            }
            description={
              passkeysQuery.isError
                ? t(msg("Couldn't load your passkeys. Try again."))
                : canOpenWindow
                  ? t(
                      msg(
                        "Sign in to the same account in a private Ditto window. Close it when you’re done. If your authenticator isn’t available, use your browser."
                      )
                    )
                  : bundledDesktopPasskeysUnsupported
                    ? t(
                        msg(
                          "Use the same Ditto account in your browser to add a passkey or approve purchases. Return here to see your passkeys."
                        )
                      )
                    : passkeys().length === 0
                      ? t(
                          msg(
                            "No passkeys yet. Add one to approve purchases from this computer."
                          )
                        )
                      : t(
                          msg(
                            "Use a passkey on this computer to verify purchase approvals."
                          )
                        )
            }
            action={
              <ModalButton
                variant="default"
                disabled={
                  (!webAuthnAvailable && !bundledDesktopPasskeysUnsupported) ||
                  addingPasskey()
                }
                onClick={() =>
                  void (bundledDesktopPasskeysUnsupported
                    ? openPasskeySettings()
                    : handleAddPasskey())
                }
                data-testid="add-passkey-btn"
              >
                <Show
                  when={addingPasskey()}
                  fallback={
                    bundledDesktopPasskeysUnsupported ? (
                      <Show
                        when={canOpenWindow}
                        fallback={<T>Add passkey in browser</T>}
                      >
                        <T>Add passkey</T>
                      </Show>
                    ) : (
                      <T>Add passkey</T>
                    )
                  }
                >
                  <T>Adding…</T>
                </Show>
              </ModalButton>
            }
          />

          <Show when={passkeysQuery.isError}>
            <div
              role="alert"
              class="flex items-center justify-between gap-3 text-sm text-destructive"
            >
              <span>
                <T>Couldn&apos;t load your passkeys.</T>
              </span>
              <ModalButton
                size="sm"
                variant="secondary"
                onClick={() => void passkeysQuery.refetch()}
              >
                <T>Retry</T>
              </ModalButton>
            </div>
          </Show>

          <Show when={!webAuthnAvailable && !bundledDesktopPasskeysUnsupported}>
            <p class="text-xs text-muted-foreground">
              <Show
                when={nativeMobile}
                fallback={
                  <T>
                    Passkeys are not supported in this browser. Open Ditto in a
                    WebAuthn-capable browser to add a passkey.
                  </T>
                }
              >
                <T>
                  Open heyditto.ai in a browser to manage passkeys or approve
                  purchases.
                </T>
              </Show>
            </p>
          </Show>

          <Show when={webAuthnAvailable}>
            <p class="text-xs text-muted-foreground">
              <T>
                Use this passkey to approve purchases on heyditto.ai. It does
                not unlock your vault.
              </T>
            </p>
          </Show>

          <Show when={canOpenWindow}>
            <ModalButton
              variant="outline"
              onClick={() => void openPasskeysInBrowser()}
            >
              <T>Add passkey in browser</T>
            </ModalButton>
          </Show>
          <Show when={passkeyError()}>
            <p role="alert" class="text-sm text-destructive">
              {passkeyError()}
            </p>
          </Show>

          <Show when={passkeys().length > 0}>
            <ul
              class="divide-y divide-border rounded-lg border border-border"
              data-testid="passkeys-list"
            >
              <For each={passkeys()}>
                {(pk) => (
                  <li class="flex items-center justify-between gap-3 px-3.5 py-3">
                    <div class="flex min-w-0 flex-1 items-center gap-3">
                      <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                        <KeyRound size={15} />
                      </div>
                      <div class="min-w-0 flex-1">
                        <Show
                          when={editingId() === pk.id}
                          fallback={
                            <p class="truncate text-sm font-medium text-foreground">
                              {pk.name}
                            </p>
                          }
                        >
                          <div class="flex items-center gap-2">
                            <input
                              type="text"
                              value={editingName()}
                              maxlength={80}
                              onInput={(e) =>
                                setEditingName(e.currentTarget.value)
                              }
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  void commitRename(pk.id)
                                } else if (e.key === "Escape") {
                                  setEditingId(null)
                                }
                              }}
                              aria-label={t(msg("Passkey name"))}
                              class="w-full max-w-xs rounded-md border border-border bg-background px-2.5 py-1 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                            />
                            <ModalButton
                              size="sm"
                              disabled={
                                !editingName().trim() || mutatingId() === pk.id
                              }
                              onClick={() => void commitRename(pk.id)}
                            >
                              <T>Save</T>
                            </ModalButton>
                            <ModalButton
                              size="sm"
                              variant="secondary"
                              onClick={() => setEditingId(null)}
                            >
                              <T>Cancel</T>
                            </ModalButton>
                          </div>
                        </Show>
                        <p class="text-xs text-muted-foreground">
                          {t(msg("Added {{date}}"), {
                            date: formatPasskeyDate(pk.createdAt),
                          })}
                          <Show when={pk.lastUsedAt}>
                            {" · "}
                            {t(msg("Last used {{date}}"), {
                              date: formatPasskeyDate(pk.lastUsedAt),
                            })}
                          </Show>
                        </p>
                      </div>
                    </div>

                    <Show when={editingId() !== pk.id}>
                      <div class="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => startRename(pk)}
                          disabled={mutatingId() !== null}
                          aria-label={t(msg("Rename {{name}}"), {
                            name: pk.name,
                          })}
                          class="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeletePasskey(pk.id)}
                          disabled={
                            mutatingId() !== null || passkeyManagementDisabled
                          }
                          title={
                            bundledDesktopPasskeysUnsupported
                              ? t(
                                  msg(
                                    "Remove passkeys on heyditto.ai in your browser."
                                  )
                                )
                              : nativeMobile
                                ? t(
                                    msg(
                                      "Remove passkeys on heyditto.ai or in Ditto Desktop."
                                    )
                                  )
                                : undefined
                          }
                          aria-label={
                            bundledDesktopPasskeysUnsupported
                              ? t(
                                  msg(
                                    "Remove {{name}} (available on heyditto.ai in your browser)"
                                  ),
                                  { name: pk.name }
                                )
                              : nativeMobile
                                ? t(
                                    msg(
                                      "Remove {{name}} (available on heyditto.ai or Ditto Desktop)"
                                    ),
                                    { name: pk.name }
                                  )
                                : t(msg("Remove {{name}}"), {
                                    name: pk.name,
                                  })
                          }
                          class="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-40"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </div>
      </SettingsGroup>
      <LockedSubjectsSettings />
    </SettingsPage>
  )
}
