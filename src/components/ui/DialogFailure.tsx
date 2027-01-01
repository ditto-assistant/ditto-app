import { createEffect, createSignal, onCleanup, Show, untrack } from "solid-js"
import { T, useT } from "@/i18n"
import { notifyError, toUserFacingError } from "@/lib/errors"
import { scheduleRestoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"

interface DialogFailureText {
  title: string
  message?: string
  referenceId?: string
  /** Set when the action worked. */
  done?: boolean
}

/**
 * Results of the actions inside an open dialog. Notifications wait until every
 * dialog has closed (see AppToaster), so a dialog has to show its own failures,
 * and successes that nothing else in it makes visible (`done`).
 *
 * `shownFor` is what the dialog is open for, or a falsy value while it is
 * closed. A result that arrives after that changed is sent as a notification
 * instead, so it is neither lost nor shown for something else.
 */
export function createDialogFailure(shownFor: () => unknown = () => true) {
  const t = useT()
  const [current, setCurrent] = createSignal<DialogFailureText | null>(null)
  let disposed = false
  onCleanup(() => {
    disposed = true
  })
  createEffect(shownFor, () => {
    setCurrent(null)
  })

  /**
   * Call when an action starts. The returned function reports how that action
   * failed; its `done` says that it worked.
   */
  const begin = () => {
    const startedFor = untrack(shownFor)
    const focused = document.activeElement
    setCurrent(null)
    const gone = () =>
      disposed || !startedFor || untrack(shownFor) !== startedFor
    // Controls are often disabled while saving, which drops their focus.
    const restoreFocus = () =>
      scheduleRestoreFocusIfDropped(() =>
        focused instanceof HTMLElement && focused.isConnected ? focused : null
      )
    const failed = (
      error: unknown,
      options: {
        operation: string
        where?: string
        /** Says what to do when the dialog knows better than the error. */
        message?: string
      }
    ) => {
      if (gone()) {
        notifyError(error, t, {
          operation: options.operation,
          where: options.where,
        })
        return
      }
      const { title, message, referenceId, technical } = toUserFacingError(
        error,
        t,
        { operation: options.operation }
      )
      console.warn("[dialogFailure]", referenceId ?? "", technical)
      setCurrent({ title, message: options.message ?? message, referenceId })
      restoreFocus()
    }
    const done = (title: string) => {
      if (gone()) {
        toast.success(title)
        return
      }
      setCurrent({ title, done: true })
      restoreFocus()
    }
    return Object.assign(failed, { done })
  }

  return {
    current,
    begin,
    show: (title: string) => {
      if (disposed || !untrack(shownFor)) toast.error(title)
      else setCurrent({ title })
    },
    clear: () => setCurrent(null),
  }
}

/** Place beside the dialog's buttons, where the person just pressed. */
export function DialogFailure(props: {
  failure: DialogFailureText | null
  class?: string
}) {
  return (
    <Show when={props.failure}>
      {(shown) => (
        <div
          role={shown().done ? "status" : "alert"}
          class={cn("min-w-0 text-sm", props.class)}
          ref={(element) => {
            // A tall dialog scrolls, and the button may be far from this.
            requestAnimationFrame(() =>
              element.scrollIntoView?.({ block: "nearest" })
            )
          }}
        >
          <p class={shown().done ? undefined : "font-medium text-destructive"}>
            {shown().title}
          </p>
          <Show when={shown().message}>
            <p class="text-muted-foreground">{shown().message}</p>
          </Show>
          <Show when={shown().referenceId}>
            <p class="break-all text-xs text-muted-foreground">
              <T>Reference</T>: {shown().referenceId}
            </p>
          </Show>
        </div>
      )}
    </Show>
  )
}
