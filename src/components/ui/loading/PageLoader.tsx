import { createSignal, onSettled, Show } from "solid-js"
import { T } from "@/i18n"
import { DittoLoader } from "@/components/brand"

export interface PageLoaderProps {
  text?: string
  boot?: boolean
}

/**
 * Full-page route fallback. Page loading has one brand owner: the canonical
 * Ditto sweep that shares its orbit with the finished smile glyph.
 */
export default function PageLoader(props: PageLoaderProps) {
  const [slow, setSlow] = createSignal(false)
  onSettled(() => {
    if (!props.boot) return
    const timer = setTimeout(() => setSlow(true), 12000)
    return () => clearTimeout(timer)
  })
  return (
    <div class="fixed inset-0 z-[9999] flex min-h-svh flex-col items-center justify-center gap-4 bg-background text-foreground">
      <DittoLoader
        size={76}
        label={props.text}
        delayedLabel={Boolean(props.text)}
      />
      <Show when={slow()}>
        <p role="status">
          <T>Ditto is taking longer than usual to start.</T>
        </p>
        <button
          type="button"
          class="underline"
          onClick={() => window.location.reload()}
        >
          <T>Reload app</T>
        </button>
      </Show>
    </div>
  )
}
