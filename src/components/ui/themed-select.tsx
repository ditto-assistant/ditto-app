import { ChevronDown } from "lucide-solid"
import { createEffect, createSignal, createUniqueId, For } from "solid-js"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"

export interface ThemedSelectOption<T extends string> {
  value: T
  label: string
}

/**
 * Themed single-select built on the app's dropdown menu (never a native
 * <select>, which ignores the theme). Promoted from the inference endpoints
 * settings so agent, key and OAuth forms share one control.
 */
export function ThemedSelect<T extends string>(props: {
  id?: string
  value: T
  options: ThemedSelectOption<T>[]
  onChange: (value: T) => void
  class?: string
  placeholder?: string
  disabled?: boolean
  "aria-label"?: string
  "aria-labelledby"?: string
  "aria-describedby"?: string
  "aria-invalid"?: boolean
}) {
  const [open, setOpen] = createSignal(false)
  // A label replaces the button's text in its accessible name, and that text is
  // the value. Name the button by both, so a closed select says its value.
  const valueId = createUniqueId()
  const triggerId = () => props.id ?? `${valueId}-trigger`
  const labelledBy = () => {
    const label =
      props["aria-labelledby"] ?? (props["aria-label"] ? triggerId() : "")
    return label ? `${label} ${valueId}` : undefined
  }
  const current = () => props.options.find((o) => o.value === props.value)
  createEffect(
    () => props.disabled,
    (disabled) => {
      if (disabled) setOpen(false)
    }
  )
  return (
    <DropdownMenu
      open={open()}
      onOpenChange={(next) => setOpen(next && !props.disabled)}
    >
      <DropdownMenuTrigger
        id={triggerId()}
        aria-label={props["aria-label"]}
        aria-labelledby={labelledBy()}
        aria-describedby={props["aria-describedby"]}
        aria-invalid={props["aria-invalid"]}
        disabled={props.disabled}
        data-slot="select-trigger"
        class={cn(
          "flex min-h-10 w-full min-w-0 items-center justify-between gap-3 rounded-md border border-input bg-background px-3 py-2 text-left text-sm leading-5 transition-colors hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive [@media(pointer:coarse)]:min-h-11 max-sm:text-base",
          props.class
        )}
      >
        <span id={valueId} class="min-w-0 flex-1 truncate">
          {current()?.label ?? props.placeholder ?? props.value}
        </span>
        <ChevronDown
          aria-hidden="true"
          class="h-4 w-4 shrink-0 text-muted-foreground"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent class="min-w-[min(12rem,calc(100vw-1rem))] max-w-[calc(100vw-1rem)]">
        <DropdownMenuRadioGroup
          value={props.value}
          onChange={(v) => {
            // Close before notifying the owner. The selection can immediately
            // disable or replace this trigger (for example after restoring a
            // dirty per-agent draft); leaving the menu open traps the page
            // behind the overlay.
            setOpen(false)
            if (!props.disabled) props.onChange(v as T)
          }}
        >
          <For each={props.options}>
            {(o) => (
              <DropdownMenuRadioItem value={o.value} disabled={props.disabled}>
                {o.label}
              </DropdownMenuRadioItem>
            )}
          </For>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export default ThemedSelect
