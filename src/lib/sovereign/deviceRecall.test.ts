import { expect, it, vi } from "vitest"
import { searchDevice } from "./deviceRecall"

it("searches facts by text and memories by meaning, without repeats", async () => {
  const find = vi.fn(async () => ["Trip to Austin", "Blue"])
  const fact = (value: string) => ({ topic: "likes", entity: "self", value })
  const session = {
    sync: async () => ({ facts: [fact("Blue"), fact("Tea")] }),
    recall: { find },
  }
  expect(await searchDevice(session, ["blue"])).toEqual([
    "Blue",
    "Trip to Austin",
  ])
  expect(find).toHaveBeenCalledWith(["blue"])
})
