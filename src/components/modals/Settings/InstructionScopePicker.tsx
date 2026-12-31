import { Check, ChevronDown, Search } from "lucide-solid"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import {
  type InstructionScopeOption,
  instructionScopeTypeLabel,
  searchInstructionScopes,
} from "./instructionScopes"
import { isComposingKey } from "@/lib/isComposingKey"
import { hasShortcutModifier } from "./settingsKeyboard"

// An account can have a target per chat it ever connected. Rows past this stay
// out of the DOM, and the list says so.
const MAX_ROWS = 300

const LISTBOX_ID = "instruction-scope-listbox"
const VALUE_ID = "instruction-scope-value"
const optionId = (index: number) => `${LISTBOX_ID}-${index}`

const spoken = (option: InstructionScopeOption) =>
  option.detail ? `${option.name}, ${option.detail}` : option.name

/**
 * The "Apply to" picker in Instructions & style: a searchable list of targets
 * grouped by type. Type to filter, arrows to move, Enter to pick, Escape to
 * close. Rows are identified by target id, never by name.
 */
export function InstructionScopePicker(props: {
  id: string
  /** The id of the visible label. The trigger reads as label plus value. */
  labelId: string
  value: string
  options: readonly InstructionScopeOption[]
  onChange: (id: string) => void
  disabled?: boolean
  loading?: boolean
  error?: boolean
  onRetry?: () => void
}) {
  const t = useT()
  const [open, setOpen] = createSignal(false)
  const [query, setQuery] = createSignal("")
  const [activeRow, setActive] = createSignal(0)
  let results: HTMLDivElement | undefined

  const current = () => props.options.find((o) => o.id === props.value)
  const matches = createMemo(() =>
    open() ? searchInstructionScopes(props.options, query(), t) : []
  )
  // The selected row always shows, however far down it is.
  const rows = createMemo(() =>
    matches().slice(
      0,
      Math.max(MAX_ROWS, matches().findIndex((o) => o.id === props.value) + 1)
    )
  )
  // The list can shrink while open, for example when targets refresh.
  const active = () => Math.min(activeRow(), Math.max(0, rows().length - 1))
  const groups = createMemo(() => {
    const out: {
      type: InstructionScopeOption["type"]
      rows: { option: InstructionScopeOption; index: number }[]
    }[] = []
    rows().forEach((option, index) => {
      const last = out.at(-1)
      if (last?.type === option.type) last.rows.push({ option, index })
      else out.push({ type: option.type, rows: [{ option, index }] })
    })
    return out
  })

  const scrollToRow = (index: number) =>
    document
      .getElementById(optionId(index))
      ?.scrollIntoView?.({ block: "nearest" })

  const onOpenChange = (next: boolean) => {
    if (next && props.disabled) return
    setQuery("")
    setActive(
      Math.max(
        0,
        props.options.findIndex((o) => o.id === props.value)
      )
    )
    setOpen(next)
  }
  createEffect(
    () => props.disabled,
    (disabled) => {
      if (disabled) setOpen(false)
    }
  )

  const focusTrigger = () =>
    queueMicrotask(() =>
      document.getElementById(props.id)?.focus({ preventScroll: true })
    )

  const pick = (option: InstructionScopeOption | undefined) => {
    if (!option || props.disabled) return
    // Close before notifying the owner: the selection can disable the trigger
    // at once, for example after restoring an unsaved draft.
    onOpenChange(false)
    if (option.id !== props.value) props.onChange(option.id)
    focusTrigger()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (isComposingKey(event)) return
    if (event.key === "Escape") {
      // Settings also listens for Escape and would move focus elsewhere.
      event.preventDefault()
      event.stopPropagation()
      onOpenChange(false)
      focusTrigger()
      return
    }
    if (event.key === "Enter") {
      event.preventDefault()
      if (!event.repeat) pick(rows()[active()])
      return
    }
    if (event.shiftKey || hasShortcutModifier(event)) return
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[
      event.key
    ]
    if (!step || !rows().length) return
    event.preventDefault()
    const last = rows().length - 1
    const next = active() + step
    const target =
      Math.abs(step) === 1
        ? (next + last + 1) % (last + 1)
        : Math.min(last, Math.max(0, next))
    setActive(target)
    scrollToRow(target)
  }

  return (
    <Popover open={open()} onOpenChange={onOpenChange} placement="bottom-start">
      <PopoverTrigger
        id={props.id}
        aria-labelledby={`${props.labelId} ${VALUE_ID}`}
        disabled={props.disabled}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === "Enter" && event.repeat && !isComposingKey(event)) {
            event.preventDefault()
          }
        }}
        class="flex min-h-11 w-full min-w-0 items-center justify-between gap-3 rounded-md border border-input bg-background px-3 py-2 text-left text-sm leading-5 transition-colors hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 max-sm:text-base"
      >
        <span
          id={VALUE_ID}
          class="min-w-0 flex-1"
          aria-label={current() ? spoken(current()!) : undefined}
        >
          <span class="block truncate">
            {current()?.name ??
              (props.loading
                ? t(msg("Loading your agents…"))
                : t(msg("Unknown agent")))}
          </span>
          <Show when={current()?.detail}>
            <span class="block text-xs break-words text-muted-foreground">
              {current()?.detail}
            </span>
          </Show>
        </span>
        <ChevronDown
          aria-hidden="true"
          class="h-4 w-4 shrink-0 text-muted-foreground"
        />
      </PopoverTrigger>
      <PopoverContent
        class="flex max-h-[min(26rem,var(--kb-popper-content-available-height))] w-(--kb-popper-anchor-width) max-w-[calc(100vw-1rem)] min-w-[min(18rem,calc(100vw-1rem))] flex-col p-0"
        aria-labelledby={props.labelId}
      >
        <div class="relative shrink-0 border-b border-border p-1.5">
          <Search
            class="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="text"
            role="combobox"
            aria-label={t(msg("Search agents and conversations"))}
            placeholder={t(msg("Search agents and conversations"))}
            aria-controls={LISTBOX_ID}
            aria-expanded="true"
            aria-autocomplete="list"
            aria-activedescendant={
              rows().length ? optionId(active()) : undefined
            }
            autocomplete="off"
            value={query()}
            ref={(element) =>
              queueMicrotask(() => {
                element.focus({ preventScroll: true })
                scrollToRow(active())
              })
            }
            onInput={(event) => {
              setQuery(event.currentTarget.value)
              setActive(0)
              // Keep the first match visible even when filtering retains the
              // previously scrolled rows.
              if (results) results.scrollTop = 0
            }}
            onKeyDown={onKeyDown}
            class="min-h-11 w-full min-w-0 rounded-md bg-transparent pr-3 pl-9 text-sm placeholder:text-muted-foreground max-sm:text-base"
          />
        </div>
        <div ref={results} class="min-h-0 flex-1 overflow-y-auto p-1">
          <div id={LISTBOX_ID} role="listbox" aria-labelledby={props.labelId}>
            <For each={groups()} keyed={(group) => group.type}>
              {(group) => (
                <div
                  role="group"
                  aria-label={instructionScopeTypeLabel(group().type, t)}
                >
                  <div
                    aria-hidden="true"
                    class="px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground"
                  >
                    {instructionScopeTypeLabel(group().type, t)}
                  </div>
                  <For each={group().rows} keyed={(row) => row.option.id}>
                    {(row) => (
                      <div
                        id={optionId(row().index)}
                        role="option"
                        aria-selected={
                          row().option.id === props.value ? "true" : "false"
                        }
                        aria-label={spoken(row().option)}
                        data-scope-id={row().option.id}
                        class={cn(
                          "flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-3 py-1.5 text-sm",
                          active() === row().index && "bg-accent"
                        )}
                        onPointerMove={() => setActive(row().index)}
                        onClick={() => pick(row().option)}
                      >
                        <span class="min-w-0 flex-1 break-words">
                          <span class="block">{row().option.name}</span>
                          <Show when={row().option.detail}>
                            <span class="block text-xs text-muted-foreground">
                              {row().option.detail}
                            </span>
                          </Show>
                        </span>
                        <Show when={row().option.id === props.value}>
                          <Check
                            class="h-4 w-4 shrink-0 text-primary"
                            aria-hidden="true"
                          />
                        </Show>
                      </div>
                    )}
                  </For>
                </div>
              )}
            </For>
          </div>
          <Show when={props.loading}>
            <p role="status" class="px-3 py-2 text-xs text-muted-foreground">
              <T>Loading your agents…</T>
            </p>
          </Show>
          <Show when={props.error}>
            <p role="status" class="px-3 py-2 text-xs text-muted-foreground">
              <T>Couldn't load your agents.</T>{" "}
              <button
                type="button"
                class="underline"
                onClick={() => props.onRetry?.()}
              >
                <T>Retry</T>
              </button>
            </p>
          </Show>
          <Show when={matches().length > rows().length}>
            <p class="px-3 py-2 text-xs text-muted-foreground">
              {t(msg("{{count}} more. Type to narrow the list."), {
                count: matches().length - rows().length,
              })}
            </p>
          </Show>
          <Show when={query().trim() && !matches().length}>
            <p role="status" class="px-3 py-4 text-sm text-muted-foreground">
              <T>No matches. Try another name.</T>
            </p>
          </Show>
        </div>
      </PopoverContent>
    </Popover>
  )
}
