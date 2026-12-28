import { expect, it, vi } from "vitest"
import { clearSearchHistory } from "@/api/searchHistory"
import { SIMULATOR_USER_ID } from "./simulatorConfig"

vi.mock("@/lib/fetchDittoAPI", () => import("./mockFetchDittoAPI"))

it("answers Settings › Search history in the simulator", async () => {
  expect(await clearSearchHistory(SIMULATOR_USER_ID)).toEqual({
    ok: { deleted: 0 },
  })
})
