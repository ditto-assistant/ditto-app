import { Component, createSignal, Match, Show, Switch } from "solid-js"
import type { SecretMetadata } from "@/api/secrets"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import { Skeleton } from "@/components/ui/skeleton"
import { KeyRound, RefreshCw, Trash2 } from "@/components/v2/V2AppIcons"
import {
  V2SettingsGroup,
  V2SettingsIntro,
  V2SettingsPage,
} from "@/components/v2/V2SettingsPrimitives"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useAuth } from "@/hooks/useAuth"
import {
  useDeleteSecret,
  useDestroyVault,
  useSecretsKeyring,
  useSecretsList,
} from "@/hooks/useSecrets"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import AccessLogSection from "./secrets/AccessLogSection"
import BrowserLoginsSection from "./secrets/BrowserLoginsSection"
import GrantsSection from "./secrets/GrantsSection"
import PassphraseDialog from "./secrets/PassphraseDialog"
import ReissueRecoveryKitDialog from "./secrets/ReissueRecoveryKitDialog"
import RotatePassphraseDialog from "./secrets/RotatePassphraseDialog"
import SecretFormDialog from "./secrets/SecretFormDialog"
import SecretsList from "./secrets/SecretsList"
import VaultSetupCard from "./secrets/VaultSetupCard"

/**
 * Settings → Secrets.
 *
 * Two states, and the difference matters more than a loading flag: a user with
 * no vault cannot be shown a list, a passphrase prompt, or a rotate button,
 * because none of those mean anything yet. Setup is a distinct screen rather
 * than an empty state with a call to action.
 */
const SecretsTabContent: Component = () => {
  const t = useT()
  const keyringQuery = useSecretsKeyring()
  const secretsQuery = useSecretsList()
  const deleteSecret = useDeleteSecret()
  const destroyVault = useDestroyVault()
  const { showConfirmationDialog } = useConfirmationDialog()

  const [formOpen, setFormOpen] = createSignal(false)
  const [editing, setEditing] = createSignal<SecretMetadata | undefined>()
  const [rotateOpen, setRotateOpen] = createSignal(false)
  const [reissueOpen, setReissueOpen] = createSignal(false)
  const [pendingDelete, setPendingDelete] = createSignal<SecretMetadata | null>(
    null
  )
  const [destroyOpen, setDestroyOpen] = createSignal(false)
  const [holdRecovery, setHoldRecovery] = createSignal(false)

  const configured = () => {
    if (keyringQuery.isPending || !keyringQuery.isSuccess) return undefined
    return keyringQuery.data?.configured ?? false
  }

  const secrets = () => {
    if (secretsQuery.isPending || !secretsQuery.isSuccess) return []
    return secretsQuery.data?.secrets ?? []
  }

  const sealed = () => {
    if (keyringQuery.isPending || !keyringQuery.isSuccess) return false
    return keyringQuery.data?.unattendedAvailable === false
  }

  const openCreate = () => {
    setEditing(undefined)
    setFormOpen(true)
  }

  const confirmDestroy = () => {
    showConfirmationDialog({
      title: t(msg("Destroy the vault?")),
      content: t(
        msg(
          "Every secret is deleted and cannot be recovered, not even with your recovery code."
        )
      ),
      confirmLabel: t(msg("Destroy")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: () => setDestroyOpen(true),
    })
  }

  return (
    <V2SettingsPage>
      <V2SettingsIntro
        title={<T>Secrets</T>}
        description={
          <T>
            API keys and logins Ditto can use on your behalf. Encrypted with
            your passphrase, which Ditto never stores.
          </T>
        }
      />

      <Switch>
        <Match when={holdRecovery() || configured() === false}>
          <VaultSetupCard
            onRecoveryCodeShown={() => setHoldRecovery(true)}
            onCreated={() => {
              setHoldRecovery(false)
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
          <V2SettingsGroup
            title={<T>Your secrets</T>}
            description={
              <Show
                when={sealed()}
                fallback={
                  <T>
                    Ditto uses these in chat, in code, and in scheduled runs
                    that happen while you are away.
                  </T>
                }
              >
                <T>
                  Your vault is sealed: nothing here can be used unless you are
                  present to unlock it. Scheduled runs cannot reach these.
                </T>
              </Show>
            }
            action={
              <div class="flex items-center gap-2">
                <Show when={sealed()}>
                  <Badge variant="secondary">
                    <T>Sealed</T>
                  </Badge>
                </Show>
                <Button size="sm" onClick={openCreate}>
                  <T>Add a secret</T>
                </Button>
              </div>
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
              <Match when={true}>
                <SecretsList
                  secrets={secrets()}
                  onAdd={openCreate}
                  onEdit={(secret) => {
                    setEditing(secret)
                    setFormOpen(true)
                  }}
                  onDelete={(secret) => setPendingDelete(secret)}
                />
              </Match>
            </Switch>
          </V2SettingsGroup>

          <BrowserLoginsSection />
          <GrantsSection />
          <AccessLogSection />

          <V2SettingsGroup
            title={<T>Vault</T>}
            description={
              <T>
                Change the passphrase that opens your secrets, or delete
                everything.
              </T>
            }
          >
            <div class="v2-settings-row">
              <span class="v2-settings-row-icon">
                <RefreshCw class="h-4 w-4" />
              </span>
              <span class="v2-settings-row-copy">
                <span class="v2-settings-row-title">
                  <T>Change passphrase</T>
                </span>
                <span class="v2-settings-row-description">
                  <T>
                    Forgot it? Reset it here with your recovery code. Your
                    secrets stay as they are; every active unlock is revoked.
                  </T>
                </span>
              </span>
              <span class="v2-settings-row-action">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setRotateOpen(true)}
                >
                  <T>Change</T>
                </Button>
              </span>
            </div>
            <div class="v2-settings-row">
              <span class="v2-settings-row-icon">
                <KeyRound class="h-4 w-4" aria-hidden="true" />
              </span>
              <span class="v2-settings-row-copy">
                <span class="v2-settings-row-title">
                  <T>Recovery kit</T>
                </span>
                <span class="v2-settings-row-description">
                  <T>
                    Lost it, or think someone else has seen it? Get a new one
                    with your passphrase. The old kit stops working.
                  </T>
                </span>
              </span>
              <span class="v2-settings-row-action">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setReissueOpen(true)}
                >
                  <T>Replace</T>
                </Button>
              </span>
            </div>
            <div class="v2-settings-row">
              <span class="v2-settings-row-icon">
                <Trash2 class="h-4 w-4" />
              </span>
              <span class="v2-settings-row-copy">
                <span class="v2-settings-row-title">
                  <T>Destroy vault</T>
                </span>
                <span class="v2-settings-row-description">
                  <T>
                    Deletes every secret. Your recovery code cannot undo this.
                  </T>
                </span>
              </span>
              <span class="v2-settings-row-action">
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={confirmDestroy}
                >
                  <T>Destroy</T>
                </Button>
              </span>
            </div>
          </V2SettingsGroup>
        </Match>
      </Switch>

      <SecretFormDialog
        open={formOpen()}
        secret={editing()}
        onClose={() => setFormOpen(false)}
      />

      <RotatePassphraseDialog
        open={rotateOpen()}
        onClose={() => setRotateOpen(false)}
      />

      <ReissueRecoveryKitDialog
        open={reissueOpen()}
        onClose={() => setReissueOpen(false)}
      />

      <PassphraseDialog
        open={pendingDelete() !== null}
        title={t(msg("Delete this secret?"))}
        description={t(
          msg(
            "The encrypted value is deleted and cannot be recovered. Enter your passphrase to confirm."
          )
        )}
        confirmLabel={t(msg("Delete"))}
        destructive
        pending={deleteSecret.isPending}
        onCancel={() => setPendingDelete(null)}
        onConfirm={(passphrase) => {
          const secret = pendingDelete()
          if (!secret) return
          track("secrets", { action: "delete_secret" })
          deleteSecret.mutate(
            { name: secret.name, scope: secret.scope, passphrase },
            { onSuccess: () => setPendingDelete(null) }
          )
        }}
      />

      <PassphraseDialog
        open={destroyOpen()}
        title={t(msg("Destroy your vault?"))}
        description={t(
          msg(
            "This deletes every secret you have stored. Enter your passphrase to confirm."
          )
        )}
        confirmLabel={t(msg("Destroy everything"))}
        destructive
        pending={destroyVault.isPending}
        onCancel={() => setDestroyOpen(false)}
        onConfirm={(passphrase) => {
          track("secrets", { action: "destroy_vault" })
          destroyVault.mutate(passphrase, {
            onSuccess: () => {
              setDestroyOpen(false)
              keyringQuery.refetch()
            },
          })
        }}
      />
    </V2SettingsPage>
  )
}

export default function ScopedSecretsTabContent() {
  const { user } = useAuth()
  return (
    <Show when={user()?.uid} keyed>
      {(_uid) => <SecretsTabContent />}
    </Show>
  )
}
