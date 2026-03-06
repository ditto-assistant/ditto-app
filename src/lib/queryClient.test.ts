import { describe, expect, it } from "vitest"
import { queryClient } from "./queryClient"

describe("queryClient", () => {
  it("exports a QueryClient instance", () => {
    expect(queryClient).toBeDefined()
    expect(typeof queryClient.getDefaultOptions).toBe("function")
  })

  it("has staleTime set to 1 hour", () => {
    const defaults = queryClient.getDefaultOptions()
    expect(defaults.queries?.staleTime).toBe(3_600_000)
  })

  it("has gcTime set to 1 hour", () => {
    const defaults = queryClient.getDefaultOptions()
    expect(defaults.queries?.gcTime).toBe(3_600_000)
  })

  it("disables refetchOnWindowFocus", () => {
    const defaults = queryClient.getDefaultOptions()
    expect(defaults.queries?.refetchOnWindowFocus).toBe(false)
  })

  it("sets retry to 1", () => {
    const defaults = queryClient.getDefaultOptions()
    expect(defaults.queries?.retry).toBe(1)
  })
})
