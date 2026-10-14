import { describe, expect, it, vi } from "vitest"
import { hasErrorStatus } from "@/types/errors"

vi.mock("firebase/auth", () => ({ getAuth: () => ({ currentUser: null }) }))

const { openDeployedApp } = await import("./deployedApps")

describe("deployed apps API", () => {
  it("reports a signed-out caller as a 401", async () => {
    const error = await openDeployedApp("ditto-app-0123456789ab").catch(
      (e: unknown) => e
    )
    expect(hasErrorStatus(error, 401)).toBe(true)
  })
})
