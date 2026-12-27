import { describe, expect, it } from "vitest"
import type { ComposioApp } from "@/api/composio"
import {
  CATALOG_SEARCH_MISS,
  catalogSearchRank,
  catalogVendorKey,
  compareCatalogSearchResults,
  isUnmatchableCatalogQuery,
  normalizeCatalogText,
  presentComposioApp,
  requiresStrictCatalogSearchFilter,
} from "./catalogPresentation"

const app = (slug: string, name: string, description: string): ComposioApp => ({
  slug,
  name,
  description,
  categories: [],
  toolCount: 1,
  triggerCount: 0,
  authSchemes: ["OAUTH2"],
  noAuth: false,
  iconUrl: "https://assets.example.com/app.png",
  source: "composio",
  connections: [],
  connectionStatus: "available",
  maxConnections: 10,
})

describe("catalog presentation", () => {
  it("distinguishes Composio WhatsApp Business from Ditto WhatsApp", () => {
    expect(presentComposioApp(app("whatsapp", "WhatsApp", "Old copy"))).toEqual(
      expect.objectContaining({
        name: "WhatsApp Business",
        description:
          "Connect a WhatsApp Business account for customer messaging and automation.",
      })
    )
  })

  it("ranks title matches and never matches descriptions", () => {
    const results = [
      app("twochat", "2chat", "Integrate WhatsApp and text channels."),
      app("whatsapp", "WhatsApp Business", "Customer messaging."),
      app("waboxapp", "Waboxapp", "WhatsApp messaging for CRM systems."),
    ].sort((left, right) =>
      compareCatalogSearchResults("whatsapp", left, right)
    )

    expect(results.map((result) => result.name)).toEqual([
      "WhatsApp Business",
      "2chat",
      "Waboxapp",
    ])
  })

  // DITTO-1888: Loom found Loomio, Vanta found Alpha Vantage, and Target
  // listed nine apps whose descriptions mention targeting.
  it.each([
    [
      "Target",
      "klaviyo",
      "Klaviyo",
      "Send targeted email to a target audience",
      CATALOG_SEARCH_MISS,
    ],
    [
      "Vanta",
      "alpha_vantage",
      "Alpha Vantage",
      "Stock data",
      CATALOG_SEARCH_MISS,
    ],
    ["Loom", "loomio", "Loomio", "Group decisions", 1],
    ["Loom", "loom", "Loom", "Video messages", 0],
    ["sheets", "googlesheets", "Google Sheets", "Spreadsheets", 2],
  ])("search %s ranks %s at %i", (query, slug, name, description, rank) => {
    expect(catalogSearchRank(app(slug, name, description), query)).toBe(rank)
  })

  // DITTO-1889: hyphens, dots and doubled spaces found nothing.
  it.each([
    ["all-trails", "alltrails_mcp", "AllTrails MCP"],
    ["AllTrails", "alltrails_mcp", "AllTrails MCP"],
    ["Booking.com", "booking_com", "Booking.com"],
    ["booking com", "booking_com", "Booking.com"],
    ["Google  Calendar", "googlecalendar", "Google Calendar"],
    ["  google calendar ", "googlecalendar", "Google Calendar"],
  ])("search %j finds %s", (query, slug, name) => {
    expect(catalogSearchRank(app(slug, name, ""), query)).toBeLessThan(
      CATALOG_SEARCH_MISS
    )
  })

  it("normalizes case, punctuation and whitespace", () => {
    expect(normalizeCatalogText("  Booking.com -- All_Trails  ")).toBe(
      "booking com all trails"
    )
  })

  it("matches a category as a whole word", () => {
    const hubspot = { ...app("hubspot", "HubSpot", ""), categories: ["CRM"] }
    expect(catalogSearchRank(hubspot, "crm")).toBe(3)
    expect(catalogSearchRank(hubspot, "cr")).toBe(CATALOG_SEARCH_MISS)
  })

  // DITTO-1892: the variants Peyton found fold to one product key.
  it.each([
    ["GitHub MCP", "GitHub"],
    ["Intercom MCP", "Intercom"],
    ["Browserbase MCP", "Browserbase"],
    ["Polymarket US", "Polymarket US"],
    ["Rev AI", "Rev AI"],
  ])("treats %s as a variant of %s", (variant, product) => {
    expect(catalogVendorKey(variant)).toBe(catalogVendorKey(product))
  })

  it("keeps an MCP suffix that is part of the product name", () => {
    expect(catalogVendorKey("AcmeMCP")).toBe("acmemcp")
    expect(catalogVendorKey("MCP")).toBe("mcp")
    expect(catalogSearchRank(app("acmemcp", "AcmeMCP", ""), "mcp")).toBe(
      CATALOG_SEARCH_MISS
    )
  })

  it("finds the native app when the query names its MCP variant", () => {
    expect(catalogSearchRank(app("github", "GitHub", ""), "GitHub MCP")).toBe(0)
  })

  // DITTO-4021: punctuation-only queries strip to empty and must miss, not
  // match the entire catalog.
  it.each(["@#$%", "---", "...", "!!!", "+++"])(
    "treats punctuation-only query %j as a miss instead of matching all apps",
    (query) => {
      expect(isUnmatchableCatalogQuery(query)).toBe(true)
      expect(requiresStrictCatalogSearchFilter(query)).toBe(true)
      expect(catalogSearchRank(app("gmail", "Gmail", ""), query)).toBe(
        CATALOG_SEARCH_MISS
      )
    }
  )

  it("matches no app for text with angle brackets (DITTO-4469)", () => {
    for (const query of ["<script>alert(1)</script>", "<b>", "a>b"]) {
      expect(isUnmatchableCatalogQuery(query)).toBe(true)
      expect(catalogSearchRank(app("gmail", "Gmail", ""), query)).toBe(
        CATALOG_SEARCH_MISS
      )
    }
    expect(isUnmatchableCatalogQuery("gmail & drive")).toBe(false)
  })

  it("treats empty and whitespace-only queries as unfiltered", () => {
    expect(isUnmatchableCatalogQuery("")).toBe(false)
    expect(isUnmatchableCatalogQuery("   ")).toBe(false)
    expect(requiresStrictCatalogSearchFilter("")).toBe(false)
    expect(catalogSearchRank(app("gmail", "Gmail", ""), "")).toBe(0)
    expect(catalogSearchRank(app("gmail", "Gmail", ""), "   ")).toBe(0)
  })

  // DITTO-4021: symbol queries ("c++", "c#") and single-char queries must not
  // fan out across every app starting with "c".
  it("tightens matching for symbol-bearing and single-character queries", () => {
    const canva = app("canva", "Canva", "Design")
    const confluence = app("confluence", "Confluence", "Docs")
    const cal = app("cal", "Cal.com", "Scheduling")
    const cpp = app("cpp", "C++", "Compiler")
    const cppDocs = app("cpp_docs", "C++ Docs", "Reference")
    const learnCpp = app("learn_cpp", "Learn C++", "Tutorials")
    const dotPrefixCpp = app("my_cpp_toolkit", "my.C++ toolkit", "SDK")
    const dotSuffixCpp = app("cpp_io", "Tool C++.io", "Runtime")
    const cppPlus = app("cpp_plus", "Learn C+++", "Not C++")
    const xApp = app("x", "X", "Social")
    const xAds = app("x_ads", "X Ads", "Advertising")
    const xero = app("xero", "Xero", "Accounting")

    expect(requiresStrictCatalogSearchFilter("c++")).toBe(true)
    expect(catalogSearchRank(canva, "c++")).toBe(CATALOG_SEARCH_MISS)
    expect(catalogSearchRank(confluence, "c++")).toBe(CATALOG_SEARCH_MISS)
    expect(catalogSearchRank(cal, "c++")).toBe(CATALOG_SEARCH_MISS)
    expect(catalogSearchRank(canva, "c#")).toBe(CATALOG_SEARCH_MISS)
    expect(catalogSearchRank(canva, "c---")).toBe(CATALOG_SEARCH_MISS)

    expect(catalogSearchRank(cpp, "c++")).toBe(0)
    expect(catalogSearchRank(cppDocs, "c++")).toBe(1)
    expect(catalogSearchRank(learnCpp, "c++")).toBe(2)
    expect(catalogSearchRank(dotPrefixCpp, "c++")).toBe(2)
    expect(catalogSearchRank(dotSuffixCpp, "c++")).toBe(2)
    expect(catalogSearchRank(cppPlus, "c++")).toBe(CATALOG_SEARCH_MISS)

    // Single-letter queries match exact/whole-word names (e.g. "X"), not
    // unrelated prefix matches like "Xero".
    expect(catalogSearchRank(xApp, "x")).toBe(0)
    expect(catalogSearchRank(xAds, "x")).toBe(2)
    expect(catalogSearchRank(xero, "x")).toBe(CATALOG_SEARCH_MISS)
  })
})
