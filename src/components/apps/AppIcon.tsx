import { type Component, createEffect, createSignal, on, Show } from "solid-js"
import { Store } from "lucide-solid"
import { cn } from "@/lib/utils"

// AppIcon renders a small square icon with a neutral placeholder fallback. App
// catalogs can contain thousands of icons, so images stay lazy and a bad cached
// asset never leaves a broken-image glyph in the list.
export const AppIcon: Component<{
  url?: string
  alt: string
  class?: string
}> = (props) => {
  const [failed, setFailed] = createSignal(false)

  createEffect(
    on(
      () => props.url,
      () => setFailed(false)
    )
  )

  return (
    <Show
      when={props.url && !failed()}
      fallback={
        <div
          class={cn(
            "flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground",
            props.class
          )}
          role={props.alt ? "img" : "presentation"}
          aria-label={props.alt || undefined}
        >
          <Store class="h-5 w-5" aria-hidden="true" />
        </div>
      }
    >
      <img
        src={props.url}
        alt={props.alt}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        class={cn(
          "h-12 w-12 shrink-0 rounded-lg bg-muted object-contain",
          props.class
        )}
      />
    </Show>
  )
}

export default AppIcon
