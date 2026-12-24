import { createMemo, For, Show } from "solid-js"
import { Archive, ArchiveRestore, Building2, Loader2 } from "lucide-solid"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { type ArchivedSpace, archivedSpaceLabel } from "@/api/spaceArchive"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useArchivedSpaces,
  useArchiveSpace,
  useRestoreSpace,
} from "@/hooks/useSpaceArchive"
import { msg, T, useT, Var } from "@/i18n"
import { queryData } from "@/lib/queryData"

/**
 * Archive the selected Space. Shown only to someone who manages it (the owner,
 * or the organization's owners and admins) and never for Personal Main or an
 * organization's main Space. Archive is reversible, so the confirmation says
 * exactly what happens rather than warning about loss.
 */
export function ArchiveSpaceCard(props: { graph: AccessibleKnowledgeGraph }) {
  const t = useT()
  const archive = useArchiveSpace()
  const { showConfirmationDialog } = useConfirmationDialog()
  const label = () =>
    props.graph.name?.trim() || props.graph.graphSlug || props.graph.appID

  const confirm = () => {
    const graph = props.graph
    const name = label()
    showConfirmationDialog({
      title: t(msg("Archive {{label}}?"), { label: name }),
      content: () => (
        <div class="space-y-2 text-sm">
          <p>
            <T>
              Nothing is deleted. Its memories, chats, agents, workflows and
              documents stay, and anyone who could read it still can.
            </T>
          </p>
          <ul class="list-disc space-y-1 pl-5 text-muted-foreground">
            <li>
              <T>It becomes read-only for everyone, you included.</T>
            </li>
            <li>
              <T>
                Its agents stop taking messages and its scheduled workflows
                pause. They stay set up and resume when you restore it.
              </T>
            </li>
            <li>
              <T>
                It leaves the Space switcher and stops counting toward your
                plan's Space limit.
              </T>
            </li>
          </ul>
          <p class="text-muted-foreground">
            <T>Restore it any time from Archived Spaces.</T>
          </p>
        </div>
      ),
      confirmLabel: t(msg("Archive Space")),
      pendingLabel: t(msg("Archiving…")),
      cancelLabel: t(msg("Cancel")),
      // The mutation's onError already explains a failure; swallow the
      // rejection so it is not reported twice as unhandled.
      onConfirm: () =>
        archive
          .mutate({ appID: graph.appID, label: name, alias: graph.alias })
          .catch(() => undefined),
    })
  }

  return (
    <section aria-labelledby="space-archive-heading" class="space-y-3">
      <div>
        <h3 id="space-archive-heading" class="text-sm font-semibold">
          <T>Archive this Space</T>
        </h3>
        <p class="mt-1 text-sm text-muted-foreground">
          <T>
            For work that is finished, like a closed matter. Everything is kept
            and read-only, and you can restore it whenever you need it again.
          </T>
        </p>
      </div>
      <Button
        size="sm"
        variant="outline"
        disabled={archive.isPending}
        onClick={confirm}
      >
        <Show
          when={archive.isPending}
          fallback={<Archive class="h-4 w-4" aria-hidden="true" />}
        >
          <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
        </Show>
        <T>Archive Space</T>
      </Button>
    </section>
  )
}

function archivedDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
}

/**
 * Archived Spaces the user can read, with Restore for the ones they manage.
 * Hidden when there are none. A Space the user can read but not manage says
 * who can restore it instead of offering a button that would be refused.
 */
export function ArchivedSpacesPanel() {
  const t = useT()
  const { user } = useAuth()
  const archived = useArchivedSpaces()
  const restore = useRestoreSpace()
  const spaces = createMemo<ArchivedSpace[]>(
    () => queryData(archived)?.spaces ?? []
  )
  const restoringID = () =>
    restore.isPending ? restore.variables?.appID : undefined

  return (
    <Show
      when={spaces().length > 0}
      fallback={
        // Nothing archived hides the panel; a list that failed to load must
        // not look the same, or archived Spaces become impossible to find.
        <Show when={archived.isError}>
          <section
            aria-labelledby="archived-spaces-heading"
            class="space-y-2"
            role="alert"
          >
            <h3 id="archived-spaces-heading" class="text-sm font-semibold">
              <T>Archived Spaces</T>
            </h3>
            <p class="text-sm text-muted-foreground">
              <T>Archived Spaces couldn't be loaded.</T>
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void archived.refetch()}
            >
              <T>Try again</T>
            </Button>
          </section>
        </Show>
      }
    >
      <section aria-labelledby="archived-spaces-heading" class="space-y-3">
        <div>
          <h3 id="archived-spaces-heading" class="text-sm font-semibold">
            <T>Archived Spaces</T>
          </h3>
          <p class="mt-1 text-sm text-muted-foreground">
            <T>
              Read-only and out of the Space switcher. Restoring one makes it
              writable again and counts it toward your plan's Space limit.
            </T>
          </p>
        </div>
        <ul class="space-y-2" aria-label={t(msg("Archived Spaces"))}>
          <For each={spaces()} keyed={(space) => space.appID}>
            {(space) => (
              <li class="flex items-center justify-between gap-3 rounded-lg border bg-card p-3">
                <div class="min-w-0">
                  <p class="flex min-w-0 items-center gap-2 text-sm font-medium">
                    <Show when={space().mode === "company"}>
                      <Building2
                        class="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                    </Show>
                    <span class="truncate">{archivedSpaceLabel(space())}</span>
                    <Badge variant="outline" class="shrink-0">
                      <T>Archived</T>
                    </Badge>
                  </p>
                  <p class="truncate text-xs text-muted-foreground">
                    <Show
                      when={space().companyName}
                      fallback={
                        <T>
                          Archived <Var>{archivedDate(space().archivedAt)}</Var>
                        </T>
                      }
                    >
                      <T>
                        <Var>{space().companyName}</Var> · archived{" "}
                        <Var>{archivedDate(space().archivedAt)}</Var>
                      </T>
                    </Show>
                    <Show
                      when={
                        space().archivedBy && space().archivedBy === user()?.uid
                      }
                    >
                      {" · "}
                      <T>by you</T>
                    </Show>
                  </p>
                </div>
                <Show
                  when={space().canRestore}
                  fallback={
                    <p class="max-w-40 shrink-0 text-right text-xs text-muted-foreground">
                      <T>Its owner or an organization admin can restore it.</T>
                    </p>
                  }
                >
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={restore.isPending}
                    onClick={() =>
                      void restore
                        .mutate({
                          appID: space().appID,
                          label: archivedSpaceLabel(space()),
                        })
                        .catch(() => undefined)
                    }
                    aria-label={t(msg("Restore {{label}}"), {
                      label: archivedSpaceLabel(space()),
                    })}
                  >
                    <Show
                      when={restoringID() === space().appID}
                      fallback={
                        <ArchiveRestore class="h-4 w-4" aria-hidden="true" />
                      }
                    >
                      <Loader2
                        class="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                    </Show>
                    <T>Restore</T>
                  </Button>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </section>
    </Show>
  )
}
