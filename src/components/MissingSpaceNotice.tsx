import { Show } from "solid-js"
import { RefreshCw } from "lucide-solid"
import { archivedSpaceLabel } from "@/api/spaceArchive"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import {
  useActiveArchivedSpaceLookup,
  useRestoreSpace,
} from "@/hooks/useSpaceArchive"
import { msg, useT } from "@/i18n"

const quietButton =
  "inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-50"

/**
 * Shown in the composer slot when the selected Space is missing from the
 * active Space list so read-only history in ChatFeed remains visible while
 * sending stays disabled. Identifies archived Spaces and offers managers a
 * direct Restore action, preserves lookup retry on error, and avoids
 * prematurely claiming unavailability while the archived list is still loading.
 */
export default function MissingSpaceNotice() {
  const t = useT()
  const lookup = useActiveArchivedSpaceLookup()
  const restore = useRestoreSpace()

  return (
    <Show
      when={lookup.space()}
      fallback={
        <Show
          when={lookup.failed()}
          fallback={
            <Show
              when={!lookup.checking()}
              fallback={
                <div
                  class="flex w-full items-center justify-center border-t border-border px-4 py-3 text-sm text-muted-foreground"
                  role="status"
                >
                  {t(msg("Checking workspace…"))}
                </div>
              }
            >
              <p
                role="status"
                class="w-full border-t border-border px-4 py-3 text-center text-sm text-muted-foreground"
              >
                {t(
                  msg(
                    "This workspace is unavailable. Switch to another Workspace to chat."
                  )
                )}
              </p>
            </Show>
          }
        >
          <div
            role="alert"
            class="flex w-full flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 text-sm"
          >
            <p class="text-muted-foreground">
              {t(
                msg(
                  "Couldn't check whether this Space is archived. Try again, or choose another space above."
                )
              )}
            </p>
            <button
              type="button"
              class={quietButton}
              onClick={() => lookup.retry()}
            >
              <RefreshCw class="h-4 w-4" aria-hidden="true" />
              {t(msg("Try again"))}
            </button>
          </div>
        </Show>
      }
    >
      {(space) => (
        <div class="flex w-full flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
          <div role="status" class="space-y-1">
            <p class="text-sm font-medium">
              {t(msg("{{label}} is archived"), {
                label: archivedSpaceLabel(space()),
              })}
            </p>
            <p class="text-xs text-muted-foreground">
              {space().canRestore
                ? t(
                    msg(
                      "Everything in it is kept, read-only. Restore it to work in it again, or choose another space above."
                    )
                  )
                : t(
                    msg(
                      "Everything in it is kept, read-only. Its owner or an organization admin can restore it. Choose another space above."
                    )
                  )}
            </p>
          </div>
          <Show when={space().canRestore}>
            <button
              type="button"
              class={quietButton}
              disabled={restore.isPending}
              onClick={() =>
                void restore
                  .mutate({
                    appID: space().appID,
                    label: archivedSpaceLabel(space()),
                    // This view is that Space; follow it if restore moves it.
                    alias: activeGraphAlias(),
                  })
                  .catch(() => undefined)
              }
            >
              <RefreshCw class="h-4 w-4" aria-hidden="true" />
              {t(msg("Restore Space"))}
            </button>
          </Show>
        </div>
      )}
    </Show>
  )
}
