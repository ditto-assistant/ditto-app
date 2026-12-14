import { QueryClient } from "@tanstack/solid-query"
import { expect, it } from "vitest"
import { invalidateBillingQueries } from "./invalidateBillingQueries"
it("invalidates the affected actor's billing while preserving unrelated and other-actor data", async () => {
  const client = new QueryClient()
  const affected = [
    ["billingResources", "me", "org"],
    ["user", "me"],
    ["billingUsageForecast", "me"],
    ["balance", "me"],
    ["resourceSubscription", "me", "personal"],
    ["orgSpendControls", "org", "me"],
    ["resourceBillingPlans"],
  ]
  const untouched = [
    ["conversations", "me"],
    ["billingResources", "other", "personal"],
    ["user", "other"],
    ["billingUsageForecast", "other"],
    ["balance", "other"],
    ["orgSpendControls", "org", "other"],
    ["companyCredits", "org", "other"],
    // Org ledgers refresh only for orgs the billing action named.
    ["companyCredits", "org", "me"],
    ["companyUsage", "org", "leg", "me"],
    ["balance"],
  ]
  for (const key of [...affected, ...untouched])
    client.setQueryData(key, { value: "cached" })
  await invalidateBillingQueries(client, "me")
  for (const key of affected)
    expect(client.getQueryState(key)?.isInvalidated).toBe(true)
  for (const key of untouched)
    expect(client.getQueryState(key)?.isInvalidated).toBe(false)
  client.clear()
})

it("invalidates real org-credit and usage key shapes only for explicitly affected orgs", async () => {
  const client = new QueryClient()
  const yes = [
    ["companyCredits", "org"],
    ["companyUsage", "org", "leg"],
    ["companyCredits", "org", "me"],
    ["companyUsage", "org", "leg", "me"],
  ]
  const no = [
    ["companyCredits", "elsewhere"],
    ["companyUsage", "elsewhere", "leg"],
    ["companyCredits", "elsewhere", "me"],
    ["companyUsage", "elsewhere", "leg", "me"],
    ["companyCredits", "org", "other"],
    ["companyUsage", "org", "leg", "other"],
  ]
  for (const key of [...yes, ...no]) client.setQueryData(key, { cached: true })
  await invalidateBillingQueries(client, "me", ["org"])
  for (const key of yes)
    expect(client.getQueryState(key)?.isInvalidated).toBe(true)
  for (const key of no)
    expect(client.getQueryState(key)?.isInvalidated).toBe(false)
  client.clear()
})

it("honors excluded root query keys when caller already adopted an authoritative response", async () => {
  const client = new QueryClient()
  const balanceKey = ["balance", "me"]
  const autoTopUpKey = ["autoTopUp", "me", "personal"]
  client.setQueryData(balanceKey, { value: 0 })
  client.setQueryData(autoTopUpKey, { enabled: true })
  await invalidateBillingQueries(client, "me", [], { exclude: ["autoTopUp"] })
  expect(client.getQueryState(balanceKey)?.isInvalidated).toBe(true)
  expect(client.getQueryState(autoTopUpKey)?.isInvalidated).toBe(false)
  client.clear()
})
