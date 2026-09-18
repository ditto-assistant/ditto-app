import { onCleanup, onMount } from "solid-js"
import {
  mainSurface,
  requestFiles,
  returnFromFiles,
} from "@/hooks/useHomeScreen"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"
import { track } from "@/lib/analytics"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { hasActiveModalRoot } from "@/lib/modal-accessibility"
import { isNativePlatform } from "@/lib/platform"

type EdgeGestureAction =
  | "back-files"
  | "close-menu"
  | "open-files"
  | "open-menu"

interface EdgeGestureState {
  action: EdgeGestureAction
  startX: number
  startY: number
  triggered: boolean
}

const EDGE_ZONE_PX = 28
const MIN_HORIZONTAL_DISTANCE_PX = 56
const MAX_VERTICAL_DRIFT_PX = 48
const HORIZONTAL_INTENT_RATIO = 1.4
const THREAD_DRAWER_PANEL_SELECTOR = "[data-thread-drawer-panel='true']"

const EDGE_GESTURE_IGNORE_SELECTOR = [
  "a[href]",
  "button",
  "input",
  "select",
  "textarea",
  "[contenteditable='true']",
  "[role='button']",
  "[role='slider']",
  "[data-edge-swipe-ignore]",
].join(",")

function getGestureTouch(event: TouchEvent): Touch | null {
  return event.touches.length === 1 ? event.touches[0] : null
}

function isInteractiveTarget(target: EventTarget | null) {
  return (
    target instanceof Element &&
    target.closest(EDGE_GESTURE_IGNORE_SELECTOR) !== null
  )
}

function hasBlockingOverlay(options: { allowThreadDrawer?: boolean } = {}) {
  const hasBlockingDialog = Array.from(
    document.querySelectorAll<HTMLElement>(
      "[data-slot='dialog-overlay'], [role='dialog'][aria-modal='true']"
    )
  ).some(
    (element) =>
      !(
        options.allowThreadDrawer &&
        element.matches(THREAD_DRAWER_PANEL_SELECTOR)
      )
  )
  if (hasBlockingDialog) return true
  if (!hasActiveModalRoot()) return false
  if (!options.allowThreadDrawer) return true

  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-modal-root='true']")
  ).some((element) => !element.matches(THREAD_DRAWER_PANEL_SELECTOR))
}

function gestureMovesInExpectedDirection(
  action: EdgeGestureAction,
  dx: number
) {
  switch (action) {
    case "back-files":
    case "open-menu":
      return dx > 0
    case "close-menu":
    case "open-files":
      return dx < 0
  }
}

export default function NativeEdgeGestures() {
  const { mobileDrawerOpen, setMobileDrawerOpen } = useSettingsSidebar()
  let gesture: EdgeGestureState | null = null

  const canOpenMenu = () => mainSurface() !== "files" && !mobileDrawerOpen()
  const canOpenFiles = () =>
    mainSurface() !== "files" &&
    mainSurface() !== "settings" &&
    mainSurface() !== "ai" &&
    mainSurface() !== "connections" &&
    !mobileDrawerOpen()

  const resetGesture = () => {
    gesture = null
  }

  const closeMenu = () => {
    if (!mobileDrawerOpen()) return
    track("settings", { action: "close", entry: "edge_swipe" })
    triggerHaptic(HapticPattern.Light)
    setMobileDrawerOpen(false)
  }

  const returnFromFilesByGesture = () => {
    if (mainSurface() !== "files") return
    track("artifacts", { action: "close", entry: "mobile_edge_swipe_back" })
    triggerHaptic(HapticPattern.Light)
    returnFromFiles()
  }

  const openMenu = () => {
    if (!canOpenMenu()) return
    track("settings", { action: "view", entry: "edge_swipe" })
    triggerHaptic(HapticPattern.Light)
    setMobileDrawerOpen(true)
  }

  const openFiles = () => {
    if (!canOpenFiles()) return
    track("artifacts", { action: "view", entry: "edge_swipe" })
    triggerHaptic(HapticPattern.Light)
    requestFiles()
  }

  const runGestureAction = (action: EdgeGestureAction) => {
    switch (action) {
      case "back-files":
        returnFromFilesByGesture()
        return
      case "close-menu":
        closeMenu()
        return
      case "open-files":
        openFiles()
        return
      case "open-menu":
        openMenu()
        return
    }
  }

  const handleTouchStart = (event: TouchEvent) => {
    const touch = getGestureTouch(event)
    if (!touch) {
      resetGesture()
      return
    }

    const viewportWidth = window.visualViewport?.width ?? window.innerWidth
    const startsAtLeftEdge = touch.clientX <= EDGE_ZONE_PX
    const startsAtRightEdge = touch.clientX >= viewportWidth - EDGE_ZONE_PX

    if (mobileDrawerOpen()) {
      if (
        !hasBlockingOverlay({ allowThreadDrawer: true }) &&
        startsAtRightEdge
      ) {
        gesture = {
          action: "close-menu",
          startX: touch.clientX,
          startY: touch.clientY,
          triggered: false,
        }
        return
      }
      resetGesture()
      return
    }

    if (hasBlockingOverlay() || isInteractiveTarget(event.target)) {
      resetGesture()
      return
    }

    if (startsAtLeftEdge && mainSurface() === "files") {
      gesture = {
        action: "back-files",
        startX: touch.clientX,
        startY: touch.clientY,
        triggered: false,
      }
      return
    }

    if (startsAtLeftEdge && canOpenMenu()) {
      gesture = {
        action: "open-menu",
        startX: touch.clientX,
        startY: touch.clientY,
        triggered: false,
      }
      return
    }

    if (startsAtRightEdge && canOpenFiles()) {
      gesture = {
        action: "open-files",
        startX: touch.clientX,
        startY: touch.clientY,
        triggered: false,
      }
      return
    }

    resetGesture()
  }

  const handleTouchMove = (event: TouchEvent) => {
    if (!gesture) return

    const touch = getGestureTouch(event)
    if (!touch) {
      resetGesture()
      return
    }

    const dx = touch.clientX - gesture.startX
    const dy = touch.clientY - gesture.startY
    const horizontalDistance = Math.abs(dx)
    const verticalDistance = Math.abs(dy)

    if (
      verticalDistance > MAX_VERTICAL_DRIFT_PX &&
      verticalDistance > horizontalDistance
    ) {
      resetGesture()
      return
    }

    const hasHorizontalIntent =
      horizontalDistance >= MIN_HORIZONTAL_DISTANCE_PX &&
      horizontalDistance > verticalDistance * HORIZONTAL_INTENT_RATIO
    const opensFromCorrectDirection = gestureMovesInExpectedDirection(
      gesture.action,
      dx
    )

    if (
      !gesture.triggered &&
      hasHorizontalIntent &&
      opensFromCorrectDirection
    ) {
      gesture.triggered = true
      runGestureAction(gesture.action)
      resetGesture()
    }
  }

  onMount(() => {
    if (!isNativePlatform()) return

    document.addEventListener("touchstart", handleTouchStart, {
      passive: true,
    })
    document.addEventListener("touchmove", handleTouchMove, {
      passive: true,
    })
    document.addEventListener("touchend", resetGesture, { passive: true })
    document.addEventListener("touchcancel", resetGesture, { passive: true })

    onCleanup(() => {
      document.removeEventListener("touchstart", handleTouchStart)
      document.removeEventListener("touchmove", handleTouchMove)
      document.removeEventListener("touchend", resetGesture)
      document.removeEventListener("touchcancel", resetGesture)
    })
  })

  return null
}
