import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import { inferenceHarnessLabel, type Session } from "@/api/sessions"
import { BrandIcon } from "@/components/shell/Brand"
import { useAgentPaneDirectory } from "@/components/shell/agentPane"
import { useSidebarContextMenus } from "@/components/shell/contextMenus/useSidebarContextMenus"
import {
  isDittoCodeSession,
  routerEndpointName,
} from "@/components/shell/dittoCodeFilter"
import ThreadRowMenu from "@/components/shell/ThreadRowMenu"
import { ThreadTitle } from "@/components/shell/ThreadTitle"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAppScopedThreads } from "@/hooks/useAppScopedThreads"
import { useAuth } from "@/hooks/useAuth"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { useThreadStreaming } from "@/hooks/useThreadStreaming"
import { msg, T, useT } from "@/i18n"
import { createMobileLongPress } from "@/lib/mobileLongPress"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import { clearCodeTask } from "./codeModeState"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { toast, type ToastId } from "@/lib/toast"
import type { JSX } from "@solidjs/web"

export type CodeRoutersStatus =
  | "pending"
  | "empty"
  | "has-routers"
  | "stale"
  | "error"

function shortAge(iso: string | Date | null | undefined, now: number): string {
  if (!iso) return ""
  const ms =
    now - (iso instanceof Date ? iso.getTime() : Date.parse(iso) || now)
  if (!Number.isFinite(ms)) return ""
  const minutes = Math.floor(Math.max(0, ms) / 60_000)
  if (minutes < 1) return "now"
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d`
  return `${Math.floor(days / 7)}w`
}

function routerThreadTitle(
  session: Session,
  router: ChatAgent,
  mainLabel: string,
  untitledLabel: string
): string {
  const isMain = session.id === router.mainThreadId || session.id === router.id
  const raw = session.title.trim()
  if (isMain && (!raw || raw.toLowerCase().startsWith("inference:"))) {
    return mainLabel
  }
  return raw || untitledLabel
}

/**
 * Ditto Router endpoints and per-Router threads inside the Code tab sidebar.
 *
 * Replaces the old `inference:` entries that used to clutter Apps and keeps
 * each Router endpoint collapsible with lazy-loaded threads via the existing
 * bounded `useAppScopedThreads` lane. Renders nothing when the user has no
 * Router endpoints in the active space.
 */
export function CodeRoutersSection(props: {
  onNavigate?: () => void
  searchQuery?: Accessor<string>
  onStatusChange?: (status: CodeRoutersStatus) => void
}): JSX.Element {
  const t = useT()
  const pane = useAgentPaneDirectory()
  const threads = useThreads()
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const { user } = useAuth()
  const graph = useActiveGraphState()
  const scope = () =>
    user()?.uid
      ? "ditto:router-shortcuts:" + JSON.stringify([user()?.uid, graph().kgID])
      : ""
  const [revision, refresh] = createSignal(0)
  const [editing, setEditing] = createSignal<{
    key: string
    archived: boolean
  }>()
  let notice: ToastId | undefined
  function clearUndo() {
    if (notice !== undefined) toast.dismiss(notice)
    notice = undefined
  }
  onCleanup(clearUndo)
  createEffect(scope, () => {
    clearUndo()
    setEditing(undefined)
  })
  const [fold, setFold] = createSignal<{ key: string; collapsed: boolean }>()
  function read(key: string): Set<string> {
    const ids: unknown = JSON.parse(localStorage.getItem(key) ?? "[]")
    return new Set(
      Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : []
    )
  }
  const archived = createMemo(() => {
    revision()
    try {
      return read(scope())
    } catch {
      return new Set<string>()
    }
  })
  function changed(e: StorageEvent) {
    if (!e.key || e.key === scope()) {
      clearUndo()
      refresh((v) => v + 1)
    }
  }
  window.addEventListener("storage", changed)
  onCleanup(() => window.removeEventListener("storage", changed))
  const [expandedRouters, setExpandedRouters] = createSignal<
    Record<string, boolean>
  >({})
  const [now, setNow] = createSignal(Date.now())
  const tick = setInterval(() => setNow(Date.now()), 60_000)
  onCleanup(() => clearInterval(tick))

  const allRouters = pane.routers
  const activeRouterId = createMemo(() => {
    const activeId = threads.activeThreadId()
    if (!activeId) return ""
    const session = threads.sessions().find((s) => s.id === activeId)
    const candidateIds = new Set<string>([
      activeId,
      session?.agentId ?? "",
      session?.metadata?.agentId ?? "",
      session?.metadata?.inference?.parentThreadId ?? "",
    ])
    const match = allRouters().find(
      (router) =>
        candidateIds.has(router.id) ||
        (!!router.mainThreadId && candidateIds.has(router.mainThreadId))
    )
    return match?.id ?? ""
  })

  const visibleRouters = createMemo(() => {
    const query = props.searchQuery?.().trim().toLowerCase() ?? ""
    if (!query)
      return allRouters().filter(
        (r) => !archived().has(r.id) || r.id === activeRouterId()
      )
    return allRouters().filter((router) => {
      const label = (routerEndpointName(router) || "").toLowerCase()
      return (
        label.includes(query) ||
        router.name.toLowerCase().includes(query) ||
        router.id.toLowerCase().includes(query)
      )
    })
  })

  // A direct link or a search opens history, including archived shortcuts.
  const foldKey = () =>
    JSON.stringify([scope(), activeRouterId(), !!props.searchQuery?.().trim()])
  const sectionCollapsed = () =>
    fold()?.key === foldKey()
      ? fold()!.collapsed
      : !activeRouterId() && !props.searchQuery?.().trim()
  const hiddenCount = () =>
    allRouters().filter((r) => archived().has(r.id)).length
  function apply(key: string, ids: string[], hide: boolean, undo = false) {
    if (!key || key !== scope() || (undo && notice === undefined)) return
    try {
      const next = read(key)
      const affected = ids.filter(
        (id) => next.has(id) !== hide && allRouters().some((r) => r.id === id)
      )
      if (!affected.length) return
      for (const id of affected)
        if (hide) next.add(id)
        else next.delete(id)
      localStorage.setItem(key, JSON.stringify([...next]))
      refresh((v) => v + 1)
      setEditing(undefined)
      clearUndo()
      if (!undo)
        notice = toast.success(
          hide ? t(msg("Shortcuts archived")) : t(msg("Shortcuts restored")),
          {
            retention: "transient",
            action: {
              label: t(msg("Undo")),
              onClick: () => apply(key, affected, !hide, true),
            },
          }
        )
    } catch {
      toast.error(t(msg("Could not save shortcuts on this device.")))
    }
  }

  // One extra page covers the common case when Code opens before Chat.
  // Don't walk an arbitrarily large directory in the background.
  const { directory } = pane
  const more = () => directory?.hasNextPage?.()
  let requested = ""
  createEffect(
    () =>
      directory?.isError?.()
        ? null
        : more() && !directory.isFetching()
          ? scope()
          : "",
    (key) => {
      if (key === null) requested = ""
      else if (key && requested !== key) {
        requested = key
        void directory.fetchNextPage()
      }
    }
  )

  const status = createMemo<CodeRoutersStatus>(() => {
    if (allRouters().length > 0) {
      return pane.directory?.isError?.() ? "stale" : "has-routers"
    }
    if (pane.directory?.isPending?.()) return "pending"
    if (pane.directory?.isError?.()) return "error"
    return "empty"
  })

  createEffect(status, (next) => {
    props.onStatusChange?.(next)
  })
  onCleanup(() => props.onStatusChange?.("empty"))

  const isRouterExpanded = (routerId: string): boolean => {
    const explicit = expandedRouters()[routerId]
    if (explicit !== undefined) return explicit
    return activeRouterId() === routerId
  }

  const toggleRouter = (routerId: string) => {
    const next = !isRouterExpanded(routerId)
    setExpandedRouters((prev) => ({ ...prev, [routerId]: next }))
  }

  const bodyId = "code-routers-list"

  return (
    <>
      <Show
        when={
          visibleRouters().length > 0 ||
          (!props.searchQuery?.().trim() && hiddenCount() > 0)
        }
        fallback={
          <Show when={status() === "error"}>
            <p
              class="studio-sidebar-status"
              role="status"
              data-testid="code-routers-error"
            >
              <T>Couldn't load routers.</T>{" "}
              <button
                type="button"
                class="code-link"
                onClick={() => void pane.directory?.refetch?.()}
              >
                <T>Retry</T>
              </button>
            </p>
          </Show>
        }
      >
        <section
          class="studio-section code-repo-section code-routers-section"
          aria-label={t(msg("Routers"))}
          data-testid="code-routers-section"
        >
          <div class="studio-section-head">
            <button
              type="button"
              class="studio-section-toggle"
              aria-expanded={!sectionCollapsed() ? "true" : "false"}
              aria-controls={bodyId}
              onClick={() =>
                setFold({ key: foldKey(), collapsed: !sectionCollapsed() })
              }
            >
              <span>
                <T>Routers</T>
              </span>
              <span
                class="code-active-count code-routers-count"
                aria-label={t(msg("{{count}} routers"), {
                  count: visibleRouters().length,
                })}
              >
                {visibleRouters().length}
              </span>
              <BrandIcon name="down" size={12} />
            </button>
            <button
              type="button"
              class="code-link min-h-11"
              aria-label={t(msg("Manage Router shortcuts"))}
              disabled={!scope()}
              onClick={() =>
                setEditing({
                  key: scope(),
                  archived: hiddenCount() === allRouters().length,
                })
              }
            >
              <T>Manage</T>
            </button>
          </div>
          <Show when={editing()?.key === scope()}>
            <RouterShortcuts
              routers={allRouters}
              archived={archived}
              showArchived={!!editing()?.archived}
              close={() => setEditing(undefined)}
              save={(ids, hide) => apply(editing()?.key ?? "", ids, hide)}
            />
          </Show>
          <div
            id={bodyId}
            class="studio-section-body"
            hidden={sectionCollapsed()}
            style={{ display: sectionCollapsed() ? "none" : undefined }}
          >
            <Show when={hiddenCount() > 0}>
              <button
                type="button"
                class="code-link min-h-11"
                onClick={() => setEditing({ key: scope(), archived: true })}
              >
                {t(msg("Archived shortcuts ({{count}})"), {
                  count: hiddenCount(),
                })}
              </button>
            </Show>
            <For each={visibleRouters()} keyed={(router) => router.id}>
              {(router) => {
                const label = () =>
                  routerEndpointName(router()) || t(msg("Router"))
                const expanded = () => isRouterExpanded(router().id)
                const threadsListId = () =>
                  `code-router-threads-${encodeURIComponent(router().id)}`
                const unread = () => router().unreadMessages ?? 0
                return (
                  <div
                    class="code-router-group"
                    data-code-router-group={router().id}
                  >
                    <button
                      type="button"
                      class={[
                        "code-router-toggle",
                        { "is-expanded": expanded() },
                      ]}
                      aria-expanded={expanded() ? "true" : "false"}
                      aria-controls={threadsListId()}
                      data-code-router-id={router().id}
                      onClick={() => toggleRouter(router().id)}
                    >
                      <BrandIcon
                        name="code-mode"
                        size={14}
                        class="code-router-icon"
                        aria-hidden="true"
                      />
                      <span class="code-router-name" title={label()}>
                        {label()}
                      </span>
                      <Show
                        when={unread() > 0}
                        fallback={
                          <Show when={router().lastActivityAt}>
                            <span class="code-task-age">
                              {shortAge(router().lastActivityAt, now())}
                            </span>
                          </Show>
                        }
                      >
                        <span
                          class="code-active-count code-router-unread"
                          aria-label={
                            unread() === 1
                              ? t(msg("1 unread message"))
                              : t(msg("{{count}} unread messages"), {
                                  count: unread(),
                                })
                          }
                        >
                          {unread() > 99 ? "99+" : unread()}
                        </span>
                      </Show>
                      <BrandIcon
                        name={expanded() ? "up" : "down"}
                        size={12}
                        class="code-router-chevron"
                        aria-hidden="true"
                      />
                    </button>
                    <Show when={expanded()}>
                      <div
                        id={threadsListId()}
                        class="code-router-threads"
                        role="region"
                        aria-label={t(msg("{{name}} threads"), {
                          name: label(),
                        })}
                      >
                        <CodeRouterThreads
                          router={router()}
                          isDesktop={isDesktop}
                          now={now}
                          onNavigate={props.onNavigate}
                        />
                      </div>
                    </Show>
                  </div>
                )
              }}
            </For>
          </div>
        </section>
      </Show>
      <Show when={more()}>
        <button
          class="code-link min-h-11"
          type="button"
          disabled={directory.isFetching()}
          onClick={() => void directory.fetchNextPage()}
        >
          <T>Load more Router shortcuts</T>
        </button>
      </Show>
    </>
  )
}

function CodeRouterThreads(props: {
  router: ChatAgent
  isDesktop: Accessor<boolean>
  now: Accessor<number>
  onNavigate?: () => void
}): JSX.Element {
  const t = useT()
  const { user } = useAuth()
  const graph = useActiveGraphState()
  const surfaces = useSurfaceCoordinator()
  const threads = useThreads()
  const { isThreadStreaming } = useThreadStreaming()
  const contextMenus = useSidebarContextMenus()
  const longPress = createMobileLongPress({
    enabled: () => !props.isDesktop(),
  })
  onCleanup(longPress.dispose)

  const lane = useAppScopedThreads({
    provider: () => "",
    agentId: () => props.router.id,
    search: () => "",
    enabled: () => true,
  })

  const rows = createMemo(() =>
    lane
      .sessions()
      .filter(
        (session) =>
          session.status !== "archived" &&
          session.status !== "deleted" &&
          !isDittoCodeSession(session)
      )
  )

  const isMainThread = (session: Session): boolean =>
    session.id === props.router.mainThreadId || session.id === props.router.id

  const openThread = (session: Session) => {
    threads.registerThreadMetadata(session, [props.router])
    const uid = user()?.uid ?? ""
    if (uid) clearCodeTask(uid, graph().kgID)
    surfaces.openThread(session.id)
    props.onNavigate?.()
  }

  return (
    <Show
      when={!lane.isPending() || rows().length > 0}
      fallback={
        <p class="code-router-status" role="status">
          <T>Loading threads…</T>
        </p>
      }
    >
      <Show when={lane.isError() && rows().length === 0}>
        <p class="code-router-status" role="status">
          <T>Couldn't load router threads.</T>{" "}
          <button
            type="button"
            class="code-link"
            onClick={() => void lane.refetch()}
          >
            <T>Retry</T>
          </button>
        </p>
      </Show>
      <Show when={!lane.isError() && rows().length === 0}>
        <p class="code-router-status">
          <T>No threads yet.</T>
        </p>
      </Show>
      <For each={rows()} keyed={(session) => session.id}>
        {(session) => {
          const active = () => threads.activeThreadId() === session().id
          const harness = () =>
            inferenceHarnessLabel(session().metadata?.inference?.harness)
          const title = () =>
            routerThreadTitle(
              session(),
              props.router,
              t(msg("Main thread")),
              t(msg("Untitled chat"))
            )
          const press = longPress.rowHandlers((trigger) =>
            contextMenus.openThreadContextMenu(trigger, session(), {
              isMain: isMainThread(session()),
              onOpen: () => openThread(session()),
              onNavigate: props.onNavigate,
            })
          )
          return (
            <div
              class={[
                "studio-recent-row code-task-row code-router-thread-row",
                { "is-selected": active() },
              ]}
            >
              <button
                type="button"
                class="studio-recent"
                aria-current={active() ? "page" : undefined}
                data-code-router-thread-id={session().id}
                aria-keyshortcuts={!props.isDesktop() ? "Shift+F10" : undefined}
                onPointerDown={press.onPointerDown}
                onPointerMove={press.onPointerMove}
                onPointerUp={press.onPointerUp}
                onPointerCancel={press.onPointerCancel}
                onContextMenu={press.onContextMenu}
                onKeyDown={press.onKeyDown}
                onClick={(event) => {
                  if (longPress.consumeSuppressedClick(event)) return
                  openThread(session())
                }}
              >
                <span class="code-task-title">
                  <ThreadTitle
                    threadId={session().id}
                    title={title()}
                    streaming={isThreadStreaming(session().id)}
                  />
                  <Show when={harness()}>
                    <span class="code-task-origin">{harness()}</span>
                  </Show>
                </span>
                <span class="code-task-age">
                  {shortAge(
                    session().lastActivityAt || session().updatedAt,
                    props.now()
                  )}
                </span>
              </button>
              <Show when={props.isDesktop()}>
                <ThreadRowMenu
                  session={session()}
                  isMain={isMainThread(session())}
                  mainLabel={isMainThread(session()) ? title() : undefined}
                  onNavigate={props.onNavigate}
                />
              </Show>
            </div>
          )
        }}
      </For>
      <Show when={lane.hasNextPage()}>
        <button
          type="button"
          class="code-router-load-more"
          disabled={lane.isFetching()}
          onClick={() => void lane.fetchNextPage()}
        >
          {lane.isFetching() ? <T>Loading…</T> : <T>Load more threads</T>}
        </button>
      </Show>
    </Show>
  )
}

function RouterShortcuts(props: {
  showArchived: boolean
  routers: Accessor<ChatAgent[]>
  archived: Accessor<Set<string>>
  close: () => void
  save: (ids: string[], hide: boolean) => void
}) {
  const t = useT()
  const [restore, setRestore] = createSignal(props.showArchived)
  const [selection, setSelection] = createSignal<string[]>([])
  const rows = createMemo(() =>
    props.routers().filter((r) => props.archived().has(r.id) === restore())
  )
  const selected = () =>
    rows()
      .filter((r) => selection().includes(r.id))
      .map((r) => r.id)
  return (
    <Dialog open onOpenChange={(open) => !open && props.close()}>
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Router shortcuts</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Archive shortcuts in this space on this device. Endpoints keep
              running. Search still finds archived shortcuts.
            </T>
          </DialogDescription>
        </DialogHeader>
        <div class="flex justify-between">
          <Button
            variant="outline"
            onClick={() => {
              setSelection([])
              setRestore(!restore())
            }}
          >
            {restore() ? t(msg("Show active")) : t(msg("Show archived"))}
          </Button>
          <Button
            variant="ghost"
            disabled={!rows().length}
            onClick={() =>
              setSelection(
                selected().length === rows().length
                  ? []
                  : rows().map((r) => r.id)
              )
            }
          >
            {selected().length && selected().length === rows().length
              ? t(msg("Clear selection"))
              : t(msg("Select all"))}
          </Button>
        </div>
        <div class="max-h-[40dvh] overflow-y-auto">
          <For
            each={rows()}
            keyed={(r) => r.id}
            fallback={
              <p>
                {restore()
                  ? t(msg("No archived shortcuts"))
                  : t(msg("No active shortcuts"))}
              </p>
            }
          >
            {(r) => (
              <label class="flex min-h-11 items-center gap-3 break-all">
                <input
                  type="checkbox"
                  checked={selection().includes(r().id)}
                  onChange={(e) =>
                    setSelection(
                      e.currentTarget.checked
                        ? [...selection(), r().id]
                        : selection().filter((id) => id !== r().id)
                    )
                  }
                />
                {routerEndpointName(r()) || t(msg("Router"))}
              </label>
            )}
          </For>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={props.close}>
            <T>Cancel</T>
          </Button>
          <Button
            disabled={!selected().length}
            onClick={() => props.save(selected(), !restore())}
          >
            {restore()
              ? t(msg("Restore ({{count}})"), { count: selected().length })
              : t(msg("Archive ({{count}})"), { count: selected().length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
