import { type Component, For, Show } from "solid-js"
import type { GitHubDittoAccount } from "@/api/github"
import { Badge } from "@/components/ui/badge"

type GitHubLinkedAccountsProps = {
  accounts: GitHubDittoAccount[]
}

export const GitHubLinkedAccounts: Component<GitHubLinkedAccountsProps> = (
  props
) => (
  <section
    class="space-y-3 rounded-lg border p-3"
    aria-labelledby="github-linked-ditto-accounts"
  >
    <div>
      <h4 id="github-linked-ditto-accounts" class="text-sm font-medium">
        Ditto accounts using this GitHub login
      </h4>
      <p class="text-xs text-muted-foreground">
        Personal and work Ditto accounts can share this GitHub login. Each
        account keeps its own settings and private data.
      </p>
    </div>
    <Show
      when={props.accounts.length > 0}
      fallback={
        <p class="text-xs text-muted-foreground">
          No linked Ditto accounts were reported.
        </p>
      }
    >
      <ul class="space-y-2" aria-label="Linked Ditto accounts">
        <For each={props.accounts}>
          {(account) => (
            <li class="flex min-w-0 items-center justify-between gap-3 rounded-md bg-muted/40 px-3 py-2">
              <span class="min-w-0 truncate text-sm font-medium">
                {account.current
                  ? account.username
                    ? `This Ditto account (@${account.username})`
                    : "This Ditto account"
                  : account.username
                    ? `@${account.username}`
                    : "Another Ditto account"}
              </span>
              <Show when={account.current}>
                <Badge variant="outline" class="shrink-0 text-[10px]">
                  Current
                </Badge>
              </Show>
            </li>
          )}
        </For>
      </ul>
    </Show>
  </section>
)
