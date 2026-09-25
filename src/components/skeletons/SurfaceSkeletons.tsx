import { type Component, For } from "solid-js"
import { msg, useT } from "@/i18n"

/**
 * Per-surface loading wireframes used as the `fallback` of each surface's
 * <Suspense> boundary in ChatFeed. They reuse the real `main-surface-*` layout
 * classes so the skeleton occupies the same structure the loaded surface will,
 * avoiding layout shift on the loading → loaded transition (same approach as
 * AppSkeleton/ConversationSkeleton).
 */

const Block: Component<{ class?: string }> = (props) => (
  <div class={`animate-pulse rounded bg-muted/60 ${props.class ?? ""}`} />
)

/** A list row: small leading icon, two stacked text lines, trailing meta. */
const ListRowSkeleton: Component = () => (
  <div class="flex items-center gap-3 px-1 py-2.5">
    <Block class="h-8 w-8 shrink-0 rounded-md" />
    <div class="flex-1 min-w-0 space-y-1.5">
      <Block class="h-3.5 w-2/5" />
      <Block class="h-2.5 w-1/4" />
    </div>
    <Block class="h-3 w-6 shrink-0" />
  </div>
)

export const BrowserSkeleton: Component = () => (
  <section
    class="main-surface-shell"
    data-main-surface="browser"
    aria-label="Loading browser"
    aria-busy="true"
  >
    <div class="main-surface-header flex items-center gap-3">
      <Block class="h-5 w-5 rounded" />
      <Block class="h-4 w-28" />
      <Block class="ml-auto h-7 w-20 rounded-md" />
    </div>
    <div class="main-surface-body min-h-0 flex-1 bg-black" />
  </section>
)

/** Files & Tasks: tabbed header + search/filter row, then doc list + preview. */
export const FilesSkeleton: Component = () => {
  const t = useT()
  return (
    <section
      class="main-surface-shell"
      aria-label={t(msg("Loading files"))}
      aria-busy="true"
    >
      <div class="main-surface-header main-surface-header-files flex items-center gap-2">
        <Block class="h-6 w-16 rounded-md" />
        <Block class="h-6 w-16 rounded-md" />
        <Block class="ml-auto h-7 w-40 rounded-md" />
      </div>
      <div class="main-surface-body flex min-h-0 flex-1">
        {/* Left: doc list */}
        <div class="flex w-full max-w-[420px] flex-col gap-2 border-r border-border/40 p-3">
          <div class="flex items-center gap-2">
            <Block class="h-8 w-24 rounded-md" />
            <Block class="h-8 flex-1 rounded-md" />
          </div>
          <div class="flex gap-1.5 py-1">
            <For each={Array(5)}>
              {() => <Block class="h-6 w-16 rounded-full" />}
            </For>
          </div>
          <div class="flex-1 space-y-0.5 overflow-hidden">
            <For each={Array(10)}>{() => <ListRowSkeleton />}</For>
          </div>
        </div>
        {/* Right: preview pane */}
        <div class="hidden flex-1 items-center justify-center p-8 md:flex">
          <Block class="h-40 w-64 rounded-lg" />
        </div>
      </div>
    </section>
  )
}

/** Agent Tasks: titled header + a column of job cards. */
export const AgentTasksSkeleton: Component = () => {
  const t = useT()
  return (
    <section
      class="main-surface-shell"
      aria-label={t(msg("Loading tasks"))}
      aria-busy="true"
    >
      <div class="main-surface-header flex items-center gap-2.5">
        <Block class="h-4 w-4 rounded" />
        <Block class="h-5 w-32" />
      </div>
      <div class="main-surface-body space-y-3 p-3">
        <Block class="h-9 w-44 rounded-md" />
        <For each={Array(5)}>
          {() => (
            <div class="space-y-2 rounded-lg border border-border/40 p-3">
              <div class="flex items-center gap-2">
                <Block class="h-4 w-4 rounded" />
                <Block class="h-4 w-1/3" />
                <Block class="ml-auto h-5 w-16 rounded-full" />
              </div>
              <Block class="h-3 w-3/4" />
              <Block class="h-3 w-1/2" />
            </div>
          )}
        </For>
      </div>
    </section>
  )
}

/** Memories: tabbed header, then subject list + detail pane. */
export const MemoriesSkeleton: Component = () => {
  const t = useT()
  return (
    <section
      class="main-surface-shell"
      aria-label={t(msg("Loading memories"))}
      aria-busy="true"
    >
      <div class="main-surface-header flex items-center gap-2">
        <Block class="h-5 w-20" />
        <Block class="h-6 w-16 rounded-md" />
        <Block class="h-6 w-16 rounded-md" />
        <Block class="h-6 w-16 rounded-md" />
      </div>
      <div class="main-surface-body flex min-h-0 flex-1">
        {/* Left: subject list */}
        <div class="flex w-full max-w-[360px] flex-col gap-2 border-r border-border/40 p-3">
          <Block class="h-8 w-full rounded-md" />
          <div class="flex-1 space-y-0.5 overflow-hidden">
            <For each={Array(12)}>{() => <ListRowSkeleton />}</For>
          </div>
        </div>
        {/* Right: detail pane */}
        <div class="hidden flex-1 flex-col gap-3 p-6 md:flex">
          <Block class="h-6 w-1/3" />
          <Block class="h-3 w-2/3" />
          <Block class="mt-4 h-24 w-full rounded-lg" />
        </div>
      </div>
    </section>
  )
}
