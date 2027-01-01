import { queryData } from "@/lib/queryData"
import { ChevronDown, FolderGit2, Github, Lock, X } from "lucide-solid"
import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import type { GitHubRepo, GitHubStatus } from "@/api/github"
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

// The dropdown scrolls, but the GitHub list holds every repository the account
// can reach, which can be hundreds. Rows past this stay out of the DOM, and the
// list says so.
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
  const pickerId = createUniqueId()
  const inputId = `${pickerId}-input`
  const listboxId = `${pickerId}-listbox`
  const { user, accountScopedStateVersion } = useAuth()
  const status = useGitHubStatus()
  const reposQuery = useGitHubRepos()
  const [open, setOpen] = createSignal(false)
  const [activeIndex, setActiveIndex] = createSignal(-1)
  // Snapshot recents once on mount — the modal re-mounts each time it opens,
  // so a fresh read here always reflects the latest persisted list.
  const recents = getRecentRepos({
    uid: user()?.uid ?? "",
    accountVersion: accountScopedStateVersion(),
  })

  const connected = () =>
    !status.isPending && !!queryData<GitHubStatus>(status)?.connected

  const repos = createMemo<GitHubRepo[]>(() =>
    reposQuery.isPending ? [] : (queryData(reposQuery) ?? [])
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

  const listVisible = () => open() && connected()
  const optionId = (repo: GitHubRepo) => `${listboxId}-option-${repo.id}`
  const activeRepo = () => filtered()[activeIndex()]
  const activeOptionId = () =>
    listVisible() && activeRepo() ? optionId(activeRepo()!) : undefined

  const pickRepo = (repo: GitHubRepo) => {
    props.onChange(repo.htmlUrl)
    setOpen(false)
    setActiveIndex(-1)
  }

  const clear = () => {
    props.onChange("")
    setOpen(false)
    setActiveIndex(-1)
  }

  const moveActive = (direction: 1 | -1) => {
    const options = filtered()
    if (!connected() || options.length === 0) return
    const wasVisible = listVisible()
    setOpen(true)
    const current = activeIndex()
    const next =
      !wasVisible || current < 0 || current >= options.length
        ? direction === 1
          ? 0
          : options.length - 1
        : (current + direction + options.length) % options.length
    setActiveIndex(next)
    // The list is longer than its box, so keep the highlighted row in view.
    // Queued: opening the list renders its rows after this handler.
    queueMicrotask(() =>
      document
        .getElementById(optionId(options[next]))
        ?.scrollIntoView?.({ block: "nearest" })
    )
  }

  return (
    <div class="space-y-1.5">
      <label class="mb-2 block text-sm font-medium" for={inputId}>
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
                    ? "flex items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11"
                    : "flex items-center gap-1 rounded-md border border-border/60 bg-muted/30 px-2 py-0.5 text-[11px] hover:bg-muted max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11"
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
          id={inputId}
          type="text"
          role="combobox"
          value={props.value}
          onInput={(e) => {
            props.onChange(e.currentTarget.value)
            setOpen(true)
            setActiveIndex(-1)
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault()
              moveActive(e.key === "ArrowDown" ? 1 : -1)
              return
            }
            if (e.key === "Enter" && listVisible() && activeRepo()) {
              e.preventDefault()
              e.stopPropagation()
              pickRepo(activeRepo()!)
              return
            }
            if (e.key === "Escape" && listVisible()) {
              e.preventDefault()
              e.stopPropagation()
              setOpen(false)
              setActiveIndex(-1)
            }
          }}
          // Delay close so a click on a dropdown row registers first.
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder={
            connected()
              ? t(msg("Search your repos or paste a URL…"))
              : "https://github.com/owner/repo"
          }
          autocomplete="off"
          aria-autocomplete="list"
          aria-expanded={listVisible() ? "true" : "false"}
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId()}
          class="w-full rounded-md border border-input bg-background px-3 py-2 pr-16 text-sm focus:outline-none focus:ring-1 focus:ring-ring max-sm:min-h-11 max-sm:pr-24 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:pr-24"
        />

        <div class="absolute inset-y-0 right-2 flex items-center gap-1 max-sm:right-0 max-sm:gap-0 [@media(pointer:coarse)]:right-0 [@media(pointer:coarse)]:gap-0">
          <Show when={props.value}>
            <button
              type="button"
              onClick={clear}
              aria-label={t(msg("Clear repository"))}
              class="inline-flex items-center justify-center rounded p-0.5 text-muted-foreground hover:text-foreground max-sm:min-h-11 max-sm:min-w-11 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </Show>
          <Show when={connected()}>
            <button
              type="button"
              onClick={() => {
                setOpen(!listVisible())
                setActiveIndex(-1)
              }}
              aria-label={t(msg("Toggle repository list"))}
              aria-expanded={listVisible() ? "true" : "false"}
              aria-controls={listboxId}
              class="inline-flex items-center justify-center rounded p-0.5 text-muted-foreground hover:text-foreground max-sm:min-h-11 max-sm:min-w-11 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
            >
              <ChevronDown class="h-3.5 w-3.5" />
            </button>
          </Show>
        </div>

        <Show when={open() && connected()}>
          <div
            id={listboxId}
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
                  {(repo, index) => (
                    <button
                      id={optionId(repo)}
                      type="button"
                      role="option"
                      tabindex={-1}
                      aria-selected={
                        activeIndex() === index() ? "true" : "false"
                      }
                      onMouseDown={(e) => {
                        e.preventDefault()
                        pickRepo(repo)
                      }}
                      class={[
                        "flex w-full items-center gap-2 rounded-sm px-2.5 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-muted/60 max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11",
                        {
                          "bg-muted/60": activeIndex() === index(),
                        },
                      ]}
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
                  <div class="px-2.5 py-1.5 text-xs text-muted-foreground">
                    {t(msg("{{count}} more. Type to narrow the list."), {
                      count: hiddenCount(),
                    })}
                  </div>
                </Show>
              </Match>
            </Switch>
          </div>
        </Show>
      </div>

      <Show when={!connected() && !status.isPending}>
        <p class="flex items-center gap-1 text-[11px] text-muted-foreground">
          <Github class="h-3 w-3" />
          <T>Connect GitHub in Settings to pick from your repositories.</T>
        </p>
      </Show>
    </div>
  )
}
