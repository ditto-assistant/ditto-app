import { ComponentProps, createEffect, JSX, splitProps } from "solid-js"

import { cn } from "@/lib/utils"

function toValueString(value: ComponentProps<"textarea">["value"]): string {
  return value == null ? "" : String(value)
}

function callTextareaHandler<E extends Event>(
  handler: JSX.EventHandlerUnion<HTMLTextAreaElement, E> | null | undefined,
  event: E & {
    currentTarget: HTMLTextAreaElement
    target: Element
  }
): void {
  if (!handler) return
  if (typeof handler === "function") {
    handler(event)
    return
  }
  // Solid's bound-handler tuple form: [handler, data]
  handler[0](handler[1], event)
}

function Textarea(props: ComponentProps<"textarea">) {
  // Split out the bits we manage manually so the spread below can't re-bind
  // them: value (synced via effect, never mid-composition), the ref (composed),
  // and the composition handlers (composed with our own tracking).
  const [local, others] = splitProps(props, [
    "class",
    "value",
    "style",
    "ref",
    "onCompositionStart",
    "onCompositionEnd",
  ])

  let el: HTMLTextAreaElement | undefined
  // True while an IME / OS voice-dictation composition session is live.
  // Writing to `el.value` during a composition aborts the session, which on
  // iOS Safari and Chrome Android drops focus and dismisses the keyboard mid
  // phrase — the root cause of voice typing losing focus + scroll jumping.
  let isComposing = false

  // Solid normalizes a component's `ref` prop to a function (even for the
  // `let myRef!: T; ref={myRef}` form), so forwarding the function is enough to
  // keep consumers' refs working while we also capture our own `el`.
  const setRef = (node: HTMLTextAreaElement) => {
    el = node
    const ref = local.ref as ((node: HTMLTextAreaElement) => void) | undefined
    if (typeof ref === "function") ref(node)
  }

  // Sync the controlled value, but never while a composition is in progress and
  // only when the DOM actually differs (avoids needless cursor churn on every
  // keystroke for normal typing).
  createEffect(() => {
    const next = toValueString(local.value)
    if (isComposing) return
    if (el && el.value !== next) {
      el.value = next
    }
  })

  // Merge touch scrolling styles with any passed styles
  const mergedStyle = (): JSX.CSSProperties => ({
    "-webkit-overflow-scrolling": "touch",
    "touch-action": "pan-y",
    ...(typeof local.style === "object" ? local.style : {}),
  })

  return (
    <textarea
      data-slot="textarea"
      ref={setRef}
      class={cn(
        "placeholder:text-muted-foreground aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive flex field-sizing-content min-h-16 w-full rounded-md border-none bg-card px-3 py-2 text-base shadow-paper transition-[color,box-shadow] outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        local.class
      )}
      style={mergedStyle()}
      onCompositionStart={(event) => {
        isComposing = true
        callTextareaHandler(local.onCompositionStart, event)
      }}
      onCompositionEnd={(event) => {
        isComposing = false
        callTextareaHandler(local.onCompositionEnd, event)
        // Re-sync once the session has committed so the DOM matches state.
        const next = toValueString(local.value)
        if (el && el.value !== next) {
          el.value = next
        }
      }}
      {...others}
    />
  )
}

export { Textarea }
