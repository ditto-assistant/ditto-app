import { Check, FolderGit2, Lock } from "@/components/v2/V2AppIcons"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  type JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import type { GitHubRepo } from "@/api/github"
import { V2Icon } from "@/components/v2/V2Brand"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import { Portal } from "solid-js/web"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { useAuth } from "@/hooks/useAuth"
import { useGitHubRepos } from "@/hooks/useGitHub"
import { msg, T, useT } from "@/i18n"
import { getRecentRepos } from "@/lib/recentRepos"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import type { CodeWorkspace } from "./codeModeState"
import { NO_REPO_KEY, repoRefFromUrl } from "./codeTasks"

export interface RepoOption {
  key: string
  fullName: string
  url: string
  private?: boolean
  language?: string
  section:
    | "project"
    | "selected"
    | "pinned"
    | "recent"
    | "github"
    | "typed"
    | "none"
  /** A project row: picking it selects the project and all its repos. */
  projectId?: string
  repoUrls?: string[]
}

/** A project as the picker lists it. */
export interface WorkspaceProjectOption {
  id: string
  name: string
  repos: readonly { url: string; fullName: string }[]
}

const EMPTY_REPOS: readonly GitHubRepo[] = []

/**
 * Build the picker's options: pinned, recent, then the user's GitHub repos,
 * each repository once, filtered by the query. A query that looks like a repo
 * but matches nothing is offered as "Use <query>" so any public URL works.
 */
export function buildRepoOptions(input: {
  query: string
  pinned: readonly { key: string; fullName: string; url: string }[]
  recent: readonly { fullName: string; url: string; private?: boolean }[]
  github: readonly GitHubRepo[]
  limit?: number
}): RepoOption[] {
  const query = input.query.trim().toLowerCase()
  const seen = new Set<string>()
  const out: RepoOption[] = []
  const matches = (fullName: string) =>
    !query || fullName.toLowerCase().includes(query)
  const push = (option: RepoOption) => {
    if (seen.has(option.key) || !matches(option.fullName)) return
    seen.add(option.key)
    out.push(option)
  }
  for (const pin of input.pinned) push({ ...pin, section: "pinned" })
  for (const recent of input.recent) {
    const ref = repoRefFromUrl(recent.url)
    push({
      key: ref.key,
      fullName: ref.fullName,
      url: recent.url,
      private: recent.private,
      section: "recent",
    })
  }
  const limit = input.limit ?? 40
  for (const repo of input.github) {
    if (out.length >= limit) break
    push({
      key: repoRefFromUrl(repo.htmlUrl).key,
      fullName: repo.fullName,
      url: repo.htmlUrl,
      private: repo.private,
      language: repo.language,
      section: "github",
    })
  }
  if (query && out.length === 0) {
    const typed = repoRefFromUrl(input.query)
    if (typed.key !== NO_REPO_KEY && /[/:]/.test(input.query)) {
      out.push({
        key: typed.key,
        fullName: typed.fullName,
        url: typed.url,
        section: "typed",
      })
    }
  }
  return out
}

/** The trigger label for a set of repositories. */
function workspaceLabel(
  repos: readonly string[],
  noneLabel: string,
  moreLabel: (first: string, more: number) => string
): string {
  if (repos.length === 0) return noneLabel
  const first =
    repoRefFromUrl(repos[0]).name || repoRefFromUrl(repos[0]).fullName
  if (repos.length === 1) return repoRefFromUrl(repos[0]).fullName
  return moreLabel(first, repos.length - 1)
}

/**
 * "Where am I working?" — the composer's workspace chip in Code mode.
 *
 * A task works in a project, or in zero or more repositories. Projects lead
 * the list (picking one selects its repositories); repositories follow —
 * pinned, recent, then
 * the user's GitHub repositories; each row toggles membership, so picking
 * several repositories is as quick as picking one, and "No repository" clears
 * the set for a scratch task. A pasted URL is offered as "Use <url>".
 * Keyboard: type to filter, arrows to move, Enter or Space to toggle, Escape
 * to close.
 */
export function V2CodeWorkspacePicker(props: {
  value: CodeWorkspace
  onChange: (workspace: CodeWorkspace) => void
  /** The space's projects, listed first; empty on backends without them. */
  projects?: readonly WorkspaceProjectOption[]
  pinned: readonly { key: string; fullName: string; url: string }[]
  /** GitHub is connected, so the repository list can load. */
  githubReady: boolean
  disabled?: boolean
  /** The trigger's class; the chat composer passes its context-chip class. */
  triggerClass?: string
}): JSX.Element {
  const t = useT()
  const id = createUniqueId()
  const listboxId = `${id}-listbox`
  const drawerId = `${id}-drawer`
  const drawerTitleId = `${id}-drawer-title`
  const { user, accountScopedStateVersion } = useAuth()
  const [open, setOpen] = createSignal(false)
  const repos = useGitHubRepos({
    enabled: () => props.githubReady && open(),
  })
  const [query, setQuery] = createSignal("")
  const [active, setActive] = createSignal(0)

  const githubRepos = createMemo<readonly GitHubRepo[]>(() =>
    repos.status === "success"
      ? (untrackedQueryData(repos) ?? EMPTY_REPOS)
      : EMPTY_REPOS
  )
  const recents = createMemo(() => {
    void open()
    return getRecentRepos({
      uid: user()?.uid ?? "",
      accountVersion: accountScopedStateVersion(),
    })
  })
  const selectedKeys = createMemo(
    () => new Set(props.value.repos.map((repo) => repoRefFromUrl(repo).key))
  )
  const currentProject = createMemo(() =>
    props.value.projectId
      ? props.projects?.find((project) => project.id === props.value.projectId)
      : undefined
  )
  // Selected repositories lead the list so a multi-repo workspace can be
  // reviewed and trimmed without searching for each member.
  const options = createMemo(() => {
    const built = buildRepoOptions({
      query: query(),
      pinned: props.pinned,
      recent: recents(),
      github: githubRepos(),
    })
    const q = query().trim().toLowerCase()
    const projectRows: RepoOption[] = (props.projects ?? [])
      .filter(
        (project) =>
          !q ||
          project.name.toLowerCase().includes(q) ||
          project.repos.some((repo) => repo.fullName.toLowerCase().includes(q))
      )
      .slice(0, q ? 8 : 6)
      .map((project) => ({
        key: `project:${project.id}`,
        fullName: project.name,
        url: project.repos[0]?.url ?? "",
        section: "project" as const,
        projectId: project.id,
        repoUrls: project.repos.map((repo) =>
          repo.fullName ? `https://github.com/${repo.fullName}` : repo.url
        ),
      }))
    if (q) return [...projectRows, ...built]
    const selected: RepoOption[] = props.value.repos
      .map((url) => {
        const ref = repoRefFromUrl(url)
        return {
          key: ref.key,
          fullName: ref.fullName,
          url,
          section: "selected" as const,
        }
      })
      .filter((option) => option.key !== NO_REPO_KEY)
    const rest = built.filter((option) => !selectedKeys().has(option.key))
    return [...projectRows, ...selected, ...rest]
  })
  const optionId = (index: number) => `${listboxId}-${index}`
  // Row 0 is always "No repository"; options follow it.
  const rowCount = () => options().length + 1

  const toggle = (option: RepoOption) => {
    if (option.projectId) {
      props.onChange({
        repos: option.repoUrls ?? [],
        projectId: option.projectId,
      })
      setOpen(false)
      setQuery("")
      return
    }
    // Editing the repositories by hand leaves the picked project.
    if (selectedKeys().has(option.key)) {
      props.onChange({
        repos: props.value.repos.filter(
          (url) => repoRefFromUrl(url).key !== option.key
        ),
      })
    } else {
      props.onChange({ repos: [...props.value.repos, option.url] })
    }
    if (option.section === "typed") setQuery("")
  }
  const isChosen = (option: RepoOption) =>
    option.projectId
      ? option.projectId === props.value.projectId
      : selectedKeys().has(option.key)
  const clear = () => {
    props.onChange({ repos: [] })
    setOpen(false)
    setQuery("")
  }
  const activate = (index: number) => {
    if (index === 0) return clear()
    const option = options()[index - 1]
    if (option) toggle(option)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      const step = event.key === "ArrowDown" ? 1 : -1
      setActive((current) => (current + step + rowCount()) % rowCount())
      return
    }
    if (event.key === "Enter") {
      event.preventDefault()
      activate(active())
    }
  }
  const sectionLabel = (section: RepoOption["section"]) => {
    switch (section) {
      case "project":
        return t(msg("Projects"))
      case "selected":
        return t(msg("In this task"))
      case "pinned":
        return t(msg("Pinned"))
      case "recent":
        return t(msg("Recent"))
      case "github":
        return t(msg("Your repositories"))
      default:
        return ""
    }
  }
  const label = () =>
    currentProject()?.name ??
    workspaceLabel(props.value.repos, t(msg("No repository")), (first, more) =>
      t(msg("{{first}} + {{count}} more"), { first, count: more })
    )

  const isDesktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let triggerRef: HTMLButtonElement | undefined
  const onOpenChange = (next: boolean) => {
    setOpen(next)
    if (next) setActive(props.value.repos.length ? 1 : 0)
    else setQuery("")
  }
  const close = () => onOpenChange(false)
  // Crossing the desktop breakpoint swaps popover and drawer; close rather
  // than let the newly mounted one open without a gesture.
  let wasDesktop = isDesktop()
  createEffect(() => {
    const desktop = isDesktop()
    if (desktop === wasDesktop) return
    wasDesktop = desktop
    const shouldRestoreFocus = open()
    close()
    if (shouldRestoreFocus) {
      requestAnimationFrame(() => triggerRef?.focus({ preventScroll: true }))
    }
  })
  const triggerContents = () => (
    <>
      <FolderGit2 class="h-4 w-4" aria-hidden="true" />
      <span class="v2-code-repo-trigger-label">{label()}</span>
      <V2Icon name="down" size={12} />
    </>
  )
  const pickerBody = (drawer = false) => (
    <>
      <input
        class="v2-code-repo-search"
        type="text"
        role="combobox"
        aria-label={t(msg("Search repositories or paste a URL"))}
        aria-controls={listboxId}
        aria-expanded="true"
        aria-autocomplete="list"
        aria-activedescendant={optionId(active())}
        placeholder={t(msg("Search repositories or paste a URL"))}
        value={query()}
        autocomplete="off"
        ref={(element) => {
          if (drawer)
            queueMicrotask(() => element.focus({ preventScroll: true }))
        }}
        onInput={(event) => {
          setQuery(event.currentTarget.value)
          setActive(event.currentTarget.value ? 1 : 0)
        }}
        onKeyDown={onKeyDown}
      />
      <div
        id={listboxId}
        role="listbox"
        aria-multiselectable="true"
        aria-label={t(msg("Repositories"))}
        class="v2-code-repo-list"
      >
        <button
          id={optionId(0)}
          type="button"
          role="option"
          tabindex={-1}
          aria-selected={props.value.repos.length === 0}
          class="v2-code-repo-option"
          classList={{
            "is-active": active() === 0,
            "is-current": props.value.repos.length === 0,
          }}
          data-testid="code-workspace-none"
          onMouseEnter={() => setActive(0)}
          onClick={clear}
        >
          <span class="v2-code-repo-check" aria-hidden="true">
            <Show when={props.value.repos.length === 0}>
              <Check class="h-3.5 w-3.5" />
            </Show>
          </span>
          <span class="v2-code-repo-option-name">
            <T>No repository</T>
          </span>
          <span class="v2-code-repo-option-meta">
            <T>scratch workspace</T>
          </span>
        </button>
        <For each={options()}>
          {(option, index) => (
            <>
              <Show
                when={
                  option.section !== "typed" &&
                  options()[index() - 1]?.section !== option.section
                }
              >
                <div class="v2-code-repo-section" aria-hidden="true">
                  {sectionLabel(option.section)}
                </div>
              </Show>
              <button
                id={optionId(index() + 1)}
                type="button"
                role="option"
                tabindex={-1}
                aria-selected={isChosen(option)}
                class="v2-code-repo-option"
                classList={{
                  "is-active": active() === index() + 1,
                  "is-current": isChosen(option),
                }}
                data-testid={
                  option.projectId
                    ? "code-workspace-project"
                    : "code-workspace-option"
                }
                data-repo={option.fullName}
                data-project-id={option.projectId}
                onMouseEnter={() => setActive(index() + 1)}
                onClick={() => toggle(option)}
              >
                <span class="v2-code-repo-check" aria-hidden="true">
                  <Show when={isChosen(option)}>
                    <Check class="h-3.5 w-3.5" />
                  </Show>
                </span>
                <span class="v2-code-repo-option-name">
                  <Show
                    when={option.section === "typed"}
                    fallback={option.fullName}
                  >
                    {t(msg("Use {{name}}"), { name: option.fullName })}
                  </Show>
                </span>
                <Show when={option.private}>
                  <Lock
                    class="h-3 w-3 shrink-0"
                    aria-label={t(msg("Private"))}
                  />
                </Show>
                <Show when={option.language}>
                  <span class="v2-code-repo-option-meta">
                    {option.language}
                  </span>
                </Show>
                <Show when={option.projectId}>
                  <span class="v2-code-repo-option-meta">
                    {(option.repoUrls ?? [])
                      .map((url) => repoRefFromUrl(url).name)
                      .join(", ") || t(msg("no repositories"))}
                  </span>
                </Show>
              </button>
            </>
          )}
        </For>
        <Show
          when={
            props.githubReady &&
            repos.fetchStatus === "fetching" &&
            githubRepos().length === 0
          }
        >
          <p class="v2-code-repo-note" role="status">
            <T>Loading repositories…</T>
          </p>
        </Show>
        <Show
          when={
            props.githubReady &&
            repos.status === "error" &&
            githubRepos().length === 0
          }
        >
          <p class="v2-code-repo-note" role="status">
            <T>Couldn't load your repositories. Paste a URL instead.</T>
          </p>
        </Show>
        <Show when={!props.githubReady}>
          <p class="v2-code-repo-note">
            <T>Connect GitHub to pick from your repositories.</T>
          </p>
        </Show>
      </div>
    </>
  )

  return (
    <Show
      when={isDesktop()}
      fallback={
        <>
          <button
            ref={triggerRef}
            type="button"
            class={props.triggerClass ?? "v2-code-repo-trigger"}
            disabled={props.disabled}
            aria-label={t(msg("Where am I working? {{workspace}}"), {
              workspace: label(),
            })}
            aria-haspopup="dialog"
            aria-expanded={open()}
            aria-controls={open() ? drawerId : undefined}
            title={t(msg("Where am I working?"))}
            data-testid="code-workspace-picker"
            data-repo-count={props.value.repos.length}
            data-project-id={props.value.projectId ?? ""}
            onClick={() => onOpenChange(!open())}
          >
            {triggerContents()}
          </button>
          <Show when={open()}>
            <V2CodeRepoDrawer
              id={drawerId}
              titleId={drawerTitleId}
              onClose={close}
            >
              {pickerBody(true)}
            </V2CodeRepoDrawer>
          </Show>
        </>
      }
    >
      <Popover
        open={open()}
        onOpenChange={onOpenChange}
        placement="top-start"
        gutter={6}
        fitViewport
      >
        <PopoverTrigger
          ref={triggerRef}
          class={props.triggerClass ?? "v2-code-repo-trigger"}
          disabled={props.disabled}
          aria-label={t(msg("Where am I working? {{workspace}}"), {
            workspace: label(),
          })}
          title={t(msg("Where am I working?"))}
          data-testid="code-workspace-picker"
          data-repo-count={props.value.repos.length}
          data-project-id={props.value.projectId ?? ""}
        >
          {triggerContents()}
        </PopoverTrigger>
        <PopoverPortal>
          <PopoverContent class="v2-code-repo-popover v2-floating-menu v2-portal-scope">
            <p class="v2-code-repo-heading">
              <T>Where am I working?</T>
            </p>
            {pickerBody()}
          </PopoverContent>
        </PopoverPortal>
      </Popover>
    </Show>
  )
}

function V2CodeRepoDrawer(props: {
  id: string
  titleId: string
  onClose: () => void
  children: JSX.Element
}) {
  const t = useT()
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let panelRef: HTMLElement | undefined
  const [viewport, setViewport] = createSignal({
    bottom: 0,
    height: typeof window === "undefined" ? 0 : window.innerHeight,
    keyboardOpen: false,
  })

  createEffect(() => {
    const visualViewport = window.visualViewport
    const update = () => {
      const height = visualViewport?.height ?? window.innerHeight
      const bottom = Math.max(
        0,
        window.innerHeight - (visualViewport?.offsetTop ?? 0) - height
      )
      const isLandscape =
        window.screen.orientation?.type.startsWith("landscape") ??
        window.innerWidth > window.innerHeight
      const screenHeight = isLandscape
        ? Math.min(window.screen.width, window.screen.height)
        : Math.max(window.screen.width, window.screen.height)
      setViewport({
        bottom,
        height,
        keyboardOpen:
          bottom > 100 || (height < 500 && height < screenHeight * 0.65),
      })
    }
    update()
    visualViewport?.addEventListener("resize", update)
    visualViewport?.addEventListener("scroll", update)
    window.addEventListener("resize", update)
    onCleanup(() => {
      visualViewport?.removeEventListener("resize", update)
      visualViewport?.removeEventListener("scroll", update)
      window.removeEventListener("resize", update)
    })
  })

  onMount(() => {
    if (!panelRef) return
    const release = activateModalFocusTrap({
      modalElement: panelRef,
      initialFocusTarget:
        panelRef.querySelector<HTMLElement>("[role='combobox']"),
      onClose: props.onClose,
    })
    onCleanup(release)
  })

  return (
    <Portal mount={getInteractiveOverlayRoot()}>
      <div class="v2-code-repo-overlay v2-portal-scope">
        <button
          type="button"
          class="v2-code-repo-scrim"
          aria-label={t(msg("Close repository selector"))}
          onClick={props.onClose}
        />
        <section
          ref={panelRef}
          id={props.id}
          class="v2-code-repo-sheet"
          role="dialog"
          data-modal-root="true"
          data-modal-z-index="130"
          aria-modal="true"
          aria-labelledby={props.titleId}
          tabindex="-1"
          style={{
            bottom: `${viewport().bottom}px`,
            "max-height": viewport().keyboardOpen
              ? `${Math.max(0, viewport().height - 12)}px`
              : "min(84dvh, 48rem)",
            height: viewport().keyboardOpen
              ? `${Math.max(0, viewport().height)}px`
              : "min(84dvh, 48rem)",
          }}
        >
          <div class="v2-code-repo-sheet-handle" aria-hidden="true">
            <span />
          </div>
          <header class="v2-code-repo-sheet-header">
            <h2 id={props.titleId}>
              <T>Where am I working?</T>
            </h2>
            <button
              type="button"
              class="v2-code-repo-sheet-close"
              aria-label={t(msg("Close repository selector"))}
              onClick={props.onClose}
            >
              <V2Icon name="close" size={18} />
            </button>
          </header>
          <div class="v2-code-repo-sheet-body">{props.children}</div>
        </section>
      </div>
    </Portal>
  )
}
