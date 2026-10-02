import { afterEach, expect, it, vi } from "vitest"
import { simulatorCodeRouterFeatures } from "./simulatorCodeRouter"

afterEach(() => {
  vi.restoreAllMocks()
  history.replaceState(null, "", "/")
  sessionStorage.clear()
})

it("honors explicit Router and follow-up flags when storage is blocked", () => {
  history.replaceState(null, "", "/?simCodeRouter=1&simCodeFollowups=1")
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("blocked")
  })
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked")
  })
  expect(simulatorCodeRouterFeatures()).toEqual({
    code_router_tasks: true,
    code_task_repo_urls: true,
    code_task_followups: true,
  })
})

it("honors an explicit disabled flag even if the stored flag cannot be removed", () => {
  sessionStorage.setItem("ditto-sim-code-router", "1")
  history.replaceState(null, "", "/?simCodeRouter=0")
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
    throw new Error("blocked")
  })
  expect(simulatorCodeRouterFeatures()).toEqual({})
})
