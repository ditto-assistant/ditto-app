import { afterEach, expect, it } from "vitest"
import { z } from "zod"
import { fetchDittoAPI } from "./mockFetchDittoAPI"
import { SIMULATOR_USER_ID } from "./simulatorConfig"
import {
  clearSimulatorOverrides,
  listSimulatorOverrides,
  setSimulatorOverride,
} from "./simulatorOverrides"

afterEach(() => clearSimulatorOverrides())

it("does not dispatch an account-scoped mutation for a different simulator principal", async () => {
  const path = "/api/v5/agents/main/draft"
  setSimulatorOverride(path, { method: "PATCH", status: 204, times: 1 })
  const stale = await fetchDittoAPI(path, z.void(), {
    method: "PATCH",
    body: { prompt: "old account text" },
    expectedUserID: "other-account",
  })
  expect(stale.err?.name).toBe("AbortError")
  expect(listSimulatorOverrides()[0].remaining).toBe(1)

  const current = await fetchDittoAPI(path, z.void(), {
    method: "PATCH",
    body: { prompt: "current account text" },
    expectedUserID: SIMULATOR_USER_ID,
  })
  expect(current.err).toBeUndefined()
  expect(listSimulatorOverrides()).toHaveLength(0)
})
