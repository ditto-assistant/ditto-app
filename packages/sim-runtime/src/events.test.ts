import { describe, expect, it, vi } from "vitest"
import { createEventBus } from "./events"

describe("createEventBus", () => {
  it("dispatches named and wildcard listeners once per emit", () => {
    const bus = createEventBus()
    const named = vi.fn()
    const any = vi.fn()
    bus.on("notice", named)
    bus.on("*", any)
    bus.emit("notice", 1)
    expect(named).toHaveBeenCalledExactlyOnceWith("notice", 1)
    expect(any).toHaveBeenCalledExactlyOnceWith("notice", 1)
  })

  it('reaches wildcard listeners once when the event is named "*"', () => {
    const bus = createEventBus()
    const any = vi.fn()
    bus.on("*", any)
    bus.emit("*", "x")
    expect(any).toHaveBeenCalledExactlyOnceWith("*", "x")
  })
})
