import { queryData } from "@/lib/queryData"
import {
  ArchiveRestore,
  LoaderCircle,
  Search,
  Trash2,
} from "@/components/shell/AppIcons"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  deep,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { createStore, reconcile } from "solid-js"
import { toast } from "@/lib/toast"
import { isLegacyInstructionKeeperSession } from "@/api/instructionExtensions"
import type { Session } from "@/api/sessions"
import { SessionListSchema } from "@/api/sessions"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import { Input } from "@/components/ui/input"
import {
  SettingsEmpty,
  SettingsGroup,
  SettingsPage,
} from "@/components/shell/SettingsPrimitives"
import { useSelectedKgWritable } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { archivedSessionsBaseKey, useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { hasErrorStatus } from "@/types/errors"

const ArchivedTabContent: Component = () => {
  const t = useT()
  const [search, setSearch] = createSignal("")
  const { updateThread, deleteThread } = useThreads()
  const { showConfirmationDialog } = useConfirmationDialog()
  const activeGraph = useActiveGraphState()
  const activeKgID = () =>
    activeGraph().ready ? activeGraph().kgID : undefined
  const { user } = useAuth()
  // Write actions (unarchive / delete-forever) must only show on a graph the
  // caller can write to. The list itself stays browsable on a read-only /
  // subscribed graph; only the mutating controls hide.
  const isWritable = useSelectedKgWritable()

  const archivedQuery = useDittoQuery({
    // FUNCTION form so the active-graph kg_id is TRACKED reactively — a plain
    // array would freeze the value at mount and the list (plus delete-forever)
    // would stay pinned to the main graph after switching.
    queryKey: () => archivedSessionsBaseKey(activeKgID()),
    url: (userId) =>
      `/api/v3/users/${userId}/sessions?status=archived&limit=100` +
      (activeKgID() ? `&kg=${encodeURIComponent(activeKgID()!)}` : ""),
    schema: SessionListSchema,
    enabled: () => activeKgID() !== undefined,
    staleTime: 60 * 1000,
    // No `fallback` here: it would resolve failures as an empty list and mask
    // errors (isError would never fire). Retained rows avoid reading data while
    // pending and keep the settled list mounted during a same-scope reload.
  })

  const [archivedSessions, setArchivedSessions] = createStore<Session[]>([])
  let retainedScope: string | undefined

  createEffect(
    () => {
      const data = queryData(archivedQuery)
      return {
        userID: user()?.uid,
        graph: activeGraph(),
        error: archivedQuery.error,
        items: data?.items.map((session) => deep(session)),
      }
    },
    ({ userID, graph, error, items }) => {
      const scope =
        userID === undefined ? undefined : `${userID}:${graph.alias || "main"}`

      if (scope !== retainedScope) {
        retainedScope = scope
        setArchivedSessions(reconcile([], "id"))
      }

      if (
        !scope ||
        graph.status === "missing" ||
        hasErrorStatus(error, 401) ||
        hasErrorStatus(error, 403)
      ) {
        setArchivedSessions(reconcile([], "id"))
      } else if (items) {
        // The legacy Instruction keeper is not offered for unarchiving:
        // learning is Main Ditto's now (DITTO-3245). Its history is kept.
        setArchivedSessions(
          reconcile(
            items.filter(
              (session) => !isLegacyInstructionKeeperSession(session)
            ),
            "id"
          )
        )
      }
    }
  )

  const filteredSessions = createMemo(() => {
    const term = search().trim().toLowerCase()
    if (!term) return archivedSessions
    return archivedSessions.filter((session) =>
      session.title.toLowerCase().includes(term)
    )
  })

  const handleUnarchive = async (session: Session) => {
    try {
      await updateThread(session.id, { status: "active" })
      track("threads", { action: "unarchive", entry: "settings_archive" })
      toast.success(t(msg("Agent restored")))
    } catch {
      toast.error(t(msg("Failed to restore agent")))
    }
  }

  const handleDeleteForever = (session: Session) => {
    showConfirmationDialog({
      title: t(msg("Delete “{{name}}” forever?"), {
        name: session.title || t(msg("Untitled Agent")),
      }),
      content: t(
        msg(
          "This agent and its messages will be permanently deleted. This can't be undone."
        )
      ),
      confirmLabel: t(msg("Delete forever")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: async () => {
        try {
          await deleteThread(session.id)
          track("threads", {
            action: "delete_forever",
            entry: "settings_archive",
          })
          toast.success(t(msg("Agent deleted")))
        } catch {
          toast.error(t(msg("Failed to delete agent")))
        }
      },
    })
  }

  const formatDate = (dateStr: string) =>
    new Date(dateStr).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    })

  return (
    <SettingsPage>
      <SettingsGroup
        title={<T>Archived agents</T>}
        bodyClass="settings-composed-body"
        action={
          <Show when={!archivedQuery.isPending && archivedQuery.isFetching}>
            <LoaderCircle class="h-4 w-4 animate-spin text-muted-foreground" />
          </Show>
        }
      >
        <div class="settings-toolbar relative">
          <Search class="pointer-events-none absolute left-6 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search()}
            onInput={(event) => setSearch(event.currentTarget.value)}
            class="pl-9"
            placeholder={t(msg("Search archived agents"))}
            aria-label={t(msg("Search archived agents"))}
          />
        </div>

        <Show when={archivedSessions.length >= 100}>
          <p class="text-sm text-muted-foreground">
            <T>Search covers only the 100 archived agents shown here.</T>
          </p>
        </Show>
        <Switch>
          {/* Error state — gated on "nothing to show" so a failed background
                refetch keeps the last-known list on screen. */}
          <Match when={archivedQuery.isError && archivedSessions.length === 0}>
            <ErrorState
              title={t(msg("Couldn't load archived agents"))}
              message={t(
                msg(
                  "Something went wrong fetching your archived agents. Check your connection and try again."
                )
              )}
              onRetry={() => archivedQuery.refetch()}
            />
          </Match>
          {/* Skeleton only while nothing is on screen yet — a background
              refetch must not blank the settled list (#2623). */}
          <Match
            when={archivedSessions.length === 0 && archivedQuery.isPending}
          >
            <SettingsEmpty
              icon={<LoaderCircle class="h-5 w-5 animate-spin" />}
              title={<T>Loading archived agents</T>}
            />
          </Match>
          <Match when={archivedSessions.length === 0}>
            <SettingsEmpty
              icon={<ArchiveRestore class="h-5 w-5" />}
              title={<T>No archived agents</T>}
              description={
                <T>
                  Agents you archive will appear here. You can restore or
                  permanently delete them.
                </T>
              }
            />
          </Match>
          <Match when={true}>
            <Show
              when={filteredSessions().length > 0}
              fallback={
                <SettingsEmpty
                  icon={<Search class="h-5 w-5" />}
                  title={<T>No archived agents match this search</T>}
                  description={<T>Try another name.</T>}
                />
              }
            >
              <div>
                <For each={filteredSessions()}>
                  {(session) => (
                    <div class="settings-row">
                      <div class="min-w-0 flex-1">
                        <div class="truncate text-sm font-medium text-foreground">
                          {session.title || t(msg("Untitled Agent"))}
                        </div>
                        <div class="text-xs text-muted-foreground">
                          <T>Archived agent - updated</T>{" "}
                          {formatDate(session.updatedAt)}
                        </div>
                      </div>
                      <Show when={isWritable()}>
                        <div class="flex shrink-0 items-center gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleUnarchive(session)}
                            aria-label={t(msg("Unarchive {{name}}"), {
                              name: session.title || t(msg("agent")),
                            })}
                          >
                            <ArchiveRestore class="h-4 w-4" />
                            <T>Unarchive</T>
                          </Button>
                          <DropdownMenu placement="bottom-end">
                            <DropdownMenuTrigger
                              class="flex size-11 items-center justify-center rounded-lg hover:bg-accent focus-visible:ring-2"
                              aria-label={t(msg("More actions for {{name}}"), {
                                name: session.title || t(msg("Untitled Agent")),
                              })}
                            >
                              <span aria-hidden="true">•••</span>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent class="portal-scope">
                              <DropdownMenuItem
                                variant="destructive"
                                onSelect={() => handleDeleteForever(session)}
                                aria-label={t(msg("Delete {{name}} forever"), {
                                  name: session.title || t(msg("agent")),
                                })}
                              >
                                <Trash2 class="h-4 w-4" />
                                <T>Delete forever</T>
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </Match>
        </Switch>
      </SettingsGroup>
    </SettingsPage>
  )
}

export default ArchivedTabContent
