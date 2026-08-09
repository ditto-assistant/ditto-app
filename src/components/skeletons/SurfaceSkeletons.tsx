import { type Component, For } from "solid-js"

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

/** Files & Tasks: tabbed header + search/filter row, then doc list + preview. */
export const FilesSkeleton: Component = () => (
  <section
    class="main-surface-shell"
    aria-label="Loading files"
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

/** Agent Tasks: titled header + a column of job cards. */
export const AgentTasksSkeleton: Component = () => (
  <section
    class="main-surface-shell"
    aria-label="Loading tasks"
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

/**
 * Memories → Timeline. Wireframes the view-mode switch, the river strip and the
 * lifeline rows at their real proportions, so the loading → loaded transition
 * doesn't shift the layout under the pointer.
 */
export const MemoriesTimelineSkeleton: Component = () => (
  <div
    class="flex h-full min-h-0 flex-col"
    aria-label="Loading timeline"
    aria-busy="true"
  >
    <div class="flex shrink-0 items-center justify-between gap-3 border-b border-border/60 px-3 py-2">
      <div class="flex items-center gap-1 rounded-lg bg-muted/60 p-1">
        <Block class="h-7 w-24 rounded-md" />
        <Block class="h-7 w-20 rounded-md" />
        <Block class="h-7 w-20 rounded-md" />
      </div>
      <Block class="h-3 w-32" />
    </div>
    <div class="flex min-h-0 flex-1 flex-col gap-4 px-3 py-3">
      {/* River strip */}
      <div class="rounded-lg border border-border bg-card p-2">
        <Block class="h-[150px] w-full rounded" />
      </div>
      {/* Lifeline rows: a label gutter and a span per subject. */}
      <div class="flex flex-col gap-1.5 rounded-lg border border-border bg-card p-3">
        <For each={Array(9)}>
          {(_, i) => (
            <div class="flex items-center gap-3">
              <Block class="h-3 w-32 shrink-0" />
              {/* Staggered widths so the placeholder reads as spans of
                  different lengths rather than a uniform bar chart. */}
              <div
                class="animate-pulse rounded-full bg-muted/60 h-4"
                style={{
                  width: `${30 + ((i() * 37) % 55)}%`,
                  "margin-left": `${(i() * 23) % 30}%`,
                }}
              />
            </div>
          )}
        </For>
      </div>
    </div>
  </div>
)

/** Memories: tabbed header, then subject list + detail pane. */
export const MemoriesSkeleton: Component = () => (
  <section
    class="main-surface-shell"
    aria-label="Loading memories"
    aria-busy="true"
  >
    <div class="main-surface-header flex items-center gap-2">
      <Block class="h-5 w-20" />
      <Block class="h-6 w-16 rounded-md" />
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
