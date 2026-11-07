import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PassportExportEstimateSchema } from "@/api/passport"
import { fetchDittoAPI } from "./mockFetchDittoAPI"

describe("simulator passport export estimate", () => {
  const network = vi.fn()

  beforeEach(() => {
    network.mockReset()
    network.mockRejectedValue(new Error("Unexpected real backend fallthrough"))
    vi.stubGlobal("fetch", network)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each(["", "?kg=main", "?kg=app_sim_writing"])(
    "loads a schema-valid estimate locally for scope %s",
    async (scope) => {
      const result = await fetchDittoAPI(
        `/api/v5/passport/export/estimate${scope}`,
        PassportExportEstimateSchema
      )

      expect(network).not.toHaveBeenCalled()
      expect(result.err).toBeUndefined()
      expect(result.ok).toEqual({
        memories: 33,
        subjects: 8,
        subject_links: 48,
        approx_bytes: 65536,
      })
    }
  )
})

import { toUserFacingError } from "@/lib/errors"
import { DittoBackendError } from "@/types/errors"
import { createRouter } from "./routes/router"
import { passportRoutes } from "./routes/connectionsPassport"

it("handles encrypted restore locally without pretending to decrypt a real passport", () => {
  const route = createRouter(passportRoutes)
  const form = new FormData()
  form.append("file", new File(["encrypted"], "passport.zip"))
  form.append("credential", "private-password")
  const result = route("/api/v5/passport/unlock", "POST", form)
  expect(result?.handled).toBe(true)
  expect(result?.status).toBe(501)
  const error = new DittoBackendError(
    result?.body as { status: number; code: string; message: string }
  )
  expect(toUserFacingError(error).message).toBe(
    "Encrypted passport restore requires a preview or the real app. The simulator cannot unlock real archives."
  )
  expect(JSON.stringify(result)).not.toContain("private-password")
})
