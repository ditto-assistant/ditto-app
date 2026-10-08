import { describe, expect, it } from "vitest"
import spanish from "@/locales/es.json"
import catalog from "../catalog/ditto.catalog.json"
import { type GenUICardValue, genUIToA2UI } from "./genUIBridge"

const base: GenUICardValue = {
  kind: "gen_ui",
  inputs: [],
  version: "1",
  uiId: "ui-1",
  placement: "inline",
  presentation: "review",
  state: "approval",
  eyebrow: "Founder Ops",
  title: "Send the launch brief?",
  summary: "Sharing it notifies six people in Product.",
  sections: [],
  actions: [],
}

const item = (
  over: Partial<GenUICardValue["sections"][0]["items"][0]> = {}
) => ({
  id: "i1",
  label: "Launch brief.pdf",
  value: "2.4 MB",
  description: "Updated today",
  status: "ready" as const,
  ...over,
})

const known = new Set(Object.keys(catalog.components))

/** Every emitted component must be a real catalog component. */
function assertCatalogValid(components: { id: string; component: string }[]) {
  for (const c of components) {
    expect(known.has(c.component), `${c.component} not in catalog`).toBe(true)
  }
  const ids = components.map((c) => c.id)
  expect(new Set(ids).size, `duplicate ids: ${ids}`).toBe(ids.length)
}

/** Every child/template reference must resolve within the emitted tree. */
function assertRefsResolve(components: Record<string, unknown>[]) {
  const ids = new Set(components.map((c) => c.id as string))
  const refKeys = [
    "child",
    "template",
    "emptyState",
    "trailing",
    "leading",
    "preview",
  ]
  for (const c of components) {
    for (const key of refKeys) {
      const v = c[key]
      if (typeof v === "string") {
        expect(ids.has(v), `${c.id}.${key} → missing "${v}"`).toBe(true)
      }
    }
    if (Array.isArray(c.children)) {
      for (const childId of c.children as string[]) {
        expect(
          ids.has(childId),
          `${c.id}.children → missing "${childId}"`
        ).toBe(true)
      }
    }
  }
}

describe("genUIToA2UI", () => {
  it("uses the supplied locale translator for the read-only billing notice", () => {
    const { components } = genUIToA2UI(
      { ...base, billingControl: { kind: "billing", view: "plans" } },
      (key) => spanish[key as keyof typeof spanish] ?? key
    )
    expect(
      components.find((component) => component.id === "billingControl")
    ).toMatchObject({
      text: "Los controles de facturación actualizan los precios y permisos de la cuenta. Los pagos requieren confirmación local.",
    })
  })
  it.each(["checklist", "progress"] as const)(
    "translates %s statuses in read-only billing facts",
    (type) => {
      const { data } = genUIToA2UI(
        {
          ...base,
          billingControl: { kind: "billing", view: "plans" },
          sections: [
            {
              type,
              title: "Account",
              body: "",
              items: [
                item({ status: "pending", value: "", description: "" }),
                item({
                  status: "complete",
                  value: "Verified",
                  description: "",
                }),
              ],
            },
          ],
        },
        (key) => spanish[key as keyof typeof spanish] ?? key
      )
      expect(data.facts0).toEqual([
        { label: "Launch brief.pdf", value: "Esperando" },
        { label: "Launch brief.pdf", value: "Verified · Hecho" },
      ])
    }
  )
  it.each(["checklist", "progress"] as const)(
    "preserves %s statuses in read-only billing previews",
    (type) => {
      const { components, data } = genUIToA2UI({
        ...base,
        billingControl: { kind: "billing", view: "plans" },
        sections: [
          {
            type,
            title: "Account",
            body: "",
            items: [
              item({
                label: "Funding",
                value: "",
                description: "",
                status: "pending",
              }),
              item({
                label: "Setup",
                value: "Verified",
                description: "",
                status: "complete",
              }),
            ],
          },
        ],
      })
      expect(data.facts0).toEqual([
        { label: "Funding", value: "Waiting" },
        { label: "Setup", value: "Verified · Done" },
      ])
      expect(components.some((component) => "action" in component)).toBe(false)
      assertCatalogValid(components as never)
    }
  )
  it("keeps billing facts visible without any generic interactive controls", () => {
    const { components, data } = genUIToA2UI({
      ...base,
      billingControl: { kind: "billing", view: "plans" },
      sections: [
        {
          type: "options",
          title: "Plans",
          body: "Choose locally",
          items: [
            item(),
            item({
              id: "empty-with-description",
              label: "Empty value",
              value: "",
              description: "Explanation",
            }),
            item({
              id: "empty",
              label: "Unspecified",
              value: undefined,
              description: undefined,
            }),
          ],
        },
        {
          type: "checklist",
          title: "Files",
          body: "",
          items: [item({ fileId: "file-1" })],
        },
      ],
      settingControl: {
        key: "main_model",
        label: "Model",
        current: "auto",
        options: [{ value: "auto", label: "Auto", description: "Automatic" }],
      },
      actions: [
        {
          id: "buy",
          label: "Buy",
          kind: "respond",
          response: "Buy",
          style: "primary",
        },
      ],
    })
    expect(components.some((component) => "action" in component)).toBe(false)
    expect(
      components.some((component) =>
        ["Button", "Select", "RadioGroup", "ChoicePanel"].includes(
          component.component
        )
      )
    ).toBe(false)
    expect(data.facts0).toEqual([
      { label: "Launch brief.pdf", value: "2.4 MB" },
      { label: "Empty value", value: "Explanation" },
      { label: "Unspecified", value: "—" },
    ])
    assertCatalogValid(components as never)
    assertRefsResolve(components as never)
  })
  it("produces a valid, self-consistent tree for a minimal card", () => {
    const { components } = genUIToA2UI({
      ...base,
      sections: [{ type: "text", title: "Why", body: "Because.", items: [] }],
    })
    assertCatalogValid(components as never)
    assertRefsResolve(components as never)
    expect(components[0].id).toBe("root")
  })

  it("maps card state onto a StatusChip, never colour alone", () => {
    const { components } = genUIToA2UI({ ...base, state: "failed" })
    const chip = components.find((c) => c.component === "StatusChip")
    expect(chip).toBeTruthy()
    // The chip carries a readable label as well as its status glyph.
    expect(chip?.label).toBe("failed")
    expect(chip?.status).toBe("failed")
  })

  it("renders `facts` as a Table with an empty state", () => {
    const { components, data } = genUIToA2UI({
      ...base,
      sections: [
        { type: "facts", title: "Details", body: "", items: [item()] },
      ],
    })
    const table = components.find((c) => c.component === "Table")
    expect(table).toBeTruthy()
    expect(table?.rows).toEqual({ path: "/facts0" })
    expect(data.facts0).toEqual([
      { label: "Launch brief.pdf", value: "2.4 MB" },
    ])
    assertRefsResolve(components as never)
  })

  it("renders `checklist` as a List with per-item status", () => {
    const { components, data } = genUIToA2UI({
      ...base,
      sections: [
        {
          type: "checklist",
          title: "Steps",
          body: "",
          items: [
            item({ status: "complete" }),
            item({ id: "i2", status: "failed" }),
          ],
        },
      ],
    })
    expect(components.find((c) => c.component === "List")).toBeTruthy()
    expect((data.items0 as { status: string }[]).map((i) => i.status)).toEqual([
      "done",
      "failed",
    ])
    assertRefsResolve(components as never)

    // Regression: the chip's glyph must be BOUND to each row's status. A
    // constant status beside a varying label renders "done" with an idle
    // clock, making state text-only.
    const chip = components.find(
      (c) => c.component === "StatusChip" && c.id.endsWith("-chip")
    )
    expect(chip?.status).toEqual({ path: "status" })
  })

  it("computes real progress from completed items", () => {
    const { components, data } = genUIToA2UI({
      ...base,
      sections: [
        {
          type: "progress",
          title: "Indexing",
          body: "",
          items: [
            item({ status: "complete" }),
            item({ id: "i2", status: "complete" }),
            item({ id: "i3", status: "working" }),
            item({ id: "i4", status: "pending" }),
          ],
        },
      ],
    })
    expect(components.find((c) => c.component === "Progress")).toBeTruthy()
    expect(data.progress0).toBe(50)
  })

  it("uses ChoicePanel for ≤4 options and RadioGroup beyond that", () => {
    const four = Array.from({ length: 4 }, (_v, i) => item({ id: `o${i}` }))
    const six = Array.from({ length: 6 }, (_v, i) => item({ id: `o${i}` }))

    const small = genUIToA2UI({
      ...base,
      sections: [{ type: "options", title: "Pick", body: "", items: four }],
    })
    expect(
      small.components.find((c) => c.component === "ChoicePanel")
    ).toBeTruthy()

    const large = genUIToA2UI({
      ...base,
      sections: [{ type: "options", title: "Pick", body: "", items: six }],
    })
    expect(
      large.components.find((c) => c.component === "RadioGroup")
    ).toBeTruthy()
    // The catalog caps ChoicePanel at four; the bridge must never exceed it.
    expect(
      large.components.find((c) => c.component === "ChoicePanel")
    ).toBeUndefined()
  })

  it("never emits a ChoicePanel with more than four options", () => {
    const many = Array.from({ length: 8 }, (_v, i) => item({ id: `o${i}` }))
    const { components } = genUIToA2UI({
      ...base,
      sections: [{ type: "options", title: "Pick", body: "", items: many }],
    })
    for (const c of components) {
      if (c.component === "ChoicePanel") {
        expect((c.options as unknown[]).length).toBeLessThanOrEqual(4)
      }
    }
  })

  it("preserves the backend's respond event contract on actions", () => {
    const { components } = genUIToA2UI({
      ...base,
      actions: [
        {
          id: "send",
          label: "Send it",
          kind: "respond",
          response: "Send the brief",
          style: "primary",
        },
        {
          id: "revoke",
          label: "Remove access",
          kind: "respond",
          response: "Revoke",
          style: "destructive",
        },
      ],
    })
    const buttons = components.filter((c) => c.component === "Button")
    expect(buttons).toHaveLength(2)
    // Same event name + context keys the backend already accepts.
    expect(buttons[0].action).toEqual({
      event: {
        name: "respond",
        context: { actionId: "send", response: "Send the brief" },
      },
    })
    // Destructive maps to the tone, not to a variant the catalog lacks.
    expect(buttons[1].variant).toBe("secondary")
    expect(buttons[1].tone).toBe("destructive")
  })

  it("renders a setting control as RadioGroup or Select by option count", () => {
    const mk = (n: number) => ({
      key: "theme" as const,
      label: "Theme",
      current: "dark",
      options: Array.from({ length: n }, (_v, i) => ({
        value: `v${i}`,
        label: `L${i}`,
        description: "",
      })),
    })
    const few = genUIToA2UI({ ...base, settingControl: mk(3) })
    expect(
      few.components.find((c) => c.id === "settingControl")?.component
    ).toBe("RadioGroup")
    expect((few.data.setting as Record<string, string>).theme).toBe("dark")

    const many = genUIToA2UI({ ...base, settingControl: mk(9) })
    expect(
      many.components.find((c) => c.id === "settingControl")?.component
    ).toBe("Select")
  })

  it("stays valid across every section type at once", () => {
    const { components } = genUIToA2UI({
      ...base,
      sections: [
        { type: "text", title: "T", body: "b", items: [] },
        { type: "facts", title: "F", body: "", items: [item()] },
        { type: "checklist", title: "C", body: "", items: [item()] },
        { type: "options", title: "O", body: "", items: [item()] },
        { type: "progress", title: "P", body: "", items: [item()] },
      ],
      actions: [
        {
          id: "a",
          label: "Go",
          kind: "respond",
          response: "go",
          style: "primary",
        },
      ],
      settingControl: {
        key: "theme",
        label: "Theme",
        current: "dark",
        options: [{ value: "dark", label: "Dark", description: "" }],
      },
    })
    assertCatalogValid(components as never)
    assertRefsResolve(components as never)
  })

  it("is deterministic — the same card yields the same tree", () => {
    const card: GenUICardValue = {
      ...base,
      sections: [{ type: "facts", title: "F", body: "", items: [item()] }],
    }
    expect(JSON.stringify(genUIToA2UI(card))).toBe(
      JSON.stringify(genUIToA2UI(card))
    )
  })
})

describe("media and linked content", () => {
  it("renders a media section as a player bound to a user-owned file", () => {
    const { components } = genUIToA2UI({
      ...base,
      sections: [
        {
          type: "media",
          title: "Recording",
          body: "",
          items: [item({ fileId: "f_9" })],
          transcript: [{ timeMs: 0, text: "Hello" }],
        },
      ],
    })
    const player = components.find((c) => c.component === "MediaPlayer")
    expect(player?.fileId).toBe("f_9")
    expect(player?.transcript).toEqual([{ timeMs: 0, text: "Hello" }])
    // The model can never hand the renderer a URL to fetch.
    expect(player?.src).toBeUndefined()
    expect(player?.url).toBeUndefined()
    assertCatalogValid(components as never)
    assertRefsResolve(components as never)
  })

  it("drops media items that name no file instead of rendering a dead player", () => {
    const { components } = genUIToA2UI({
      ...base,
      sections: [
        { type: "media", title: "Recording", body: "", items: [item()] },
      ],
    })
    expect(
      components.find((c) => c.component === "MediaPlayer")
    ).toBeUndefined()
    assertRefsResolve(components as never)
  })

  it("splits a links section into file cards and external citations", () => {
    const { components } = genUIToA2UI({
      ...base,
      sections: [
        {
          type: "links",
          title: "Sources",
          body: "",
          items: [
            item({ id: "a", fileId: "f_1", label: "Brief.pdf" }),
            item({ id: "b", href: "https://arxiv.org/abs/1", label: "Paper" }),
          ],
        },
      ],
    })
    const file = components.find((c) => c.component === "FileRefCard")
    const cite = components.find((c) => c.component === "CitationChip")
    expect(file?.fileId).toBe("f_1")
    expect(cite?.href).toBe("https://arxiv.org/abs/1")
    assertCatalogValid(components as never)
    assertRefsResolve(components as never)
  })
})
