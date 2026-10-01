import { Capacitor } from "@capacitor/core"
import { syncAndroidNavigationSurface } from "./systemBars"

/** Follow the surface adjoining Android's reserved gesture-navigation area. */
export function observeAndroidNavigationSurface(): () => void {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android")
    return () => {}

  // Resolve CSS colors (including color-mix and translucent surfaces) through
  // the browser, without screenshots, pixel polling, or capturing page content.
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 1
  const context = canvas.getContext("2d", { willReadFrequently: true })
  if (!context) return () => {}
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastColor: string | undefined
  let disposed = false
  const update = () => {
    timer = undefined
    const layers = document.elementsFromPoint(
      window.innerWidth / 2,
      window.innerHeight - 1
    )
    if (!layers.length) return
    context.fillStyle = "#ffffff"
    context.fillRect(0, 0, 1, 1)
    for (const layer of layers.reverse()) {
      context.fillStyle = getComputedStyle(layer).backgroundColor
      context.fillRect(0, 0, 1, 1)
    }
    const pixel = context.getImageData(0, 0, 1, 1).data
    const color = `#${Array.from(pixel.slice(0, 3), (channel) =>
      channel.toString(16).padStart(2, "0")
    ).join("")}`
    if (color === lastColor) return
    lastColor = color
    void syncAndroidNavigationSurface(color).catch((error) => {
      if (!disposed && lastColor === color) lastColor = undefined
      console.warn(
        "[appearance] failed to sync Android navigation surface",
        error
      )
    })
  }
  // Bound style reads during streaming and scrolling. Only changed colors
  // cross the bridge; observing attributes also catches retained/hidden docks.
  const schedule = () => {
    if (timer === undefined) timer = setTimeout(update, 100)
  }
  const observer = new MutationObserver(schedule)
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: [
      "class",
      "style",
      "hidden",
      "data-theme",
      "data-ditto-theme",
      "data-ditto-mode",
    ],
  })
  window.addEventListener("resize", schedule)
  document.addEventListener("scroll", schedule, true)
  document.addEventListener("transitionend", schedule, true)
  schedule()
  return () => {
    disposed = true
    observer.disconnect()
    if (timer !== undefined) clearTimeout(timer)
    window.removeEventListener("resize", schedule)
    document.removeEventListener("scroll", schedule, true)
    document.removeEventListener("transitionend", schedule, true)
  }
}
