import { removesListItem } from "@/lib/doubleClick"
import { AlarmClock, X } from "lucide-solid"
import { For } from "solid-js"
import { msg, useAppLocale } from "@/i18n"
import { type SnoozeChoice, snoozeChoices, snoozeTime } from "@/lib/awaySnooze"
import { busyControlAttrs } from "@/lib/busyControlAttrs"
import { revealElement } from "@/lib/chat/scrollController"
import { cn } from "@/lib/utils"

const awayButton =
  "inline-flex min-h-11 shrink-0 items-center justify-center rounded-full px-4 text-[15px] font-semibold aria-disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
export const awaySecondary = `${awayButton} bg-muted text-foreground hover:bg-muted/70`
export const awayQuiet = `${awayButton} px-3 text-muted-foreground! hover:text-foreground!`
export const awayIcon =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground! hover:bg-muted hover:text-foreground! aria-disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-ring"

type Later = { busy: boolean; onSnooze: () => void; onClear: () => void }

/**
 * Snooze and dismiss as icons, for a row that is closed. On a phone a swipe
 * does this, and the buttons stay for a screen reader or a keyboard.
 */
export function AwayLaterIcons(
  props: Later & { name: string; class?: string }
) {
  const { t } = useAppLocale()
  const phone = "max-md:not-focus-visible:sr-only"
  return (
    <span class={cn("flex shrink-0", props.class)}>
      <button
        ref={removesListItem}
        type="button"
        class={cn(awayIcon, phone)}
        aria-label={`${t(msg("Snooze"))}: ${props.name}`}
        {...busyControlAttrs(props.busy)}
        onClick={() => props.onSnooze()}
      >
        <AlarmClock class="size-[18px]" aria-hidden="true" />
      </button>
      <button
        ref={removesListItem}
        type="button"
        class={cn(awayIcon, phone)}
        aria-label={`${t(msg("Dismiss"))}: ${props.name}`}
        {...busyControlAttrs(props.busy)}
        onClick={() => props.onClear()}
      >
        <X class="size-[18px]" aria-hidden="true" />
      </button>
    </span>
  )
}

/** The same two in words, in a row that is open on a phone. */
export function AwayLaterButtons(props: Later) {
  const { t } = useAppLocale()
  return (
    <>
      <button
        ref={removesListItem}
        type="button"
        class={cn(awayQuiet, "md:hidden")}
        {...busyControlAttrs(props.busy)}
        onClick={() => props.onSnooze()}
      >
        {t(msg("Snooze"))}
      </button>
      <button
        ref={removesListItem}
        type="button"
        class={cn(awayQuiet, "md:hidden")}
        {...busyControlAttrs(props.busy)}
        onClick={() => props.onClear()}
      >
        {t(msg("Dismiss"))}
      </button>
    </>
  )
}

/** When a row should come back, asked below it. */
export function AwaySnoozePicker(props: {
  name: string
  onPick: (until: Date) => void
  onCancel: () => void
}) {
  const { t, locale } = useAppLocale()
  const choices = snoozeChoices()
  const label = (choice: SnoozeChoice) =>
    choice.kind === "hours"
      ? t(msg("In 3 hours"))
      : choice.kind === "tomorrow"
        ? t(msg("Tomorrow at {{time}}"), {
            time: snoozeTime(choice.until, locale(), false),
          })
        : snoozeTime(choice.until, locale())
  return (
    <div
      role="group"
      data-away-snooze
      aria-label={`${t(msg("Snooze until"))}: ${props.name}`}
      class="pt-3 md:pl-[54px]"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return
        event.stopPropagation()
        props.onCancel()
      }}
    >
      <p class="m-0! mb-2! text-[13px] text-muted-foreground">
        {t(msg("Snooze until"))}
      </p>
      <div class="flex flex-wrap gap-2">
        <For each={choices}>
          {(choice, i) => (
            <button
              type="button"
              class={awaySecondary}
              ref={(element) => {
                if (i() === 0)
                  queueMicrotask(() => {
                    element.focus({ preventScroll: true })
                    revealElement(element, { block: "nearest" })
                  })
              }}
              onClick={() => props.onPick(choice.until)}
            >
              {label(choice)}
            </button>
          )}
        </For>
        <button
          type="button"
          class={awayQuiet}
          onClick={() => props.onCancel()}
        >
          {t(msg("Cancel"))}
        </button>
      </div>
    </div>
  )
}
