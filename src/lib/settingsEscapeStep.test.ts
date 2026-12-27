import { describe, expect, it, vi } from "vitest"
import {
  registerSettingsEscapeStep,
  runSettingsEscapeStep,
} from "./settingsEscapeStep"

describe("settings escape step", () => {
  it("runs only the innermost step, until each is removed", () => {
    expect(runSettingsEscapeStep()).toBe(false)

    const outer = vi.fn()
    const inner = vi.fn()
    const removeOuter = registerSettingsEscapeStep(outer)
    const removeInner = registerSettingsEscapeStep(inner)

    expect(runSettingsEscapeStep()).toBe(true)
    expect(inner).toHaveBeenCalledTimes(1)
    expect(outer).not.toHaveBeenCalled()

    removeInner()
    removeInner()
    expect(runSettingsEscapeStep()).toBe(true)
    expect(outer).toHaveBeenCalledTimes(1)

    removeOuter()
    expect(runSettingsEscapeStep()).toBe(false)
  })
})
