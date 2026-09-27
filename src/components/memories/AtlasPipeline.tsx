import { type Component, Show } from "solid-js"
import { Check, ChevronRight, Network } from "lucide-solid"
import { V2Icon } from "@/components/v2/V2Brand"
import { useAtlasStatus } from "@/hooks/useAtlasStatus"
import { showIngestingSubjects } from "@/hooks/useHomeScreen"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"

/**
 * AtlasPipeline surfaces the (otherwise invisible) async ingestion of new
 * subjects into the atlas. When subjects exist but their edges haven't been
 * built yet it shows a calm, clickable "waiting to connect" pill that drills
 * into the Subjects tab pre-filtered to the ingesting set; once the graph
 * catches up it settles to "Synced".
 */
const AtlasPipeline: Component<{ v2?: boolean }> = (props) => {
  const t = useT()
  const atlas = useAtlasStatus()

  // Nothing meaningful to show for a brand-new user with no subjects and no
  // ingestion in flight — keep the header clean.
  const hasSignal = () =>
    atlas.pendingCount() > 0 || (atlas.status()?.totalSubjects ?? 0) > 0

  return (
    <Show when={hasSignal()}>
      <div
        class={cn(
          "flex items-center gap-1.5 border-b border-border/60 px-3 py-1.5 text-[11px] text-muted-foreground",
          props.v2 && "v2-atlas-pipeline"
        )}
        role="status"
        aria-live="polite"
        aria-label={t(msg("Atlas ingestion status"))}
      >
        {/* Live atlas ingestion state. While subjects are pending this is a
            button that drills into the Subjects tab, pre-filtered to the
            ingesting set. The copy is deliberately calm — the graph build is
            deferred (it finishes on the next sync), so this is "waiting", not a
            stuck spinner. */}
        <Show
          when={atlas.isPending()}
          fallback={
            <span
              class={cn(
                "flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-600 dark:text-emerald-400",
                props.v2 && "v2-atlas-state is-synced"
              )}
              title={t(msg("Atlas is up to date with your latest memories"))}
            >
              <Show
                when={props.v2}
                fallback={
                  <>
                    <Network class="h-3 w-3" />
                    <Check class="h-3 w-3" />
                  </>
                }
              >
                <V2Icon name="graph" />
                <V2Icon name="check" />
              </Show>
              <span>
                <T>Atlas synced</T>
              </span>
            </span>
          }
        >
          <button
            type="button"
            onClick={showIngestingSubjects}
            title={
              atlas.pendingCount() === 1
                ? t(
                    msg(
                      "{{n}} subject waiting to connect into your atlas — finishes on your next message. Click to view."
                    ),
                    { n: atlas.pendingCount() }
                  )
                : t(
                    msg(
                      "{{n}} subjects waiting to connect into your atlas — finishes on your next message. Click to view."
                    ),
                    { n: atlas.pendingCount() }
                  )
            }
            class={cn(
              "flex shrink-0 items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 font-medium text-amber-600 transition-colors hover:bg-amber-500/20 focus:outline-none focus:ring-2 focus:ring-amber-500/40 dark:text-amber-400",
              props.v2 && "v2-atlas-state is-pending"
            )}
          >
            <Show when={props.v2} fallback={<Network class="h-3 w-3" />}>
              <V2Icon name="graph" />
            </Show>
            <span
              class="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500"
              aria-hidden="true"
            />
            <span>
              <T>
                <Var>{atlas.pendingCount()}</Var> waiting to connect
              </T>
            </span>
            <Show when={props.v2} fallback={<ChevronRight class="h-3 w-3" />}>
              <V2Icon name="forward" />
            </Show>
          </button>
        </Show>
      </div>
    </Show>
  )
}

export default AtlasPipeline
