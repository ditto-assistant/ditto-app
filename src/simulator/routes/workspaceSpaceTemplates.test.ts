import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { AccessibleKnowledgeGraphsResponseSchema } from "@/api/accessibleKnowledgeGraphs"
import {
  PublishTemplateResponseSchema,
  SpaceTemplateListSchema,
  SpawnResultSchema,
  TemplatePreviewSchema,
  templateSecretFindingPaths,
  UnpublishTemplateResponseSchema,
} from "@/api/spaceTemplates"
import { getErrorCode } from "@/types/errors"
import { fetchDittoAPI } from "../mockFetchDittoAPI"
import { resetSpaceTemplateSimulatorState } from "./workspaceSpaceTemplateRoutes"
import { resetWorkspaceSimulatorState } from "./workspaceState"

const networkGuard = vi.fn().mockRejectedValue(new Error("Network escaped"))

beforeEach(() => {
  resetWorkspaceSimulatorState()
  resetSpaceTemplateSimulatorState()
  networkGuard.mockClear()
  vi.stubGlobal("fetch", networkGuard)
})
afterEach(() => {
  expect(networkGuard).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

type Method = "GET" | "POST" | "DELETE"

async function ok<T extends z.ZodType>(
  url: string,
  schema: T,
  options: {
    method?: Method
    body?: unknown
    headers?: Record<string, string>
  } = {}
): Promise<z.infer<T>> {
  const result = await fetchDittoAPI(url, schema, options)
  if (result.err) throw result.err
  return result.ok as z.infer<T>
}

async function refusal(
  url: string,
  method: Method,
  body?: unknown,
  headers?: Record<string, string>
) {
  const result = await fetchDittoAPI(url, z.unknown(), {
    method,
    body,
    headers,
  })
  return result.err
}

describe("simulator space templates", () => {
  it("lists a private, an organization and a retired template, all parsing", async () => {
    const { templates } = await ok(
      "/api/v5/space-templates",
      SpaceTemplateListSchema
    )
    expect(
      templates.map((t) => [t.name, t.visibility, t.retired, t.spawnable])
    ).toEqual([
      ["Customer onboarding", "company", false, true],
      ["Research desk", "private", false, true],
      ["Writing room", "private", true, false],
    ])
    expect(templates[0].companyName).toBe("Omni Aura")
    expect(templates[1].sourceSpace?.appID).toBe("sim-research")
  })

  it("previews a template with agents, docs, apps and what is not copied", async () => {
    const preview = await ok(
      "/api/v5/space-templates/sim-template-research",
      TemplatePreviewSchema
    )
    expect(preview.agents.length).toBeGreaterThan(0)
    expect(preview.docs.length).toBeGreaterThan(0)
    expect(preview.schedules.every((s) => s.startsPaused)).toBe(true)
    expect(preview.connectorRequirements[0].label).toBe("Notion")
    expect(preview.excluded.length).toBeGreaterThan(0)
    expect(
      getErrorCode(await refusal("/api/v5/space-templates/missing", "GET"))
    ).toBe("template_not_found")
  })

  it("dry-runs, publishes, reports unchanged and retires a template", async () => {
    const body = { spaceAppId: "subnet", visibility: "company" }
    const dry = await ok(
      "/api/v5/space-templates",
      PublishTemplateResponseSchema,
      {
        method: "POST",
        body: { ...body, dryRun: true },
      }
    )
    expect(dry.dryRun).toBe(true)
    expect(dry.template).toBeUndefined()
    let list = await ok("/api/v5/space-templates", SpaceTemplateListSchema)
    expect(list.templates.some((t) => t.sourceSpace?.appID === "subnet")).toBe(
      false
    )

    const published = await ok(
      "/api/v5/space-templates",
      PublishTemplateResponseSchema,
      { method: "POST", body }
    )
    expect(published).toMatchObject({
      dryRun: false,
      version: 1,
      unchanged: false,
    })
    const again = await ok(
      "/api/v5/space-templates",
      PublishTemplateResponseSchema,
      { method: "POST", body }
    )
    expect(again.unchanged).toBe(true)

    const retired = await ok(
      `/api/v5/space-templates/${published.template!.id}`,
      UnpublishTemplateResponseSchema,
      { method: "DELETE" }
    )
    expect(retired.template.retired).toBe(true)
    list = await ok("/api/v5/space-templates", SpaceTemplateListSchema)
    expect(
      list.templates.find((t) => t.id === published.template!.id)?.spawnable
    ).toBe(false)
  })

  it("refuses organization sharing for a personal Space and secret-shaped text", async () => {
    expect(
      getErrorCode(
        await refusal("/api/v5/space-templates", "POST", {
          spaceAppId: "sim-writing",
          visibility: "company",
        })
      )
    ).toBe("template_company_visibility_unavailable")
    const secret = await refusal("/api/v5/space-templates", "POST", {
      spaceAppId: "sim-writing",
      visibility: "private",
      description: "token sk-live-123",
      dryRun: true,
    })
    expect(templateSecretFindingPaths(secret)).toEqual(["space.description"])
  })

  it("creates a Space from a template that the Space list then includes", async () => {
    const result = await ok(
      "/api/v5/space-templates/sim-template-research/spawn",
      SpawnResultSchema,
      {
        method: "POST",
        body: { name: "Research copy" },
        headers: { "Idempotency-Key": "key-1" },
      }
    )
    expect(result.space.name).toBe("Research copy")
    expect(result.created.schedules.every((s) => s.paused)).toBe(true)
    const graphs = await ok(
      "/api/v5/knowledge-graphs",
      AccessibleKnowledgeGraphsResponseSchema
    )
    expect(
      graphs.knowledgeGraphs.some((g) => g.appID === result.space.appID)
    ).toBe(true)
    expect(
      getErrorCode(
        await refusal(
          "/api/v5/space-templates/sim-template-writing/spawn",
          "POST",
          {},
          { "Idempotency-Key": "key-retired" }
        )
      )
    ).toBe("template_retired")
  })

  it("replays a spawn retried with its Idempotency-Key, as the backend does", async () => {
    const url = "/api/v5/space-templates/sim-template-research/spawn"
    const send = (body: unknown, key: string) =>
      ok(url, SpawnResultSchema, {
        method: "POST",
        body,
        headers: { "Idempotency-Key": key },
      })
    const first = await send({ name: "Twice", version: 1 }, "key-replay")
    const again = await send({ name: "Twice", version: 1 }, "key-replay")
    expect(again.replayed).toBe(true)
    expect(again.space.appID).toBe(first.space.appID)
    expect(first.template.version).toBe(1)
    const graphs = await ok(
      "/api/v5/knowledge-graphs",
      AccessibleKnowledgeGraphsResponseSchema
    )
    expect(
      graphs.knowledgeGraphs.filter((g) => g.appID === first.space.appID)
    ).toHaveLength(1)
    expect(
      getErrorCode(
        await refusal(
          url,
          "POST",
          { name: "Other" },
          {
            "Idempotency-Key": "key-replay",
          }
        )
      )
    ).toBe("idempotency_conflict")
    expect(getErrorCode(await refusal(url, "POST", { name: "No key" }))).toBe(
      "idempotency_key_required"
    )
  })
})
