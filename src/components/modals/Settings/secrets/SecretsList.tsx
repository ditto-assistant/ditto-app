import { createMemo, For, Show } from "solid-js"
import type { SecretMetadata } from "@/api/secrets"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Lock, Pencil, Trash2 } from "@/components/v2/V2AppIcons"
import { V2SettingsEmpty } from "@/components/v2/V2SettingsPrimitives"
import { msg, T, useT } from "@/i18n"
import { allowedHostsLabel, hasUnsetHostAllowlist } from "./hostAllowlist"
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
        <V2SettingsEmpty
          icon={<Lock class="h-5 w-5" />}
          title={<T>No secrets yet</T>}
          description={
            <T>
              Add an API key or token and Ditto can use it in chat, code, and
              scheduled runs without ever showing it back to you.
            </T>
          }
          action={
            <Button onClick={props.onAdd}>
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
              nested V2SettingsGroup. A group body is a bordered, rounded card,
              so nesting one draws a card inside a card. The primitives already
              support this shape: `.v2-settings-group-body > ul + ul` puts a
              divider between consecutive lists.
            */}
            <Show when={grouped().length > 1}>
              <p class="px-3 pt-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {scopeLabel(group.scope)}
              </p>
            </Show>
            <ul class="v2-settings-composed-body">
              <For each={group.items}>
                {(secret) => (
                  <li class="v2-settings-row">
                    <span class="v2-settings-row-copy min-w-0">
                      <span class="v2-settings-row-title flex flex-wrap items-center gap-2">
                        <span class="font-mono">{secret.name}</span>
                        <Show when={secret.tier === "sealed"}>
                          <Badge variant="secondary">
                            {tierLabel(secret.tier)}
                          </Badge>
                        </Show>
                        <Show when={secret.accessMode === "always"}>
                          <Badge variant="outline">
                            {accessModeLabel(secret.accessMode)}
                          </Badge>
                        </Show>
                        {/*
                          A secret written before the allowlist was required.
                          The backend keeps releasing it anywhere, so the row
                          has to say that out loud rather than show an empty
                          host list that reads as a restriction.
                        */}
                        <Show when={hasUnsetHostAllowlist(secret.allowedHosts)}>
                          <Badge
                            variant="outline"
                            class="border-amber-500/40 text-amber-700 dark:text-amber-300"
                          >
                            <T>No destination limit</T>
                          </Badge>
                        </Show>
                      </span>
                      <span class="v2-settings-row-description">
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
                        <span>
                          {" · "}
                          {allowedHostsLabel(secret.allowedHosts)}
                        </span>
                        <Show when={hasUnsetHostAllowlist(secret.allowedHosts)}>
                          <span>
                            {" · "}
                            <button
                              type="button"
                              class="underline underline-offset-2"
                              onClick={() => props.onEdit(secret)}
                            >
                              <T>Set a destination</T>
                            </button>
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
                    <span class="v2-settings-row-action flex gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => props.onEdit(secret)}
                        aria-label={t(msg("Edit access for {{name}}"), {
                          name: secret.name,
                        })}
                      >
                        <Pencil class="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => props.onDelete(secret)}
                        aria-label={t(msg("Delete {{name}}"), {
                          name: secret.name,
                        })}
                      >
                        <Trash2 class="h-4 w-4" />
                      </Button>
                    </span>
                  </li>
                )}
              </For>
            </ul>
          </>
        )}
      </For>
    </Show>
  )
}
