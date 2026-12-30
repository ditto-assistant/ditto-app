/**
 * Test switch for comparing Pixels that rest still with ones that move.
 *
 * `?pixelIdle=off` is what production does, `on` is the idle moves, and `busy`
 * plays them back to back. The choice is kept, so it outlasts signing in.
 */
type IdleMode = "off" | "on" | "busy"
const KEY = "pixel-idle-test"
const isMode = (value: string | null): value is IdleMode =>
  value === "off" || value === "on" || value === "busy"

function readMode(): IdleMode {
  try {
    const asked = new URLSearchParams(location.search).get("pixelIdle")
    if (isMode(asked)) localStorage.setItem(KEY, asked)
    const kept = localStorage.getItem(KEY)
    return isMode(kept) ? kept : "on"
  } catch {
    return "on"
  }
}

export const idleMode = readMode()
