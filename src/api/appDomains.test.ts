import { describe, expect, it } from "vitest"
import {
  appDomainsPath,
  appDomainsQueryKey,
  AppDomainsResponseSchema,
  CloudflareApplyResponseSchema,
  parseDomainInput,
  suggestPlatformLabel,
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

describe("suggestPlatformLabel", () => {
  it("slugifies project names into valid platform labels", () => {
    expect(suggestPlatformLabel("App Domains Pilot")).toBe("app-domains-pilot")
    expect(suggestPlatformLabel("  my__cool_app!!  ")).toBe("my-cool-app")
    expect(suggestPlatformLabel("ab")).toBe("")
    expect(suggestPlatformLabel("---")).toBe("")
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

  it("builds unified artifact domain paths and distinct query keys", () => {
    const artifactTarget = {
      kind: "artifact" as const,
      userId: "u1",
      artifactId: "art-123",
      agentId: "agent/1",
      kgID: "app_x_u1",
    }
    expect(appDomainsPath(artifactTarget, "/d1/check")).toBe(
      "/api/v2/users/u1/artifacts/art-123/domains/d1/check?kg=app_x_u1&agentId=agent%2F1"
    )
    expect(appDomainsQueryKey(artifactTarget)).toEqual([
      "app-domains",
      "artifact",
      "u1",
      "app_x_u1",
      "agent/1",
      "art-123",
    ])
    expect(appDomainsQueryKey({ ...artifactTarget, agentId: "   " })).toEqual([
      "app-domains",
      "artifact",
      "u1",
      "app_x_u1",
      "main",
      "art-123",
    ])
  })
})

describe("AppDomainsResponseSchema", () => {
  it("parses the backend's list response including allowance and dnsSetup", () => {
    const parsed = AppDomainsResponseSchema.parse({
      platformDomain: "heyditto.app",
      cnameTarget: "cname.heyditto.app",
      maxDomains: 5,
      edgeConfigured: true,
      allowance: {
        planName: "Plus",
        platformUsed: 3,
        platformLimit: 225,
        staticPlatformUsed: 2,
        staticPlatformLimit: 200,
        dynamicPlatformUsed: 1,
        dynamicPlatformLimit: 25,
        customUsed: 5,
        customIncluded: 5,
        customHardLimit: 100,
        extraCustomMonthlyCents: 50,
        customDomainsAllowed: true,
        canPayExtra: true,
      },
      domains: [
        {
          createdAt: "2026-12-04T15:00:00Z",
          id: "d1",
          hostname: "app.omniaura.co",
          kind: "custom",
          status: "pending",
          url: "https://app.omniaura.co",
          lastError: "We could not find the TXT record yet.",
          isPaidExtra: true,
          billedThrough: "2027-01-06T00:00:00Z",
          dnsSetup: {
            provider: "cloudflare",
            providerName: "Cloudflare",
            domainConnectUrl:
              "https://dash.cloudflare.com/domainconnect/v2/domainTemplates/providers/heyditto.ai/services/app-domain/apply?domain=omniaura.co&host=app&token=abc&key=_dcpubkeyv1&sig=xyz",
            tokenCreateUrl:
              "https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=...",
          },
          records: [
            {
              type: "CNAME",
              name: "app.omniaura.co",
              value: "cname.heyditto.app",
              purpose: "routing",
              verified: false,
            },
            {
              type: "TXT",
              name: "_ditto-challenge.app.omniaura.co",
              value: "ditto-verify=abc",
              purpose: "ownership",
              verified: false,
            },
          ],
        },
      ],
    })
    expect(parsed.domains[0].records).toHaveLength(2)
    expect(parsed.domains[0].dnsSetup?.provider).toBe("cloudflare")
    expect(parsed.allowance?.extraCustomMonthlyCents).toBe(50)

    const applyParsed = CloudflareApplyResponseSchema.parse({
      domain: parsed.domains[0],
      appliedRecords: 2,
    })
    expect(applyParsed.appliedRecords).toBe(2)
  })
})
