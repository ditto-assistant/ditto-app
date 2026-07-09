import { createRoot, createSignal } from "solid-js"
import { describe, expect, it, vi } from "vitest"

type CompanyGraphsQueryOptions = {
  queryKey: () => readonly unknown[]
  url: () => string
  enabled: () => boolean
}

const mocks = vi.hoisted(() => {
  const state = {
    options: undefined as CompanyGraphsQueryOptions | undefined,
    useDittoQuery: vi.fn((options: CompanyGraphsQueryOptions) => {
      state.options = options
      return {
        data: undefined,
        isLoading: false,
        isPending: false,
      }
    }),
  }
  return state
})

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: mocks.useDittoQuery,
}))

import { useCompanyGraphs } from "./useAppStore"

describe("useCompanyGraphs", () => {
  it("keeps the company id reactive for delayed settings graph resolution", () => {
    createRoot((dispose) => {
      const [companyId, setCompanyId] = createSignal("")

      useCompanyGraphs(companyId)

      const options = mocks.options
      expect(options).toBeDefined()
      if (!options) throw new Error("useDittoQuery was not called")

      expect(options.queryKey()).toEqual(["companyGraphs", ""])
      expect(options.enabled()).toBe(false)

      setCompanyId("omni aura")

      expect(options.queryKey()).toEqual(["companyGraphs", "omni aura"])
      expect(options.url()).toBe("/api/v5/companies/omni%20aura/graphs")
      expect(options.enabled()).toBe(true)

      dispose()
    })
  })
})
