import { describe, expect, it } from "vitest"
import { provisionConcurrently } from "../../scripts/preview-account-provisioner"

describe("provisionConcurrently", () => {
  it("lets healthy personas finish while one times out", async () => {
    const completed: string[] = []
    const results = await provisionConcurrently(
      ["hero", "hung", "friend"],
      async (name) => {
        if (name === "hung") {
          await new Promise<void>(() => {})
        }
        completed.push(name)
        return name + "-ready"
      },
      { concurrency: 3, attempts: 1, timeoutMs: 10 }
    )
    expect(completed.sort()).toEqual(["friend", "hero"])
    expect(results[0].value).toBe("hero-ready")
    expect(results[1].error?.message).toContain("timed out")
    expect(results[2].value).toBe("friend-ready")
  })

  it("retries only the failed persona", async () => {
    const calls = new Map<string, number>()
    const results = await provisionConcurrently(
      ["hero", "free"],
      async (name) => {
        calls.set(name, (calls.get(name) ?? 0) + 1)
        if (name === "free" && calls.get(name) === 1) throw new Error("503")
        return "ready"
      },
      { attempts: 2, timeoutMs: 100 }
    )
    expect(calls.get("hero")).toBe(1)
    expect(calls.get("free")).toBe(2)
    expect(results.every((result) => result.value === "ready")).toBe(true)
  })
})
