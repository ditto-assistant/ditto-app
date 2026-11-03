import { onSettled } from "solid-js"
import {
  interfaceSpatialMotionAllowed,
  useInterfaceMotionPolicy,
} from "@/lib/interfaceMotion"

const PANEL_SELECTOR =
  ".header-memory-drawer, .header-notifications-drawer, .header-context-drawer, .header-history-deck, .quick-search.is-header .quick-search-results"

/** The moving edge and the content reveal share one interruptible transition.
 * Only the backing moves; text keeps its size and is clipped inside that edge. */
export default function StudioHeaderCard() {
  let surface: HTMLDivElement | undefined
  useInterfaceMotionPolicy()
  onSettled(() => {
    const header = surface?.closest<HTMLElement>(".shell-header")
    if (!header || !surface) return
    const backing = surface
    const panels = new Set<HTMLElement>()
    const animations = new Map<HTMLElement, Animation[]>()
    let active: HTMLElement | null = null
    let targetHeight = 0
    let historyClearance = 0
    const originalMarginBottom = header.style.marginBottom

    const cancel = (element: HTMLElement) => {
      for (const animation of animations.get(element) ?? []) {
        animation.onfinish = null
        animation.cancel()
      }
      animations.delete(element)
    }
    const animate = (
      element: HTMLElement,
      frames: Keyframe[],
      options: KeyframeAnimationOptions
    ) => {
      const animation = element.animate(frames, options)
      animations.set(element, [...(animations.get(element) ?? []), animation])
      return animation
    }
    const settle = () => {
      cancel(header)
      header.style.marginBottom = `${historyClearance}px`
      cancel(backing)
      backing.style.height = `${targetHeight}px`
      backing.style.transform = "none"
      backing.style.clipPath = "none"
      backing.style.opacity = active ? "1" : "0"
      header.dataset.studioCardVisible = active ? "true" : "false"
      for (const panel of panels) {
        cancel(panel)
        panel.style.opacity = panel === active ? "1" : "0"
        panel.style.removeProperty("visibility")
        panel.style.clipPath = "none"
      }
    }
    const resize =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(() => sync())
    const discover = () => {
      for (const panel of header.querySelectorAll<HTMLElement>(
        PANEL_SELECTOR
      )) {
        if (panels.has(panel)) continue
        panels.add(panel)
        panel.dataset.headerMotionPanel = "true"
        panel.style.opacity = "0"
        resize?.observe(panel)
      }
      for (const panel of panels) {
        if (header.contains(panel)) continue
        resize?.unobserve(panel)
        cancel(panel)
        panels.delete(panel)
      }
    }
    const selectedPanel = () => {
      if (header.classList.contains("is-search-open")) {
        return header.querySelector<HTMLElement>(
          ".quick-search.is-header .quick-search-results.has-content"
        )
      }
      return (
        header.querySelector<HTMLElement>(
          ".header-memory-drawer[data-active='true'], .header-notifications-drawer[data-active='true'], .header-context-drawer[data-active='true']"
        ) ??
        (header.dataset.historyLayout === "history"
          ? header.querySelector<HTMLElement>(".header-history-deck")
          : null)
      )
    }
    const sync = () => {
      discover()
      const next = selectedPanel()
      const height = next?.getBoundingClientRect().height ?? 0
      if (next === active && Math.abs(height - targetHeight) < 0.5) return

      // Read the current painted edge BEFORE cancelling. Reversing or switching
      // drawers starts here, rather than restarting at either endpoint.
      const origin =
        header.getBoundingClientRect().top +
        header.clientTop +
        backing.offsetTop
      const currentHeight = Math.max(
        0,
        backing.getBoundingClientRect().bottom - origin
      )
      const currentClearance =
        parseFloat(getComputedStyle(header).marginBottom) || 0
      const previouslyActive = active
      const opacity = new Map(
        Array.from(panels, (panel) => [panel, getComputedStyle(panel).opacity])
      )
      cancel(header)
      cancel(backing)
      for (const panel of panels) cancel(panel)
      active = next
      targetHeight = height
      // Expanded header panels are part of the page's reading viewport. Reserve
      // their measured extent so they move the surface below instead of covering
      // its first row or controls. The history deck is the exception: it comes
      // and goes as the reader reaches the top of the chat, and resizing the
      // bottom-anchored feed then would move the text being read. It overlays
      // the feed, which keeps a matching spacer at its top (ChatFeed.css).
      historyClearance =
        next && !next.classList.contains("header-history-deck") ? height : 0
      if (
        !interfaceSpatialMotionAllowed() ||
        typeof backing.animate !== "function"
      ) {
        settle()
        return
      }

      const tokens = getComputedStyle(header)
      const enterDuration =
        parseFloat(tokens.getPropertyValue("--app-motion-surface")) || 240
      const exitDuration =
        parseFloat(tokens.getPropertyValue("--app-motion-state")) || 190
      const duration = active ? enterDuration : exitDuration
      const easing =
        tokens.getPropertyValue("--app-ease-out-expo").trim() ||
        "cubic-bezier(0.16, 1, 0.3, 1)"
      header.style.marginBottom = `${historyClearance}px`
      if (Math.abs(currentClearance - historyClearance) >= 0.5) {
        animate(
          header,
          [
            { marginBottom: `${currentClearance}px` },
            { marginBottom: `${historyClearance}px` },
          ],
          { duration, easing }
        )
      }
      const physicalHeight = Math.max(height, currentHeight, 1)
      // Keep the desktop join attached below the moving edge, including on
      // interrupted exits. Mobile has no protruding corner.
      const edge = (extent: number): Keyframe => ({
        transform: `translateY(${extent - physicalHeight}px)`,
        clipPath: `inset(${Math.max(0, physicalHeight - extent)}px 0 calc(-1 * var(--app-header-join-radius, 0px)) 0)`,
      })
      backing.style.height = `${physicalHeight}px`
      backing.style.opacity = "1"
      backing.style.transform = String(edge(height).transform)
      backing.style.clipPath = String(edge(height).clipPath)
      header.dataset.studioCardVisible = "true"

      for (const panel of panels) {
        const entering = panel === active
        const startOpacity = Number(opacity.get(panel) ?? 0)
        if (!entering && startOpacity === 0) {
          panel.style.removeProperty("visibility")
          panel.style.opacity = "0"
          continue
        }
        const panelHeight = panel.getBoundingClientRect().height
        const clip = (extent: number) =>
          `inset(0 0 ${Math.max(0, panelHeight - extent)}px 0 round 0 0 var(--app-header-card-radius) var(--app-header-card-radius))`
        panel.style.visibility = "visible"
        panel.style.opacity = entering ? "1" : "0"
        panel.style.clipPath = clip(height)
        animate(
          panel,
          [{ clipPath: clip(currentHeight) }, { clipPath: clip(height) }],
          { duration, easing }
        )
        // Match the bottom shelf: give the card a short head start, then reveal
        // its contents as a group. Existing content stays visible on resize.
        const delay =
          entering &&
          panel !== previouslyActive &&
          startOpacity < 0.01 &&
          duration > 60
            ? 60
            : 0
        animate(
          panel,
          [{ opacity: startOpacity }, { opacity: entering ? 1 : 0 }],
          {
            duration: entering
              ? Math.max(0, Math.min(130, duration - delay))
              : 90,
            delay,
            fill: "backwards",
            easing,
          }
        )
      }
      const edgeAnimation = animate(
        backing,
        [edge(currentHeight), edge(height)],
        {
          duration,
          easing,
        }
      )
      edgeAnimation.onfinish = settle
    }
    // Mutation callbacks run before paint: the backing and content begin in the
    // same frame. New Suspense children are enrolled in resize observation too.
    const observer = new MutationObserver((records) => {
      // Loading older messages changes the history button's label and spinner
      // repeatedly. Those child mutations cannot select a different panel;
      // ResizeObserver already handles any resulting deck size change.
      const onlyHistoryButtonContent = records.every((record) => {
        if (record.type !== "childList" || !(record.target instanceof Element))
          return false
        if (!record.target.closest(".header-history-chip")) return false
        return [...record.addedNodes, ...record.removedNodes].every(
          (node) =>
            !(node instanceof Element) ||
            (!node.matches(PANEL_SELECTOR) &&
              !node.querySelector(PANEL_SELECTOR))
        )
      })
      if (!onlyHistoryButtonContent) sync()
    })
    observer.observe(header, {
      attributes: true,
      attributeFilter: ["data-active", "data-history-layout", "class"],
      subtree: true,
      childList: true,
    })
    const preference = new MutationObserver(() => {
      if (!interfaceSpatialMotionAllowed()) settle()
    })
    preference.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-interface-motion", "data-interface-input"],
    })
    sync()
    return () => {
      observer.disconnect()
      resize?.disconnect()
      preference.disconnect()
      for (const element of animations.keys()) cancel(element)
      header.style.marginBottom = originalMarginBottom
      for (const panel of panels) {
        delete panel.dataset.headerMotionPanel
        for (const property of ["opacity", "visibility", "clip-path"]) {
          panel.style.removeProperty(property)
        }
      }
    }
  })
  return (
    <div
      ref={(element) => {
        surface = element
      }}
      class="studio-header-card"
      aria-hidden="true"
    />
  )
}
