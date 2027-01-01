import { cn } from "@/lib/utils"
import { queryData } from "@/lib/queryData"
import {
  Component,
  createEffect,
  createSignal,
  Match,
  Show,
  Switch,
} from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import {
  secretFormRequest,
  setSecretFormRequest,
} from "@/lib/secretFormRequest"
import {
  requestSettingsApp,
  type SettingsAppRequest,
} from "@/lib/settingsAppRequest"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import type { SecretMetadata } from "@/api/secrets"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import { Skeleton } from "@/components/ui/skeleton"
import {
  ChevronRight,
  KeyRound,
  RefreshCw,
  Trash2,
} from "@/components/shell/AppIcons"
import {
  SettingsGroup,
  SettingsIntro,
  SettingsPage,
} from "@/components/shell/SettingsPrimitives"
import {
  useDeleteSecret,
  useDestroyVault,
  useSecretsKeyring,
  useSecretsList,
} from "@/hooks/useSecrets"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { getErrorCode } from "@/types/errors"
import AccessLogSection from "./secrets/AccessLogSection"
import BrowserLoginsSection from "./secrets/BrowserLoginsSection"
import GrantsSection from "./secrets/GrantsSection"
import PassphraseDialog from "./secrets/PassphraseDialog"
import ReplaceRecoveryKitDialog from "./secrets/ReplaceRecoveryKitDialog"
import RotatePassphraseDialog from "./secrets/RotatePassphraseDialog"
import SecretFormDialog from "./secrets/SecretFormDialog"
import RenameSecretDialog from "./secrets/RenameSecretDialog"
import SecretsList from "./secrets/SecretsList"
import VaultSetupCard from "./secrets/VaultSetupCard"
import DestroyVaultDialog, {
  type VaultDestructionBlock,
} from "./secrets/DestroyVaultDialog"

/**
 * Settings → Secrets, logins first.
 *
 * Website logins are what most people come here for (the agent signs in to
 * sites with them), so they are the first and loudest thing on the page.
 * API keys and tokens sit below as "Other secrets". Unlocks, the activity log
 * and passphrase / recovery kit / destroy live behind "Advanced": they matter,
 * but nobody needs them to save a login.
 *
 * Two states, and the difference matters more than a loading flag: a user with
 * no vault cannot be shown a list, a passphrase prompt, or a rotate button,
 * because none of those mean anything yet. Setup is a distinct screen rather
 * than an empty state with a call to action.
 */
const SecretsTabContent: Component = () => {
  const { user } = useAuth()
  const t = useT()
  const keyringQuery = useSecretsKeyring()
  const secretsQuery = useSecretsList()
  const deleteSecret = useDeleteSecret()
  const destroyVault = useDestroyVault()

  const [formOpen, setFormOpen] = createSignal(false)
  const [initialProvider, setInitialProvider] = createSignal<"discord">()
  const [rotateValue, setRotateValue] = createSignal(false)
  const [renaming, setRenaming] = createSignal<SecretMetadata>()
  // Vault creation invalidates the keyring query before its one-time code is
  // handed off. Keep the same setup card mounted until the user saves the kit.
  const [setupRequested, setSetupRequested] = createSignal<string>()
  const [setupActive, setSetupActive] = createSignal(false)
  const [editing, setEditing] = createSignal<SecretMetadata | undefined>()
  const [rotateOpen, setRotateOpen] = createSignal(false)
  const [replaceKitOpen, setReplaceKitOpen] = createSignal(false)
  // One delete prompt for both kinds of row. A login is a vault secret of
  // kind browser_login, so the same passphrase-gated delete removes it.
  const [pendingDelete, setPendingDelete] = createSignal<{
    name: string
    scope: string
    kind: "login" | "secret"
  } | null>(null)
  const [advancedOpen, setAdvancedOpen] = createSignal(false)
  const [othersOpen, setOthersOpen] = createSignal(false)
  const otherCount = () =>
    secrets().filter((secret) => secret.kind !== "browser_login").length
  const [destroyOpen, setDestroyOpen] = createSignal(false)
  const [destroyConfirmationOpen, setDestroyConfirmationOpen] =
    createSignal(false)
  const [destructionBlock, setDestructionBlock] =
    createSignal<VaultDestructionBlock>()

  const keyring = () => {
    if (keyringQuery.isPending || !keyringQuery.isSuccess) return undefined
    return queryData(keyringQuery)
  }

  const configured = () => {
    const kr = keyring()
    if (!kr) return undefined
    return kr.configured ?? false
  }

  const vaultWallet = () => keyring()?.wallet ?? null
  const walletOnly = () =>
    Boolean(vaultWallet()) && keyring()?.hasPassphrase === false

  const secrets = () => {
    if (secretsQuery.isPending || !secretsQuery.isSuccess) return []
    return queryData(secretsQuery)?.secrets ?? []
  }

  const sealed = () => {
    return keyring()?.unattendedAvailable === false
  }

  const openCreate = () => {
    setRotateValue(false)
    setInitialProvider(undefined)
    setEditing(undefined)
    setFormOpen(true)
  }

  // Query-backed rows can become pending during invalidation. Dialogs edit a
  // stable metadata snapshot so a successful save cannot make their props suspend.
  const snapshot = (secret: SecretMetadata): SecretMetadata => ({
    ...secret,
    allowedHosts: [...secret.allowedHosts],
    allowedSurfaces: [...secret.allowedSurfaces],
  })

  const [returnTo, setReturnTo] = createSignal<SettingsAppRequest>()
  createEffect(
    () => ({
      request: secretFormRequest(),
      uid: user()?.uid,
      ready: configured() && !setupActive(),
    }),
    ({ request, uid, ready }) => {
      if (!request || !uid) return
      if (request.userId !== uid) {
        setSecretFormRequest(undefined)
        return
      }
      // First-time users finish their vault/recovery-code setup before entering
      // a token. The request stays pending until that existing flow completes.
      if (!ready) return
      setSecretFormRequest(undefined)
      setEditing(undefined)
      setRotateValue(false)
      setInitialProvider(request.provider)
      setReturnTo(request.returnTo)
      setFormOpen(true)
    }
  )

  const confirmDestroy = () => {
    setDestructionBlock(undefined)
    setDestroyConfirmationOpen(true)
  }

  return (
    <SettingsPage>
      <SettingsIntro
        title={<T>Secrets</T>}
        description={
          <T>Manage logins and keys that Ditto can use on your behalf.</T>
        }
      />

      <Switch>
        <Match
          when={
            !setupActive() &&
            configured() === false &&
            (!user()?.uid || setupRequested() !== user()?.uid)
          }
        >
          <SettingsGroup title={<T>Logins and keys</T>} bodyClass="space-y-4">
            <p class="text-sm text-muted-foreground">
              <T>
                You only need to set up Secrets if you want Ditto to use a login
                or key. Your memory settings won’t change.
              </T>
            </p>
            <Button onClick={() => setSetupRequested(user()?.uid)}>
              <T>Set up Secrets</T>
            </Button>
          </SettingsGroup>
        </Match>
        <Match when={setupActive() || configured() === false}>
          <VaultSetupCard
            onSetupStarted={() => setSetupActive(true)}
            onSetupFailed={() => setSetupActive(false)}
            onCreated={() => {
              setSetupActive(false)
              void keyringQuery.refetch()
            }}
          />
        </Match>
        <Match when={keyringQuery.isError}>
          <ErrorState
            title={t(msg("Couldn't load your vault"))}
            message={t(msg("Check your connection and try again."))}
            onRetry={() => keyringQuery.refetch()}
          />
        </Match>

        <Match when={configured() === undefined}>
          <div class="space-y-3 p-4">
            <Skeleton class="h-20 w-full" />
            <Skeleton class="h-20 w-full" />
          </div>
        </Match>

        <Match when={configured() === true}>
          <BrowserLoginsSection
            sealed={sealed()}
            walletOnly={walletOnly()}
            onSetPassphrase={() => setRotateOpen(true)}
            onDelete={(login) =>
              setPendingDelete({
                name: login.name,
                scope: login.scope ?? "",
                kind: "login",
              })
            }
          />

          <SettingsGroup
            title={<T>Other secrets</T>}
            description={<T>API keys and tokens, like a Discord bot token.</T>}
            action={
              <Show when={otherCount() > 0}>
                <Button variant="outline" class="min-h-11" onClick={openCreate}>
                  <T>Add a secret</T>
                </Button>
              </Show>
            }
          >
            <Switch>
              <Match when={secretsQuery.isError && secrets().length === 0}>
                <ErrorState
                  title={t(msg("Couldn't load your secrets"))}
                  message={t(msg("Check your connection and try again."))}
                  onRetry={() => secretsQuery.refetch()}
                />
              </Match>
              <Match when={otherCount() > 0 && !othersOpen()}>
                <button
                  type="button"
                  class="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-expanded="false"
                  onClick={() => setOthersOpen(true)}
                >
                  <ChevronRight class="h-4 w-4" aria-hidden="true" />
                  {otherCount() === 1
                    ? t(msg("Show 1 saved secret"))
                    : t(msg("Show {{count}} saved secrets"), {
                        count: otherCount(),
                      })}
                </button>
              </Match>
              <Match when={true}>
                <SecretsList
                  secrets={secrets()}
                  onAdd={openCreate}
                  onEdit={(secret) => {
                    setRotateValue(false)
                    setEditing(snapshot(secret))
                    setFormOpen(true)
                  }}
                  onRename={
                    walletOnly()
                      ? undefined
                      : (secret) => setRenaming(snapshot(secret))
                  }
                  onRotate={(secret) => {
                    setRotateValue(true)
                    setEditing(snapshot(secret))
                    setFormOpen(true)
                  }}
                  onDelete={(secret) =>
                    setPendingDelete({
                      name: secret.name,
                      scope: secret.scope,
                      kind: "secret",
                    })
                  }
                />
              </Match>
            </Switch>
          </SettingsGroup>

          <div>
            <button
              type="button"
              class="flex min-h-11 items-start gap-2 rounded-md px-1 py-1 text-left text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-expanded={advancedOpen() ? "true" : "false"}
              aria-controls="secrets-advanced"
              onClick={() => setAdvancedOpen((open) => !open)}
            >
              <ChevronRight
                class={cn(
                  "mt-0.5 h-4 w-4 shrink-0 transition-transform duration-150",
                  advancedOpen() && "rotate-90"
                )}
                aria-hidden="true"
              />
              <span class="flex flex-col">
                <span>
                  <T>Advanced</T>
                </span>
                <span class="text-xs font-normal">
                  <T>Unlocks, activity, passphrase and recovery kit</T>
                </span>
              </span>
            </button>
          </div>

          <Show when={advancedOpen()}>
            <div id="secrets-advanced" class="contents">
              <GrantsSection />
              <AccessLogSection />

              <SettingsGroup
                title={<T>Vault</T>}
                description={
                  <T>
                    Change your passphrase, replace your recovery kit, or delete
                    everything.
                  </T>
                }
              >
                <div class="settings-row">
                  <span class="settings-row-icon">
                    <RefreshCw class="h-4 w-4" />
                  </span>
                  <span class="settings-row-copy">
                    <span class="settings-row-title">
                      <Show
                        when={walletOnly()}
                        fallback={<T>Change passphrase</T>}
                      >
                        <T>Set a passphrase with your recovery kit</T>
                      </Show>
                    </span>
                    <span class="settings-row-description">
                      <Show
                        when={walletOnly()}
                        fallback={
                          <T>
                            Your secrets stay as they are. Every active unlock
                            is revoked.
                          </T>
                        }
                      >
                        <T>
                          This vault currently unlocks with your TAO wallet. Add
                          a passphrase using your recovery kit without losing
                          your secrets.
                        </T>
                      </Show>
                    </span>
                  </span>
                  <span class="settings-row-action">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setRotateOpen(true)}
                    >
                      <Show when={walletOnly()} fallback={<T>Change</T>}>
                        <T>Set passphrase</T>
                      </Show>
                    </Button>
                  </span>
                </div>
                <div class="settings-row">
                  <span class="settings-row-icon">
                    <KeyRound class="h-4 w-4" />
                  </span>
                  <span class="settings-row-copy">
                    <span class="settings-row-title">
                      <T>Replace recovery kit</T>
                    </span>
                    <span class="settings-row-description">
                      <T>
                        Creates a new recovery kit and makes your previous
                        recovery code stop working. Your passphrase and secrets
                        stay the same.
                      </T>
                    </span>
                  </span>
                  <span class="settings-row-action">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setReplaceKitOpen(true)}
                    >
                      <T>Replace</T>
                    </Button>
                  </span>
                </div>
                <div class="settings-row">
                  <span class="settings-row-icon">
                    <Trash2 class="h-4 w-4" />
                  </span>
                  <span class="settings-row-copy">
                    <span class="settings-row-title">
                      <T>Destroy vault</T>
                    </span>
                    <span class="settings-row-description">
                      <T>
                        Deletes every secret. Unavailable while encrypted
                        memories depend on this vault.
                      </T>
                    </span>
                  </span>
                  <span class="settings-row-action">
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={confirmDestroy}
                    >
                      <T>Destroy</T>
                    </Button>
                  </span>
                </div>
              </SettingsGroup>
            </div>
          </Show>
        </Match>
      </Switch>

      <SecretFormDialog
        open={formOpen()}
        initialProvider={initialProvider()}
        rotateValue={rotateValue()}
        secret={editing()}
        wallet={vaultWallet()}
        hasPassphrase={keyring()?.hasPassphrase}
        onClose={() => {
          setFormOpen(false)
          // Opened from another setup (Discord's "Use my own bot"): go back.
          const back = returnTo()
          setReturnTo(undefined)
          if (back) {
            requestSettingsApp(back)
            setSettingsSurfaceTab("apps")
            requestSettings("apps")
          }
        }}
      />

      <Show when={renaming()} keyed>
        {(secret) => (
          <RenameSecretDialog
            secret={secret}
            onClose={() => setRenaming(undefined)}
          />
        )}
      </Show>

      <RotatePassphraseDialog
        open={rotateOpen()}
        initialMode={walletOnly() ? "recovery" : "passphrase"}
        onClose={() => setRotateOpen(false)}
      />

      <ReplaceRecoveryKitDialog
        open={replaceKitOpen()}
        wallet={vaultWallet()}
        hasPassphrase={keyring()?.hasPassphrase}
        onClose={() => setReplaceKitOpen(false)}
      />

      <DestroyVaultDialog
        open={destroyConfirmationOpen()}
        blockedBy={destructionBlock()}
        walletOnly={walletOnly()}
        onClose={() => setDestroyConfirmationOpen(false)}
        onContinue={() => {
          setDestroyConfirmationOpen(false)
          setDestroyOpen(true)
        }}
        onChangePassphrase={() => {
          setDestroyConfirmationOpen(false)
          setRotateOpen(true)
        }}
      />

      <PassphraseDialog
        open={pendingDelete() !== null}
        title={
          pendingDelete()?.kind === "login"
            ? t(msg("Remove this login?"))
            : t(msg("Delete this secret?"))
        }
        description={
          pendingDelete()?.kind === "login"
            ? walletOnly()
              ? t(
                  msg(
                    "Ditto won't be able to sign in to this site for you anymore. Sign with your TAO wallet to confirm."
                  )
                )
              : t(
                  msg(
                    "Ditto won't be able to sign in to this site for you anymore. Enter your passphrase to confirm."
                  )
                )
            : walletOnly()
              ? t(
                  msg(
                    "The encrypted value is deleted and cannot be recovered. Sign with your TAO wallet to confirm."
                  )
                )
              : t(
                  msg(
                    "The encrypted value is deleted and cannot be recovered. Enter your passphrase to confirm."
                  )
                )
        }
        confirmLabel={
          pendingDelete()?.kind === "login"
            ? t(msg("Remove"))
            : t(msg("Delete"))
        }
        destructive
        pending={deleteSecret.isPending}
        wallet={vaultWallet()}
        hasPassphrase={keyring()?.hasPassphrase}
        onCancel={() => setPendingDelete(null)}
        onConfirm={(passphrase) => {
          const secret = pendingDelete()
          if (!secret) return
          track("secrets", {
            action:
              secret.kind === "login"
                ? "delete_browser_login"
                : "delete_secret",
          })
          void deleteSecret
            .mutate({ name: secret.name, scope: secret.scope, passphrase })
            .then(() => {
              setPendingDelete(null)
            })
            .catch(() => {
              /* The mutation reports errors. */
            })
        }}
        onConfirmWallet={(walletProof) => {
          const secret = pendingDelete()
          if (!secret) return
          track("secrets", {
            action:
              secret.kind === "login"
                ? "delete_browser_login"
                : "delete_secret",
          })
          void deleteSecret
            .mutate({ name: secret.name, scope: secret.scope, walletProof })
            .then(() => {
              setPendingDelete(null)
            })
            .catch(() => {
              /* The mutation reports errors. */
            })
        }}
      />

      <PassphraseDialog
        open={destroyOpen()}
        title={t(msg("Destroy your vault?"))}
        description={
          walletOnly()
            ? t(
                msg(
                  "This deletes every secret you have stored. Sign with your TAO wallet to confirm."
                )
              )
            : t(
                msg(
                  "This deletes every secret you have stored. Enter your passphrase to confirm."
                )
              )
        }
        confirmLabel={t(msg("Destroy everything"))}
        destructive
        pending={destroyVault.isPending}
        wallet={vaultWallet()}
        hasPassphrase={keyring()?.hasPassphrase}
        onCancel={() => setDestroyOpen(false)}
        onConfirm={(passphrase) => {
          track("secrets", { action: "destroy_vault" })
          void destroyVault
            .mutate(passphrase)
            .then(() => {
              setDestroyOpen(false)
              keyringQuery.refetch()
            })
            .catch((error: unknown) => {
              const code = getErrorCode(error)
              if (
                code !== "vault_has_encrypted_graphs" &&
                code !== "vault_has_retained_traffic"
              )
                return
              setDestroyOpen(false)
              setDestructionBlock(
                code === "vault_has_encrypted_graphs"
                  ? "memories"
                  : "retained_traffic"
              )
              setDestroyConfirmationOpen(true)
            })
        }}
        onConfirmWallet={(walletProof) => {
          track("secrets", { action: "destroy_vault" })
          void destroyVault
            .mutate({ walletProof })
            .then(() => {
              setDestroyOpen(false)
              keyringQuery.refetch()
            })
            .catch((error: unknown) => {
              const code = getErrorCode(error)
              if (
                code !== "vault_has_encrypted_graphs" &&
                code !== "vault_has_retained_traffic"
              )
                return
              setDestroyOpen(false)
              setDestructionBlock(
                code === "vault_has_encrypted_graphs"
                  ? "memories"
                  : "retained_traffic"
              )
              setDestroyConfirmationOpen(true)
            })
        }}
      />
    </SettingsPage>
  )
}

export default SecretsTabContent
