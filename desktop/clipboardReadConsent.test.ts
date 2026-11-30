import { describe, expect, it, vi } from "vitest"

import { createClipboardReadConsent } from "./clipboardReadConsent"

describe("createClipboardReadConsent", () => {
  it("asks the user and remembers an Allow for later reads", async () => {
    const prompt = vi.fn().mockResolvedValue(true)
    const consent = createClipboardReadConsent(prompt)

    expect(consent.isGranted()).toBe(false)
    await expect(consent.request("window-1")).resolves.toBe(true)
    expect(prompt).toHaveBeenCalledWith("window-1")
    expect(consent.isGranted()).toBe(true)

    await expect(consent.request("window-1")).resolves.toBe(true)
    expect(prompt).toHaveBeenCalledTimes(1)
  })

  it("does not remember Don't Allow, so the next Paste asks again", async () => {
    const prompt = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
    const consent = createClipboardReadConsent(prompt)

    await expect(consent.request("w")).resolves.toBe(false)
    expect(consent.isGranted()).toBe(false)
    await expect(consent.request("w")).resolves.toBe(true)
    expect(prompt).toHaveBeenCalledTimes(2)
  })

  it("shows one dialog for concurrent requests", async () => {
    let answer!: (allowed: boolean) => void
    const prompt = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve
        })
    )
    const consent = createClipboardReadConsent(prompt)

    const first = consent.request("w")
    const second = consent.request("w")
    answer(true)

    await expect(Promise.all([first, second])).resolves.toEqual([true, true])
    expect(prompt).toHaveBeenCalledTimes(1)
  })

  it("denies when the prompt fails", async () => {
    const consent = createClipboardReadConsent(
      vi.fn().mockRejectedValue(new Error("window closed"))
    )

    await expect(consent.request("w")).resolves.toBe(false)
    expect(consent.isGranted()).toBe(false)
  })
})
