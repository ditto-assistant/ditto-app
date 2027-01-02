import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

// Drawn on a common 24 unit grid. Rounded joins, the open ring and the
// curved check carry the Ditto mark through small controls and statuses.
const strokes = {
  board:
    "M5 3.5h12Q21 3.5 21 8v8q0 4-4 4H7q-4 0-4-4V8q0-3 2-4.5ZM7 11.5q2 5 5 3l5-6",
  settings:
    "M3 8h5m6 0h7M3 16h9m6 0h3M8 8c0-5 6-5 6 0s-6 5-6 0Zm4 8c0-5 6-5 6 0s-6 5-6 0Z",
  open: "M21 11c1 8-7 12-14 8S3 3 12 3q4 0 6.5 3",
  done: "M21 11c1 8-7 12-14 8S3 3 12 3q2 0 4 1M7 11q3 7 7 1l6-7",
  doing: "M21 11c1 8-7 12-14 8S3 3 12 3q4 0 6.5 3M9 8q1 4-1 8 5 0 8-4-2-3-7-4Z",
  expand: "M6 8q4 4 6 8 2-4 6-8",
  collapse: "M6 16q4-4 6-8 2 4 6 8",
  pencil:
    "M4 20q2-3 1-6L15 4c3-3 8 1 5 5L10 19q-3-1-6 1ZM13 6l5 5M4 20l4-4m5 4q4-2 8-1",
  link: "M10 7l2-2c6-6 12 2 7 7l-3 3M8 9l-3 3c-6 6 2 12 7 7l2-2M8 16q5-3 8-8",
  start: "M6 4q0-2 3 0l10 6q3 2-1 4L8 20q-4 2-3-3Q7 12 6 4Z",
  back: "M9 4 3 10l6 5M4 10q16-5 16 5 0 5-6 5",
  remove: "M6 5q4 8 12 14M5 18Q13 13 18 5",
  trash:
    "M4 7q8-3 16-1M9 5q1-5 6-2M6 10l1 8q0 4 9 2 2 0 2-4l1-7M11 10l1 6m3-6-1 6",
  external: "M13 4l7-1-1 7M9 14Q15 9 20 3M9 6H7q-4 0-4 4v6q0 5 5 5h6q5 0 5-6",
  save: "M4 16q-1 5 4 5h8q5 0 4-5M12 3q-1 6 0 12M7 10l5 5 5-6",
  sync: "M4 11C4 3 15 0 20 8m0-5v5l-5 1M20 13C20 21 9 24 4 16m0 5v-5l5-1",
  spark: "M12 2Q11 11 3 12q8 1 9 10 1-9 9-10-8-1-9-10ZM19 2v4m-2-2h4",
  rocket:
    "M6 13C9 6 14 3 21 3c0 7-3 12-10 15l-5-5ZM8 10q-3-1-6 3l4 1m8 2q1 3-3 6l-1-4m-4-1-3 4m5-2-1 2M16 8c-2-2-5 1-3 3s5-1 3-3Z",
  high: "M6 14q3-2 6-7 3 5 6 7M12 9v10",
  highest: "M5 12l7-8 7 7M5 20l7-8 7 7",
  low: "M6 10q3 2 6 7 3-5 6-7M12 4v11",
  lowest: "M5 4l7 8 7-7M5 12l7 8 7-7",
}
type Glyph = keyof typeof strokes
export function TodoGlyph(props: { name: Glyph; class?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      class={props.class ?? "size-5"}
      fill="none"
      stroke="currentColor"
      stroke-width="1.9"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={strokes[props.name]} />
    </svg>
  )
}

export function TodoAction(props: {
  icon: Glyph
  label: string
  hint?: string
  onClick: () => void
  expanded?: boolean
  disabled?: boolean
  /** Under way: looks disabled but keeps focus. The caller ignores presses. */
  busy?: boolean
  ref?: (el: HTMLElement) => void
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        ref={props.ref}
        type="button"
        aria-label={props.label}
        aria-expanded={
          props.expanded === undefined
            ? undefined
            : props.expanded
              ? "true"
              : "false"
        }
        disabled={props.disabled}
        aria-disabled={props.busy ? "true" : undefined}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === "Enter" && event.repeat) event.preventDefault()
        }}
        onClick={props.onClick}
        class="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden disabled:opacity-50 aria-disabled:cursor-default aria-disabled:opacity-50 sm:size-9"
      >
        <TodoGlyph name={props.icon} />
      </TooltipTrigger>
      <TooltipContent>{props.hint ?? props.label}</TooltipContent>
    </Tooltip>
  )
}
