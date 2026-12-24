import { readdirSync, readFileSync } from "node:fs"
import { resolve as resolvePath } from "node:path"
import { describe, expect, it } from "vitest"
import catalog from "./catalog/ditto.catalog.json"
import {
  getAtPointer,
  interpolate,
  isBinding,
  resolveString,
  setAtPointer,
} from "./runtime/dataModel"
import { runChecks } from "./runtime/surface"

const rendererSource = readFileSync(
  resolvePath(__dirname, "render/A2UIRenderer.tsx"),
  "utf8"
)

describe("catalog", () => {
  it("declares the A2UI v0.9 identity fields", () => {
    expect(catalog.catalogId).toBe(catalog.$id)
    expect(catalog.catalogId).toMatch(/^https:\/\//)
    expect(catalog.title).toBeTruthy()
  })

  it("has a renderer case for every component", () => {
    const missing = Object.keys(catalog.components).filter(
      (name) => !rendererSource.includes(`case "${name}":`)
    )
    expect(missing).toEqual([])
  })

  it("every component declares its own const type and required fields", () => {
    for (const [name, schema] of Object.entries(catalog.components)) {
      const branches = (schema as unknown as { allOf: Record<string, never>[] })
        .allOf
      const own = branches.at(-1) as unknown as {
        properties: Record<string, { const?: string }>
        required?: string[]
      }
      expect(own.properties.component.const, `${name} const`).toBe(name)
      expect(own.required, `${name} required`).toContain("component")
    }
  })

  it("exposes no colour or free-form styling property to agents", () => {
    // The Monochrome Rule is enforced structurally: if an agent cannot express
    // a colour or a raw dimension, it cannot emit off-brand UI.
    const banned = new Set([
      "color",
      "colour",
      "background",
      "backgroundColor",
      "fill",
      "gradient",
      "shadow",
      "fontSize",
      "fontFamily",
      "fontWeight",
      "margin",
      "width",
      "height",
      "className",
      "class",
      "style",
      "css",
    ])
    for (const [name, schema] of Object.entries(catalog.components)) {
      const own = (
        schema as unknown as { allOf: Record<string, never>[] }
      ).allOf.at(-1) as unknown as {
        properties: Record<string, { $ref?: string }>
      }
      for (const [prop, def] of Object.entries(own.properties)) {
        expect(banned.has(prop), `${name}.${prop} is free-form styling`).toBe(
          false
        )
        // Spacing is allowed, but ONLY through the constrained Gap enum, so an
        // agent can pick a design-system step and never an arbitrary value.
        if (prop === "gap" || prop === "padding") {
          expect(def.$ref, `${name}.${prop} must $ref Gap`).toBe("#/$defs/Gap")
        }
      }
    }
  })

  it("restricts the destructive tone to removal-capable components", () => {
    const allowed = new Set([
      "Text",
      "Button",
      "IconButton",
      "Switch",
      "Callout",
    ])
    for (const [name, schema] of Object.entries(catalog.components)) {
      const own = (
        schema as unknown as { allOf: Record<string, never>[] }
      ).allOf.at(-1) as unknown as {
        properties: Record<string, { enum?: string[] }>
      }
      const tone = own.properties.tone
      if (tone?.enum?.includes("destructive")) {
        expect(allowed.has(name), `${name} should not offer destructive`).toBe(
          true
        )
      }
    }
  })

  it("caps ChoicePanel at four options", () => {
    const own = (
      catalog.components.ChoicePanel as { allOf: unknown[] }
    ).allOf.at(-1) as {
      properties: { options: { maxItems: number; minItems: number } }
    }
    expect(own.properties.options.maxItems).toBe(4)
    expect(own.properties.options.minItems).toBe(2)
  })

  it("requires honesty fields on permission and returning-work cards", () => {
    const required = (name: string) =>
      (
        (catalog.components as unknown as Record<string, { allOf: unknown[] }>)[
          name
        ].allOf.at(-1) as { required: string[] }
      ).required

    // A permission asked without benefit, scope, processing, and a way to
    // decline is not an honest request.
    expect(required("PermissionCard")).toEqual(
      expect.arrayContaining([
        "benefit",
        "dataUsed",
        "processing",
        "preview",
        "denyAction",
      ])
    )
    expect(required("WhatsNextItem")).toEqual(
      expect.arrayContaining(["consequence", "source", "status"])
    )
    // A list must say something when it is empty.
    expect(required("List")).toContain("emptyState")
    expect(required("EmptyState")).toContain("body")
  })

  it("keeps the composer grammar fixed", () => {
    const own = (catalog.components.Composer as { allOf: unknown[] }).allOf.at(
      -1
    ) as { properties: Record<string, unknown> }
    // No property may reorder or relabel the plus/text/send arrangement.
    for (const key of Object.keys(own.properties)) {
      expect(key).not.toMatch(/order|layout|align|reverse|variant/i)
    }
  })
})

describe("data model", () => {
  const data = {
    user: { name: "Alan", tags: ["a", "b"] },
    items: [{ title: "First" }, { title: "Second" }],
    "odd/key": 1,
  }

  it("reads absolute JSON pointers", () => {
    expect(getAtPointer(data, "/user/name")).toBe("Alan")
    expect(getAtPointer(data, "/items/1/title")).toBe("Second")
    expect(getAtPointer(data, "/nope/deep")).toBeUndefined()
  })

  it("unescapes ~1 and ~0 per RFC 6901", () => {
    expect(getAtPointer(data, "/odd~1key")).toBe(1)
  })

  it("resolves relative pointers within a scope", () => {
    expect(getAtPointer(data, "title", "/items/0")).toBe("First")
  })

  it("never walks the prototype chain from agent input", () => {
    expect(getAtPointer(data, "/user/constructor")).toBeUndefined()
    expect(getAtPointer(data, "/__proto__/polluted")).toBeUndefined()
    // `getAtPointer` reads the key before applying the own-property guard (so
    // Solid's store proxy registers a dependency on paths that do not exist
    // yet). Inherited members must still resolve to undefined despite that.
    expect(getAtPointer(data, "/user/toString")).toBeUndefined()
    expect(getAtPointer(data, "/user/valueOf")).toBeUndefined()
    expect(getAtPointer(data, "/user/hasOwnProperty")).toBeUndefined()
  })

  it("sets values immutably and creates containers", () => {
    const next = setAtPointer(data, "/user/name", "Seby")
    expect(next).not.toBe(data)
    expect(getAtPointer(next, "/user/name")).toBe("Seby")
    expect(getAtPointer(data, "/user/name")).toBe("Alan")

    const created = setAtPointer({}, "/a/b/c", 5)
    expect(getAtPointer(created, "/a/b/c")).toBe(5)
  })

  it("preserves arrays when writing by index", () => {
    const next = setAtPointer(data, "/items/0/title", "Changed")
    expect(Array.isArray((next as typeof data).items)).toBe(true)
    expect(getAtPointer(next, "/items/1/title")).toBe("Second")
  })

  it("interpolates absolute and relative templates", () => {
    expect(interpolate("Hi, ${/user/name}!", data)).toBe("Hi, Alan!")
    expect(interpolate("${title}", data, "/items/1")).toBe("Second")
    expect(interpolate("no tokens", data)).toBe("no tokens")
    expect(interpolate("${/missing}", data)).toBe("")
  })

  it("distinguishes bindings from literals", () => {
    expect(isBinding({ path: "/a" })).toBe(true)
    expect(isBinding("/a")).toBe(false)
    expect(resolveString({ path: "/user/name" }, data)).toBe("Alan")
    expect(resolveString("literal", data)).toBe("literal")
  })
})

describe("validation", () => {
  const data = { form: { email: "", name: "Alan" } }

  it("returns the first failing message", () => {
    const message = runChecks(
      [
        {
          call: "required",
          args: { value: { path: "/form/email" } },
          message: "Email is required.",
        },
      ],
      data
    )
    expect(message).toBe("Email is required.")
  })

  it("passes when checks are satisfied", () => {
    expect(
      runChecks(
        [
          {
            call: "required",
            args: { value: { path: "/form/name" } },
            message: "Name is required.",
          },
        ],
        data
      )
    ).toBeUndefined()
  })

  it("ignores a malformed agent regex instead of blocking the user", () => {
    expect(
      runChecks(
        [
          {
            call: "regex",
            args: { value: { path: "/form/name" }, pattern: "([" },
            message: "bad",
          },
        ],
        data
      )
    ).toBeUndefined()
  })
})

/** Every bridge: the code that turns a backend payload into catalog trees. */
function bridgeSources(): string {
  const dir = resolvePath(__dirname, "bridge")
  return readdirSync(dir)
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .map((name) => readFileSync(resolvePath(dir, name), "utf8"))
    .join("\n")
}

describe("demo scenes validate against the catalog", () => {
  // The showcase is also a conformance fixture: if a scene uses a component or
  // icon the catalog does not define, an agent emitting the same thing would
  // break too. This caught a stale `icon: "bolt"` after the icon set changed.
  const demoSource = readFileSync(
    resolvePath(__dirname, "A2UIDemo.tsx"),
    "utf8"
  )
  const known = new Set(Object.keys(catalog.components))
  const icons = new Set(catalog.$defs.IconName.enum as string[])

  it("uses only catalog component types", () => {
    const used = [...demoSource.matchAll(/component:\s*"([A-Za-z]+)"/g)].map(
      (m) => m[1]
    )
    expect(used.length).toBeGreaterThan(20)
    const unknown = [...new Set(used)].filter((name) => !known.has(name))
    // The Guardrails scene intentionally includes one bogus type.
    expect(unknown).toEqual(["MarketingHeroGradient"])
  })

  it("declares honestly which components the product can emit", () => {
    // The catalog listed 47 components while the bridges emitted 21, and
    // nothing said so — half the vocabulary was aspirational and a reader had
    // no way to tell which half. `x-reach` states it per component and this
    // test keeps the claim true in BOTH directions: wire a component up and
    // the annotation must change; drop one and it must change back.
    const bridges = bridgeSources()
    const emittable = new Set(
      [...bridges.matchAll(/component:\s*"([A-Za-z]+)"/g)].map((m) => m[1])
    )
    for (const [name, schema] of Object.entries(catalog.components)) {
      const reach = (schema as unknown as { "x-reach"?: string })["x-reach"]
      expect(reach, `${name} must declare x-reach`).toMatch(
        /^(product|library)$/
      )
      expect(reach, `${name} reach is wrong`).toBe(
        emittable.has(name) ? "product" : "library"
      )
    }
  })

  it("shows every component the product can actually emit", () => {
    // This direction was missing: the suite only checked demo -> catalog
    // ("does the demo use anything unknown?"), never catalog -> demo. Three
    // components were added with renderers and tests and no scene, and nothing
    // complained. A component a bridge can emit MUST be visible somewhere a
    // human reviews.
    const used = new Set(
      [...demoSource.matchAll(/component:\s*"([A-Za-z]+)"/g)].map((m) => m[1])
    )
    const bridges = bridgeSources()
    const emittable = new Set(
      [...bridges.matchAll(/component:\s*"([A-Za-z]+)"/g)].map((m) => m[1])
    )
    const missing = [...emittable].filter((name) => !used.has(name)).sort()
    expect(missing, "emittable but absent from the demo").toEqual([])
  })

  it("uses only catalog icon names", () => {
    const used = [...demoSource.matchAll(/icon:\s*"([a-z]+)"/g)].map(
      (m) => m[1]
    )
    const unknown = [...new Set(used)].filter((name) => !icons.has(name))
    expect(unknown).toEqual([])
  })

  it("references only ids that exist within each scene", () => {
    // Cheap structural check: every `template`/`child` string id in the demo
    // should be declared as an `id` somewhere.
    const declared = new Set(
      [...demoSource.matchAll(/\bid:\s*"([\w-]+)"/g)].map((m) => m[1])
    )
    const referenced = [
      ...demoSource.matchAll(
        /\b(?:child|template|emptyState|preview|detail|leading|trailing|action):\s*"([\w-]+)"/g
      ),
    ].map((m) => m[1])
    const dangling = [...new Set(referenced)].filter((id) => !declared.has(id))
    // The Guardrails scene intentionally references one missing id.
    expect(dangling).toEqual(["does-not-exist"])
  })
})

describe("monochrome token bridge", () => {
  const css = readFileSync(resolvePath(__dirname, "a2ui.css"), "utf8")

  it("rebinds the Tailwind --color-* namespace, not just the bare tokens", () => {
    // Regression guard: luma is built from Tailwind utilities, which resolve
    // `--color-primary`. Binding only `--primary` let the app's blue leak into
    // generated UI and silently broke the Monochrome Rule.
    for (const token of [
      "--color-primary",
      "--color-primary-foreground",
      "--color-background",
      "--color-foreground",
      "--color-muted",
      "--color-muted-foreground",
      "--color-border",
      "--color-destructive",
    ]) {
      expect(css, `${token} must be rebound`).toContain(`${token}:`)
    }
  })

  it("derives the palette from the V2 token system, not local values", () => {
    // The V2 shell owns the palette (src/components/shell/tokens.css). Every
    // material token must reference --app-*, so a shell retheme carries into
    // generated UI automatically instead of drifting.
    for (const token of [
      "--ditto-canvas",
      "--ditto-surface",
      "--ditto-raised",
      "--ditto-ink",
      "--ditto-muted",
      "--ditto-line",
      "--ditto-destructive",
      "--ditto-action",
    ]) {
      const declaration = css.match(new RegExp(`\\${token}:\\s*([^;]+);`))?.[1]
      expect(declaration, `${token} must be declared`).toBeTruthy()
      expect(declaration, `${token} must derive from --app-*`).toContain(
        "--app-"
      )
    }
    // No raw hex may define material; only OKLCH fallbacks mirroring V2.
    const hexes = [...css.matchAll(/#[0-9a-fA-F]{6}\b/g)].map((m) => m[0])
    expect(hexes).toEqual([])
  })

  it("gives conversation objects the V2 light card material", () => {
    // V2 renders rich objects in chat on the light onboarding card material in
    // BOTH shell themes; the renderer opts in via [data-chat-inline-card].
    expect(css).toContain("[data-chat-inline-card]")
    expect(css).toContain("--app-chat-card-surface")
  })

  it("keeps the surface theme scoped so the app shell is untouched", () => {
    // Every rule must be namespaced under .ditto-a2ui — no bare :root writes.
    expect(css).not.toMatch(/^\s*:root\s*\{/m)
    expect(css).toContain(".ditto-a2ui {")
  })
})

describe("generated controls meet the 44px touch target", () => {
  // AgentJobDetail's mobile a11y test used to assert `min-h-11` on each button
  // it rendered. Those controls now come from the catalog, so the guarantee
  // moves here — to the stylesheet that actually provides it — rather than
  // being dropped when the markup changed.
  const css = readFileSync(resolvePath(__dirname, "a2ui.css"), "utf8")

  it("gives buttons a 44px minimum height", () => {
    const rule = css.slice(css.indexOf(".ditto-a2ui .btn,"))
    expect(rule.slice(0, 400)).toContain("min-height: 44px")
  })

  it("gives buttons a visible focus ring", () => {
    expect(css).toContain(".ditto-a2ui .btn:focus-visible")
    expect(
      css.slice(
        css.indexOf(".ditto-a2ui .btn:focus-visible"),
        css.indexOf(".ditto-a2ui .btn:focus-visible") + 200
      )
    ).toContain("--ditto-focus-ring")
  })
})
