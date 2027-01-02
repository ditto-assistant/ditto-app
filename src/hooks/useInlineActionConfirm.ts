import { type Accessor, createEffect, createSignal, onCleanup } from "solid-js"
import { type ClickMark, isSecondClick, markClick } from "@/lib/doubleClick"

/** Default auto-disarm window for inline two-step confirmations (matches T3 Code). */
export const INLINE_ACTION_CONFIRM_TIMEOUT_MS = 3_000

interface ArmedAction {
  readonly scopeKey: string
  readonly action: string
  readonly element: HTMLElement | null
  readonly click: ClickMark
  readonly cleanup: () => void
}

export interface InlineActionConfirmOptions {
  /** Auto-disarm timeout in milliseconds (defaults to 3000ms). */
  timeoutMs?: number
  /** Optional handler invoked when an async or sync `onConfirm` callback throws. */
  onError?: (error: unknown) => void
}

export interface InlineActionConfirmController {
  /** Whether the given action is currently armed in the active scope. */
  isArmed: (action: string) => boolean
  /** Explicitly disarm any armed action. */
  disarm: () => void
  /**
   * Event handlers for an inline confirmation button (first click arms for the
   * timeout window; second click on the same element runs `onConfirm`).
   */
  props: (
    action: string,
    onConfirm: () => void | Promise<void>
  ) => {
    onClick: (event: MouseEvent & { currentTarget: HTMLElement }) => void
    onKeyDown: (event: KeyboardEvent) => void
    onBlur: () => void
  }
}

/**
 * Two-step inline confirmation for sensitive/destructive actions (ported from
 * T3 Code's `useInlineActionConfirm`).
 *
 * First click arms the action in place for a short timeout (3s by default) so
 * the trigger can transform into a confirm/check state without opening a modal
 * or top banner. Clicking again while armed executes `onConfirm`, except for
 * the second click of a double-click, which leaves it armed; Escape,
 * clicking outside, blurring, changing scope, or letting the timer expire
 * disarms cleanly.
 */
export function useInlineActionConfirm(
  scopeKey: Accessor<string> | string,
  options?: InlineActionConfirmOptions
): InlineActionConfirmController {
  const resolveScope = () =>
    typeof scopeKey === "function" ? scopeKey() : scopeKey
  const timeoutMs = options?.timeoutMs ?? INLINE_ACTION_CONFIRM_TIMEOUT_MS
  const [armed, setArmed] = createSignal<ArmedAction | null>(null)

  const disarmEntry = (expected?: ArmedAction): void => {
    const current = armed()
    if (!current) return
    if (expected !== undefined && current !== expected) return
    current.cleanup()
    setArmed(null)
  }

  createEffect(resolveScope, (currentScope) => {
    const current = armed()
    if (current && current.scopeKey !== currentScope) {
      disarmEntry(current)
    }
  })

  onCleanup(() => disarmEntry())

  const arm = (
    action: string,
    element: HTMLElement | null,
    click: ClickMark
  ): void => {
    disarmEntry()
    const currentScope = resolveScope()
    const controller = new AbortController()
    const { signal } = controller
    const doc =
      element?.ownerDocument ??
      (typeof document !== "undefined" ? document : undefined)
    const view =
      doc?.defaultView ?? (typeof window !== "undefined" ? window : undefined)
    let cleaned = false
    let entry: ArmedAction

    const release = () => {
      disarmEntry(entry)
    }

    if (element && doc) {
      doc.addEventListener(
        "pointerdown",
        (event) => {
          if (event.target instanceof Node && !element.contains(event.target)) {
            release()
          }
        },
        { capture: true, signal }
      )
    }

    if (view) {
      view.addEventListener(
        "keydown",
        (event) => {
          if (event.key !== "Escape") return
          // Detached triggers or triggers behind a focused overlay/dialog must
          // disarm without swallowing Escape meant for active UI.
          if (element) {
            if (!element.isConnected) {
              release()
              return
            }
            const activeEl = doc?.activeElement
            const activeOverlay =
              activeEl instanceof Element
                ? activeEl.closest(
                    '[role="dialog"], [role="alertdialog"], [role="menu"]'
                  )
                : null
            if (activeOverlay && !activeOverlay.contains(element)) {
              release()
              return
            }
          }
          event.preventDefault()
          event.stopPropagation()
          release()
        },
        { capture: true, signal }
      )
      view.addEventListener("blur", release, { signal })
    }

    const timerHost = view ?? globalThis
    const timeout = timerHost.setTimeout(release, timeoutMs)

    entry = {
      scopeKey: currentScope,
      action,
      element,
      click,
      cleanup: () => {
        if (cleaned) return
        cleaned = true
        controller.abort()
        timerHost.clearTimeout(timeout)
      },
    }

    setArmed(entry)
  }

  const isArmed = (action: string): boolean => {
    const current = armed()
    return (
      current !== null &&
      current.scopeKey === resolveScope() &&
      current.action === action &&
      (!current.element || current.element.isConnected)
    )
  }

  return {
    isArmed,
    disarm: () => disarmEntry(),
    props: (action: string, onConfirm: () => void | Promise<void>) => ({
      onClick: (event: MouseEvent & { currentTarget: HTMLElement }) => {
        const current = armed()
        if (
          current !== null &&
          current.scopeKey === resolveScope() &&
          current.action === action &&
          current.element === event.currentTarget
        ) {
          if (isSecondClick(current.click, event)) return
          disarmEntry(current)
          const handleError = (error: unknown) => {
            if (options?.onError) options.onError(error)
            else console.error("Inline confirm action failed:", error)
          }
          try {
            void Promise.resolve(onConfirm()).catch(handleError)
          } catch (error) {
            handleError(error)
          }
        } else {
          arm(action, event.currentTarget, markClick(event))
        }
      },
      onKeyDown: (event: KeyboardEvent) => {
        // Holding Enter generates another native click on each repeat.
        if (event.key === "Enter" && event.repeat) event.preventDefault()
      },
      onBlur: () => {
        if (isArmed(action)) disarmEntry()
      },
    }),
  }
}
