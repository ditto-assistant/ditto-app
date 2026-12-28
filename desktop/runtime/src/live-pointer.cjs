"use strict"

const { errorResult } = require("./video-service.cjs")
const { actInWindow, contains, visibleWindows } = require("./window-input.cjs")

// The viewer knows only its JPEG dimensions. Derive the display point and its
// window locally, never accepting a remote PID/window.
async function dispatchLivePointer(source, session, name, args) {
  const unavailable = () => errorResult("live_target_unavailable", "Could not identify the visible Mac window. Try again inside a window.")
  const display = source?.display?.()
  if (!display) return unavailable()
  const { width, height } = args.liveFrame ?? {}
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 2560)) return unavailable()
  const drag = name === "computer_drag"
  const scroll = name === "computer_scroll"
  if (!drag && !scroll && !["computer_click", "computer_right_click", "computer_double_click"].includes(name)) return unavailable()
  const point = (x, y) => Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x < width && y < height
    ? { x: x * display.width / width, y: y * display.height / height } : null
  const start = drag ? point(args.from_x, args.from_y) : point(args.x, args.y)
  const end = drag ? point(args.to_x, args.to_y) : start
  if (!start || !end) return unavailable()
  const listed = await session.call("computer_list_windows", { on_screen_only: true })
  if (source.display() !== display || listed.isError || !Array.isArray(listed.structuredContent?.windows)) return unavailable()
  const windows = visibleWindows(listed)
  const hit = p => windows.find(win => contains(win.bounds, p))
  const target = hit(start)
  if (!target || hit(end) !== target) return unavailable()
  if (scroll && (!["up", "down", "left", "right"].includes(args.direction) || !Number.isInteger(args.amount))) return unavailable()
  // Normal ComputerService dispatch verifies this window against fresh OS
  // metadata and enforces STOP and denied-app policy before posting input.
  let failed = null
  const call = async (tool, input) => {
    const result = await session.call(tool, input)
    if (result?.isError) {
      failed = result
      throw new Error("refused")
    }
    return result
  }
  const action = local => {
    const from = local(start)
    if (drag) {
      const to = local(end)
      return ["computer_drag", { from_x: from.x, from_y: from.y, to_x: to.x, to_y: to.y }]
    }
    // Foreground scrolling fronts the window; it does not move the pointer.
    if (scroll) return ["computer_scroll", { ...from, direction: args.direction, amount: Math.max(1, Math.min(10, args.amount)), delivery_mode: "foreground" }]
    return ["computer_click", { ...from, button: name === "computer_right_click" ? "right" : "left", count: name === "computer_double_click" ? 2 : 1 }]
  }
  try {
    return await actInWindow({ call, windows, target, point: start, action, menus: name === "computer_click" })
  } catch (error) {
    if (failed) return failed
    if (/menu/.test(error?.message ?? "")) return errorResult("live_target_unavailable", error.message)
    throw error
  }
}

module.exports = { dispatchLivePointer }
