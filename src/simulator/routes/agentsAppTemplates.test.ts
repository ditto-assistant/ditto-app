import { describe, expect, it } from "vitest"
import { agentAppTemplateRoutes } from "./agentsAppTemplates"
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
})
