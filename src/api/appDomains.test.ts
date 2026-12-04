import { describe, expect, it } from "vitest"
import {
  appDomainsPath,
  AppDomainsResponseSchema,
  parseDomainInput,
} from "./appDomains"

describe("parseDomainInput", () => {
  const platform = "heyditto.app"

  it("treats a bare name as a platform subdomain", () => {
    expect(parseDomainInput("  My-Shop ", platform)).toEqual({
      subdomain: "my-shop",
    })
  })

  it("treats a full platform hostname as its label", () => {
    expect(parseDomainInput("https://my-shop.heyditto.app/", platform)).toEqual(
      { subdomain: "my-shop" }
    )
  })

  it("refuses deeper platform names", () => {
    expect(parseDomainInput("a.b.heyditto.app", platform)).toBeNull()
  })

  it("treats anything with a dot as a custom hostname", () => {
    expect(
      parseDomainInput("HTTPS://App.Example.com/path?q=1", platform)
    ).toEqual({ hostname: "app.example.com" })
    expect(parseDomainInput("example.com.", platform)).toEqual({
      hostname: "example.com",
    })
  })

  it("reduces a pasted URL to its bare hostname", () => {
    expect(
      parseDomainInput("https://user:pw@App.Example.com:8080/x", platform)
    ).toEqual({ hostname: "app.example.com" })
    expect(
      parseDomainInput("https://my-shop.heyditto.app:443/", platform)
    ).toEqual({ subdomain: "my-shop" })
  })

  it("rejects labels the backend would refuse", () => {
    for (const bad of [
      "my shop",
      "my_shop",
      "-",
      "ab",
      "a--b",
      "-shop",
      "shop-",
      "x".repeat(64),
      "bad_name.heyditto.app",
      "app.exa mple.com",
    ]) {
      expect(parseDomainInput(bad, platform)).toBeNull()
    }
    expect(parseDomainInput("x".repeat(63), platform)).toEqual({
      subdomain: "x".repeat(63),
    })
  })

  it("rejects empty labels and email addresses", () => {
    for (const bad of [
      "a..b.com",
      ".example.com",
      "jane@example.com",
      "mailto:jane@example.com",
      "example.com:8080",
    ]) {
      expect(parseDomainInput(bad, platform)).toBeNull()
    }
  })

  it("returns null for empty input", () => {
    expect(parseDomainInput("   ", platform)).toBeNull()
    expect(parseDomainInput("https://", platform)).toBeNull()
  })
})

describe("appDomainsPath", () => {
  it("encodes every path part and the graph", () => {
    expect(
      appDomainsPath(
        { userId: "u/1", projectDir: "my site", kgID: "app_x_u?1" },
        "/abc/check"
      )
    ).toBe(
      "/api/v2/users/u%2F1/agent/apps/my%20site/domains/abc/check?kg=app_x_u%3F1"
    )
  })
})

describe("AppDomainsResponseSchema", () => {
  it("parses the backend's list response", () => {
    const parsed = AppDomainsResponseSchema.parse({
      platformDomain: "heyditto.app",
      cnameTarget: "cname.heyditto.app",
      maxDomains: 5,
      edgeConfigured: false,
      domains: [
        {
          createdAt: "2026-12-04T15:00:00Z",
          id: "d1",
          hostname: "app.example.com",
          kind: "custom",
          status: "pending",
          url: "https://app.example.com",
          lastError: "We could not find the TXT record yet.",
          records: [
            {
              type: "CNAME",
              name: "app.example.com",
              value: "cname.heyditto.app",
              purpose: "routing",
              verified: false,
            },
            {
              type: "TXT",
              name: "_ditto-challenge.app.example.com",
              value: "ditto-verify=abc",
              purpose: "ownership",
              verified: false,
            },
          ],
        },
      ],
    })
    expect(parsed.domains[0].records).toHaveLength(2)
  })
})
