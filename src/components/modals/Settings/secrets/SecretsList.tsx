import TelegramBotSetup from "./TelegramBotSetup"
import { createMemo, For, Show } from "solid-js"
import "./SecretsList.css"
import type { SecretMetadata } from "@/api/secrets"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import {
  Lock,
  Pencil,
  RefreshCw,
  Trash2,
  Type,
} from "@/components/shell/AppIcons"
import { SettingsEmpty } from "@/components/shell/SettingsPrimitives"
import { msg, T, useT } from "@/i18n"
import {
  accessModeLabel,
  formatTimestamp,
  scopeLabel,
  surfaceLabel,
  tierLabel,
} from "./secretsFormat"

interface SecretsListProps {
  secrets: SecretMetadata[]
  onEdit: (secret: SecretMetadata) => void
  onDelete: (secret: SecretMetadata) => void
  onAdd: () => void
  onRename?: (secret: SecretMetadata) => void
  onRotate?: (secret: SecretMetadata) => void
}

/**
 * The secrets list, grouped by project scope.
 *
 * Grouping by scope rather than showing one flat list is load-bearing: the same
 * NAME can exist in two scopes holding different credentials, and the vault
 * treats them as unrelated. A flat list would render two rows called
 * OPENAI_API_KEY with no way to tell which one a run will actually use.
 */
export default function SecretsList(props: SecretsListProps) {
  const t = useT()

  const grouped = createMemo(() => {
    const byScope = new Map<string, SecretMetadata[]>()
    for (const secret of props.secrets) {
      // Browser logins have their own section; they are not opaque secrets and
      // showing them here would offer an Edit that cannot apply to them.
      if (secret.kind === "browser_login") continue
      const list = byScope.get(secret.scope) ?? []
      list.push(secret)
      byScope.set(secret.scope, list)
    }
    return [...byScope.entries()]
      .map(([scope, items]) => ({
        scope,
        items: items.sort((a, b) => a.name.localeCompare(b.name)),
      }))
      .sort((a, b) => a.scope.localeCompare(b.scope))
  })

  return (
    <Show
      when={grouped().length > 0}
      fallback={
        <SettingsEmpty
          icon={<Lock class="h-5 w-5" />}
          title={<T>No API keys or tokens</T>}
          description={
            <T>
              Add one when a tool needs a key, like an API key or a Discord bot
              token.
            </T>
          }
          action={
            <Button variant="outline" class="min-h-11" onClick={props.onAdd}>
              <T>Add a secret</T>
            </Button>
          }
        />
      }
    >
      <For each={grouped()}>
        {(group) => (
          <>
            {/*
              One <ul> per scope inside the PARENT group's body, rather than a
              nested SettingsGroup. A group body is a bordered, rounded card,
              so nesting one draws a card inside a card. The primitives already
              support this shape: `.settings-group-body > ul + ul` puts a
              divider between consecutive lists.
            */}
            <Show when={grouped().length > 1}>
              <p class="px-3 pt-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {scopeLabel(group.scope)}
              </p>
            </Show>
            <ul class="settings-composed-body">
              <For each={group.items}>
                {(secret) => (
                  <>
                    <li class="settings-row">
                      <span class="settings-row-copy min-w-0">
                        <span class="settings-row-title flex flex-wrap items-center gap-2">
                          <Show when={secret.provider === "telegram_bot"}>
                            <T>Telegram bot</T>
                          </Show>
                          <Show when={secret.provider === "discord"}>
                            <ConnectorLogo
                              provider="discord"
                              size={14}
                              aria-label={t(msg("Discord bot"))}
                            />
                          </Show>
                          <span class="break-all font-mono">{secret.name}</span>
                          <Show when={secret.tier === "sealed"}>
                            <Badge variant="secondary">
                              {tierLabel(secret.tier)}
                            </Badge>
                          </Show>
                          <Show
                            when={
                              secret.accessMode === "always" && !secret.provider
                            }
                          >
                            <Badge variant="outline">
                              {accessModeLabel(secret.accessMode)}
                            </Badge>
                          </Show>
                        </span>
                        <span class="settings-row-description">
                          <Show when={secret.providerAccount?.label}>
                            {(bot) => (
                              <span>
                                {t(msg("Bot {{name}}"), { name: bot() })}
                                {" · "}
                              </span>
                            )}
                          </Show>
                          <Show when={secret.description}>
                            <span>{secret.description} · </span>
                          </Show>
                          <span class="font-mono">{secret.valueHint}</span>
                          <Show when={secret.allowedSurfaces.length > 0}>
                            <span>
                              {" · "}
                              {secret.allowedSurfaces
                                .map((s) => surfaceLabel(s))
                                .join(", ")}
                            </span>
                          </Show>
                          <Show when={secret.allowedHosts.length > 0}>
                            <span>
                              {" · "}
                              {secret.allowedHosts.length === 1 &&
                              secret.allowedHosts[0] === "*"
                                ? t(msg("Any site"))
                                : secret.allowedHosts.join(", ")}
                            </span>
                          </Show>
                          <Show
                            when={secret.lastUsedAt}
                            fallback={
                              <span>
                                {" · "}
                                <T>never used</T>
                              </span>
                            }
                          >
                            {(used) => (
                              <span>
                                {" · "}
                                {t(msg("last used {{when}}"), {
                                  when: formatTimestamp(used()),
                                })}
                              </span>
                            )}
                          </Show>
                        </span>
                      </span>
                      <span class="settings-row-action secrets-row-actions flex gap-1">
                        <Show when={props.onRename}>
                          <Button
                            variant="ghost"
                            size="sm"
                            class="min-h-11 min-w-11"
                            onClick={() => props.onRename?.(secret)}
                            aria-label={t(msg("Rename {{name}}"), {
                              name: secret.name,
                            })}
                          >
                            <Type class="h-4 w-4" />
                            <span class="sm:sr-only">
                              <T>Rename</T>
                            </span>
                          </Button>
                        </Show>
                        <Show when={!secret.provider && props.onRotate}>
                          <Button
                            variant="ghost"
                            size="sm"
                            class="min-h-11 min-w-11"
                            onClick={() => props.onRotate?.(secret)}
                            aria-label={t(msg("Replace value for {{name}}"), {
                              name: secret.name,
                            })}
                          >
                            <RefreshCw class="h-4 w-4" />
                            <span class="sm:sr-only">
                              <T>Replace value</T>
                            </span>
                          </Button>
                        </Show>
                        {/*
                        A provider credential's policy is fixed, so its one
                        edit is a rotation; same slot, different verb.
                      */}
                        <Button
                          variant="ghost"
                          size="sm"
                          class="min-h-11 min-w-11"
                          onClick={() => props.onEdit(secret)}
                          aria-label={
                            secret.provider
                              ? t(msg("Rotate the token for {{name}}"), {
                                  name: secret.name,
                                })
                              : t(msg("Edit access for {{name}}"), {
                                  name: secret.name,
                                })
                          }
                        >
                          <Show
                            when={secret.provider}
                            fallback={<Pencil class="h-4 w-4" />}
                          >
                            <RefreshCw class="h-4 w-4" />
                          </Show>
                          <span class="sm:sr-only">
                            <Show
                              when={secret.provider}
                              fallback={<T>Edit access</T>}
                            >
                              <T>Rotate token</T>
                            </Show>
                          </span>
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          class="min-h-11 min-w-11"
                          onClick={() => props.onDelete(secret)}
                          aria-label={t(msg("Delete {{name}}"), {
                            name: secret.name,
                          })}
                        >
                          <Trash2 class="h-4 w-4" />
                          <span class="sm:sr-only">
                            <T>Delete</T>
                          </span>
                        </Button>
                      </span>
                    </li>
                    <Show when={secret.provider === "telegram_bot"}>
                      <li class="px-4 pb-4">
                        <TelegramBotSetup secret={secret} />
                      </li>
                    </Show>
                  </>
                )}
              </For>
            </ul>
          </>
        )}
      </For>
    </Show>
  )
}
