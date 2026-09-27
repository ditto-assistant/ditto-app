import { DittoLoader } from "@/components/brand"

export interface PageLoaderProps {
  text?: string
}

/**
 * Full-page route fallback. Page loading has one brand owner: the canonical
 * Ditto sweep that shares its orbit with the finished smile glyph.
 */
export default function PageLoader(props: PageLoaderProps) {
  return (
    <div class="fixed inset-0 z-[9999] flex min-h-svh items-center justify-center bg-background text-foreground">
      <DittoLoader
        size={76}
        label={props.text}
        delayedLabel={Boolean(props.text)}
      />
    </div>
  )
}
