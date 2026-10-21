import { createMemo, createSignal, For, Show } from "solid-js"
import { Check, ChevronDown } from "lucide-solid"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Input } from "@/components/ui/input"
import taxonomy from "./categories.json"

export const allCategories = "All categories"

/** Full observed taxonomy; category search never changes the app search. */
export function CategoryPicker(props: {
  value: string
  onChange: (value: string) => void
}) {
  const [open, setOpen] = createSignal(false)
  const [search, setSearch] = createSignal("")
  let input: HTMLInputElement | undefined
  let options: HTMLDivElement | undefined
  const matches = createMemo(() =>
    [allCategories, ...taxonomy.categories].filter((name) =>
      name.toLowerCase().includes(search().trim().toLowerCase())
    )
  )
  const moveFocus = (current: HTMLElement | undefined, direction: number) => {
    const buttons = [
      ...(options?.querySelectorAll<HTMLButtonElement>("button") ?? []),
    ]
    if (!buttons.length) return
    const index = current ? buttons.indexOf(current as HTMLButtonElement) : -1
    const next =
      index < 0
        ? direction > 0
          ? 0
          : buttons.length - 1
        : (index + direction + buttons.length) % buttons.length
    buttons[next]?.focus()
  }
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
        aria-label={`Category: ${props.value}`}
        title={props.value}
        class="flex min-h-11 w-full min-w-0 items-center justify-between gap-3 rounded-md border border-input bg-background px-3 py-2 text-left text-sm hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <span class="min-w-0 flex-1 truncate">{props.value}</span>
        <ChevronDown class="size-4 shrink-0" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverPortal>
        <PopoverContent
          aria-label="Categories"
          class="v2-portal-scope flex max-h-[min(32rem,var(--kb-popper-content-available-height))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden p-3"
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            input?.focus()
          }}
        >
          <h3 class="mb-3 shrink-0 text-sm font-semibold">Categories</h3>
          <Input
            ref={(element) => (input = element)}
            type="search"
            aria-label="Find category"
            placeholder={`Search ${taxonomy.categories.length} categories…`}
            value={search()}
            class="min-h-11 shrink-0"
            onInput={(event) => setSearch(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault()
                moveFocus(undefined, event.key === "ArrowDown" ? 1 : -1)
              }
            }}
          />
          <p role="status" class="my-2 shrink-0 text-xs text-muted-foreground">
            {search()
              ? `${matches().length} matching choices`
              : `${taxonomy.categories.length} categories`}
          </p>
          <div
            ref={(element) => (options = element)}
            class="min-h-0 max-h-[min(24rem,45dvh)] overflow-y-auto overscroll-contain"
            role="group"
            aria-label="Category choices"
            data-testid="category-choices"
          >
            <For each={matches()}>
              {(name) => (
                <button
                  type="button"
                  class="flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-sm hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:bg-muted"
                  aria-pressed={name === props.value}
                  onClick={() => {
                    props.onChange(name)
                    setOpen(false)
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                      event.preventDefault()
                      moveFocus(
                        event.currentTarget,
                        event.key === "ArrowDown" ? 1 : -1
                      )
                    }
                  }}
                >
                  <span>{name}</span>
                  <Show when={name === props.value}>
                    <Check class="size-4 shrink-0" aria-hidden="true" />
                  </Show>
                </button>
              )}
            </For>
            <Show when={!matches().length}>
              <p class="p-3 text-sm text-muted-foreground">
                No categories match. Try another word.
              </p>
            </Show>
          </div>
        </PopoverContent>
      </PopoverPortal>
    </Popover>
  )
}
