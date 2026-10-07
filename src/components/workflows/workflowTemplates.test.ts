import { describe, expect, it } from "vitest"
import { WorkflowTemplatesResponseSchema } from "@/api/workflowTemplates"
import fixture from "@/simulator/fixtures/workflowTemplates.json"
import { simpleStepsToSpec } from "./simpleStepSpec"
import {
  DEVELOPER_CATEGORY,
  featuredTemplates,
  searchTemplates,
  templateEditorSeed,
  templateWhen,
  workflowTemplateCategories,
} from "./workflowTemplates"

// The catalog as the backend serves it (go run ./cmd/export-workflow-templates).
const catalog = WorkflowTemplatesResponseSchema.parse(fixture)
const byId = (id: string) => {
  const found = catalog.templates.find((t) => t.id === id)
  if (!found) throw new Error(`no template ${id}`)
  return found
}

describe("the template catalog", () => {
  it("leads with everyday jobs and keeps developer templates last", () => {
    const cats = workflowTemplateCategories(
      catalog.templates,
      catalog.categories
    )
    expect(cats[0]).toBe("Everyday")
    expect(cats.at(-1)).toBe(DEVELOPER_CATEGORY)
  })

  it("features a handful of starters that need no repository", () => {
    const featured = featuredTemplates(catalog.templates)
    expect(featured.length).toBeGreaterThanOrEqual(4)
    expect(featured.length).toBeLessThanOrEqual(6)
    for (const t of featured) {
      expect(t.category).not.toBe(DEVELOPER_CATEGORY)
      // Each opens on an outline whose parts can be changed.
      expect(t.plan?.outline.length).toBeGreaterThan(0)
    }
  })

  it("never features a developer template, whatever the catalog marks", () => {
    const marked = catalog.templates.map((t) => ({
      ...t,
      featured: t.category === DEVELOPER_CATEGORY,
    }))
    const lead = featuredTemplates(marked)
    expect(lead.length).toBeGreaterThan(0)
    expect(lead.every((t) => t.category !== DEVELOPER_CATEGORY)).toBe(true)
  })

  it("falls back to the first everyday templates when none is featured", () => {
    const plain = catalog.templates.map((t) => ({ ...t, featured: undefined }))
    const lead = featuredTemplates(plain, 4)
    expect(lead).toHaveLength(4)
    expect(lead.every((t) => t.category !== DEVELOPER_CATEGORY)).toBe(true)
  })
})

describe("searchTemplates", () => {
  it("matches every word across name, outcome, description, category and apps", () => {
    const ids = (q: string) =>
      searchTemplates(catalog.templates, q).map((t) => t.id)
    expect(ids("meal")).toContain("weekly-meal-plan")
    expect(ids("shopping list")).toContain("weekly-meal-plan")
    expect(ids("money")).toContain("bills-and-subscriptions")
    expect(ids("gmail customer")).toEqual(["customer-emails"])
    expect(ids("  ")).toHaveLength(catalog.templates.length)
    expect(ids("zzzz")).toEqual([])
  })
})

describe("templateWhen", () => {
  it("says a schedule in words, and nothing for one started by hand", () => {
    expect(templateWhen(byId("weekly-meal-plan"))).toBe(
      "Weekly on Sun at 10:00 AM"
    )
    expect(templateWhen(byId("gift-ideas"))).toBeUndefined()
  })
})

describe("templateEditorSeed", () => {
  it("opens a template written as a plan in the simple editor, with its plan", () => {
    const t = byId("weekly-meal-plan")
    const seed = templateEditorSeed(t)
    expect(seed.advancedSpec).toBeUndefined()
    expect(seed.name).toBe("Weekly meal plan")
    expect(seed.steps).toHaveLength(3)
    expect(seed.plan).toBe(t.plan)
    expect(seed.schedule).toEqual({ runMode: "cron", cronExpr: "0 10 * * 0" })
    // What the editor saves is what the catalog served: the backend keeps the
    // plan only while the saved steps are the ones it assembles into.
    const saved = simpleStepsToSpec(
      (seed.steps ?? []).map((s) => ({
        ...s,
        goal: s.goal ?? "",
        script: s.script ?? "",
      }))
    )
    t.spec.steps.forEach((served, i) => {
      expect(saved[i].name).toBe(served.name)
      expect(saved[i].kind).toBe(served.kind)
      expect(saved[i].goal ?? "").toBe(served.goal ?? "")
      expect(saved[i].script ?? "").toBe(served.script ?? "")
      expect(saved[i].allowedTools ?? []).toEqual(served.allowedTools ?? [])
    })
  })

  it("keeps a watch on the outline: its delivery still only runs when there is something to tell", () => {
    const t = byId("follow-up-tracker")
    const seed = templateEditorSeed(t)
    expect(seed.advancedSpec).toBeUndefined()
    const condition = t.spec.steps.at(-1)?.condition
    expect(condition).toBeTruthy()
    expect(seed.steps?.at(-1)?.condition).toEqual(condition)
  })

  it("does not schedule a template whose schedule names no time", () => {
    const t = byId("weekly-meal-plan")
    for (const cronExpr of ["", "   "]) {
      const blank = { ...t, schedule: { cronExpr } }
      expect(templateEditorSeed(blank).schedule).toBeUndefined()
      // The card agrees with the editor.
      expect(templateWhen(blank)).toBeUndefined()
    }
    expect(
      templateEditorSeed({ ...t, schedule: undefined }).schedule
    ).toBeUndefined()
  })

  it("carries what the person has to fill in", () => {
    const seed = templateEditorSeed(byId("price-watch"))
    expect(seed.inputs?.map((i) => i.name)).toEqual(["item", "target_price"])
  })

  it("opens every everyday template on an outline, with its plan", () => {
    const everyday = catalog.templates.filter(
      (t) => t.category !== DEVELOPER_CATEGORY
    )
    expect(everyday.length).toBeGreaterThan(30)
    for (const t of everyday) {
      const seed = templateEditorSeed(t)
      expect(seed.advancedSpec, t.id).toBeUndefined()
      expect(seed.plan?.outline.length, t.id).toBeGreaterThan(0)
    }
  })

  it("keeps the step that reads the web apart from the one that reads your notes", () => {
    const seed = templateEditorSeed(byId("deep-research-briefing"))
    expect(seed.steps?.map((s) => s.name)).toEqual([
      "Search and read the sources",
      "Recall your notes on it",
      "Write the briefing",
      "Save the briefing",
    ])
    const [web, notes] = seed.steps ?? []
    expect(web.allowedTools).toEqual(["search_web", "read_links"])
    expect(web.autoApproveTools).toEqual(["read_links"])
    expect(notes.script).not.toContain("read_links")
  })

  it("carries a usual value, so a scheduled template can run without being asked", () => {
    const inputs = templateEditorSeed(byId("spreadsheet-digest")).inputs ?? []
    const range = inputs.find((i) => i.name === "range")
    expect(range?.default).toBe("Sheet1!A1:Z500")
    expect(range?.required).toBe(false)
    expect(inputs.find((i) => i.name === "spreadsheet_id")?.required).toBe(true)
  })

  it("opens a template that branches in the graph editor, as it is", () => {
    const t = byId("research-with-depth-routing")
    const seed = templateEditorSeed(t)
    expect(seed.steps).toBeUndefined()
    expect(seed.advancedSpec).toBe(t.spec)
  })

  it("opens a not-yet-connected template as it will be once the app is connected", () => {
    const t = byId("customer-emails")
    expect(t.ready).toBe(false)
    expect(t.missing.map((m) => m.app)).toEqual(["Gmail"])
    expect(templateEditorSeed(t).steps?.length).toBeGreaterThan(0)
    expect(t.outline.length).toBeGreaterThan(0)
  })
})
