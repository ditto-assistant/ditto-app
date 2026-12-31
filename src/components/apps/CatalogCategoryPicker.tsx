import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { Check, ChevronDown } from "lucide-solid"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Input } from "@/components/ui/input"
import { msg, T, useT } from "@/i18n"
import { isComposingKey } from "@/lib/isComposingKey"

const isNavigationArrow = (event: KeyboardEvent) =>
  (event.key === "ArrowDown" || event.key === "ArrowUp") &&
  !event.altKey &&
  !event.ctrlKey &&
  !event.metaKey &&
  !event.shiftKey

export default function CatalogCategoryPicker(props: {
  value: string
  options: { value: string; label: string }[]
  onChange: (value: string) => void
}) {
  const t = useT()
  const [open, setOpen] = createSignal(false)
  const [search, setSearch] = createSignal("")
  let trigger: HTMLButtonElement | undefined
  let input: HTMLInputElement | undefined
  let choices: HTMLDivElement | undefined
  createEffect(open, (isOpen, wasOpen) => {
    // Kobalte only runs autofocus for modal popovers; this picker is nonmodal.
    queueMicrotask(() => {
      if (isOpen) {
        if (open() && input?.isConnected) input.focus()
      } else if (
        wasOpen &&
        trigger?.isConnected &&
        (document.activeElement === document.body ||
          document.activeElement === input ||
          choices?.contains(document.activeElement))
      ) {
        trigger.focus()
      }
    })
  })
  const selected = () =>
    props.options.find((option) => option.value === props.value)?.label ??
    props.value
  const matches = createMemo(() =>
    props.options.filter((option) =>
      option.label
        .toLocaleLowerCase()
        .includes(search().trim().toLocaleLowerCase())
    )
  )
  const move = (current: HTMLElement | undefined, direction: number) => {
    const buttons = [
      ...(choices?.querySelectorAll<HTMLButtonElement>("button") ?? []),
    ]
    if (!buttons.length) return
    const index = current ? buttons.indexOf(current as HTMLButtonElement) : -1
    buttons[
      index < 0
        ? direction > 0
          ? 0
          : buttons.length - 1
        : (index + direction + buttons.length) % buttons.length
    ]?.focus()
  }
  // Kobalte dismisses on document keydown. Keep a composing Escape at
  // the input without cancelling the IME's own handling of the key.
  const onSearchKeyDown = (event: KeyboardEvent) => {
    if (isComposingKey(event)) {
      if (event.key === "Escape") event.stopPropagation()
      return
    }
    if (isNavigationArrow(event)) {
      event.preventDefault()
      move(undefined, event.key === "ArrowDown" ? 1 : -1)
    }
  }
  onCleanup(() => input?.removeEventListener("keydown", onSearchKeyDown))
  return (
    <Popover
      placement="bottom-end"
      fitViewport
      slide
      overflowPadding={12}
      open={open()}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) setSearch("")
      }}
    >
      <PopoverTrigger
        ref={(element: HTMLButtonElement) => {
          trigger = element
        }}
        aria-label={t(msg("App category: {{category}}"), {
          category: selected(),
        })}
        title={selected()}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === "Enter" && event.repeat) event.preventDefault()
        }}
        class="flex min-h-11 w-full min-w-0 items-center justify-between gap-3 rounded-md border border-input bg-background px-3 py-2 text-left text-sm sm:w-56 hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <span class="min-w-0 flex-1 truncate">{selected()}</span>
        <ChevronDown class="size-4 shrink-0" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverPortal>
        <PopoverContent
          aria-label={t(msg("Categories"))}
          data-modal-root={open() ? "true" : undefined}
          class="portal-scope flex max-h-[min(32rem,var(--kb-popper-content-available-height))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden p-3"
          onEscapeKeyDown={(event) => {
            // This overlay owns the first Escape; keep the surrounding route open.
            event.preventDefault()
            event.stopPropagation()
            setOpen(false)
          }}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            input?.focus()
          }}
        >
          <h3 class="mb-3 shrink-0 text-sm font-semibold">
            <T>Categories</T>
          </h3>
          <Input
            ref={(element) => {
              input?.removeEventListener("keydown", onSearchKeyDown)
              input = element
              element.addEventListener("keydown", onSearchKeyDown)
            }}
            type="search"
            aria-label={t(msg("Find category"))}
            placeholder={t(msg("Search categories…"))}
            value={search()}
            class="min-h-11 shrink-0"
            onInput={(event) => setSearch(event.currentTarget.value)}
          />
          <div
            ref={(element) => {
              choices = element
            }}
            class="mt-2 min-h-0 max-h-[min(24rem,45dvh)] overflow-y-auto overscroll-contain"
            role="group"
            aria-label={t(msg("Category choices"))}
          >
            <For each={matches()}>
              {(option) => (
                <button
                  type="button"
                  class="flex min-h-11 w-full items-center justify-between gap-[min(0.75rem,12px)] rounded-md px-[min(0.75rem,12px)] py-2 text-left text-sm hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:bg-muted"
                  aria-pressed={props.value === option.value ? "true" : "false"}
                  onClick={() => {
                    props.onChange(option.value)
                    setOpen(false)
                  }}
                  onKeyDown={(event) => {
                    if (isNavigationArrow(event)) {
                      event.preventDefault()
                      move(
                        event.currentTarget,
                        event.key === "ArrowDown" ? 1 : -1
                      )
                    }
                  }}
                >
                  <span class="min-w-0 wrap-anywhere">{option.label}</span>
                  <Show when={props.value === option.value}>
                    <Check class="size-4 shrink-0" aria-hidden="true" />
                  </Show>
                </button>
              )}
            </For>
            <p
              role="status"
              aria-atomic="true"
              class="p-3 text-sm text-muted-foreground"
            >
              {matches().length
                ? t(msg("Matching categories: {{count}}"), {
                    count: matches().length,
                  })
                : t(msg("No categories match. Try another word."))}
            </p>
          </div>
        </PopoverContent>
      </PopoverPortal>
    </Popover>
  )
}
