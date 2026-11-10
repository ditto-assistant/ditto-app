import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import type { JSX } from "@solidjs/web"

export const TRACE_PAGE_SIZE = 25
const control =
  "min-h-10 rounded px-2 text-xs hover:bg-muted focus-visible:outline focus-visible:outline-2 disabled:opacity-40"

/** Bounded rendering: changing pages replaces rows instead of accumulating DOM. */
export function TracePage<T>(props: {
  items: T[]
  label: string
  children: (item: T, index: number) => JSX.Element
}) {
  const [offset, setOffset] = createSignal(0)
  const start = createMemo(() =>
    Math.min(
      offset(),
      Math.max(0, Math.ceil(props.items.length / TRACE_PAGE_SIZE) - 1) *
        TRACE_PAGE_SIZE
    )
  )
  let rows: HTMLDivElement | undefined
  let initialized = false
  createEffect(start, () => {
    // A newly mounted list is already at the top. Writing scrollTop during
    // every trace mount forces layout across an increasingly long transcript.
    if (!initialized) {
      initialized = true
      return
    }
    if (rows) rows.scrollTop = 0
  })
  return (
    <div>
      <Show when={props.items.length > TRACE_PAGE_SIZE}>
        <nav
          aria-label={`${props.label} pages`}
          class="flex flex-wrap items-center gap-1 border-b border-border pb-1"
        >
          <span
            class="mr-auto text-xs text-muted-foreground"
            aria-live="polite"
          >
            {start() + 1}–
            {Math.min(start() + TRACE_PAGE_SIZE, props.items.length)} of{" "}
            {props.items.length}
          </span>
          <button
            class={control}
            disabled={start() === 0}
            onClick={() => setOffset(0)}
          >
            First
          </button>
          <button
            class={control}
            disabled={start() === 0}
            onClick={() => setOffset(start() - TRACE_PAGE_SIZE)}
          >
            Previous
          </button>
          <button
            class={control}
            disabled={start() + TRACE_PAGE_SIZE >= props.items.length}
            onClick={() => setOffset(start() + TRACE_PAGE_SIZE)}
          >
            Next
          </button>
          <button
            class={control}
            disabled={start() + TRACE_PAGE_SIZE >= props.items.length}
            onClick={() =>
              setOffset(
                Math.floor((props.items.length - 1) / TRACE_PAGE_SIZE) *
                  TRACE_PAGE_SIZE
              )
            }
          >
            Latest
          </button>
        </nav>
      </Show>
      <div
        ref={(element) => {
          rows = element
        }}
        class="max-h-80 overflow-auto"
      >
        <For each={props.items.slice(start(), start() + TRACE_PAGE_SIZE)}>
          {(item, index) => props.children(item, start() + index())}
        </For>
      </div>
    </div>
  )
}

/** Native disclosure alone only hides CSS; don't construct closed children. */
export function TraceDisclosure(props: {
  label: string
  children: JSX.Element
}) {
  const [open, setOpen] = createSignal(false)
  return (
    <details
      class="border-t border-border py-2"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary class="min-h-9 cursor-pointer content-center text-xs font-medium">
        {props.label}
      </summary>
      <Show when={open()}>{props.children}</Show>
    </details>
  )
}

/** Even a single tool result can be megabytes. Keep the text node bounded. */
export function TraceText(props: { value: unknown }) {
  const [page, setPage] = createSignal(0)
  const text = createMemo(() =>
    typeof props.value === "string"
      ? props.value
      : JSON.stringify(props.value, null, 2) || ""
  )
  const size = 16000
  const current = () =>
    Math.min(page(), Math.max(0, Math.ceil(text().length / size) - 1))
  return (
    <div>
      <Show when={text().length > size}>
        <nav
          aria-label="Text pages"
          class="flex items-center gap-2 text-xs text-muted-foreground"
        >
          <span>
            Text section {current() + 1} of {Math.ceil(text().length / size)}
          </span>
          <button
            class={control}
            disabled={current() === 0}
            onClick={() => setPage(current() - 1)}
          >
            Previous section
          </button>
          <button
            class={control}
            disabled={(current() + 1) * size >= text().length}
            onClick={() => setPage(current() + 1)}
          >
            Next section
          </button>
        </nav>
      </Show>
      <pre class="max-h-80 overflow-auto whitespace-pre-wrap break-words bg-muted/40 p-3 text-xs leading-relaxed">
        {text().slice(current() * size, (current() + 1) * size)}
      </pre>
    </div>
  )
}
