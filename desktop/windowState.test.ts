import { describe, expect, it } from "vitest"
import {
  DEFAULT_WINDOW_STATE,
  normalizePersistedWindowState,
  readPersistedWindowState,
  shouldPersistWindowState,
} from "./windowState"

describe("desktop window state", () => {
  it("normalizes valid persisted bounds", () => {
    expect(
      normalizePersistedWindowState({
        height: 720,
        width: 1024,
        x: 100,
        y: 80,
      })
    ).toEqual({
      height: 720,
      width: 1024,
      x: 100,
      y: 80,
    })
  })

  it("drops invalid optional position fields without dropping valid size", () => {
    expect(
      normalizePersistedWindowState({
        height: 720,
        width: 1024,
        x: "left",
        y: Number.NaN,
      })
    ).toEqual({
      height: 720,
      width: 1024,
      x: undefined,
      y: undefined,
    })
  })

  it("rejects corrupt, incomplete, and too-small persisted bounds", () => {
    expect(normalizePersistedWindowState(null)).toBeNull()
    expect(normalizePersistedWindowState({ height: 720 })).toBeNull()
    expect(
      normalizePersistedWindowState({
        height: DEFAULT_WINDOW_STATE.height,
        width: 899,
      })
    ).toBeNull()
    expect(
      normalizePersistedWindowState({
        height: 639,
        width: DEFAULT_WINDOW_STATE.width,
      })
    ).toBeNull()
    expect(
      normalizePersistedWindowState({
        height: Number.POSITIVE_INFINITY,
        width: DEFAULT_WINDOW_STATE.width,
      })
    ).toBeNull()
  })

  it("parses persisted window state JSON safely", () => {
    expect(
      readPersistedWindowState(
        JSON.stringify({
          height: 800,
          width: 1200,
        })
      )
    ).toEqual({
      height: 800,
      width: 1200,
      x: undefined,
      y: undefined,
    })
    expect(readPersistedWindowState("{not-json")).toBeNull()
  })

  it("skips writes for destroyed, minimized, and fullscreen windows", () => {
    expect(
      shouldPersistWindowState({
        isDestroyed: false,
        isFullScreen: false,
        isMinimized: false,
      })
    ).toBe(true)
    expect(
      shouldPersistWindowState({
        isDestroyed: true,
        isFullScreen: false,
        isMinimized: false,
      })
    ).toBe(false)
    expect(
      shouldPersistWindowState({
        isDestroyed: false,
        isFullScreen: true,
        isMinimized: false,
      })
    ).toBe(false)
    expect(
      shouldPersistWindowState({
        isDestroyed: false,
        isFullScreen: false,
        isMinimized: true,
      })
    ).toBe(false)
  })
})
