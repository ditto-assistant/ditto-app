import { For, Show } from "solid-js"
import { Badge } from "@/components/ui/badge"
import {
  V2SettingsEmpty,
  V2SettingsGroup,
} from "@/components/v2/V2SettingsPrimitives"
import { useSecretsAccessLog } from "@/hooks/useSecrets"
import { T } from "@/i18n"
import { cn } from "@/lib/utils"
import {
  formatTimestamp,
  isNotableOutcome,
  outcomeLabel,
  outcomeVariant,
  secretNameLabel,
  surfaceLabelOrVault,
} from "./secretsFormat"

/**
 * Recent access decisions.
 *
 * The denials are the point. A `denied_host` row is the only visible trace of
 * something trying to send a credential to a destination its owner did not
 * allow, and a `failed_unlock` row is the only trace of someone guessing at the
 * passphrase. Those are drawn with emphasis rather than left to blend into a
 * list of successful uses, which is what a user would otherwise scroll past.
 */
export default function AccessLogSection() {
  const logQuery = useSecretsAccessLog(50)

  const entries = () => {
    if (logQuery.isPending || !logQuery.isSuccess) return []
    return logQuery.data?.entries ?? []
  }

  return (
    <V2SettingsGroup
      title={<T>Recent activity</T>}
      description={
        <T>
          Every time a secret was used, and every time Ditto refused to use one.
        </T>
      }
    >
      <Show
        when={entries().length > 0}
        fallback={
          <V2SettingsEmpty
            title={<T>Nothing yet</T>}
            description={<T>Activity shows up here once a secret gets used.</T>}
          />
        }
      >
        <ul class="v2-settings-composed-body">
          <For each={entries()}>
            {(entry) => (
              <li
                class={cn(
                  "v2-settings-row",
                  isNotableOutcome(entry) && "bg-destructive/5"
                )}
              >
                <span class="v2-settings-row-copy min-w-0">
                  <span class="v2-settings-row-title flex flex-wrap items-center gap-2">
                    <span class="font-mono">
                      {secretNameLabel(entry.secretName)}
                    </span>
                    <Badge variant={outcomeVariant(entry.outcome)}>
                      {outcomeLabel(entry.outcome)}
                    </Badge>
                  </span>
                  <span class="v2-settings-row-description">
                    {surfaceLabelOrVault(entry.surface)}
                    <Show when={entry.targetHost}>
                      {(host) => (
                        <span>
                          {" · "}
                          {host()}
                        </span>
                      )}
                    </Show>
                    {" · "}
                    {formatTimestamp(entry.at)}
                  </span>
                </span>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={entries().some((e) => isNotableOutcome(e))}>
        <p class="px-3 pb-3 text-xs text-muted-foreground">
          <T>
            Highlighted rows are refusals. If you did not expect one, revoke the
            unlocks above and change your passphrase.
          </T>
        </p>
      </Show>
    </V2SettingsGroup>
  )
}
