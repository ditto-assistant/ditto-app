import { describe, expect, it } from "vitest"
import {
  A2UI_PROTOCOL_VERSION,
  buildA2UIClientAction,
  DITTO_GEN_UI_CATALOG_ID,
  GenUICardTransportSchema,
  type GenUICardValue,
  materializeA2UIGenUICard,
} from "./genUIProtocol"

const semanticCard: GenUICardValue = {
  kind: "gen_ui",
  version: "1",
  uiId: "call_123",
  presentation: "review",
  state: "approval",
  eyebrow: "BOARD CALL",
  title: "Review the brief",
  summary: "Two changes need approval.",
  sections: [
    {
      type: "checklist",
      title: "Changes",
      body: "",
      items: [
        {
          id: "deck",
          label: "Final deck",
          value: "12 slides",
          description: "Updated metrics",
          status: "ready",
        },
      ],
    },
  ],
  actions: [
    {
      id: "approve",
      label: "Approve",
      kind: "respond",
      response: "Approve the board-call brief.",
      style: "primary",
    },
  ],
}

const envelope = {
  mimeType: "application/a2ui+json" as const,
  protocolVersion: A2UI_PROTOCOL_VERSION,
  catalogId: DITTO_GEN_UI_CATALOG_ID,
  messages: [
    {
      version: A2UI_PROTOCOL_VERSION,
      createSurface: {
        surfaceId: semanticCard.uiId,
        catalogId: DITTO_GEN_UI_CATALOG_ID,
      },
    },
    {
      version: A2UI_PROTOCOL_VERSION,
      updateComponents: {
        surfaceId: semanticCard.uiId,
        components: [
          {
            id: "root" as const,
            component: "DittoCard" as const,
            children: ["header", "summary", "section-0", "action-0"],
            presentation: { path: "/presentation" },
            state: { path: "/state" },
          },
          {
            id: "header",
            component: "DittoHeader" as const,
            eyebrow: { path: "/eyebrow" },
            title: { path: "/title" },
            state: { path: "/state" },
          },
          {
            id: "summary",
            component: "DittoSummary" as const,
            text: { path: "/summary" },
          },
          {
            id: "section-0",
            component: "DittoSection" as const,
            value: { path: "/sections/0" },
          },
          {
            id: "action-0",
            component: "DittoAction" as const,
            actionId: { path: "/actions/0/id" },
            label: { path: "/actions/0/label" },
            style: { path: "/actions/0/style" },
            action: {
              event: {
                name: "respond" as const,
                context: {
                  actionId: { path: "/actions/0/id" },
                  response: { path: "/actions/0/response" },
                },
              },
            },
          },
        ],
      },
    },
    {
      version: A2UI_PROTOCOL_VERSION,
      updateDataModel: {
        surfaceId: semanticCard.uiId,
        path: "/",
        value: {
          presentation: semanticCard.presentation,
          state: semanticCard.state,
          eyebrow: semanticCard.eyebrow,
          title: semanticCard.title,
          summary: semanticCard.summary,
          sections: semanticCard.sections,
          actions: semanticCard.actions,
        },
      },
    },
  ],
}

describe("Ditto A2UI protocol adapter", () => {
  it("materializes the fixed Ditto catalog from an A2UI v0.9 stream", () => {
    expect(materializeA2UIGenUICard(semanticCard.uiId, envelope)).toEqual({
      ...semanticCard,
      actions: [
        {
          ...semanticCard.actions[0],
          sourceComponentId: "action-0",
        },
      ],
    })
  })

  it("prefers A2UI data over dual-written legacy fields", () => {
    const parsed = GenUICardTransportSchema.parse({
      ...semanticCard,
      title: "Stale legacy title",
      a2ui: envelope,
    })
    expect(parsed.title).toBe("Review the brief")
  })

  it("fails closed when updates arrive before createSurface", () => {
    expect(() =>
      materializeA2UIGenUICard(semanticCard.uiId, {
        ...envelope,
        messages: envelope.messages.slice(1),
      })
    ).toThrow(/preceded createSurface/)
  })

  it("builds an exact client-to-server A2UI action", () => {
    expect(
      buildA2UIClientAction(
        {
          ...semanticCard,
          actions: [
            {
              ...semanticCard.actions[0],
              sourceComponentId: "action-0",
            },
          ],
        },
        {
          ...semanticCard.actions[0],
          sourceComponentId: "action-0",
        },
        new Date("2026-08-09T18:30:00.000Z")
      )
    ).toEqual({
      version: "v0.9",
      action: {
        name: "respond",
        surfaceId: "call_123",
        sourceComponentId: "action-0",
        timestamp: "2026-08-09T18:30:00.000Z",
        context: {
          actionId: "approve",
          response: "Approve the board-call brief.",
        },
      },
    })
  })
})
