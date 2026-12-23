import { For, Show } from "solid-js"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  SettingsEmpty,
  SettingsGroup,
} from "@/components/shell/SettingsPrimitives"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useRevokeGrant, useSecretGrants } from "@/hooks/useSecrets"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { relativeExpiry, sessionKindLabel } from "./secretsFormat"

/**
 * Live unlocks, and the panic button.
 *
 * This is what makes the gate auditable by the person it protects rather than
 * only by us: every active authorization is listed with what it covers and when
 * it lapses, and any of them can be dropped from here. A grant the user cannot
 * see is a grant they cannot reason about.
 */
export default function GrantsSection() {
  const t = useT()
  const grantsQuery = useSecretGrants()
  const revokeGrant = useRevokeGrant()
  const { showConfirmationDialog } = useConfirmationDialog()

  const grants = () => {
    if (grantsQuery.isPending || !grantsQuery.isSuccess) return []
    return grantsQuery.data?.grants ?? []
  }

  const revokeAll = () => {
    showConfirmationDialog({
      title: t(msg("Revoke every unlock?")),
      content: t(
        msg(
          "Running work that depends on a secret will stop and ask for your passphrase again."
        )
      ),
      confirmLabel: t(msg("Revoke all")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: () => {
        track("secrets", { action: "revoke_all_grants" })
        revokeGrant.mutate({ all: true })
      },
    })
  }

  return (
    <SettingsGroup
      title={<T>Active unlocks</T>}
      description={
        <T>
          Sessions currently allowed to use your secrets without asking again.
        </T>
      }
      action={
        <Show when={grants().length > 0}>
          <Button variant="outline" size="sm" onClick={revokeAll}>
            <T>Revoke all</T>
          </Button>
        </Show>
      }
    >
      <Show
        when={grants().length > 0}
        fallback={
          <SettingsEmpty
            title={<T>Nothing is unlocked</T>}
            description={
              <T>
                Ditto will ask for your passphrase the next time it needs a
                secret.
              </T>
            }
          />
        }
      >
        <ul class="settings-composed-body">
          <For each={grants()}>
            {(grant) => (
              <li class="settings-row">
                <span class="settings-row-copy min-w-0">
                  <span class="settings-row-title flex flex-wrap items-center gap-2">
                    {sessionKindLabel(grant.sessionKind)}
                    <Show when={grant.sessionKind === "browser_site"}>
                      {" · "}
                      <bdi>{grant.sessionId.split("|")[0]}</bdi>
                    </Show>
                    <Show when={grant.sealed}>
                      <Badge variant="secondary">
                        <T>Ends if Ditto restarts</T>
                      </Badge>
                    </Show>
                  </span>
                  <span class="settings-row-description">
                    {t(msg("Covers {{names}}"), {
                      names: grant.names.join(", "),
                    })}
                    {" · "}
                    {t(msg("expires {{when}}"), {
                      when: relativeExpiry(grant.expiresAt, t),
                    })}
                  </span>
                </span>
                <span class="settings-row-action">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t(msg("Revoke the unlock for {{kind}}"), {
                      kind: sessionKindLabel(grant.sessionKind),
                    })}
                    onClick={() => {
                      track("secrets", { action: "revoke_grant" })
                      revokeGrant.mutate({ grantId: grant.id })
                    }}
                  >
                    <T>Revoke</T>
                  </Button>
                </span>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </SettingsGroup>
  )
}
