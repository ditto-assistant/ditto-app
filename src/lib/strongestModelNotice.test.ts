import { beforeEach, describe, expect, it, vi } from "vitest"
import { toast } from "sonner-solid"
import type { TranslateFn } from "@/i18n"
import {
  announceStrongestModel,
  strongestModelNoticeMuted,
  strongestModelRouting,
} from "./strongestModelNotice"

const t = ((message: { id?: string } | string) =>
  typeof message === "string"
    ? message
    : String(message.id ?? "")) as unknown as TranslateFn

const strongest = {
  mode: "auto",
  level: "thorough",
  tier: "strongest",
  reason: "hard",
  decisionMs: 180,
  model: "anthropic/claude-opus-5.5",
}

beforeEach(() => {
  vi.mocked(toast.info).mockClear()
  localStorage.clear()
})

describe("strongestModelRouting", () => {
  it("reads the notice sent before a reply on the strongest model", () => {
    expect(strongestModelRouting(strongest)).toEqual(strongest)
  })

  it("ignores every other rung, and anything that is not a routing notice", () => {
    for (const tier of ["fast", "capable", "strong", ""]) {
      expect(strongestModelRouting({ ...strongest, tier })).toBeNull()
    }
    expect(strongestModelRouting({ ...strongest, mode: "manual" })).toBeNull()
    expect(strongestModelRouting(null)).toBeNull()
    expect(strongestModelRouting("strongest")).toBeNull()
  })
})

describe("announceStrongestModel", () => {
  it("tells the user once per turn, as the wait begins", () => {
    expect(announceStrongestModel(strongest, "turn-1", t)).toBe(true)

    expect(toast.info).toHaveBeenCalledTimes(1)
    const [, options] = vi.mocked(toast.info).mock.calls[0]!
    // The same id from both stream paths collapses to one toast.
    expect(options).toMatchObject({ id: "strongest-model:turn-1" })
  })

  it("says nothing for a turn on any other model", () => {
    expect(
      announceStrongestModel({ ...strongest, tier: "strong" }, "turn-2", t)
    ).toBe(false)
    expect(toast.info).not.toHaveBeenCalled()
  })

  it("stops telling the user once they press Don't show again", () => {
    announceStrongestModel(strongest, "turn-3", t)
    const [, options] = vi.mocked(toast.info).mock.calls[0]!
    const action = (options as unknown as { action: { onClick: () => void } })
      .action
    action.onClick()

    expect(strongestModelNoticeMuted()).toBe(true)
    expect(announceStrongestModel(strongest, "turn-4", t)).toBe(false)
    expect(toast.info).toHaveBeenCalledTimes(1)
  })
})
