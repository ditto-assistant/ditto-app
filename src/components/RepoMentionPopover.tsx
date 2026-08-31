import { createMemo, For, Show } from "solid-js"
import { FolderGit2, Lock } from "lucide-solid"
import type { GitHubRepo } from "@/api/github"
import { T } from "@/i18n"

interface RepoMentionPopoverProps {
  query: string
  repos: GitHubRepo[]
  isLoading: boolean
  visible: boolean
  selectedIndex: number
  onSelect: (repo: GitHubRepo) => void
  onDismiss: () => void
}

export function RepoMentionPopover(props: RepoMentionPopoverProps) {
  const filtered = createMemo(() => {
    const q = props.query.toLowerCase()
    if (!q) return props.repos.slice(0, 8)
    return props.repos
      .filter(
        (r) =>
          r.name.toLowerCase().includes(q) ||
          r.fullName.toLowerCase().includes(q)
      )
      .slice(0, 8)
  })

  return (
    <Show when={props.visible && (props.isLoading || filtered().length > 0)}>
      <div
        data-repo-mention-popover
        class="absolute bottom-full left-0 right-0 mb-1 z-50 max-h-[300px] overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-lg"
      >
        <div class="px-2 py-1 text-[10px] text-muted-foreground">
          <T>Repositories</T>
        </div>
        <Show
          when={!props.isLoading}
          fallback={
            <div class="px-2.5 py-1.5 text-sm text-muted-foreground">
              <T>Loading repositories...</T>
            </div>
          }
        >
          <For each={filtered()}>
            {(repo, index) => (
              <button
                type="button"
                tabindex={-1}
                class={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-left transition-colors ${
                  index() === props.selectedIndex
                    ? "bg-primary/15 text-primary"
                    : "text-foreground hover:bg-muted/50"
                }`}
                onMouseEnter={() => {
                  // no-op: selection is managed by parent via keyboard
                }}
                onMouseDown={(e) => {
                  e.preventDefault()
                  props.onSelect(repo)
                }}
              >
                <FolderGit2 class="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
                <span class="truncate font-medium">{repo.name}</span>
                <span class="text-[10px] text-muted-foreground truncate">
                  {repo.fullName.split("/")[0]}
                </span>
                <Show when={repo.private}>
                  <Lock class="h-3 w-3 text-amber-400/70 flex-shrink-0" />
                </Show>
                <Show when={repo.language}>
                  <span class="text-[9px] text-muted-foreground/70 flex-shrink-0 ml-auto">
                    {repo.language}
                  </span>
                </Show>
              </button>
            )}
          </For>
        </Show>
      </div>
    </Show>
  )
}
