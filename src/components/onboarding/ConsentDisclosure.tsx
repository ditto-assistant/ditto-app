import { ChevronDown } from "lucide-solid"
import { Show } from "solid-js"
import { cn } from "@/lib/cn"
import type { JSX } from "@solidjs/web"

// One look for the consent step's expandable sections (the full Terms, what
// AI providers receive, signup emails), wherever the step is shown.
const frameClass = "overflow-hidden rounded-xl border border-border"
const toggleClass =
  "flex min-h-12 w-full items-center justify-between gap-3 px-4 text-left text-sm font-medium hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
const chevronClass =
  "h-4 w-4 shrink-0 text-muted-foreground transition-transform"
const panelClass = "border-t border-border bg-muted/15"

/** A section the app opens and closes, one panel at a time. */
export function Disclosure(props: {
  id: string
  label: JSX.Element
  open: boolean
  onToggle: () => void
  children: JSX.Element
}) {
  return (
    <div class={frameClass}>
      <button
        type="button"
        class={toggleClass}
        aria-expanded={props.open ? "true" : "false"}
        aria-controls={props.id}
        onClick={() => props.onToggle()}
      >
        {props.label}
        <ChevronDown
          class={cn(chevronClass, props.open && "rotate-180")}
          aria-hidden="true"
        />
      </button>
      <Show when={props.open}>
        <div id={props.id} class={panelClass}>
          {props.children}
        </div>
      </Show>
    </div>
  )
}

/**
 * The same section as a native `<details>`, for a page that is rendered on a
 * server and never hydrated (the auth site's consent step, DITTO-2792): it
 * opens and closes without JavaScript.
 */
export function NativeDisclosure(props: {
  id: string
  label: JSX.Element
  children: JSX.Element
}) {
  return (
    <details class={cn("group", frameClass)}>
      <summary
        class={cn(
          toggleClass,
          "cursor-pointer list-none [&::-webkit-details-marker]:hidden"
        )}
        aria-controls={props.id}
      >
        {props.label}
        <ChevronDown
          class={cn(chevronClass, "group-open:rotate-180")}
          aria-hidden="true"
        />
      </summary>
      <div id={props.id} class={panelClass}>
        {props.children}
      </div>
    </details>
  )
}
