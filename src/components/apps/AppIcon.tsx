import { type Component, createEffect, createSignal, Show } from "solid-js"
import { Store } from "lucide-solid"
import { cn } from "@/lib/utils"

// AppIcon renders a small square icon with a neutral placeholder fallback. App
// catalogs can contain thousands of icons, so images stay lazy and a bad cached
// asset never leaves a broken-image glyph in the list. Pass `fallbackLabel` (the
// app's name) to show its initial instead of the generic store glyph, so a
// missing or failed logo still says which app the tile is.
export const AppIcon: Component<{
  url?: string
  alt: string
  class?: string
  fallbackLabel?: string
}> = (props) => {
  const initial = () =>
    (props.fallbackLabel ?? "").trim().charAt(0).toLocaleUpperCase()
  const [failed, setFailed] = createSignal(false)

  createEffect(
    () => props.url,
    () => {
      setFailed(false)
    }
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
          <Show
            when={initial()}
            fallback={<Store class="h-5 w-5" aria-hidden="true" />}
          >
            <span
              class="text-sm font-semibold leading-none"
              aria-hidden="true"
              data-app-icon-initial
            >
              {initial()}
            </span>
          </Show>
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
