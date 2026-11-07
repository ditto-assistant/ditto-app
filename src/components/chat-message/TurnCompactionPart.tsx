import { ChevronDown, ChevronRight, Layers } from "lucide-solid"
import { type Component, Show } from "solid-js"
import type { TurnCompactionSnapshot } from "@/api/turnCompaction"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { msg, T, useT } from "@/i18n"

/**
 * The collapsed row the feed uses for work that happened around a turn rather
 * than in it: compaction passes here, chat-platform bot activity in
 * ChatPlatformActivityRow. One style, so the feed has one kind of fold.
 */
export const FOLDED_ACTIVITY_TRIGGER_CLASS =
  "flex min-h-11 w-full items-center gap-2 rounded-md border border-dashed border-border px-3 py-2 text-left text-xs text-muted-foreground hover:bg-muted/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

/** A saved part, not the transient live status. Every pass remains inspectable. */
export const TurnCompactionPart: Component<{
  snapshot: TurnCompactionSnapshot
  superseded: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
}> = (props) => {
  const t = useT()
  return (
    <Collapsible open={props.open} onOpenChange={props.onOpenChange}>
      <div
        data-testid="turn-compaction-part"
        data-compaction-id={props.snapshot.id}
      >
        <CollapsibleTrigger class={FOLDED_ACTIVITY_TRIGGER_CLASS}>
          <Layers size={14} class="shrink-0" />
          <span class="min-w-0 flex-1 break-words">
            <T>Working context compacted</T>
            {" · "}
            {t(msg("Step {{step}}"), { step: props.snapshot.turn })}
            <Show when={props.superseded}>
              <span class="block text-[11px]">
                <T>Superseded</T>
              </span>
            </Show>
          </span>
          <Show when={props.open} fallback={<ChevronRight size={14} />}>
            <ChevronDown size={14} />
          </Show>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div
            class="space-y-2 px-3 py-3 text-sm"
            data-testid="turn-compaction-summary"
          >
            <p class="text-xs text-muted-foreground">
              {t(
                msg(
                  "{{count}} messages folded. {{before}} → {{after}} characters."
                ),
                {
                  count: props.snapshot.foldedMessages,
                  before: props.snapshot.charsBefore.toLocaleString(),
                  after: props.snapshot.charsAfter.toLocaleString(),
                }
              )}
            </p>
            <Show when={props.superseded}>
              <p class="text-xs text-muted-foreground">
                <T>
                  A later compaction replaced this working summary. This
                  snapshot is kept for reference.
                </T>
              </p>
            </Show>
            <p class="whitespace-pre-wrap break-words leading-relaxed">
              {props.snapshot.summary ||
                t(
                  msg(
                    "Older tool results were shortened. No summary was generated for this pass."
                  )
                )}
            </p>
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  )
}
