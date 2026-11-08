import { describe, expect, it } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import {
  type ArchivedSpace,
  archivedSpaceForAlias,
  archivedSpaceLabel,
  ArchivedSpacesResponseSchema,
  canArchiveAccessibleGraph,
  SpaceArchiveResultSchema,
} from "./spaceArchive"

// Shapes exactly as the backend serializes core.ArchivedSpace and
// core.SpaceArchiveResult (Go json tags).
const listBody = {
  spaces: [
    {
      appID: "client-a-9f2",
      kgID: "app_client-a-9f2_u1",
      name: "Client A",
      slug: "client-a",
      archivedAt: "2026-11-08T09:00:00Z",
      archivedBy: "u1",
      mode: "personal",
      canRestore: true,
      canRead: true,
      owned: true,
      archivedFrom: "mcp",
    },
    {
      appID: "acme-77",
      kgID: "app_acme-77_u2",
      name: "",
      slug: "acme",
      archivedAt: "2026-11-01T09:00:00Z",
      mode: "company",
      companyID: "c1",
      companySlug: "lawfirm",
      companyName: "Law Firm",
      canRestore: false,
      canRead: true,
      owned: false,
    },
  ],
}

const spaces = (): ArchivedSpace[] =>
  ArchivedSpacesResponseSchema.parse(listBody).spaces

describe("archived Spaces", () => {
  it("parses the backend list and archive results", () => {
    const [personal, company] = spaces()
    expect(personal.canRestore).toBe(true)
    expect(company.archivedBy).toBe("")
    const restored = SpaceArchiveResultSchema.parse({
      space: {
        appID: "client-a-9f2",
        kgID: "app_client-a-9f2_u1",
        name: "Client A",
        slug: "client-a-2",
        archived: false,
        changed: true,
        previousSlug: "client-a",
      },
    })
    expect(restored.space.previousSlug).toBe("client-a")
    expect(restored.space.archivedAt).toBeUndefined()
    const repeat = SpaceArchiveResultSchema.parse({
      space: {
        appID: "x",
        kgID: "app_x_u",
        name: "X",
        slug: "x",
        archived: true,
        archivedAt: "2026-11-08T09:00:00Z",
        changed: false,
      },
    })
    expect(repeat.space.changed).toBe(false)
  })

  it("matches the active alias to an archived Space", () => {
    const list = spaces()
    expect(archivedSpaceForAlias(list, "client-a-9f2")?.appID).toBe(
      "client-a-9f2"
    )
    expect(archivedSpaceForAlias(list, "lawfirm/acme")?.appID).toBe("acme-77")
    expect(archivedSpaceForAlias(list, "LawFirm/matters/acme")?.appID).toBe(
      "acme-77"
    )
    expect(archivedSpaceForAlias(list, "app_acme-77_u2")?.appID).toBe("acme-77")
    // Main, an unrelated Space, another company's same slug: no match.
    expect(archivedSpaceForAlias(list, "main")).toBeUndefined()
    expect(archivedSpaceForAlias(list, "")).toBeUndefined()
    expect(archivedSpaceForAlias(list, "other")).toBeUndefined()
    expect(archivedSpaceForAlias(list, "otherfirm/acme")).toBeUndefined()
  })

  it("labels a Space by name, then slug, then id", () => {
    const [personal, company] = spaces()
    expect(archivedSpaceLabel(personal)).toBe("Client A")
    expect(archivedSpaceLabel(company)).toBe("acme")
  })

  it("offers archive only on Spaces it applies to", () => {
    const graph = (
      over: Partial<AccessibleKnowledgeGraph>
    ): AccessibleKnowledgeGraph => ({
      alias: "client-a-9f2",
      kgID: "app_client-a-9f2_u1",
      appID: "client-a-9f2",
      graphSlug: "client-a",
      isMain: false,
      isCompanyMain: false,
      mode: "personal",
      role: "owner",
      canRead: true,
      canWrite: true,
      name: "Client A",
      owned: true,
      ...over,
    })
    expect(canArchiveAccessibleGraph(graph({}), true)).toBe(true)
    expect(canArchiveAccessibleGraph(graph({}), false)).toBe(false)
    expect(
      canArchiveAccessibleGraph(
        graph({ isMain: true, appID: "", alias: "main" }),
        true
      )
    ).toBe(false)
    expect(
      canArchiveAccessibleGraph(
        graph({ isCompanyMain: true, mode: "company" }),
        true
      )
    ).toBe(false)
    expect(canArchiveAccessibleGraph(graph({ appID: "" }), true)).toBe(false)
  })
})
