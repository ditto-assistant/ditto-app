import { describe, expect, it } from "vitest"
import type { ComposioApp } from "@/api/composio"
import {
  CATALOG_SEARCH_MISS,
  catalogSearchRank,
  catalogVendorKey,
  compareCatalogSearchResults,
  normalizeCatalogText,
  presentComposioApp,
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
})
