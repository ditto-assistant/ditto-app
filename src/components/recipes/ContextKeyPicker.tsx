import {
  Component,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import { T } from "@/i18n"

/**
 * ContextKeyPicker is a combobox for referencing recipe context. It suggests the
 * keys available at this point in the flow — a prior step's output keys plus the
 * recipe's declared inputs (`inputs.<name>`) — while still allowing a custom
 * dotted path (e.g. `gathered.count`) to reach into a JSON object. Used anywhere
 * a step, guard, or fan-out reads context so authors pick from real keys instead
 * of guessing.
 */
const inputClass =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

export const ContextKeyPicker: Component<{
  value: string
  keys: string[]
  onChange: (v: string) => void
  placeholder?: string
  id?: string
  // Its accessible name, where no <label> points at it.
  label?: string
  class?: string
}> = (props) => {
  const [open, setOpen] = createSignal(false)
  let ref: HTMLDivElement | undefined
  let input: HTMLInputElement | undefined

  // Dedupe + drop empties; filter by what's typed (case-insensitive substring).
  const suggestions = createMemo(() => {
    const seen = new Set<string>()
    const all = props.keys.filter((k) => {
      const t = k.trim()
      if (!t || seen.has(t)) return false
      seen.add(t)
      return true
    })
    const q = props.value.trim().toLowerCase()
    if (!q) return all
    // Hide a suggestion identical to the current value (nothing to pick).
    return all.filter(
      (k) => k.toLowerCase().includes(q) && k.toLowerCase() !== q
    )
  })

  const onDocPointer = (e: PointerEvent) => {
    if (ref && !ref.contains(e.target as Node)) setOpen(false)
  }
  onSettled(() => {
    document.addEventListener("pointerdown", onDocPointer)
  })
  onCleanup(() => document.removeEventListener("pointerdown", onDocPointer))

  return (
    <div ref={(el) => (ref = el)} class="relative">
      <input
        ref={(el) => (input = el)}
        id={props.id}
        aria-label={props.label}
        class={props.class ?? inputClass}
        value={props.value}
        placeholder={props.placeholder}
        autocomplete="off"
        onInput={(e) => {
          props.onChange(e.currentTarget.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          // The open list takes Escape, so the form around it stays open.
          if (e.key === "Escape" && open() && suggestions().length > 0) {
            e.stopPropagation()
            setOpen(false)
          }
          // Enter accepts the top suggestion when the field doesn't already match.
          if (e.key === "Enter" && open() && suggestions().length > 0) {
            e.preventDefault()
            props.onChange(suggestions()[0])
            setOpen(false)
          }
        }}
      />
      <Show when={open() && suggestions().length > 0}>
        <div class="absolute left-0 top-full z-50 mt-1 max-h-52 w-full min-w-[12rem] overflow-auto rounded-md border border-border bg-popover py-1 shadow-lg">
          <For each={suggestions()}>
            {(k) => (
              <button
                type="button"
                class="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs hover:bg-muted"
                // The input keeps focus while a suggestion is pressed.
                onMouseDown={(e) => e.preventDefault()}
                // Picked on click, not on pointerdown: that would remove this
                // button while the press is still being handled, and a form
                // around the picker would take it for a press outside.
                onClick={() => {
                  props.onChange(k)
                  // For a suggestion reached with Tab. Focus opens the list,
                  // so it closes after.
                  input?.focus()
                  setOpen(false)
                }}
              >
                <span class="truncate font-mono">{k}</span>
                <Show when={k.startsWith("inputs.")}>
                  <span class="ml-auto shrink-0 rounded bg-primary/10 px-1 text-[9px] font-medium uppercase text-primary">
                    <T>input</T>
                  </span>
                </Show>
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}
