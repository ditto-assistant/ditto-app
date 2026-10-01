import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { AutoTopUpSchema } from "@/api/autoTopUp"
import { getErrorStatus } from "@/types/errors"
import { fetchWithDittoHeaders } from "../mockFetch"
import { fetchDittoAPI, simulatorUser } from "../mockFetchDittoAPI"
import {
  companyCredits,
  resetWorkspaceSimulatorState,
  workspace,
} from "./workspaceState"

const networkGuard = vi.fn().mockRejectedValue(new Error("Network escaped"))

beforeEach(() => {
  resetWorkspaceSimulatorState()
  networkGuard.mockClear()
  vi.stubGlobal("fetch", networkGuard)
})
afterEach(() => {
  expect(networkGuard).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

describe.each([
  "/api/v5/users/demo-user/billing/autotopup",
  "/api/v5/companies/demo-company/billing/autotopup",
])("simulator default-off auto-top-up %s", (path) => {
  it("returns the backend unavailable configuration through both request layers", async () => {
    const result = await fetchDittoAPI(path, AutoTopUpSchema)
    expect(result.err).toBeUndefined()
    expect(result.ok).toEqual({
      enabled: false,
      amountCents: 2500,
      thresholdCents: 500,
      monthlyBudgetCents: 0,
      monthlySpentCents: 0,
      monthlyReservedCents: 0,
      pending: false,
      status: "unavailable",
      paymentMethodReady: false,
    })
    const response = await fetchWithDittoHeaders(path)
    expect(response.status).toBe(200)
    expect(AutoTopUpSchema.parse(await response.json())).toEqual(result.ok)
  })

  it.each([
    {
      method: "PATCH" as const,
      suffix: "",
      body: {
        enabled: true,
        amountCents: 2500,
        thresholdCents: 500,
        monthlyBudgetCents: 5000,
      },
    },
    {
      method: "POST" as const,
      suffix: "/setup",
      body: { returnUrl: "https://app.heyditto.ai/settings/usage" },
    },
  ])(
    "rejects $method instead of faking payment setup or granting credits",
    async ({ method, suffix, body }) => {
      const personalBalance = simulatorUser.balance
      const creditsBefore = structuredClone(
        companyCredits(workspace.companies[0]!.id)
      )
      const result = await fetchDittoAPI(`${path}${suffix}`, z.unknown(), {
        method,
        body,
      })
      expect(result.ok).toBeUndefined()
      expect(getErrorStatus(result.err)).toBe(503)
      const response = await fetchWithDittoHeaders(`${path}${suffix}`, {
        method,
        body: JSON.stringify(body),
      })
      expect(response.status).toBe(503)
      expect(await response.json()).not.toHaveProperty("url")
      expect(simulatorUser.balance).toBe(personalBalance)
      expect(companyCredits(workspace.companies[0]!.id)).toEqual(creditsBefore)
      const after = await fetchDittoAPI(path, AutoTopUpSchema)
      expect(after.ok?.enabled).toBe(false)
      expect(after.ok?.paymentMethodReady).toBe(false)
      expect(after.ok?.status).toBe("unavailable")
    }
  )
})
