import { createEffect, createSignal, Show } from "solid-js"

import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"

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
  /** Consecutive automatic pages before requiring an explicit action. */
  maxAutoPages?: number
  /** How early to start the next page, in px of scroll distance. */
  rootMargin?: string
  class?: string
  /**
   * Use compact spacing for sidebar lanes. The observed target and manual
   * control stay in normal flow: clipping either with sr-only makes intersection
   * detection unreliable and strands pointer users after automatic paging.
   */
  quiet?: boolean
}) {
  const t = useT()
  const [autoPages, setAutoPages] = createSignal(0)
  const [scrolled, setScrolled] = createSignal(false)
  const [sentinel, setSentinel] = createSignal<HTMLDivElement>()

  const maxAutoPages = () => props.maxAutoPages ?? 5
  const autoExhausted = () => autoPages() >= maxAutoPages()
  const failed = () => !!props.isError?.()

  const request = (automatic: boolean) => {
    if (!props.hasMore() || props.isFetching() || failed()) return
    // An explicit action is the user asking to keep going, so it also re-arms
    // the automatic budget.
    if (automatic) setAutoPages((n) => n + 1)
    else setAutoPages(0)
    props.fetchNext()
  }

  // Wait for a real scroll before arming anything. `once` is not enough on its
  // own because the effect re-runs, so the flag is what actually latches.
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
        if (target === scrollerFor(element)) setScrolled(true)
      }
      document.addEventListener("scroll", onScroll, {
        capture: true,
        passive: true,
      })
      return () =>
        document.removeEventListener("scroll", onScroll, { capture: true })
    }
  )

  createEffect(
    () => {
      const element = sentinel()
      // Re-arm whenever any input changes: once a fetch settles the observer has
      // to be recreated, or a sentinel still on screen would never fire again.
      const armed =
        !!element &&
        scrolled() &&
        props.hasMore() &&
        !props.isFetching() &&
        !failed() &&
        !autoExhausted()
      return armed
        ? { element, rootMargin: props.rootMargin ?? "600px 0px" }
        : undefined
    },
    (target) => {
      if (!target || typeof IntersectionObserver === "undefined") return

      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) request(true)
        },
        { rootMargin: target.rootMargin }
      )
      observer.observe(target.element)
      return () => observer.disconnect()
    }
  )

  return (
    <Show when={props.hasMore() || props.isFetching() || failed()}>
      <div
        ref={setSentinel}
        class={cn(
          "flex flex-col items-center gap-1",
          props.quiet ? "px-1 py-0" : "px-3 py-2",
          props.class
        )}
        data-infinite-sentinel={props.label}
        data-auto-armed={scrolled() && !autoExhausted() ? "true" : undefined}
        data-auto-exhausted={autoExhausted() ? "true" : undefined}
      >
        {/* Announces progress without stealing focus. Assertive would
            interrupt the user mid-scroll for a routine page load. */}
        <p class="sr-only" role="status" aria-live="polite">
          <Show when={props.isFetching()}>
            {t(msg("Loading {{what}}"), { what: props.label })}
          </Show>
        </p>
        <Show
          when={!failed()}
          fallback={
            <Button
              variant="ghost"
              size="sm"
              class="h-11 w-full justify-center text-xs"
              aria-label={t(msg("Retry loading {{what}}"), {
                what: props.label,
              })}
              onClick={() => props.fetchNext()}
            >
              <T>Retry</T>
            </Button>
          }
        >
          <Button
            variant="ghost"
            size="sm"
            // 44px min target: this is the one control at the end of a long
            // list on a phone, so it stays thumb-sized even though it is
            // visually quiet.
            class="h-11 w-full justify-center text-xs text-muted-foreground"
            disabled={props.isFetching()}
            aria-label={
              props.isFetching()
                ? t(msg("Loading {{what}}"), { what: props.label })
                : t(msg("Load older {{what}}"), { what: props.label })
            }
            onClick={() => request(false)}
          >
            <Show when={props.isFetching()} fallback={<T>Load older</T>}>
              <T>Loading…</T>
            </Show>
          </Button>
        </Show>
      </div>
    </Show>
  )
}
