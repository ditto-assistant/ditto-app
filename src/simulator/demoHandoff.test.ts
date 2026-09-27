import { afterEach, describe, expect, it, vi } from "vitest"

const gate = vi.hoisted(() => vi.fn())
vi.mock("./SimulatorGateDialog", () => ({ showSimulatorGate: gate }))

import { DEMO_HANDOFF_EVENT, showDemoHandoff } from "./demoHandoff"

describe("showDemoHandoff", () => {
  const events = vi.fn()

  afterEach(() => {
    window.removeEventListener(DEMO_HANDOFF_EVENT, events)
    events.mockClear()
    gate.mockClear()
    document.body.innerHTML = ""
  })

  it("asks the landing host for its handoff dialog", () => {
    // landing-astro public/simulator.html mounts this dialog before the app.
    document.body.innerHTML = `<div role="dialog" hidden><h2 id="demo-handoff-title">Start your own Thread in Ditto.</h2></div>`
    window.addEventListener(DEMO_HANDOFF_EVENT, events)
    showDemoHandoff()
    expect(events).toHaveBeenCalledTimes(1)
    expect(gate).not.toHaveBeenCalled()
  })

  it("falls back to the simulator gate without a landing host", () => {
    window.addEventListener(DEMO_HANDOFF_EVENT, events)
    showDemoHandoff()
    expect(events).toHaveBeenCalledTimes(1)
    expect(gate).toHaveBeenCalledTimes(1)
  })
})
