import { describe, expect, it } from "vitest"
import {
  A2UI_PROTOCOL_VERSION,
  type A2UIEnvelope,
  BillingControlTransportSchema,
  buildA2UIClientAction,
  DITTO_GEN_UI_CATALOG_ID,
  GenUIBillingControlSchema,
  GenUICardSchema,
  GenUICardTransportSchema,
  type GenUICardValue,
  materializeA2UIGenUICard,
} from "./genUIProtocol"

const semanticCard: GenUICardValue = {
  kind: "gen_ui",
  version: "1",
  uiId: "call_123",
  placement: "inline",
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
  inputs: [],
}

describe("trusted billing wire control", () => {
  it("accepts only a view and a real org scope, without executable payment data", () => {
    const control = {
      kind: "billing",
      view: "plans",
      companyId: "82a312ca-1a9e-4de0-b9a8-31ff4274c11d",
    }
    expect(
      BillingControlTransportSchema.parse({
        ...semanticCard,
        kind: "billing_control",
        actions: [],
        billingControl: control,
      }).billingControl
    ).toEqual(control)
    expect(
      GenUICardTransportSchema.safeParse({
        ...semanticCard,
        billingControl: control,
      }).success
    ).toBe(false)
    expect(
      BillingControlTransportSchema.safeParse({
        ...semanticCard,
        kind: "billing_control",
        billingControl: control,
      }).success
    ).toBe(false)
    for (const field of [
      "amountCents",
      "payerUID",
      "quoteId",
      "returnUrl",
      "url",
      "enabled",
    ]) {
      expect(
        GenUIBillingControlSchema.safeParse({
          ...control,
          [field]: "model supplied",
        }).success
      ).toBe(false)
    }
    expect(
      GenUIBillingControlSchema.safeParse({
        kind: "billing",
        view: "charge",
        companyId: control.companyId,
      }).success
    ).toBe(false)
    expect(
      GenUIBillingControlSchema.safeParse({
        ...control,
        companyId: "https://attacker.test",
      }).success
    ).toBe(false)
    expect(
      GenUIBillingControlSchema.parse({ ...control, companyId: "org" })
        .companyId
    ).toBe("org")
  })
  it("materializes the trusted billing control through the fixed A2UI topology", () => {
    const billingEnvelope = cloneEnvelope()
    const components = billingEnvelope.messages.find(
      (message) => "updateComponents" in message
    )
    const data = billingEnvelope.messages.find(
      (message) => "updateDataModel" in message
    )
    if (
      !components ||
      !("updateComponents" in components) ||
      !data ||
      !("updateDataModel" in data)
    )
      throw new Error("incomplete fixture")
    const root = components.updateComponents.components.find(
      (component) => component.id === "root"
    )
    if (!root || root.component !== "DittoCard") throw new Error("missing root")
    root.children.push("billing-control")
    root.children = root.children.filter((id) => id !== "action-0")
    components.updateComponents.components =
      components.updateComponents.components.filter(
        (component) => component.id !== "action-0"
      )
    components.updateComponents.components.push({
      id: "billing-control",
      component: "DittoBillingControl",
      value: { path: "/billingControl" },
    })
    const model = data.updateDataModel.value as Record<string, unknown>
    model.actions = []
    model.billingControl = { kind: "billing", view: "topup" }
    expect(
      BillingControlTransportSchema.parse({
        ...semanticCard,
        kind: "billing_control",
        actions: [],
        a2ui: billingEnvelope,
      }).billingControl
    ).toEqual(model.billingControl)
    model.billingControl = {
      kind: "billing",
      view: "topup",
      amountCents: 999999,
    }
    expect(
      BillingControlTransportSchema.safeParse({
        ...semanticCard,
        kind: "billing_control",
        actions: [],
        a2ui: billingEnvelope,
      }).success
    ).toBe(false)
  })
})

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
            placement: { path: "/placement" },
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
          placement: semanticCard.placement,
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

const cloneEnvelope = (): A2UIEnvelope =>
  structuredClone(envelope) as A2UIEnvelope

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

  it("honors explicit attention ownership from the A2UI root", () => {
    const attentionEnvelope = cloneEnvelope()
    const dataMessage = attentionEnvelope.messages.find(
      (message) => "updateDataModel" in message
    )
    if (!dataMessage || !("updateDataModel" in dataMessage)) {
      throw new Error("test envelope is missing its data model")
    }
    const value = dataMessage.updateDataModel.value
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("test envelope data model is invalid")
    }
    ;(value as Record<string, unknown>).placement = "attention"

    expect(
      materializeA2UIGenUICard(semanticCard.uiId, attentionEnvelope).placement
    ).toBe("attention")
  })

  // The regression behind "Search asks me a question with no box to answer in".
  // The transport prefers the A2UI path whenever an envelope is present, and
  // the materializer used to rebuild the card without `inputs` — so every card
  // the model gave fields to arrived with `inputs: []`. The backend writes the
  // key only when the card actually asks for something, so a card with no
  // fields must still materialize (and stay empty) rather than throw.
  it("carries the card's input fields through the A2UI transport", () => {
    const formEnvelope = cloneEnvelope()
    const dataMessage = formEnvelope.messages.find(
      (message) => "updateDataModel" in message
    )
    if (!dataMessage || !("updateDataModel" in dataMessage)) {
      throw new Error("test envelope is incomplete")
    }
    if (
      !dataMessage.updateDataModel.value ||
      typeof dataMessage.updateDataModel.value !== "object" ||
      Array.isArray(dataMessage.updateDataModel.value)
    ) {
      throw new Error("test envelope data model is invalid")
    }
    const dataModel = dataMessage.updateDataModel.value as Record<
      string,
      unknown
    >
    dataModel.inputs = [
      {
        id: "city",
        label: "City or neighborhood",
        kind: "text",
        placeholder: "Florence, AL",
        help: "",
        required: true,
        value: "",
        options: [],
      },
    ]

    const card = materializeA2UIGenUICard(semanticCard.uiId, formEnvelope)
    expect(card.inputs).toHaveLength(1)
    expect(card.inputs[0]).toMatchObject({
      id: "city",
      label: "City or neighborhood",
      kind: "text",
      required: true,
    })
  })

  it("materializes a card that asks for no fields", () => {
    // No `inputs` key at all: the absent-key path must not throw the way a
    // missing component binding does.
    expect(
      materializeA2UIGenUICard(semanticCard.uiId, cloneEnvelope()).inputs
    ).toEqual([])
  })

  it("materializes a registered inline setting control", () => {
    const settingsEnvelope = cloneEnvelope()
    const componentsMessage = settingsEnvelope.messages.find(
      (message) => "updateComponents" in message
    )
    const dataMessage = settingsEnvelope.messages.find(
      (message) => "updateDataModel" in message
    )
    if (
      !componentsMessage ||
      !("updateComponents" in componentsMessage) ||
      !dataMessage ||
      !("updateDataModel" in dataMessage)
    ) {
      throw new Error("test envelope is incomplete")
    }

    const root = componentsMessage.updateComponents.components.find(
      (component) => component.id === "root"
    )
    if (!root || root.component !== "DittoCard") {
      throw new Error("test envelope is missing root")
    }
    root.children.splice(
      root.children.indexOf("action-0"),
      0,
      "setting-control"
    )
    componentsMessage.updateComponents.components.push({
      id: "setting-control",
      component: "DittoSettingControl",
      value: { path: "/settingControl" },
    })
    if (
      !dataMessage.updateDataModel.value ||
      typeof dataMessage.updateDataModel.value !== "object" ||
      Array.isArray(dataMessage.updateDataModel.value)
    ) {
      throw new Error("test envelope data model is invalid")
    }
    const dataModel = dataMessage.updateDataModel.value as Record<
      string,
      unknown
    >
    dataModel.settingControl = {
      key: "theme",
      label: "Theme",
      current: "system",
      options: [
        { value: "system", label: "System", description: "" },
        { value: "dark", label: "Dark", description: "" },
      ],
    }

    expect(
      materializeA2UIGenUICard(semanticCard.uiId, settingsEnvelope)
        .settingControl
    ).toEqual({
      key: "theme",
      label: "Theme",
      current: "system",
      options: [
        { value: "system", label: "System", description: "" },
        { value: "dark", label: "Dark", description: "" },
      ],
    })
  })

  it("fails closed when updates arrive before createSurface", () => {
    expect(() =>
      materializeA2UIGenUICard(semanticCard.uiId, {
        ...envelope,
        messages: envelope.messages.slice(1),
      })
    ).toThrow(/preceded createSurface/)
  })

  it("applies incremental data-model updates without replacing card state", () => {
    const updated = cloneEnvelope()
    updated.messages.push(
      {
        version: A2UI_PROTOCOL_VERSION,
        updateDataModel: {
          surfaceId: semanticCard.uiId,
          path: "/title",
          value: "Review the final brief",
        },
      },
      {
        version: A2UI_PROTOCOL_VERSION,
        updateDataModel: {
          surfaceId: semanticCard.uiId,
          path: "/sections/0/items/0/description",
          value: "Metrics and speaker notes updated",
        },
      }
    )

    const card = materializeA2UIGenUICard(semanticCard.uiId, updated)
    expect(card.title).toBe("Review the final brief")
    expect(card.summary).toBe(semanticCard.summary)
    expect(card.sections[0]?.items[0]?.description).toBe(
      "Metrics and speaker notes updated"
    )
  })

  it("removes a deleted surface instead of rendering stale UI", () => {
    const deleted = cloneEnvelope()
    deleted.messages.push({
      version: A2UI_PROTOCOL_VERSION,
      deleteSurface: { surfaceId: semanticCard.uiId },
    })

    expect(() => materializeA2UIGenUICard(semanticCard.uiId, deleted)).toThrow(
      /surface is unavailable/
    )
  })

  it("rejects duplicate surface creation", () => {
    const duplicated = cloneEnvelope()
    duplicated.messages.splice(1, 0, {
      version: A2UI_PROTOCOL_VERSION,
      createSurface: {
        surfaceId: semanticCard.uiId,
        catalogId: DITTO_GEN_UI_CATALOG_ID,
      },
    })

    expect(() =>
      materializeA2UIGenUICard(semanticCard.uiId, duplicated)
    ).toThrow(/already exists/)
  })

  it("rejects duplicate and missing root children", () => {
    const duplicated = cloneEnvelope()
    const duplicatedUpdate = duplicated.messages.find(
      (message) => "updateComponents" in message
    )
    if (!duplicatedUpdate || !("updateComponents" in duplicatedUpdate)) {
      throw new Error("test envelope is missing updateComponents")
    }
    const duplicatedRoot = duplicatedUpdate.updateComponents.components.find(
      (component) => component.id === "root"
    )
    if (!duplicatedRoot || duplicatedRoot.component !== "DittoCard") {
      throw new Error("test envelope is missing root")
    }
    duplicatedRoot.children.push("header")
    expect(() =>
      materializeA2UIGenUICard(semanticCard.uiId, duplicated)
    ).toThrow(/duplicate children/)

    const missing = cloneEnvelope()
    const missingUpdate = missing.messages.find(
      (message) => "updateComponents" in message
    )
    if (!missingUpdate || !("updateComponents" in missingUpdate)) {
      throw new Error("test envelope is missing updateComponents")
    }
    const missingRoot = missingUpdate.updateComponents.components.find(
      (component) => component.id === "root"
    )
    if (!missingRoot || missingRoot.component !== "DittoCard") {
      throw new Error("test envelope is missing root")
    }
    missingRoot.children.push("not-registered")
    expect(() => materializeA2UIGenUICard(semanticCard.uiId, missing)).toThrow(
      /child is missing/
    )
  })

  it("rejects an action whose event context points at another value", () => {
    const mismatched = cloneEnvelope()
    const update = mismatched.messages.find(
      (message) => "updateComponents" in message
    )
    if (!update || !("updateComponents" in update)) {
      throw new Error("test envelope is missing updateComponents")
    }
    const action = update.updateComponents.components.find(
      (component) => component.component === "DittoAction"
    )
    if (!action || action.component !== "DittoAction") {
      throw new Error("test envelope is missing action")
    }
    action.action.event.context.actionId.path = "/actions/0/label"

    expect(() =>
      materializeA2UIGenUICard(semanticCard.uiId, mismatched)
    ).toThrow(/context mismatch/)
  })

  it("rejects foreign components and executable fields at the schema boundary", () => {
    const foreign = structuredClone(envelope) as Record<string, unknown>
    const messages = foreign.messages as Array<Record<string, unknown>>
    const update = messages.find((message) => "updateComponents" in message)
      ?.updateComponents as { components: Array<Record<string, unknown>> }
    update.components.push({
      id: "script-0",
      component: "HTML",
      html: "<script>alert('no')</script>",
    })

    expect(
      GenUICardTransportSchema.safeParse({ ...semanticCard, a2ui: foreign })
        .success
    ).toBe(false)
  })

  it("rejects an unregistered catalog even when legacy data is valid", () => {
    const wrongCatalog = structuredClone(envelope) as Record<string, unknown>
    wrongCatalog.catalogId = "https://example.com/untrusted-catalog"

    expect(
      GenUICardTransportSchema.safeParse({
        ...semanticCard,
        a2ui: wrongCatalog,
      }).success
    ).toBe(false)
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

  it("uses the semantic action id when a legacy card has no component id", () => {
    expect(
      buildA2UIClientAction(
        semanticCard,
        semanticCard.actions[0],
        new Date("2026-08-09T18:30:00.000Z")
      ).action.sourceComponentId
    ).toBe("approve")
  })
})

describe("billing-sized sections", () => {
  // manage_billing sends plan, usage, wallet, ten plan capacities and the
  // catalog in one facts section, and marks an unavailable snapshot "error".
  it("accepts 16+ items and an error status", async () => {
    const { GenUISectionSchema } = await import("./genUIProtocol")
    const items = Array.from({ length: 18 }, (_, i) => ({
      id: `row-${i}`,
      label: `Row ${i}`,
      value: "1",
      description: "",
      status: i === 0 ? "error" : "ready",
    }))
    expect(
      GenUISectionSchema.safeParse({
        type: "facts",
        title: "Billing",
        body: "",
        items,
      }).success
    ).toBe(true)
    expect(
      GenUISectionSchema.safeParse({
        type: "facts",
        title: "Billing",
        body: "",
        items: [...items, ...items],
      }).success
    ).toBe(false)
  })
})

describe("one Other per question", () => {
  const ask = (overrides: Record<string, unknown>, ...labels: string[]) =>
    GenUICardSchema.parse({
      ...semanticCard,
      inputs: [
        {
          id: "work",
          label: "What should it do first?",
          kind: "select",
          allowOther: true,
          options: labels.map((label) => ({
            value: label.toLowerCase(),
            label,
            description: label === "Other" ? "Something else" : "",
          })),
          ...overrides,
        },
      ],
    }).inputs[0]
  const labels = (input: { options: { label: string }[] }) =>
    input.options.map((option) => option.label)

  it.each([
    "Other",
    "other…",
    "Something else",
    "Other / Something else",
    "Other (please specify)",
    "Other: please describe",
  ])("drops the model's %s when the card adds its own", (label) => {
    expect(labels(ask({}, "Research", "Writing", label))).toEqual([
      "Research",
      "Writing",
    ])
  })

  it.each(["Other pets", "Other (outside the US)", "Another agent"])(
    "keeps %s, which is an answer of its own",
    (label) => {
      expect(labels(ask({}, "Research", label))).toEqual(["Research", label])
    }
  )

  it("keeps the model's Other when the card adds none", () => {
    expect(labels(ask({ allowOther: false }, "Research", "Other"))).toEqual([
      "Research",
      "Other",
    ])
  })

  it("leaves a long filtered list alone, which adds no Other row", () => {
    const names = [..."ABCDEFGHI", "Other"]
    expect(labels(ask({}, ...names))).toEqual(names)
  })

  it("clears a seed that pointed at the dropped option", () => {
    expect(ask({ value: "other" }, "Research", "Other").value).toBe("")
    expect(ask({ value: "research" }, "Research", "Other").value).toBe(
      "research"
    )
    expect(
      ask({ kind: "multiselect", value: "research,other" }, "Research", "Other")
        .value
    ).toBe("research")
  })
})
