import { queryClient } from "@/lib/queryClient"

/**
 * Dev-only #main-content remount reporter.
 *
 * The app has ONE app-wide `<Suspense fallback={<AppSkeleton/>}>` in
 * FullApp.tsx. If any descendant performs a cold Solid Query `.data` read
 * with that boundary as the nearest one, the entire shell — including
 * `#main-content` — is detached and remounted, losing scroll position and
 * input focus everywhere (see AGENTS.md, "Every top-level surface MUST own
 * its <Suspense> boundary"). This installs the MutationObserver that
 * AGENTS.md previously asked developers to paste manually, so regressions
 * are loud in dev and in the simulator.
 *
 * Caveat: like the stability harness's observer
 * (scripts/tests/simulator-stability-harness.ts), this does NOT special-case
 * genuine route changes. Navigating to a route without a main surface
 * (e.g. /login) legitimately removes #main-content and will also log — treat
 * the report as a regression only when the removal happens without a route
 * change.
 *
 * Boot churn is suppressed: during initial load the skeleton→content swap
 * legitimately replaces #main-content within the first moments of mount, so
 * removals are only reported when the removed instance had been attached for
 * at least STABLE_ATTACH_MS. A real regression inside that first window goes
 * unreported — acceptable, since the failure mode we guard (losing a user's
 * scroll/focus mid-session) requires the shell to have been up long enough
 * for the user to have state worth losing.
 *
 * Only ever called behind `import.meta.env.DEV || import.meta.env.MODE ===
 * "simulator"`, so production builds tree-shake both the call and this
 * module (Vite statically replaces import.meta.env.DEV/MODE, leaving a dead
 * branch Rollup removes).
 */

// Guard against duplicate observers across HMR re-evaluations of this module.
const INSTALLED_FLAG = "__dittoMainContentGuardInstalled"

/** Reports are buffered here so a harness can read them after the fact. */
const REPORT_BUFFER = "__dittoMainContentRemounts"

// Removals of a #main-content younger than this are boot/transition churn
// (measured ~135ms after page load in the simulator), not a regression.
const STABLE_ATTACH_MS = 2000

/** Pending queries with observers and no data — the suspension suspects. */
function pendingQueryKeys(): readonly unknown[][] {
  try {
    return queryClient
      .getQueryCache()
      .getAll()
      .filter(
        (query) =>
          query.state.status === "pending" &&
          query.state.data === undefined &&
          query.getObserversCount() > 0
      )
      .map((query) => [...query.queryKey])
  } catch {
    return []
  }
}

export function installDevMainContentGuard(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return
  const flagged = window as unknown as Record<string, boolean>
  if (flagged[INSTALLED_FLAG]) return

  const root = document.getElementById("root")
  if (!root) return
  flagged[INSTALLED_FLAG] = true

  let mainContentAttachedAt: number | null = document.getElementById(
    "main-content"
  )
    ? performance.now()
    : null
  let pageIsUnloading = false

  // Closing a Playwright page (or a real browser tab) tears down #root and
  // removes #main-content by definition. That is not a Suspense remount. The
  // pagehide signal lands before DOM teardown and is restored on a bfcache
  // pageshow, so runtime removals remain observable without page-close noise.
  window.addEventListener("pagehide", () => {
    pageIsUnloading = true
  })
  window.addEventListener("pageshow", () => {
    pageIsUnloading = false
  })

  const containsMainContent = (node: Node): boolean => {
    if (node.nodeType !== Node.ELEMENT_NODE) return false
    const element = node as Element
    return (
      element.id === "main-content" ||
      !!element.querySelector?.("#main-content")
    )
  }

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (containsMainContent(node)) {
          mainContentAttachedAt = performance.now()
        }
      }
      for (const node of mutation.removedNodes) {
        if (!containsMainContent(node)) continue
        if (pageIsUnloading) continue
        const attachedAt = mainContentAttachedAt
        mainContentAttachedAt = null
        // Boot/transition churn: the skeleton→content swap replaces a
        // freshly-attached #main-content; only a settled shell counts.
        if (
          attachedAt === null ||
          performance.now() - attachedAt < STABLE_ATTACH_MS
        ) {
          continue
        }
        const report = {
          pendingQueries: pendingQueryKeys(),
          href: location.href,
          timestamp: performance.now(),
        }
        // Also buffered on window: the console prints the key list as a
        // collapsed array, which cannot be read from a harness or an
        // automated browser session — the reason this regression went
        // undiagnosed while being plainly reported.
        const buffer = flagged as unknown as Record<string, unknown[]>
        if (!Array.isArray(buffer[REPORT_BUFFER])) buffer[REPORT_BUFFER] = []
        ;(buffer[REPORT_BUFFER] as unknown[]).push(report)
        console.error(
          "[REGRESSION] #main-content remounted while the shell was settled. " +
            "Two causes produce this, and the pending queries below only hint at which: " +
            "(1) a descendant suspended the app-wide <Suspense> — find the unguarded cold " +
            "query .data read (or one that re-keyed into pending), guard it at the source, or " +
            "add the missing inner boundary; (2) a gate above the shell swapped it out with a " +
            "plain <Show>/<Switch> — e.g. useV2Access() answering 'resolving' again after a " +
            "features reset. A gate must latch its last known answer rather than fall back to " +
            "its loading arm mid-session; untracking a .data read does nothing for that case. " +
            "See AGENTS.md.",
          report
        )
      }
    }
  })

  observer.observe(root, { childList: true, subtree: true })
}

/**
 * TEMPORARY DIAGNOSTIC — never merge.
 *
 * Names the code that detaches div.chat-feed-container. A MutationObserver
 * cannot do this: its callback runs in a microtask, so the mutating caller is
 * already off the stack. Patching the DOM mutators synchronously captures it.
 *
 * Why this is needed: settings-companies-reset reports chat-feed-container
 * removed three times with every reference still connected, yet the fallback of
 * the only <Suspense> that could detach it (V2Shell.tsx:740) never renders
 * in-window — so either the detach is too brief for Solid to instantiate the
 * fallback, or it is not a Suspense flip at all. This distinguishes them.
 *
 * console.error because the stability harness forwards page console messages
 * only when type() === "error" (simulator-stability-harness.ts:6167). Console
 * errors are not tracked by trackPageIssues, so this cannot fail a scenario.
 */
let sharedPageTag: string | undefined
/** Shared page/load identity for the temporary diagnostics. Never merge. */
export function diagPageTag(): string {
  sharedPageTag ??= `${window.innerWidth}x${window.innerHeight}#${Math.random()
    .toString(36)
    .slice(2, 7)}`
  return sharedPageTag
}

/**
 * TEMPORARY DIAGNOSTIC — never merge. Emits the scenario's own start time in
 * the page's clock, so an eviction can be placed INSIDE or OUTSIDE the
 * measurement window on the same page load. Without this, eviction timestamps
 * cannot be compared to anything: the scenario's before/snapshot samples are
 * taken by Playwright and carry no page-side time.
 *
 * Derived from DOM the scenario itself creates ([data-companies-probe]), so it
 * needs no harness change and cannot drift from what the scenario actually did.
 */
export function installScenarioMarkers() {
  const seen = new Set<string>()
  const mark = (what: string) => {
    if (seen.has(what)) return
    seen.add(what)
    try {
      console.error(
        `[SCENARIO-MARK ${what} page=${diagPageTag()} ` +
          `t=${Math.round(performance.now())}ms]`
      )
    } catch {
      /* diagnostic only */
    }
  }
  const scan = () => {
    if (document.querySelector("[data-companies-probe]"))
      mark("companies-probe")
    if (document.querySelector("[data-workflows-probe]"))
      mark("workflows-probe")
    const tab = document
      .querySelector(".settings-surface-scroll")
      ?.getAttribute("data-settings-tab")
    if (tab) mark(`settings-tab-${tab}`)
  }
  new MutationObserver(scan).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      "data-companies-probe",
      "data-workflows-probe",
      "data-settings-tab",
    ],
  })
  scan()
}

export function installFeedDetachTrace() {
  // PAGE DISCRIMINATOR. The harness boots ~6 pages and forwards console from
  // all of them into ONE stream, so any aggregate count is unattributable —
  // a fix could take one page to zero and leave another untouched and the
  // total would read as partial success. Viewport survives everything the DOM
  // does (unlike data-main-surface, which a detach removes), and the random
  // suffix groups lines from the same page across the run.
  const pageTag = diagPageTag()
  // STABLE NODE IDENTITY. Three evictions of "a .chat-feed-container" do not
  // establish three evictions of the SAME element, and the same-boundary
  // premise is what the churn reading rests on: the Suspense counter flips only
  // on 0->1, so three flips on ONE boundary require two returns to 0, while
  // three flips across different boundaries — or a subtree recreated by a
  // non-boundary path — require none. The existing log cannot tell these apart,
  // because replaceChild reports post-op and the evicted node is already
  // detached (every line reads parent=none idx=-1).
  // Arriving-node identity, recorded UNCONDITIONALLY on a flip. This is the
  // field that says whether a Suspense boundary was involved at all:
  //   div.v2-surface-skeleton -> the shell fallback (V2SurfaceSkeleton.tsx:47),
  //                              so a real boundary flip
  //   anything else           -> the subtree was rebuilt by a non-boundary
  //                              path, and no boundary need have flipped
  // It cannot come from `report`, which gates on the node it is handed touching
  // the feed: on a flip the arriving node is the skeleton, which does not, so
  // that gate discards precisely the case being discriminated. The existing
  // `arrivingIsFeed` boolean is not a substitute — it was false on all three
  // evictions, which distinguishes "not a feed" from nothing else.
  const identify = (n: unknown): string => {
    if (!(n instanceof Element)) return n instanceof Node ? "#text" : "none"
    const cls =
      typeof n.className === "string" && n.className.trim()
        ? "." + n.className.trim().split(/\s+/).slice(0, 2).join(".")
        : ""
    return `${n.tagName.toLowerCase()}${n.id ? "#" + n.id : ""}${cls}`
  }
  const nodeIds = new WeakMap<object, number>()
  let nextNodeId = 1
  const nodeId = (n: unknown): string => {
    if (!n || typeof n !== "object") return "?"
    const existing = nodeIds.get(n as object)
    if (existing !== undefined) return String(existing)
    nodeIds.set(n as object, nextNodeId)
    return String(nextNodeId++)
  }
  const touchesFeed = (node: Node): boolean => {
    if (!(node instanceof Element)) return false
    if (node.classList?.contains("chat-feed-container")) return true
    return !!node.querySelector?.(".chat-feed-container")
  }
  const report = (op: string, node: Node, extra = "") => {
    try {
      if (!touchesFeed(node)) return
      const stack = (new Error().stack ?? "")
        .split("\n")
        .slice(2, 12)
        .map((line) => line.trim())
        .join(" | ")
      // t= separates boot hits from in-window ones. The lesson from the
      // boundary probe: never classify by DOM state the operation itself
      // destroys (a detach removes the very panel you would query), and never
      // treat mere presence as the signal — boot produces hits on PASSING runs
      // too, exactly as the 18 cold-boot shell flips did. Timing is the only
      // discriminator that survives the operation being measured.
      const self =
        node instanceof Element &&
        node.classList?.contains("chat-feed-container")
      const el = node instanceof Element ? node : null
      const parent = el?.parentElement
      const ident = (e: Element | null | undefined) =>
        !e
          ? "none"
          : `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""}` +
            (typeof e.className === "string" && e.className.trim()
              ? "." + e.className.trim().split(/\s+/).slice(0, 2).join(".")
              : "")
      const idx = parent ? [...parent.children].indexOf(el) : -1
      console.error(
        `[FEED-DETACH ${op} page=${pageTag} t=${Math.round(performance.now())}ms self=${self}` +
          ` parent=${ident(parent)} idx=${idx} connected=${el?.isConnected}` +
          `${extra}] ${stack}`
      )
    } catch {
      /* diagnostic only */
    }
  }
  const originalRemoveChild = Node.prototype.removeChild
  Node.prototype.removeChild = function <T extends Node>(child: T): T {
    report("removeChild", child)
    return originalRemoveChild.call(this, child) as T
  }
  const originalReplaceChild = Node.prototype.replaceChild
  Node.prototype.replaceChild = function <T extends Node>(
    node: Node,
    child: T
  ): T {
    // THE decisive datum. Solid's insertExpression does
    // `parent.replaceChild(value, parent.firstChild)` for a single-Node value,
    // which fires even when `value` IS already that first child. Such a
    // self-replacement detaches and re-inserts the same node synchronously,
    // which is why the harness sees removals with every reference still
    // connected, why no Suspense fallback ever renders, and why scroll and
    // focus are lost anyway. same=true proves that is what happens here.
    // Run the op FIRST, then report: `evictedConnectedAfter` is only meaningful
    // post-swap, and the wrapper is still on the stack so the frames above
    // (insertExpression, the render effect) are unchanged.
    const preParent = child instanceof Element ? child.parentElement : null
    const preIdx = preParent
      ? [...preParent.children].indexOf(child as unknown as Element)
      : -1
    const preParentId = nodeId(preParent)
    const result = originalReplaceChild.call(this, node, child) as T
    report(
      "replaceChild",
      child,
      ` arriving=${identify(node)} evicted=${identify(child)}` +
        ` evictedNode=${nodeId(child)} arrivingNode=${nodeId(node)}` +
        ` preParent=${
          preParent
            ? preParent.tagName.toLowerCase() +
              (preParent.id ? "#" + preParent.id : "")
            : "none"
        }#${preParentId} preIdx=${preIdx}` +
        ` same=${node === child}` +
        ` arrivingIsFeed=${
          node instanceof Element &&
          node.classList?.contains("chat-feed-container")
        }` +
        ` evictedConnectedAfter=${child.isConnected}` +
        ` arrivingConnectedAfter=${node.isConnected}`
    )
    // UN-FLIP side. `report` gates on the node it is handed touching the feed
    // and inspects only that node, so the call above — handed the EVICTED
    // child — logs feed->fallback and is structurally blind to
    // fallback->feed: the evicted node is then the fallback, which does not
    // touch the feed, so nothing is logged. Handing it the ARRIVING node
    // catches exactly the complement, and the op name carries a suffix so the
    // containment oracle's `FEED-DETACH replaceChild page=` pattern does not
    // match it and the eviction count is unchanged.
    //
    // The interval between a flip and its un-flip discriminates the two live
    // readings of the mechanism, which no count can:
    //   ~1ms apart      -> `completeLoad` churn. It calls `c.decrement()` over
    //                      every registered boundary and clears the set, and
    //                      this query's store is rewritten ~1000x/s, so the
    //                      fallback exists for about a millisecond while the
    //                      `replaceChild` damage is already permanent. Then
    //                      stopping the churn is itself a candidate remedy.
    //   tens of ms apart -> an ordinary suspend held until data arrives, and
    //                      seeding the query is sufficient.
    report(
      "replaceChild-in",
      node,
      ` arrivingNode=${nodeId(node)} evictedNode=${nodeId(child)}` +
        ` preParent#${preParentId} preIdx=${preIdx}` +
        ` evictedIsFeed=${
          child instanceof Element &&
          child.classList?.contains("chat-feed-container")
        }` +
        ` arrivingConnectedAfter=${node.isConnected}`
    )
    return result
  }
  const originalRemove = Element.prototype.remove
  Element.prototype.remove = function () {
    report("remove", this)
    return originalRemove.call(this)
  }
  // A Suspense flip re-inserts the SAME nodes, so the insert side proves a move
  // rather than a recreation — and its stack names the inserting code too.
  const originalAppendChild = Node.prototype.appendChild
  Node.prototype.appendChild = function <T extends Node>(child: T): T {
    const result = originalAppendChild.call(this, child) as T
    report("appendChild", child, ` arrivingConnectedAfter=${child.isConnected}`)
    return result
  }
  const originalInsertBefore = Node.prototype.insertBefore
  Node.prototype.insertBefore = function <T extends Node>(
    node: T,
    ref: Node | null
  ): T {
    report("insertBefore", node)
    return originalInsertBefore.call(this, node, ref) as T
  }
}
