import { type Component, For, Show } from "solid-js"
import {
  Brain,
  Check,
  ChevronRight,
  Hash,
  MessageSquare,
  Network,
} from "lucide-solid"
import { useAtlasStatus } from "@/hooks/useAtlasStatus"
import { cn } from "@/lib/utils"

// The four pipeline stages a memory flows through, left to right. The final
// "Atlas" stage is the one that actually has live state: a subject sits there
// pending until its edges are built.
const STAGES = [
  { key: "chat", label: "Chat", icon: MessageSquare },
  { key: "memory", label: "Memory", icon: Brain },
  { key: "subject", label: "Subjects", icon: Hash },
] as const

/**
 * AtlasPipeline is a compact chat -> memory -> subject -> atlas stepper that
 * makes the (otherwise invisible) async ingestion visible: when subjects exist
 * but their edges haven't been built yet, the final stage pulses with a live
 * count; once the graph catches up it settles to "synced".
 */
const AtlasPipeline: Component = () => {
  const atlas = useAtlasStatus()

  // Nothing meaningful to show for a brand-new user with no subjects and no
  // ingestion in flight — keep the header clean.
  const hasSignal = () =>
    atlas.pendingCount() > 0 || (atlas.status()?.totalSubjects ?? 0) > 0

  return (
    <Show when={hasSignal()}>
      <div
        class="flex items-center gap-1.5 overflow-x-auto border-b border-border/60 px-3 py-1.5 text-[11px] text-muted-foreground"
        role="status"
        aria-live="polite"
        aria-label="Memory ingestion pipeline"
      >
        <For each={STAGES}>
          {(stage) => (
            <>
              <span class="flex shrink-0 items-center gap-1">
                <stage.icon class="h-3 w-3 text-muted-foreground/70" />
                <span>{stage.label}</span>
              </span>
              <ChevronRight class="h-3 w-3 shrink-0 text-muted-foreground/40" />
            </>
          )}
        </For>

        {/* Final stage: live atlas ingestion state. */}
        <span
          class={cn(
            "flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 font-medium transition-colors",
            atlas.isPending()
              ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
              : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
          )}
          title={
            atlas.isPending()
              ? `${atlas.pendingCount()} subject${atlas.pendingCount() === 1 ? "" : "s"} building connections into your atlas`
              : "Atlas is up to date with your latest memories"
          }
        >
          <Network class="h-3 w-3" />
          <Show
            when={atlas.isPending()}
            fallback={
              <>
                <Check class="h-3 w-3" />
                <span>Synced</span>
              </>
            }
          >
            <span
              class="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500"
              aria-hidden="true"
            />
            <span>Ingesting {atlas.pendingCount()}</span>
          </Show>
        </span>
      </div>
    </Show>
  )
}

export default AtlasPipeline
