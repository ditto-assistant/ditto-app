import { omit } from "solid-js"

import { cn } from "@/lib/utils"
import type { ComponentProps, JSX } from "@solidjs/web"

function Textarea(props: ComponentProps<"textarea">) {
  // Split out class, value, and style to handle them specially for SolidJS reactivity
  const local = props
  const others = omit(props, "class", "value", "style")

  // Merge touch scrolling styles with any passed styles
  const mergedStyle = (): JSX.CSSProperties => ({
    "-webkit-overflow-scrolling": "touch",
    "touch-action": "pan-y",
    ...(typeof local.style === "object" ? local.style : {}),
  })

  // `field-sizing: content` sizes the field to its text, so one long run with
  // no break points (a pasted URL) became its min-content width and pushed
  // grid/flex parents wider than the panel. `overflow-wrap: anywhere` lets
  // that run break, which also shrinks min-content (break-word does not).
  const className = () =>
    cn(
      "placeholder:text-muted-foreground aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive flex field-sizing-content min-h-16 w-full [overflow-wrap:anywhere] rounded-md border-none bg-card px-3 py-2 text-base shadow-surface transition-[color,box-shadow] outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
      local.class
    )

  // No `value` prop: an uncontrolled field, whose value only its owner
  // writes (the chat composer, DITTO-2108). Solid 2 writes a bound value back
  // into the field after every input, so binding "" here would erase what is
  // typed and would write into an open IME composition on each keystroke.
  if (!("value" in props)) {
    return (
      <textarea
        data-slot="textarea"
        class={className()}
        style={mergedStyle()}
        {...others}
      />
    )
  }

  return (
    <textarea
      data-slot="textarea"
      class={className()}
      style={mergedStyle()}
      value={local.value ?? ""}
      {...others}
    />
  )
}

export { Textarea }
