import { type Component, createEffect, createSignal, Show } from "solid-js"
import { Store } from "lucide-solid"
import { cn } from "@/lib/utils"

// AppIcon renders a small square icon with a neutral placeholder fallback. App
// catalogs can contain thousands of icons, so images stay lazy and a bad cached
// asset never leaves a broken-image glyph in the list. Pass `fallbackLabel` (the
// app's name) to show its initial instead of the generic store glyph, so a
// missing or failed logo still says which app the tile is. With a label the
// initial also shows while the logo is still downloading, rather than an empty
// grey square. `loading="eager"` suits short lists shown on arrival (onboarding).
export const AppIcon: Component<{
  url?: string
  alt: string
  class?: string
  fallbackLabel?: string
  loading?: "lazy" | "eager"
}> = (props) => {
  const initial = () =>
    Array.from((props.fallbackLabel ?? "").trim())[0]?.toLocaleUpperCase() ?? ""
  const [failed, setFailed] = createSignal(false)
  const [loaded, setLoaded] = createSignal(false)

  createEffect(
    () => props.url,
    () => {
      setFailed(false)
      setLoaded(false)
    }
  )

  // A cached image can finish before the load listener matters; read it once
  // the element exists so the initial does not linger over a decoded logo.
  const syncLoaded = (img: HTMLImageElement) => {
    queueMicrotask(() => {
      if (img.complete && img.naturalWidth > 0) setLoaded(true)
    })
  }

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
      <Show
        when={initial()}
        fallback={
          <img
            src={props.url}
            alt={props.alt}
            loading={props.loading ?? "lazy"}
            decoding="async"
            onError={() => setFailed(true)}
            class={cn(
              "h-12 w-12 shrink-0 rounded-lg bg-muted object-contain",
              props.class
            )}
          />
        }
      >
        <span
          class={cn(
            "relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground",
            props.class
          )}
        >
          <Show when={!loaded()}>
            <span
              class="text-sm font-semibold leading-none"
              aria-hidden="true"
              data-app-icon-initial
            >
              {initial()}
            </span>
          </Show>
          <img
            ref={syncLoaded}
            src={props.url}
            alt={props.alt}
            loading={props.loading ?? "lazy"}
            decoding="async"
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
            class={cn(
              "absolute inset-0 h-full w-full object-contain",
              !loaded() && "opacity-0"
            )}
          />
        </span>
      </Show>
    </Show>
  )
}

export default AppIcon
