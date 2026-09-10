import { describe, expect, it } from "vitest"
import type { ComposioApp } from "@/api/composio"
import {
  compareCatalogSearchResults,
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

  it("ranks title matches before description-only matches", () => {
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
})
