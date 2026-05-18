import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  hasAcceptedCurrentTOS,
  hasLocallyAcceptedTOS,
  rememberAcceptedTOS,
} from "./useTermsOfService"

const currentTOS = {
  id: 1,
  content: "Terms",
  version: "2.0",
  published_at: "2026-01-01T00:00:00.000Z",
}

describe("TOS acceptance helpers", () => {
  const storage = new Map<string, string>()

  beforeEach(() => {
    storage.clear()
    vi.stubGlobal("localStorage", {
      getItem: vi.fn((key: string) => storage.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => {
        storage.set(key, value)
      }),
      clear: vi.fn(() => storage.clear()),
    })
  })

  it("accepts a status with the current TOS version", () => {
    expect(
      hasAcceptedCurrentTOS(
        {
          has_accepted: true,
          tos_version: "2.0",
          accepted_at: "2026-01-02T00:00:00.000Z",
        },
        currentTOS,
        "user-1"
      )
    ).toBe(true)
  })

  it("rejects a status accepted for an older TOS version", () => {
    expect(
      hasAcceptedCurrentTOS(
        {
          has_accepted: true,
          tos_version: "1.0",
          accepted_at: "2026-01-02T00:00:00.000Z",
        },
        currentTOS,
        "user-1"
      )
    ).toBe(false)
  })

  it("uses the local accepted-version record when the backend omits tos_version", () => {
    rememberAcceptedTOS("user-1", "2.0")

    expect(hasLocallyAcceptedTOS("user-1", "2.0")).toBe(true)
    expect(
      hasAcceptedCurrentTOS(
        {
          has_accepted: true,
          accepted_at: "2026-01-02T00:00:00.000Z",
        },
        currentTOS,
        "user-1"
      )
    ).toBe(true)
  })

  it("does not use a local record for another user or version", () => {
    rememberAcceptedTOS("user-1", "2.0")

    expect(
      hasAcceptedCurrentTOS(
        {
          has_accepted: true,
          accepted_at: "2026-01-02T00:00:00.000Z",
        },
        currentTOS,
        "user-2"
      )
    ).toBe(false)
  })
})
