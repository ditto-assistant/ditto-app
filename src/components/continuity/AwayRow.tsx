import { ChevronUp, X } from "lucide-solid"
import { createEffect, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import { msg, useT } from "@/i18n"
import { busyControlAttrs } from "@/lib/busyControlAttrs"
import { revealElement } from "@/lib/chat/scrollController"
import { cn } from "@/lib/utils"

const awayButton =
  "inline-flex min-h-11 shrink-0 items-center justify-center rounded-full px-4 text-[15px] font-semibold aria-disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
export const awaySecondary = `${awayButton} bg-muted text-foreground hover:bg-muted/70`
export const awayQuiet = `${awayButton} px-3 text-muted-foreground! hover:text-foreground!`
const icon =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground! hover:bg-muted hover:text-foreground! aria-disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-ring"

/**
 * One thing that needs the person: who, when, what they said, one button. The
 * button opens the rest in place, below the row and in line with its text.
 */
export function AwayRow(props: {
  avatar: JSX.Element
  name: string
  time?: string
  /** What it is about, above the text. */
  label?: string
  text: string
  action: string
  open: boolean
  busy: boolean
  onAction: () => void
  onClose: () => void
  onClear: () => void
  children?: JSX.Element
}) {
  const t = useT()
  let row!: HTMLDivElement
  // The feed is pinned to its bottom edge, so what opens here pushes the row
  // up, and out of view near the top. Bring it back while the rest arrives.
  createEffect(
    () => props.open,
    (open) => {
      if (!open || typeof ResizeObserver === "undefined") return undefined
      const settled = Date.now() + 2_000
      const observer = new ResizeObserver(() => {
        if (Date.now() > settled) observer.disconnect()
        else revealElement(row, { block: "nearest" })
      })
      observer.observe(row)
      return () => observer.disconnect()
    }
  )
  return (
    <div ref={row} class="flex flex-col" data-away-row>
      <div
        class={cn("flex gap-3.5", props.open ? "items-start" : "items-center")}
      >
        {props.avatar}
        <div class="min-w-0 flex-1">
          <div class="flex items-baseline gap-2">
            <span class="min-w-0 truncate text-base font-bold">
              {props.name}
            </span>
            <Show when={props.time}>
              <span class="shrink-0 text-[13px] text-muted-foreground">
                {props.time}
              </span>
            </Show>
          </div>
          <Show when={props.label}>
            <div class="truncate text-[15px] leading-[1.4] font-semibold">
              {props.label}
            </div>
          </Show>
          <div
            class={cn(
              "text-[15px] leading-[1.4] break-words",
              // The row stays one glance long until it is opened.
              props.open ? "whitespace-pre-line" : "line-clamp-2"
            )}
          >
            {props.text}
          </div>
        </div>
        <Show
          when={!props.open}
          fallback={
            <button
              type="button"
              class={icon}
              aria-label={t(msg("Close"))}
              aria-expanded="true"
              onClick={() => props.onClose()}
            >
              <ChevronUp class="size-[18px]" aria-hidden="true" />
            </button>
          }
        >
          <button
            type="button"
            class={awaySecondary}
            // The verb alone repeats down the list; name whose row it is.
            aria-label={`${props.action}: ${props.name}`}
            aria-expanded="false"
            onClick={() => props.onAction()}
          >
            {props.action}
          </button>
          <button
            type="button"
            class={cn(icon, "-ml-2 max-md:hidden")}
            aria-label={`${t(msg("Skip"))}: ${props.name}`}
            {...busyControlAttrs(props.busy)}
            onClick={() => props.onClear()}
          >
            <X class="size-[18px]" aria-hidden="true" />
          </button>
        </Show>
      </div>
      <Show when={props.open}>
        <div class="min-w-0 pt-3 md:pl-[54px]">{props.children}</div>
      </Show>
    </div>
  )
}
