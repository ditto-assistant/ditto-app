import { Show } from "solid-js"
import { Monitor, X } from "lucide-solid"
import { Button } from "@/components/ui/button"
import { msg, useT } from "@/i18n"
import { cn } from "@/lib/utils"

export type ComputerStripTone = "working" | "idle" | "you" | "lost"

export interface ComputerStripProps {
  title: string
  detail: string
  tone: ComputerStripTone
  actionLabel: string
  onAction: () => void
  onOpen: () => void
  onClose: () => void
}

/**
 * The minimized live computer: what it is doing, in words, and one labelled way
 * back. The live picture is drawn over the tile on the left by the window that
 * owns the stream, because its single-use view cannot be moved in the DOM.
 */
export function ComputerStrip(props: ComputerStripProps) {
  const t = useT()
  return (
    <div
      class="flex h-16 shrink-0 items-center gap-1 pr-2"
      data-testid="computer-strip"
      data-tone={props.tone}
    >
      <button
        type="button"
        class="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-2xl pl-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        aria-label={t(msg("Open live view: {{status}}"), {
          status: props.title,
        })}
        onClick={() => props.onOpen()}
      >
        <span
          class="grid h-12 w-[77px] shrink-0 place-items-center rounded-[10px] bg-muted text-muted-foreground"
          aria-hidden="true"
        >
          <Monitor size={18} />
        </span>
        <span class="flex min-w-0 flex-col">
          <span class="flex min-w-0 items-center gap-2">
            <span
              class={cn(
                "size-2 shrink-0 rounded-full",
                props.tone === "working" && "bg-[var(--app-attention)]",
                props.tone === "idle" && "bg-muted-foreground",
                props.tone === "you" && "bg-amber-400",
                props.tone === "lost" && "bg-destructive"
              )}
              aria-hidden="true"
            />
            <span class="truncate text-sm font-semibold text-foreground">
              {props.title}
            </span>
          </span>
          <Show when={props.detail}>
            <span class="truncate text-xs text-muted-foreground">
              {props.detail}
            </span>
          </Show>
        </span>
      </button>
      <Button
        size="sm"
        class={cn(
          "h-11 shrink-0 rounded-full px-4 text-sm font-semibold sm:h-10",
          props.tone === "you" &&
            "bg-amber-400 text-amber-950 hover:bg-amber-300"
        )}
        onClick={() => props.onAction()}
      >
        {props.actionLabel}
      </Button>
      <Button
        variant="ghost"
        size="icon"
        class={cn(
          "size-11 shrink-0 rounded-full text-muted-foreground sm:size-10",
          // On a phone the words need the room; Hand back closes the view too.
          props.tone === "you" && "max-sm:hidden"
        )}
        aria-label={t(msg("Close live view"))}
        title={t(msg("Close live view"))}
        onClick={() => props.onClose()}
      >
        <X size={16} />
      </Button>
    </div>
  )
}
