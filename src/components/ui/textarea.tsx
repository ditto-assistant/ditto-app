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
        "border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:bg-input/30 flex field-sizing-content min-h-16 w-full rounded-md border bg-transparent px-3 py-2 text-base shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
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
