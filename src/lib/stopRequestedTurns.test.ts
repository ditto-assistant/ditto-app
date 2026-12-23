import { afterEach, describe, expect, it } from "vitest"
import {
  clearTurnStopRequested,
  markTurnStopRequested,
  resetStopRequestedTurnsForTest,
  wasTurnStopRequested,
} from "./stopRequestedTurns"

describe("stopRequestedTurns", () => {
  afterEach(() => resetStopRequestedTurnsForTest())

  it("remembers a turn this device asked to stop", () => {
    markTurnStopRequested("turn-1", 1_000)
    expect(wasTurnStopRequested("turn-1", 2_000)).toBe(true)
    expect(wasTurnStopRequested("turn-2", 2_000)).toBe(false)
    expect(wasTurnStopRequested(undefined, 2_000)).toBe(false)
  })

  it("forgets a stop that never reached the backend", () => {
    markTurnStopRequested("turn-1", 1_000)
    clearTurnStopRequested("turn-1")
    expect(wasTurnStopRequested("turn-1", 2_000)).toBe(false)
  })

  it("expires marks so a later genuine failure is not relabeled", () => {
    markTurnStopRequested("turn-1", 0)
    expect(wasTurnStopRequested("turn-1", 2 * 60 * 1000 + 1)).toBe(false)
  })

  it("bounds how many turns it tracks", () => {
    for (let i = 0; i < 100; i++) markTurnStopRequested(`turn-${i}`, 1_000)
    expect(wasTurnStopRequested("turn-0", 1_000)).toBe(false)
    expect(wasTurnStopRequested("turn-99", 1_000)).toBe(true)
  })
})
