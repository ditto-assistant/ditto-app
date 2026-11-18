import { afterEach, beforeEach, expect, it, vi } from "vitest"
import {
  accountExportInProgress,
  AccountExportListSchema,
  AccountExportSchema,
} from "@/api/accountExports"
import { fullExportView, maskEmail } from "@/lib/accountExportView"
import { accountExportRefusalMessage } from "@/lib/accountExportErrors"
import { getErrorCode } from "@/types/errors"
import { fetchDittoAPI } from "../mockFetchDittoAPI"
import { resetSimulatorAccountExports } from "./accountExports"

const networkGuard = vi.fn().mockRejectedValue(new Error("Network escaped"))
const t = (key: string) => key

beforeEach(() => {
  resetSimulatorAccountExports()
  networkGuard.mockClear()
  vi.stubGlobal("fetch", networkGuard)
})
afterEach(() => {
  expect(networkGuard).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

it("walks an export from requested to sent, one at a time", async () => {
  const empty = await fetchDittoAPI(
    "/api/v5/account/exports",
    AccountExportListSchema
  )
  expect(empty.ok?.exports).toEqual([])
  expect(fullExportView(empty.ok?.exports[0])).toBe("none")

  const started = await fetchDittoAPI(
    "/api/v5/account/exports",
    AccountExportSchema,
    { method: "POST" }
  )
  expect(started.ok?.status).toBe("requested")

  const again = await fetchDittoAPI(
    "/api/v5/account/exports",
    AccountExportSchema,
    { method: "POST" }
  )
  expect(getErrorCode(again.err)).toBe("account_export_in_progress")
  expect(accountExportRefusalMessage(again.err, t)).toContain(
    "already being prepared"
  )

  let latest
  for (let i = 0; i < 4; i++) {
    const list = await fetchDittoAPI(
      "/api/v5/account/exports",
      AccountExportListSchema
    )
    latest = list.ok?.exports[0]
    if (!accountExportInProgress(latest)) break
    expect(fullExportView(latest)).toBe("preparing")
  }
  expect(fullExportView(latest)).toBe("sent")
  expect(latest?.expiresAt).toBeTruthy()

  const tooSoon = await fetchDittoAPI(
    "/api/v5/account/exports",
    AccountExportSchema,
    { method: "POST" }
  )
  expect(getErrorCode(tooSoon.err)).toBe("account_export_rate_limited")
})

it("maps every state the backend can report", () => {
  const base = {
    id: "x",
    requestedAt: "2026-11-13T00:00:00Z",
    recipientEmail: "a•••@b.c",
  }
  expect(fullExportView({ ...base, status: "building" })).toBe("preparing")
  expect(fullExportView({ ...base, status: "ready" })).toBe("sending")
  expect(
    fullExportView({
      ...base,
      status: "ready",
      emailedAt: "2026-11-13T00:01:00Z",
    })
  ).toBe("sent")
  expect(fullExportView({ ...base, status: "expired" })).toBe("expired")
  expect(fullExportView({ ...base, status: "failed" })).toBe("failed")
  // A status from a newer backend reads as still preparing, not a crash.
  expect(
    AccountExportSchema.parse({ ...base, status: "queued_elsewhere" }).status
  ).toBe("building")
  expect(
    accountExportRefusalMessage({ code: "account_export_account_deleting" }, t)
  ).toContain("being deleted")
  expect(accountExportRefusalMessage({ code: "something_else" }, t)).toBe(
    undefined
  )
  expect(maskEmail("person@example.com")).toBe("p•••@example.com")
  expect(maskEmail("")).toBe("")
})

it("moves an export along when its own page polls it", async () => {
  const started = await fetchDittoAPI(
    "/api/v5/account/exports",
    AccountExportSchema,
    { method: "POST" }
  )
  const id = started.ok?.id ?? ""
  expect(id).not.toBe("")
  let status
  for (let i = 0; i < 4; i++) {
    const one = await fetchDittoAPI(
      `/api/v5/account/exports/${id}`,
      AccountExportSchema
    )
    status = one.ok?.status
    if (status === "ready") break
  }
  expect(status).toBe("ready")
})
