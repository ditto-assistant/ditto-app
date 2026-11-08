import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  rawTemplatePreview,
  rawTemplateSummary,
} from "@/test/spaceTemplateFixtures"
import { parseDittoErrorResponse } from "@/lib/fetchDittoAPI"
import { DittoHTTPError, ResponseValidationError } from "@/types/errors"
import {
  getSpaceTemplate,
  listSpaceTemplates,
  publishSpaceTemplate,
  SpaceTemplateListSchema,
  spawnSpaceTemplate,
  TemplatePreviewSchema,
  templateSecretFindingCount,
  templateSecretFindingPaths,
  unpublishSpaceTemplate,
} from "./spaceTemplates"

const fetchHeaders = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: fetchHeaders,
  fetchWithDittoHeadersForUser: fetchHeaders,
  waitForAuthReady: vi.fn(),
}))

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })

const lastRequest = () => {
  const [url, init] = fetchHeaders.mock.calls.at(-1) as [string, RequestInit]
  return {
    url,
    method: init.method,
    headers: init.headers as Record<string, string>,
    body: init.body ? JSON.parse(String(init.body)) : undefined,
  }
}

beforeEach(() => fetchHeaders.mockReset())

describe("space template schemas", () => {
  it("parses a full preview the way the contract describes it", () => {
    const preview = TemplatePreviewSchema.parse(rawTemplatePreview())
    expect(preview.template.id).toBe("tpl-research")
    expect(preview.agents[0]).toMatchObject({
      name: "Research lead",
      toolAccess: "limited",
      approvalToolCount: 1,
      instructions: [{ title: "Cite every source" }],
    })
    expect(preview.schedules[0].startsPaused).toBe(true)
    expect(preview.connectorRequirements[0].label).toBe("Notion")
    expect(preview.excluded).toHaveLength(2)
  })

  it("reads Go's null slices and missing optional fields as empty", () => {
    const preview = TemplatePreviewSchema.parse(
      rawTemplatePreview({
        agents: null,
        docs: null,
        workflows: null,
        schedules: null,
        connectorRequirements: null,
        excluded: null,
        template: rawTemplateSummary({
          sourceSpace: null,
          description: null,
          counts: null,
        }),
      })
    )
    expect(preview.agents).toEqual([])
    expect(preview.excluded).toEqual([])
    expect(preview.template.sourceSpace).toBeUndefined()
    expect(preview.template.description).toBe("")
    expect(preview.template.counts.agents).toBe(0)
    expect(
      SpaceTemplateListSchema.parse({ templates: null }).templates
    ).toEqual([])
  })

  it("rejects a summary without an id or with an unknown visibility", () => {
    expect(
      SpaceTemplateListSchema.safeParse({
        templates: [rawTemplateSummary({ id: undefined })],
      }).success
    ).toBe(false)
    expect(
      SpaceTemplateListSchema.safeParse({
        templates: [rawTemplateSummary({ visibility: "public" })],
      }).success
    ).toBe(false)
  })
})

describe("space template requests", () => {
  it("lists templates", async () => {
    fetchHeaders.mockResolvedValue(json({ templates: [rawTemplateSummary()] }))
    const result = await listSpaceTemplates()
    expect(result.ok?.templates[0].name).toBe("Research desk")
    expect(lastRequest().url).toMatch(/\/api\/v5\/space-templates$/)
  })

  it("turns a malformed response into a validation error, not data", async () => {
    fetchHeaders.mockResolvedValue(
      json({ template: rawTemplateSummary(), version: "two" })
    )
    const result = await getSpaceTemplate("tpl-research")
    expect(result.ok).toBeUndefined()
    expect(result.err).toBeInstanceOf(ResponseValidationError)
  })

  it("previews one template by its encoded id", async () => {
    fetchHeaders.mockResolvedValue(json(rawTemplatePreview()))
    await getSpaceTemplate("tpl/odd id")
    expect(lastRequest().url).toMatch(
      /\/api\/v5\/space-templates\/tpl%2Fodd%20id$/
    )
  })

  it("publishes with the dry-run flag in the body", async () => {
    fetchHeaders.mockResolvedValue(
      json({ dryRun: true, preview: rawTemplatePreview() })
    )
    const result = await publishSpaceTemplate({
      spaceAppId: "app-research",
      visibility: "private",
      dryRun: true,
    })
    expect(result.ok?.dryRun).toBe(true)
    expect(result.ok?.template).toBeUndefined()
    expect(lastRequest()).toMatchObject({
      method: "POST",
      body: { spaceAppId: "app-research", visibility: "private", dryRun: true },
    })
  })

  it("unpublishes with DELETE", async () => {
    fetchHeaders.mockResolvedValue(
      json({
        template: rawTemplateSummary({ retired: true, spawnable: false }),
      })
    )
    const result = await unpublishSpaceTemplate("tpl-research")
    expect(result.ok?.template.retired).toBe(true)
    expect(lastRequest().method).toBe("DELETE")
  })

  it("sends the Idempotency-Key header with a spawn", async () => {
    fetchHeaders.mockResolvedValue(
      json({
        replayed: false,
        space: { appID: "app-new", name: "Copy" },
        template: { id: "tpl-research", name: "Research desk", version: 2 },
        created: null,
        connectorRequirements: null,
      })
    )
    const result = await spawnSpaceTemplate(
      "tpl-research",
      { name: "Copy", companyId: "org-1" },
      "key-123"
    )
    expect(result.ok?.created.schedules).toEqual([])
    const request = lastRequest()
    expect(request.url).toMatch(
      /\/api\/v5\/space-templates\/tpl-research\/spawn$/
    )
    expect(request.method).toBe("POST")
    expect(request.headers["Idempotency-Key"]).toBe("key-123")
    expect(request.body).toEqual({ name: "Copy", companyId: "org-1" })
  })
})

describe("templateSecretFindingPaths", () => {
  it("reads findings from any HTTP error and counts distinct paths", () => {
    const error = new DittoHTTPError(422, "refused", {
      payload: {
        code: "template_contains_secret",
        params: {
          findings: [
            { path: 'doc "/a.md"' },
            { path: 'doc "/a.md"' },
            { path: "space" },
          ],
        },
      },
    })
    expect(templateSecretFindingPaths(error)).toEqual(['doc "/a.md"', "space"])
    expect(templateSecretFindingCount(error)).toBe(2)
  })

  const refusal = (params: unknown) =>
    parseDittoErrorResponse(
      json({}, 422),
      JSON.stringify({
        status: 422,
        message: "found sk-live-abcdef in agents[0]",
        code: "template_contains_secret",
        params,
      })
    )

  it("lists the paths only, de-duplicated", () => {
    const error = refusal({
      findings: [
        { path: "agents[0].instructions[1]", rules: ["api_key"] },
        { path: "docs[2].body", rules: ["private_key"] },
        { path: "agents[0].instructions[1]", rules: ["password"] },
      ],
    })
    expect(templateSecretFindingPaths(error)).toEqual([
      "agents[0].instructions[1]",
      "docs[2].body",
    ])
    // Distinct paths, so "and N more" never counts a path twice.
    expect(templateSecretFindingCount(error)).toBe(2)
    expect(templateSecretFindingPaths(error).join(" ")).not.toContain("sk-")
  })

  it("ignores other errors and malformed findings", () => {
    expect(templateSecretFindingPaths(refusal({ findings: "nope" }))).toEqual(
      []
    )
    expect(
      templateSecretFindingPaths(
        parseDittoErrorResponse(
          json({}, 409),
          JSON.stringify({
            status: 409,
            message: "x",
            code: "template_source_encrypted",
            params: { findings: [{ path: "a" }] },
          })
        )
      )
    ).toEqual([])
    expect(templateSecretFindingPaths(new Error("boom"))).toEqual([])
  })
})
