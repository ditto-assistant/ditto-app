import { type Component, For, Show } from "solid-js"
import type { GitHubDittoAccount } from "@/api/github"
import { Badge } from "@/components/ui/badge"
import { msg, T, useT } from "@/i18n"

type GitHubLinkedAccountsProps = {
  accounts: GitHubDittoAccount[]
}

export const GitHubLinkedAccounts: Component<GitHubLinkedAccountsProps> = (
  props
) => {
  const t = useT()
  return (
    <section
      class="space-y-3 rounded-lg border p-3"
      aria-labelledby="github-linked-ditto-accounts"
    >
      <div>
        <h4 id="github-linked-ditto-accounts" class="text-sm font-medium">
          <T>Ditto accounts using this GitHub login</T>
        </h4>
        <p class="text-xs text-muted-foreground">
          <T>
            Personal and work Ditto accounts can share this GitHub login. Each
            account keeps its own settings and private data.
          </T>
        </p>
      </div>
      <Show
        when={props.accounts.length > 0}
        fallback={
          <p class="text-xs text-muted-foreground">
            <T>No linked Ditto accounts were reported.</T>
          </p>
        }
      >
        <ul class="space-y-2" aria-label={t(msg("Linked Ditto accounts"))}>
          <For each={props.accounts}>
            {(account) => (
              <li class="flex min-w-0 items-center justify-between gap-3 rounded-md bg-muted/40 px-3 py-2">
                <span class="min-w-0 truncate text-sm font-medium">
                  {account.current
                    ? account.username
                      ? t(msg("This Ditto account (@{{username}})"), {
                          username: account.username,
                        })
                      : t(msg("This Ditto account"))
                    : account.username
                      ? `@${account.username}`
                      : t(msg("Another Ditto account"))}
                </span>
                <Show when={account.current}>
                  <Badge variant="outline" class="shrink-0 text-[10px]">
                    <T>Current</T>
                  </Badge>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>
  )
}
