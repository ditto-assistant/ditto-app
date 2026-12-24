/** Run once the browser is idle. */
export const whenIdle = (run: () => void) => {
  if ("requestIdleCallback" in window) requestIdleCallback(run)
  // Safari has no idle callback: wait a moment instead
  else setTimeout(run, 300)
}
