import { beforeEach, expect, test } from "vitest"
import {
  clearSimulatorOverrides,
  setSimulatorOverride,
  matchSimulatorOverride,
  listSimulatorOverrides,
  clearSimulatorOverride,
} from "./simulatorOverrides"
beforeEach(() => clearSimulatorOverrides())
test("shared fault engine preserves legacy precedence, method replacement and expiry", () => {
  setSimulatorOverride("/items", {
    status: 503,
    times: 2,
    method: "GET",
    delayMs: 25,
  })
  expect(matchSimulatorOverride("/items", "POST")).toBeNull()
  expect(matchSimulatorOverride("/items/1", "GET")).toEqual({
    status: 503,
    times: 2,
    method: "GET",
    delayMs: 25,
  })
  expect(listSimulatorOverrides()[0].remaining).toBe(1)
  setSimulatorOverride("/items", {
    status: 201,
    method: "POST",
    body: { ok: true },
  })
  expect(listSimulatorOverrides()).toHaveLength(1)
  expect(matchSimulatorOverride("/items", "GET")).toBeNull()
  expect(matchSimulatorOverride("/items", "POST")?.status).toBe(201)
  setSimulatorOverride(/items/g, { status: 429, times: 2 })
  expect(matchSimulatorOverride("/items", "GET")?.status).toBe(429)
  expect(matchSimulatorOverride("/items", "GET")?.status).toBe(429)
  expect(matchSimulatorOverride("/items", "GET")).toBeNull()
  clearSimulatorOverride("/items")
  expect(listSimulatorOverrides()).toEqual([])
})
