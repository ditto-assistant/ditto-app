import { afterEach, describe, expect, it, vi } from "vitest"
import { applySimulatorUploadFault } from "./simulatorUploadFaults"

const form = (name: string) => {
  const body = new FormData()
  body.append("file", new File(["x"], name, { type: "application/pdf" }))
  return body
}

describe("applySimulatorUploadFault", () => {
  afterEach(() => {
    delete window.__dittoSimUploadFault
    vi.useRealTimers()
  })

  it("does nothing without a configured fault", async () => {
    expect(
      await applySimulatorUploadFault(
        "/api/v2/users/u/upload",
        "POST",
        form("a.pdf")
      )
    ).toBeUndefined()
  })

  it("fails only the named uploads, with the configured status", async () => {
    window.__dittoSimUploadFault = { failNames: ["bad.pdf"], status: 403 }
    const bad = await applySimulatorUploadFault(
      "/api/v2/users/u/upload",
      "POST",
      form("bad.pdf")
    )
    expect(bad?.status).toBe(403)
    expect(
      await applySimulatorUploadFault(
        "/api/v2/users/u/upload",
        "POST",
        form("good.pdf")
      )
    ).toBeUndefined()
    const presign = await applySimulatorUploadFault(
      "/api/v2/users/u/upload/presigned",
      "POST",
      JSON.stringify({ filename: "bad.pdf" })
    )
    expect(presign?.status).toBe(403)
    const presignObject = await applySimulatorUploadFault(
      "/api/v2/users/u/upload/presigned",
      "POST",
      { filename: "bad.pdf" }
    )
    expect(presignObject?.status).toBe(403)
  })

  it("leaves other requests alone and delays uploads", async () => {
    vi.useFakeTimers()
    window.__dittoSimUploadFault = { delayMs: 5000, failNames: ["a.pdf"] }
    expect(
      await applySimulatorUploadFault("/api/v2/users/u/memories", "POST", "{}")
    ).toBeUndefined()
    let settled = false
    const pending = applySimulatorUploadFault(
      "/api/v2/users/u/upload",
      "POST",
      form("a.pdf")
    ).then((response) => {
      settled = true
      return response
    })
    await vi.advanceTimersByTimeAsync(4999)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect((await pending)?.status).toBe(503)
  })
})
