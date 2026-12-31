import {
  Cloud,
  CodeXml,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Laptop,
  MessagesSquare,
  SquareTerminal,
  Workflow,
} from "lucide-solid"
import { createSignal, For, Match, onCleanup, Show, Switch } from "solid-js"
import type { AgentJob } from "@/api/agentJobs"
import { BrandIcon } from "@/components/shell/Brand"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { remoteHarnessDisplay } from "@/hooks/useRemoteSessionsDirectory"
import { msg, T, useT } from "@/i18n"
import { busyControlAttrs } from "@/lib/busyControlAttrs"
import { createMobileLongPress } from "@/lib/mobileLongPress"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import { codeTaskTitle, repoRefFromUrl } from "./codeTasks"
import { taskWorkStatus, type WorkItem, type WorkStatus } from "./codeWorkList"
import type { JSX } from "@solidjs/web"

export const WORK_STATUS_LABEL: Record<WorkStatus, string> = {
  awaiting_approval: msg("Needs your OK"),
  resumable: msg("Failed, can resume"),
  review: msg("Needs review"),
  unread: msg("Unread messages"),
  pending: msg("Starting"),
  running: msg("Running"),
  live: msg("Live"),
  open: msg("Open"),
  draft: msg("Draft"),
  completed: msg("Completed"),
  failed: msg("Failed"),
  cancelled: msg("Cancelled"),
  merged: msg("Merged"),
  closed: msg("Closed"),
  offline: msg("Offline"),
}

function shortAge(at: number, now: number, t: ReturnType<typeof useT>): string {
  if (!at) return ""
  const minutes = Math.floor(Math.max(0, now - at) / 60_000)
  if (minutes < 1) return t(msg("now"))
  if (minutes < 60) return t(msg("{{count}}m"), { count: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t(msg("{{count}}h"), { count: hours })
  const days = Math.floor(hours / 24)
  if (days < 7) return t(msg("{{count}}d"), { count: days })
  return t(msg("{{count}}w"), { count: Math.floor(days / 7) })
}

function WorkIcon(props: { item: WorkItem }): JSX.Element {
  const kind = () => props.item.source.kind
  const status = () => props.item.status
  return (
    <span
      class="code-work-icon"
      data-kind={kind()}
      data-status={status()}
      aria-hidden="true"
    >
      <Switch fallback={<CodeXml />}>
        <Match when={status() === "merged"}>
          <GitMerge />
        </Match>
        <Match when={status() === "closed"}>
          <GitPullRequestClosed />
        </Match>
        <Match when={status() === "draft"}>
          <GitPullRequestDraft />
        </Match>
        <Match when={kind() === "pr"}>
          <GitPullRequest />
        </Match>
        <Match when={kind() === "workflow"}>
          <Workflow />
        </Match>
        <Match when={kind() === "session"}>
          <SquareTerminal />
        </Match>
        <Match when={kind() === "router"}>
          <MessagesSquare />
        </Match>
      </Switch>
    </span>
  )
}

export interface CodeWorkRowActions {
  isSelected: (item: WorkItem) => boolean
  isJobSelected: (job: AgentJob) => boolean
  isPinned: (item: WorkItem) => boolean
  /** Its position is the person's to choose: pinned, or sorted by hand. */
  canMove: (item: WorkItem) => boolean
  canApprove: (item: WorkItem) => boolean
  isBusy: (item: WorkItem) => boolean
  open: (item: WorkItem) => void
  openJob: (job: AgentJob) => void
  togglePin: (item: WorkItem) => void
  /** One step up or down among the rows shown with it. */
  move: (item: WorkItem, target: string) => void
  approve: (item: WorkItem) => void
}

/**
 * One row of Code's list, whatever it is: an icon for the kind, the title,
 * then the project and status, with where it runs and its age on the right.
 * Its menu pins and moves it. Point at the row for the menu, or press and hold
 * on a phone. A workflow opens in place to show its runs.
 */
export function CodeWorkRow(props: {
  item: WorkItem
  /** Rows either side of it in its group, for Move up and Move down. */
  above?: string
  below?: string
  now: number
  /** Listed under its project, which then goes without saying. */
  inProject?: boolean
  actions: CodeWorkRowActions
}): JSX.Element {
  const t = useT()
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const [menuOpen, setMenuOpen] = createSignal(false)
  const [dropping, setDropping] = createSignal(false)
  const [expandedChoice, setExpandedChoice] = createSignal<boolean>()
  const longPress = createMobileLongPress({ enabled: () => !isDesktop() })
  onCleanup(longPress.dispose)
  const press = longPress.rowHandlers((trigger) => {
    if (trigger instanceof MouseEvent) trigger.preventDefault()
    setMenuOpen(true)
  })

  const item = () => props.item
  const pinned = () => props.actions.isPinned(item())
  const movable = () => props.actions.canMove(item())
  const title = () => item().title || t(msg("Untitled task"))
  const workflow = () => {
    const { source } = item()
    return source.kind === "workflow" ? source : undefined
  }
  const selected = () => props.actions.isSelected(item())
  const expanded = () =>
    expandedChoice() ??
    (item().status === "running" ||
      item().status === "pending" ||
      item().status === "awaiting_approval" ||
      selected())
  const runsId = () => `code-runs-${item().id.replace(/[^a-zA-Z0-9_-]/g, "-")}`
  const detail = () => {
    const { source, repo, status } = item()
    // The status sits before the harness, so a long name cannot push it out.
    const place =
      source.kind === "pr"
        ? `${props.inProject ? "" : repoRefFromUrl(source.pr.repository).name} #${source.pr.number}`.trim()
        : source.kind === "session"
          ? source.row.host
          : props.inProject
            ? ""
            : repo.name
    const parts = [place, t(WORK_STATUS_LABEL[status])]
    if (source.kind === "session")
      parts.push(remoteHarnessDisplay(source.row.harness).name)
    if (source.kind === "workflow" && source.tasks.length > 1)
      parts.push(t(msg("{{count}} runs"), { count: source.tasks.length }))
    return parts.filter(Boolean).join(" · ")
  }
  const jobId = () => {
    const { source } = item()
    return source.kind === "task" ? source.job.id : undefined
  }
  const githubUrl = () => {
    const { source } = item()
    return source.kind === "pr" &&
      source.pr.url?.startsWith("https://github.com/")
      ? source.pr.url
      : undefined
  }

  return (
    <div
      class={[
        "studio-recent-row code-task-row code-work-row",
        { "is-selected": selected(), "is-drop-target": dropping() },
      ]}
      data-work-id={item().id}
      draggable={movable() && isDesktop() ? "true" : undefined}
      onDragStart={(event) => {
        event.dataTransfer?.setData(DRAG_TYPE, item().id)
        if (event.dataTransfer) event.dataTransfer.effectAllowed = "move"
      }}
      onDragOver={(event) => {
        if (!movable() || !event.dataTransfer?.types.includes(DRAG_TYPE)) return
        event.preventDefault()
        setDropping(true)
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(event) => {
        setDropping(false)
        const dragged = event.dataTransfer?.getData(DRAG_TYPE)
        if (!dragged || !movable()) return
        event.preventDefault()
        props.actions.move({ ...item(), id: dragged }, item().id)
      }}
    >
      <button
        type="button"
        class="studio-recent"
        aria-current={selected() && !workflow() ? "page" : undefined}
        aria-expanded={workflow() ? (expanded() ? "true" : "false") : undefined}
        aria-controls={workflow() ? runsId() : undefined}
        aria-keyshortcuts={isDesktop() ? undefined : "Shift+F10"}
        {...busyControlAttrs(props.actions.isBusy(item()))}
        data-code-task-id={jobId()}
        onPointerDown={press.onPointerDown}
        onPointerMove={press.onPointerMove}
        onPointerUp={press.onPointerUp}
        onPointerCancel={press.onPointerCancel}
        onContextMenu={press.onContextMenu}
        onKeyDown={press.onKeyDown}
        onClick={(event) => {
          if (longPress.consumeSuppressedClick(event)) return
          if (props.actions.isBusy(item())) return
          if (workflow()) setExpandedChoice(!expanded())
          else props.actions.open(item())
        }}
      >
        <WorkIcon item={item()} />
        <span class="code-work-copy">
          <span class="code-work-title" title={title()}>
            {title()}
          </span>
          <span class="code-work-meta">
            <span class="code-work-detail">{detail()}</span>
            <Show
              when={item().where === "computer"}
              fallback={
                <>
                  <Cloud aria-hidden="true" />
                  <span class="sr-only">
                    <T>Ditto Cloud</T>
                  </span>
                </>
              }
            >
              <Laptop aria-hidden="true" />
              <span class="sr-only">
                <T>Your computer</T>
              </span>
            </Show>
            <span class="code-work-age">
              {shortAge(item().at, props.now, t)}
            </span>
          </span>
        </span>
      </button>
      <Show when={pinned()}>
        <span class="code-work-pinned" aria-hidden="true">
          <BrandIcon name="pin" size={14} />
        </span>
      </Show>
      <span class="code-work-actions">
        <button
          type="button"
          class="studio-icon-button code-work-pin"
          aria-pressed={pinned() ? "true" : "false"}
          aria-label={
            pinned()
              ? t(msg("Unpin {{title}}"), { title: title() })
              : t(msg("Pin {{title}}"), { title: title() })
          }
          onClick={() => props.actions.togglePin(item())}
        >
          <BrandIcon name="pin" size={14} />
        </button>
        <DropdownMenu
          modal={false}
          placement="bottom-end"
          open={menuOpen()}
          onOpenChange={setMenuOpen}
        >
          <DropdownMenuTrigger
            class="studio-icon-button code-work-more"
            aria-label={t(msg("Options for {{name}}"), { name: title() })}
          >
            <BrandIcon name="more" size={16} />
          </DropdownMenuTrigger>
          <DropdownMenuContent class="floating-menu portal-scope">
            <Show when={props.actions.canApprove(item())}>
              <DropdownMenuItem onSelect={() => props.actions.approve(item())}>
                <T>Approve</T>
              </DropdownMenuItem>
            </Show>
            <DropdownMenuItem onSelect={() => props.actions.togglePin(item())}>
              <Show when={pinned()} fallback={<T>Pin to top</T>}>
                <T>Unpin</T>
              </Show>
            </DropdownMenuItem>
            <Show when={movable()}>
              <DropdownMenuItem
                disabled={!props.above}
                onSelect={() =>
                  props.above && props.actions.move(item(), props.above)
                }
              >
                <T>Move up</T>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!props.below}
                onSelect={() =>
                  props.below && props.actions.move(item(), props.below)
                }
              >
                <T>Move down</T>
              </DropdownMenuItem>
            </Show>
            <Show when={githubUrl()}>
              {(url) => (
                <DropdownMenuItem
                  onSelect={() =>
                    window.open(url(), "_blank", "noopener,noreferrer")
                  }
                >
                  <T>Open on GitHub</T>
                </DropdownMenuItem>
              )}
            </Show>
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
      <Show when={expanded() ? workflow() : undefined}>
        {(group) => (
          <div id={runsId()} class="code-work-runs">
            <Show when={group().recipeId}>
              {(recipeId) => (
                <a
                  class="code-workflow-link"
                  href={`/ai/workflows?r=${encodeURIComponent(recipeId())}`}
                >
                  <T>Open workflow</T>
                </a>
              )}
            </Show>
            <For each={group().tasks} keyed={(job) => job.id}>
              {(job) => (
                <button
                  type="button"
                  class="code-work-run"
                  aria-current={
                    props.actions.isJobSelected(job()) ? "page" : undefined
                  }
                  data-code-task-id={job().id}
                  onClick={() => props.actions.openJob(job())}
                >
                  <span class="code-work-title">
                    {codeTaskTitle(job(), t(msg("Task")))}
                  </span>
                  <span class="code-work-detail">
                    {t(WORK_STATUS_LABEL[taskWorkStatus(job())])}
                    {" · "}
                    <time datetime={job().createdAt}>
                      {new Date(job().createdAt).toLocaleString(undefined, {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </time>
                  </span>
                </button>
              )}
            </For>
          </div>
        )}
      </Show>
    </div>
  )
}

const DRAG_TYPE = "application/x-ditto-code-work"
