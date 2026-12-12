// Serialized by Playwright. Keep this function self-contained.
export async function probeWithoutConsent() {
  const bridge = window.dittoDesktop.computerLive
  const events = []
  const stop = bridge.onEvent((event) => events.push(event))
  // The lazy DesktopComputerController reports signed-out availability once
  // during startup. If it reset the flag mid-probe, repeat the whole sequence
  // once. Never discard a successful operation or an unexpected denial.
  let on, denied
  for (let attempt = 0; attempt < 2; attempt++) {
    on = await bridge.setAvailable(true)
    // Flag on, no consent: the host refuses before any computer session or
    // helper exists.
    denied = {
      sessionStart: await bridge.computerSessionStart(),
      capture: await bridge.captureScreen({ maxWidth: 64 }),
      frontmost: await bridge.frontmost(),
      tool: await bridge.runComputerTool("computer_click", { x: 1, y: 1 }),
    }
    const replies = Object.values(denied)
    if (
      attempt ||
      !on.ok ||
      on.value.computer.enabled !== false ||
      on.value.computer.running !== false ||
      !replies.every(
        (reply) =>
          reply.ok === false &&
          ["computer-disabled", "unavailable"].includes(reply.code)
      ) ||
      !replies.some((reply) => reply.code === "unavailable")
    )
      break
    const current = await bridge.status()
    if (!current.ok || current.value.available !== false) break
    console.warn("Availability reset during startup, repeating consent probe")
  }
  const revoked = await bridge.revoke()
  const off = await bridge.setAvailable(false)
  const after = await bridge.liveToggle()
  // Host exists now, but the flag is off again.
  const afterOff = {
    sessionStart: await bridge.computerSessionStart(),
    capture: await bridge.captureScreen({ maxWidth: 64 }),
    frontmost: await bridge.frontmost(),
    tool: await bridge.runComputerTool("computer_click", { x: 1, y: 1 }),
  }
  stop()
  return { on, denied, revoked, off, after, afterOff, events }
}
