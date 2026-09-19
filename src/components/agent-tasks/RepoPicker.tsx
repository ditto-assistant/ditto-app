import { ChevronDown, FolderGit2, Github, Lock, X } from "lucide-solid"
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import type { GitHubRepo } from "@/api/github"
import { useGitHubRepos, useGitHubStatus } from "@/hooks/useGitHub"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { getRecentRepos } from "@/lib/recentRepos"

interface RepoPickerProps {
  value: string
  onChange: (value: string) => void
}

// Strip a github URL down to its searchable "owner/repo" tail so typing in the
// combobox still filters the dropdown even when the field already holds a full
// URL (e.g. after picking a repo, then editing).
function searchableQuery(value: string): string {
  const m = value.match(/github\.com[/:](.+?)(?:\.git)?\/?$/i)
  return (m ? m[1] : value).toLowerCase().trim()
}

// The dropdown scrolls, so it can list far more than the eight rows it used to
// cap at — that cap made connected repos look missing for anyone with more than
// eight of them. Keep an upper bound anyway: the backend paginates through every
// accessible repo, so an org member can come back with hundreds, and rendering
// all of them would be a lot of DOM for a picker you can type into.
const MAX_VISIBLE_REPOS = 50

/**
 * RepoPicker is the repository selector for the New Agent modal. When the user
 * is connected to GitHub it offers a searchable dropdown of their repos plus
 * one-click buttons for recently used repos. The underlying control is always
 * a plain text field, so a manual repo URL works as a fallback regardless of
 * GitHub connection state.
 */
export function RepoPicker(props: RepoPickerProps) {
  const t = useT()
  const { user, accountScopedStateVersion } = useAuth()
  const status = useGitHubStatus()
  const reposQuery = useGitHubRepos()
  const [open, setOpen] = createSignal(false)
  // Snapshot recents once on mount — the modal re-mounts each time it opens,
  // so a fresh read here always reflects the latest persisted list.
  const recents = getRecentRepos({
    uid: user()?.uid ?? "",
    accountVersion: accountScopedStateVersion(),
  })

  const connected = () => !status.isPending && !!status.data?.connected

  const repos = createMemo<GitHubRepo[]>(() =>
    reposQuery.isPending ? [] : (reposQuery.data ?? [])
  )

  const matching = createMemo(() => {
    const q = searchableQuery(props.value)
    const list = repos()
    if (!q) return list
    return list.filter(
      (r) =>
        r.name.toLowerCase().includes(q) || r.fullName.toLowerCase().includes(q)
    )
  })

  const filtered = createMemo(() => matching().slice(0, MAX_VISIBLE_REPOS))
  const hiddenCount = () => matching().length - filtered().length

  const pickRepo = (repo: GitHubRepo) => {
    props.onChange(repo.htmlUrl)
    setOpen(false)
  }

  const clear = () => {
    props.onChange("")
    setOpen(false)
  }

  return (
    <div class="space-y-1.5">
      <label class="text-sm font-medium" for="repo-picker-input">
        <T>Repository (optional)</T>
      </label>

      <Show when={recents.length > 0}>
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="text-[11px] uppercase tracking-wide text-muted-foreground">
            <T>Recent:</T>
          </span>
          <For each={recents}>
            {(r) => (
              <button
                type="button"
                onClick={() => props.onChange(r.url)}
                title={r.url}
                class={
                  props.value === r.url
                    ? "flex items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary"
                    : "flex items-center gap-1 rounded-md border border-border/60 bg-muted/30 px-2 py-0.5 text-[11px] hover:bg-muted"
                }
              >
                <FolderGit2 class="h-3 w-3 text-muted-foreground" />
                {r.fullName}
                <Show when={r.private}>
                  <Lock class="h-2.5 w-2.5 text-amber-400/70" />
                </Show>
              </button>
            )}
          </For>
        </div>
      </Show>

      <div class="relative">
        <input
          id="repo-picker-input"
          type="text"
          value={props.value}
          onInput={(e) => {
            props.onChange(e.currentTarget.value)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          // Delay close so a click on a dropdown row registers first.
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder={
            connected()
              ? t(msg("Search your repos or paste a URL…"))
              : "https://github.com/owner/repo"
          }
          autocomplete="off"
          aria-expanded={open()}
          aria-controls="repo-picker-list"
          class="w-full rounded-md border border-input bg-background px-3 py-2 pr-16 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
        />

        <div class="absolute inset-y-0 right-2 flex items-center gap-1">
          <Show when={props.value}>
            <button
              type="button"
              onClick={clear}
              aria-label={t(msg("Clear repository"))}
              class="rounded p-0.5 text-muted-foreground hover:text-foreground"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </Show>
          <Show when={connected()}>
            <button
              type="button"
              tabindex={-1}
              onClick={() => setOpen((v) => !v)}
              aria-label={t(msg("Toggle repository list"))}
              class="rounded p-0.5 text-muted-foreground hover:text-foreground"
            >
              <ChevronDown class="h-3.5 w-3.5" />
            </button>
          </Show>
        </div>

        <Show when={open() && connected()}>
          <div
            id="repo-picker-list"
            role="listbox"
            class="absolute left-0 right-0 top-full z-50 mt-1 max-h-[260px] overflow-y-auto rounded-md border border-border bg-popover p-1 shadow-lg"
          >
            <Switch>
              <Match when={reposQuery.isError && repos().length === 0}>
                <div class="px-2.5 py-2 text-xs text-muted-foreground">
                  <T>
                    Couldn't load repositories. Check your GitHub connection or
                    paste a URL
                  </T>
                </div>
              </Match>
              <Match when={reposQuery.isPending}>
                <div class="px-2.5 py-2 text-xs text-muted-foreground">
                  <T>Loading repositories…</T>
                </div>
              </Match>
              <Match when={filtered().length === 0}>
                <div class="px-2.5 py-2 text-xs text-muted-foreground">
                  <T>No matching repositories</T>
                </div>
              </Match>
              <Match when={true}>
                <For each={filtered()}>
                  {(repo) => (
                    <button
                      type="button"
                      role="option"
                      aria-selected={props.value === repo.htmlUrl}
                      onMouseDown={(e) => {
                        e.preventDefault()
                        pickRepo(repo)
                      }}
                      class="flex w-full items-center gap-2 rounded-sm px-2.5 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-muted/60"
                    >
                      <FolderGit2 class="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
                      <span class="truncate font-medium">{repo.name}</span>
                      <span class="truncate text-[10px] text-muted-foreground">
                        {repo.fullName.split("/")[0]}
                      </span>
                      <Show when={repo.private}>
                        <Lock class="h-3 w-3 flex-shrink-0 text-amber-400/70" />
                      </Show>
                      <Show when={repo.language}>
                        <span class="ml-auto flex-shrink-0 text-[9px] text-muted-foreground/70">
                          {repo.language}
                        </span>
                      </Show>
                    </button>
                  )}
                </For>
                <Show when={hiddenCount() > 0}>
                  <div class="px-2.5 py-1.5 text-[11px] text-muted-foreground">
                    {t(msg("{{count}} more — keep typing to narrow the list"), {
                      count: hiddenCount(),
                    })}
                  </div>
                </Show>
              </Match>
            </Switch>
          </div>
        </Show>
      </div>

      <Show when={!connected() && !status.isLoading}>
        <p class="flex items-center gap-1 text-[11px] text-muted-foreground">
          <Github class="h-3 w-3" />
          <T>Connect GitHub in Settings to pick from your repositories.</T>
        </p>
      </Show>
    </div>
  )
}
