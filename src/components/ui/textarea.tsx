import { ComponentProps, JSX, splitProps } from "solid-js"

import { cn } from "@/lib/utils"

function Textarea(props: ComponentProps<"textarea">) {
  // Split out class, value, and style to handle them specially for SolidJS reactivity
  const [local, others] = splitProps(props, ["class", "value", "style"])

  // Merge touch scrolling styles with any passed styles
  const mergedStyle = (): JSX.CSSProperties => ({
    "-webkit-overflow-scrolling": "touch",
    "touch-action": "pan-y",
    ...(typeof local.style === "object" ? local.style : {}),
  })

  return (
    <textarea
      data-slot="textarea"
      class={cn(
        "placeholder:text-muted-foreground aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive flex field-sizing-content min-h-16 w-full rounded-md border-none bg-card px-3 py-2 text-base shadow-surface transition-[color,box-shadow] outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        local.class
      )}
      style={mergedStyle()}
      // Use prop: prefix to ensure SolidJS handles value reactively
      prop:value={local.value ?? ""}
      {...others}
    />
  )
}

export { Textarea }
