import { Loader2 } from "lucide-solid"
import { createEffect, createSignal, Show } from "solid-js"

import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { isComposingKey } from "@/lib/isComposingKey"
import { cn } from "@/lib/utils"

// Focus can remain on the button after a page loads or a retry fails.
function preventHeldEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat && !isComposingKey(event))
    event.preventDefault()
}

function findScrollContainer(element: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = element.parentElement
  while (node) {
    if (/(auto|scroll|overlay)/.test(getComputedStyle(node).overflowY)) {
      return node
    }
    node = node.parentElement
  }
  return null
}

/**
 * The container this sentinel's list actually scrolls in.
 *
 * Resolved at EVENT time, never at mount. Solid builds a subtree before it
 * inserts it, so when the effect runs the sentinel is regularly still
 * off-document: no scroll ancestors, no computed styles, and nothing
 * overflowing yet because the list has not been filled. Resolving then always
 * fell through to `document` — which never scrolls in this app, since the shell
 * is fixed and every surface scrolls an inner container — so auto-paging stayed
 * armed by nothing for the life of the sentinel. The phone's chats surface
 * stopped at its first page, and the desktop rail, whose control was
 * formerly invisible (`quiet`), had no way to load older chats at all.
 */
function scrollerFor(element: HTMLElement): HTMLElement | Document {
  let node: HTMLElement | null = element.parentElement
  while (node) {
    if (
      /(auto|scroll|overlay)/.test(getComputedStyle(node).overflowY) &&
      node.scrollHeight > node.clientHeight
    ) {
      return node
    }
    node = node.parentElement
  }
  return document
}

function scrollOffsetOf(root: HTMLElement | Document): number {
  if (root instanceof HTMLElement) return root.scrollTop
  return document.scrollingElement?.scrollTop ?? window.scrollY ?? 0
}

/**
 * The bottom of a paged list: loads the next page as the user scrolls to it,
 * and stays operable without scrolling.
 *
 * This replaces the stacked "Load more X" footer buttons. The rules it exists
 * to keep, all of which a bare `IntersectionObserver` gets wrong:
 *
 * - **Nothing auto-loads until the user actually scrolls.** A sentinel that
 *   starts within `rootMargin` of the viewport — a short list, or a drawer
 *   that just opened — would otherwise fetch pages nobody asked for the
 *   moment it mounts, which is precisely the bounded-startup property the
 *   sidebar work exists to protect. Observed for real: the V2 hierarchy
 *   scenario loaded all 11 of an agent's threads on the "first page".
 * - **One page in flight per lane.** The observer is ignored while a fetch is
 *   running, so flinging to the bottom cannot queue a cascade of requests.
 * - **Auto-loading is bounded.** After `maxAutoPages` consecutive automatic
 *   pages the sentinel stops arming itself and waits for an explicit action,
 *   so "load as you scroll" cannot become "download the whole history".
 * - **It never becomes keyboard-inaccessible.** A real focusable button is
 *   always rendered and visible because an observer that only fires
 *   on scroll strands keyboard and screen-reader users at the end of the list.
 *   It is also the fallback where `IntersectionObserver` is unavailable, and
 *   the way to page a list that is too short to scroll at all.
 * - **Errors do not auto-retry.** A failed page shows an explicit retry, so a
 *   broken lane cannot spin against the server while the user sits at the
 *   bottom of the list.
 */
export function InfiniteListSentinel(props: {
  /** More pages exist. */
  hasMore: () => boolean
  /** A page is in flight for THIS lane. */
  isFetching: () => boolean
  /** The lane failed its last fetch and has nothing further to show. */
  isError?: () => boolean
  fetchNext: () => void
  /**
   * Already-translated name of what is being loaded ("older chats", "pinned
   * chats", "search results"), for the accessible name and the live region.
   */
  label: string
  /** Optional translated button text (defaults to "Load older"). */
  loadLabel?: string
  /** Optional translated accessible label for the manual load button. */
  loadAriaLabel?: string
  /** Optional translated live-region / button text while loading. */
  loadingLabel?: string
  /** Optional translated accessible label for the retry button. */
  retryAriaLabel?: string
  /** Consecutive automatic pages before requiring an explicit action. */
  maxAutoPages?: number
  /**
   * Optional cap on consecutive automatic pages without further user scrolling
   * (at least 16px). Prevents client-filtered or sparse pages from cascading
   * requests while keeping continuous scrolling uninterrupted.
   */
  maxAutoPagesPerScroll?: number
  /** How early to start the next page, in px of scroll distance. */
  rootMargin?: string
  /**
   * Resets the automatic page budget and scroll latch whenever the list's
   * query/filter identity changes.
   */
  resetKey?: () => string
  /**
   * Hide the manual button visually while automatic scroll-paging is active
   * and the container can scroll. The button stays keyboard-focusable
   * (`focus-within:not-sr-only`) and becomes visible automatically if the
   * container does not overflow, automatic paging exhausts its budget, or
   * IntersectionObserver is unavailable.
   */
  hideButtonWhileAuto?: boolean
  class?: string
  /**
   * Use compact spacing for sidebar lanes. The observed target and manual
   * control stay in normal flow: clipping either with sr-only makes intersection
   * detection unreliable and strands pointer users after automatic paging.
   */
  quiet?: boolean
}) {
  const t = useT()
  const hasIntersectionObserver = typeof IntersectionObserver !== "undefined"
  const [autoPages, setAutoPages] = createSignal(0)
  const [pagesSinceScroll, setPagesSinceScroll] = createSignal(0)
  const [scrollRoot, setScrollRoot] = createSignal<HTMLElement | Document>()
  const [sentinel, setSentinel] = createSignal<HTMLDivElement>()
  const [canScroll, setCanScroll] = createSignal(true)
  const [buttonFocused, setButtonFocused] = createSignal(false)
  let lastAutoScrollTop = 0

  const scrolled = () => scrollRoot() !== undefined
  const maxAutoPages = () => props.maxAutoPages ?? 5
  const autoExhausted = () => autoPages() >= maxAutoPages()
  const scrollGatePaused = () =>
    props.maxAutoPagesPerScroll !== undefined &&
    pagesSinceScroll() >= props.maxAutoPagesPerScroll
  const failed = () => !!props.isError?.()
  const showManualButton = () =>
    !props.hideButtonWhileAuto ||
    autoExhausted() ||
    scrollGatePaused() ||
    !hasIntersectionObserver ||
    !canScroll()
  const showAutoSpinner = () =>
    !!props.hideButtonWhileAuto &&
    props.isFetching() &&
    !showManualButton() &&
    !buttonFocused()

  const request = (automatic: boolean) => {
    if (!props.hasMore() || props.isFetching() || failed()) return
    // An explicit action is the user asking to keep going, so it also re-arms
    // the automatic budget.
    if (automatic) {
      setAutoPages((n) => n + 1)
      if (props.maxAutoPagesPerScroll !== undefined) {
        const root = scrollRoot()
        if (root) lastAutoScrollTop = scrollOffsetOf(root)
        setPagesSinceScroll((n) => n + 1)
      }
    } else {
      setAutoPages(0)
      setPagesSinceScroll(0)
    }
    props.fetchNext()
  }

  let lastResetKey: string | undefined
  createEffect(
    () => props.resetKey?.(),
    (nextKey) => {
      if (lastResetKey === undefined) {
        lastResetKey = nextKey
        return
      }
      if (nextKey === lastResetKey) return
      lastResetKey = nextKey
      setAutoPages(0)
      setPagesSinceScroll(0)
      setScrollRoot(undefined)
      setCanScroll(true)
      setButtonFocused(false)
    }
  )

  createEffect(
    () => failed() || (!props.hasMore() && !props.isFetching()),
    (buttonHidden) => {
      if (buttonHidden) setButtonFocused(false)
    }
  )

  // When hiding the manual button during auto-paging, watch whether the list's
  // scroll container actually overflows. On a short filtered result or a tall
  // viewport where the user cannot scroll, reveal the fallback button so they
  // are never stranded.
  createEffect(
    () =>
      props.hideButtonWhileAuto && props.hasMore()
        ? {
            element: sentinel(),
            fetching: props.isFetching(),
            resetKey: props.resetKey?.(),
          }
        : undefined,
    (state) => {
      const element = state?.element
      if (!element) return
      const measure = () => {
        const container =
          findScrollContainer(element) ??
          (document.scrollingElement as HTMLElement | null)
        if (!container || container.clientHeight === 0) return
        setCanScroll(container.scrollHeight > container.clientHeight)
      }
      const frame =
        typeof requestAnimationFrame === "function"
          ? requestAnimationFrame(measure)
          : undefined
      let resizeObserver: ResizeObserver | undefined
      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(measure)
        const container = findScrollContainer(element)
        if (container) resizeObserver.observe(container)
        if (element.parentElement && element.parentElement !== container) {
          resizeObserver.observe(element.parentElement)
        }
      }
      return () => {
        if (frame !== undefined && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(frame)
        }
        resizeObserver?.disconnect()
      }
    }
  )

  // Wait for a real scroll before arming anything. `once` is not enough on its
  // own because the effect re-runs, so the scrollRoot signal is what latches.
  //
  // Scroll events do not bubble, but they do run the capture phase through the
  // document, so one listener sees every container and nothing has to be
  // resolved while the sentinel may still be off-document (see `scrollerFor`).
  // Only THIS list's own scroller counts: a scroll of some outer container the
  // sentinel merely sits inside is not the user reading this list, and arming
  // on it would page a rail nobody has touched, potentially adding rows under
  // an open menu when the sentinel is already near the viewport.
  createEffect(
    () => (!scrolled() ? sentinel() : undefined),
    (element) => {
      if (!element) return
      const onScroll = (event: Event) => {
        const target = event.target
        // `contains` first: it is cheap, and it keeps the layout-flushing style
        // read out of every scroll of an unrelated surface — a streaming chat
        // transcript fires these continuously.
        if (target !== document) {
          if (!(target instanceof Node) || !target.contains(element)) return
        }
        const scroller = scrollerFor(element)
        if (target === scroller) setScrollRoot(scroller)
      }
      document.addEventListener("scroll", onScroll, {
        capture: true,
        passive: true,
      })
      return () =>
        document.removeEventListener("scroll", onScroll, { capture: true })
    }
  )

  // Reset the per-scroll counter once the user scrolls at least 16px again so
  // continuous scrolling stays seamless while sparse/filtered pages cannot
  // cascade dozens of fetches without further scrolling.
  createEffect(
    () =>
      props.maxAutoPagesPerScroll !== undefined && pagesSinceScroll() > 0
        ? scrollRoot()
        : undefined,
    (root) => {
      if (!root) return
      const onScroll = () => {
        if (Math.abs(scrollOffsetOf(root) - lastAutoScrollTop) >= 16) {
          setPagesSinceScroll(0)
        }
      }
      root.addEventListener("scroll", onScroll, { passive: true })
      return () => root.removeEventListener("scroll", onScroll)
    }
  )

  createEffect(
    () => {
      const element = sentinel()
      const currentRoot = scrollRoot()
      // Re-arm whenever any input changes: once a fetch settles the observer has
      // to be recreated, or a sentinel still on screen would never fire again.
      const armed =
        !!element &&
        currentRoot !== undefined &&
        props.hasMore() &&
        !props.isFetching() &&
        !failed() &&
        !autoExhausted() &&
        !scrollGatePaused()
      if (!armed) return undefined
      // Pass the actual scroll container as IntersectionObserver's `root`.
      // With `root: null` (viewport), an inner `overflow: auto` ancestor clips
      // the sentinel at 0px before `rootMargin` is applied, defeating prefetch
      // ahead of the bottom.
      const root =
        currentRoot instanceof HTMLElement &&
        currentRoot.isConnected &&
        currentRoot.contains(element)
          ? currentRoot
          : null
      return {
        element,
        root,
        rootMargin: props.rootMargin ?? "600px 0px",
      }
    },
    (target) => {
      if (!target || typeof IntersectionObserver === "undefined") return

      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) request(true)
        },
        { root: target.root, rootMargin: target.rootMargin }
      )
      observer.observe(target.element)
      return () => observer.disconnect()
    }
  )

  const loadingAnnouncement = () =>
    props.loadingLabel ?? t(msg("Loading {{what}}"), { what: props.label })
  const loadAriaLabel = () =>
    props.loadAriaLabel ?? t(msg("Load older {{what}}"), { what: props.label })
  const retryAriaLabel = () =>
    props.retryAriaLabel ??
    t(msg("Retry loading {{what}}"), { what: props.label })

  return (
    <Show when={props.hasMore() || props.isFetching() || failed()}>
      <div
        ref={setSentinel}
        class={cn(
          "relative flex flex-col items-center gap-1",
          props.quiet
            ? "px-1 py-0"
            : props.hideButtonWhileAuto &&
                !props.isFetching() &&
                !failed() &&
                !showManualButton() &&
                !buttonFocused()
              ? "min-h-4 w-full"
              : "px-3 py-2",
          props.class
        )}
        data-infinite-sentinel={props.label}
        data-auto-armed={
          scrolled() && !autoExhausted() && !scrollGatePaused()
            ? "true"
            : undefined
        }
        data-auto-exhausted={autoExhausted() ? "true" : undefined}
      >
        {/* Announces progress without stealing focus. Assertive would
            interrupt the user mid-scroll for a routine page load. */}
        <p class="sr-only" role="status" aria-live="polite">
          <Show when={props.isFetching()}>{loadingAnnouncement()}</Show>
        </p>
        <Show
          when={!failed()}
          fallback={
            <Button
              variant="ghost"
              size="sm"
              class="h-11 w-full justify-center text-xs"
              aria-label={retryAriaLabel()}
              onKeyDown={preventHeldEnter}
              onClick={() => {
                setAutoPages(0)
                setPagesSinceScroll(0)
                props.fetchNext()
              }}
            >
              <T>Retry</T>
            </Button>
          }
        >
          <Show when={showAutoSpinner()}>
            <div
              class="flex h-11 w-full items-center justify-center gap-2 text-xs text-muted-foreground"
              aria-hidden="true"
            >
              <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
              <T>Loading…</T>
            </div>
          </Show>
          <span
            class={
              showManualButton()
                ? "block w-full"
                : "sr-only focus-within:not-sr-only focus-within:block focus-within:w-full"
            }
          >
            <Button
              variant="ghost"
              size="sm"
              // 44px min target: this is the one control at the end of a long
              // list on a phone, so it stays thumb-sized even though it is
              // visually quiet.
              class="h-11 w-full justify-center text-xs text-muted-foreground"
              aria-disabled={props.isFetching() ? "true" : undefined}
              aria-label={
                props.isFetching() ? loadingAnnouncement() : loadAriaLabel()
              }
              onFocus={() => setButtonFocused(true)}
              onBlur={() => setButtonFocused(false)}
              onKeyDown={preventHeldEnter}
              onClick={() => request(false)}
            >
              <Show
                when={props.isFetching()}
                fallback={props.loadLabel ?? <T>Load older</T>}
              >
                <T>Loading…</T>
              </Show>
            </Button>
          </span>
        </Show>
      </div>
    </Show>
  )
}
