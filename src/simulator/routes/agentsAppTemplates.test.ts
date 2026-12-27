import { describe, expect, it } from "vitest"
import { AgentProjectsResponseSchema } from "@/api/agentArtifacts"
import { fetchDittoAPI } from "../mockFetchDittoAPI"
import { agentAppTemplateRoutes } from "./agentsAppTemplates"
import { agentMiscRoutes } from "./agentsMisc"
import { createRouter } from "./router"

describe("simulator app templates", () => {
  it("gives each instance its own deployed service", () => {
    const dispatch = createRouter(agentAppTemplateRoutes)
    const create = (projectDir: string) =>
      dispatch("/api/v5/app-templates/ditto-crm/instances", "POST", {
        projectDir,
        access: "space",
      })?.body as { serviceName: string; serviceUrl: string }
    const first = create("sim-crm-one")
    const second = create("sim-crm-two")
    expect(first.serviceName).toMatch(/^ditto-app-[a-f0-9]{12}$/)
    expect(second.serviceName).toMatch(/^ditto-app-[a-f0-9]{12}$/)
    expect(second.serviceName).not.toBe(first.serviceName)
    expect(second.serviceUrl).not.toBe(first.serviceUrl)
  })

  it("lists a created app among the projects, once", async () => {
    const dispatch = createRouter(agentAppTemplateRoutes)
    const create = () =>
      dispatch("/api/v5/app-templates/ditto-crm/instances", "POST", {
        projectDir: "sim-crm-listed",
        access: "space",
      })
    const app = create()?.body as { serviceUrl: string }
    expect(create()?.status).toBe(409)
    for (const path of [
      "/api/v5/artifacts/projects",
      "/api/v5/agents/main/projects",
    ]) {
      const list = await fetchDittoAPI(path, AgentProjectsResponseSchema)
      expect(
        list.ok?.projects
          .filter((entry) => entry.projectDir === "sim-crm-listed")
          .map((entry) => entry.serviceURL)
      ).toEqual([app.serviceUrl])
    }
  })

  it("refuses a folder in use and frees it when the project is deleted", () => {
    const dispatch = createRouter([
      ...agentAppTemplateRoutes,
      ...agentMiscRoutes,
    ])
    const create = (projectDir: string) =>
      dispatch("/api/v5/app-templates/ditto-crm/instances", "POST", {
        projectDir,
        access: "space",
      })?.status
    expect(create("sim-chat-agent")).toBe(409)
    expect(create("sim-crm-gone")).not.toBe(409)
    expect(create("sim-crm-gone")).toBe(409)
    dispatch("/api/v5/agents/main/projects/sim-crm-gone", "DELETE", {})
    expect(create("sim-crm-gone")).not.toBe(409)
  })
})
