/**
 * Formal bounded DOM & composer input surface model for TLA-ts specs.
 *
 * Captures browser DOM states that trigger real races in ditto-app:
 * element mount/detach across layout swaps, IME composition open/commit,
 * focus transitions, and scroll-anchor pinning.
 */

export type FormalScrollAnchor = "bottom" | "detached"
export type FormalVisibilityState = "visible" | "hidden"

export class FormalDomSurface {
  mounted: boolean
  focused: boolean
  composing: boolean
  hasContent: boolean
  scrollAnchor: FormalScrollAnchor
  visibilityState: FormalVisibilityState

  constructor() {
    this.mounted = true
    this.focused = false
    this.composing = false
    this.hasContent = false
    this.scrollAnchor = "bottom"
    this.visibilityState = "visible"
  }

  mount(): void {
    this.mounted = true
  }

  /** Detaching a DOM subtree clears focus and cancels open IME composition. */
  unmount(): void {
    this.mounted = false
    this.focused = false
    this.composing = false
  }

  focus(): void {
    if (!this.mounted) return
    this.focused = true
  }

  blur(): void {
    this.focused = false
    this.composing = false
  }

  typeText(): void {
    if (!this.mounted) return
    this.hasContent = true
  }

  clearText(): void {
    this.hasContent = false
    this.composing = false
  }

  compositionStart(): void {
    if (!this.mounted || !this.focused) return
    this.composing = true
  }

  compositionEnd(keepsContent: boolean): void {
    if (!this.composing) return
    this.composing = false
    if (keepsContent) this.hasContent = true
  }

  setScrollAnchor(anchor: FormalScrollAnchor): void {
    this.scrollAnchor = anchor
  }

  setVisibility(state: FormalVisibilityState): void {
    this.visibilityState = state
  }
}
