import { describe, expect, it } from "vitest"
import {
  getWebBillingStoreEnvironment,
  isTestBillingEnvironment,
  normalizeBillingStoreEnvironment,
} from "./billingEnvironment"

describe("billingEnvironment", () => {
  it("normalizes StoreKit environment labels", () => {
    expect(normalizeBillingStoreEnvironment("Sandbox")).toBe("sandbox")
    expect(normalizeBillingStoreEnvironment("Xcode")).toBe("xcode")
    expect(normalizeBillingStoreEnvironment("Production")).toBe("production")
    expect(normalizeBillingStoreEnvironment("ProductionSandbox")).toBe(
      "sandbox"
    )
    expect(normalizeBillingStoreEnvironment("")).toBe("unknown")
  })

  it("treats sandbox and development modes as test billing environments", () => {
    expect(isTestBillingEnvironment("sandbox")).toBe(true)
    expect(isTestBillingEnvironment("xcode")).toBe(true)
    expect(isTestBillingEnvironment("development")).toBe(true)
    expect(isTestBillingEnvironment("staging")).toBe(true)
    expect(isTestBillingEnvironment("simulator")).toBe(true)
    expect(isTestBillingEnvironment("production")).toBe(false)
    expect(isTestBillingEnvironment("unknown")).toBe(false)
  })

  it("resolves web build modes for test billing visibility", () => {
    expect(getWebBillingStoreEnvironment("staging", false, false)).toBe(
      "staging"
    )
    expect(getWebBillingStoreEnvironment("production", false, false)).toBe(
      "production"
    )
    expect(getWebBillingStoreEnvironment("capacitor", false, false)).toBe(
      "unknown"
    )
    expect(getWebBillingStoreEnvironment("production", false, "true")).toBe(
      "simulator"
    )
    expect(getWebBillingStoreEnvironment("production", false, "false")).toBe(
      "production"
    )
  })
})
