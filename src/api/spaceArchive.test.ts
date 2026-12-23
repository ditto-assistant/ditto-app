import { beforeEach, describe, expect, it, vi } from "vitest"

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: fetchMock }))

import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import {
  type ArchivedSpace,
  archivedSpaceForAlias,
  archivedSpaceLabel,
  ArchivedSpacesResponseSchema,
  canArchiveAccessibleGraph,
  listAllArchivedSpaces,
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
    // The groups between organization and Space cannot be checked against
    // the archived record, so a deeper path names nothing.
    expect(archivedSpaceForAlias(list, "LawFirm/matters/acme")).toBeUndefined()
    expect(
      archivedSpaceForAlias(list, "lawfirm/wrongpath/acme")
    ).toBeUndefined()
    expect(archivedSpaceForAlias(list, "app_acme-77_u2")?.appID).toBe("acme-77")
    // Main, an unrelated Space, another company's same slug: no match.
    expect(archivedSpaceForAlias(list, "main")).toBeUndefined()
    expect(archivedSpaceForAlias(list, "")).toBeUndefined()
    expect(archivedSpaceForAlias(list, "other")).toBeUndefined()
    expect(archivedSpaceForAlias(list, "otherfirm/acme")).toBeUndefined()
    // Older personal links used the slug.
    expect(archivedSpaceForAlias(list, "client-a")?.appID).toBe("client-a-9f2")
    // `@handle` and `handle` are the same alias.
    expect(archivedSpaceForAlias(list, "@client-a")?.appID).toBe("client-a-9f2")
    expect(archivedSpaceForAlias(list, "@lawfirm/acme")?.appID).toBe("acme-77")
  })

  it("matches nothing when a nested alias fits two archived Spaces", () => {
    const list = spaces()
    const twin: ArchivedSpace = {
      ...list[1],
      appID: "acme-88",
      kgID: "app_acme-88_u2",
      parentAppID: "other-parent",
    }
    const both = [...list, twin]
    expect(archivedSpaceForAlias(both, "lawfirm/clients/acme")).toBeUndefined()
    expect(archivedSpaceForAlias(both, "lawfirm/acme")).toBeUndefined()
    // An exact id still finds the right one.
    expect(archivedSpaceForAlias(both, "acme-88")?.appID).toBe("acme-88")
  })

  it("matches nothing when an exact id fits two archived Spaces, even if a slug fits a third", () => {
    const [base] = spaces()
    const byAppID: ArchivedSpace = {
      ...base,
      appID: "wanted",
      kgID: "app_wanted_u1",
      slug: "first",
    }
    const byKgID: ArchivedSpace = {
      ...base,
      appID: "second-1",
      kgID: "wanted",
      slug: "second",
    }
    const bySlug: ArchivedSpace = {
      ...base,
      appID: "third-1",
      kgID: "app_third-1_u1",
      slug: "wanted",
    }
    expect(
      archivedSpaceForAlias([byAppID, byKgID, bySlug], "wanted")
    ).toBeUndefined()
    // One exact match still wins over a slug match.
    expect(archivedSpaceForAlias([byAppID, bySlug], "wanted")?.appID).toBe(
      "wanted"
    )
  })

  it("matches nothing for a bare slug on a company Space with no company slug", () => {
    const company = ArchivedSpacesResponseSchema.parse({
      spaces: [{ ...listBody.spaces[1], companySlug: undefined }],
    }).spaces
    expect(company[0].companySlug).toBeUndefined()
    expect(archivedSpaceForAlias(company, "acme")).toBeUndefined()
    expect(archivedSpaceForAlias(company, "lawfirm/acme")).toBeUndefined()
    // Its id is still exact.
    expect(archivedSpaceForAlias(company, "acme-77")?.appID).toBe("acme-77")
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
    // A Space another app provisioned for the user.
    expect(canArchiveAccessibleGraph(graph({ owned: false }), true)).toBe(false)
    // An organization Space the user manages without owning the organization.
    expect(
      canArchiveAccessibleGraph(
        graph({ owned: false, mode: "company", companyID: "c1" }),
        true
      )
    ).toBe(true)
  })
})

describe("listAllArchivedSpaces", () => {
  beforeEach(() => fetchMock.mockReset())

  it("follows the backend's pages until there is no next cursor", async () => {
    const [personal, company] = spaces()
    fetchMock
      .mockResolvedValueOnce({ spaces: [personal], nextCursor: "c/1+=" })
      .mockResolvedValueOnce({ spaces: [company] })
    const all = await listAllArchivedSpaces()
    expect(all.map((space: ArchivedSpace) => space.appID)).toEqual([
      "client-a-9f2",
      "acme-77",
    ])
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      "/api/v5/graphs/archived",
      "/api/v5/graphs/archived?cursor=c%2F1%2B%3D",
    ])
  })

  it("refuses to pass off a list that never ended as complete", async () => {
    fetchMock.mockResolvedValue({ spaces: [], nextCursor: "again" })
    await expect(listAllArchivedSpaces()).rejects.toThrow(/50 pages/)
    expect(fetchMock).toHaveBeenCalledTimes(50)
  })
})
