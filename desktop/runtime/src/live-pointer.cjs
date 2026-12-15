"use strict"

const { errorResult } = require("./video-service.cjs")

// The viewer knows only its JPEG dimensions. Derive both display points and
// window-local screenshot pixels locally, never accepting a remote PID/window.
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
  const result = await session.call("computer_list_windows", { on_screen_only: true })
  const windows = result.structuredContent?.windows
  if (source.display() !== display || result.isError || !Array.isArray(windows)) return unavailable()
  const visible = windows.filter(win => win && win.is_on_screen !== false && win.on_current_space !== false).map(win => {
    const raw = win.bounds ?? win.frame ?? win.rect
    const bounds = raw && {
      x: Number(raw.x ?? raw.left), y: Number(raw.y ?? raw.top),
      width: Number(raw.width ?? raw.w), height: Number(raw.height ?? raw.h),
    }
    return { bounds, z: Number.isFinite(win.z_index) ? win.z_index : 0, pid: Number(win.pid), window_id: Number(win.window_id ?? win.windowId ?? win.id) }
  }).sort((a,b) => b.z - a.z)
  const hit = p => visible.find(win => {
    const b = win.bounds
    return b && Object.values(b).every(Number.isFinite) &&
      p.x >= b.x && p.y >= b.y && p.x < b.x + b.width && p.y < b.y + b.height
  })
  const win = hit(start)
  if (!win || hit(end) !== win || !Number.isInteger(win.pid) || win.pid <= 0 ||
      !Number.isInteger(win.window_id) || win.window_id <= 0) return unavailable()
  // Normal ComputerService dispatch verifies this window against fresh OS
  // metadata and enforces STOP and denied-app policy before posting input.
  const target = { pid: win.pid, window_id: win.window_id, delivery_mode: "foreground" }
  const local = p => ({
    x: Math.floor((p.x - win.bounds.x) * display.scale),
    y: Math.floor((p.y - win.bounds.y) * display.scale),
  })
  const from = local(start)
  if (drag) {
    const to = local(end)
    return session.call(name, { ...target, from_x: from.x, from_y: from.y, to_x: to.x, to_y: to.y })
  }
  if (scroll) {
    if (!["up", "down", "left", "right"].includes(args.direction) || !Number.isInteger(args.amount)) return unavailable()
    return session.call(name, { ...target, ...from, direction: args.direction, amount: Math.max(1, Math.min(10, args.amount)) })
  }
  return session.call("computer_click", {
    ...target, ...from, button: name === "computer_right_click" ? "right" : "left",
    count: name === "computer_double_click" ? 2 : 1,
  })
}

module.exports = { dispatchLivePointer }
