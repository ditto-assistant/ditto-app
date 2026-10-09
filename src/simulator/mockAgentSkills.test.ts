import { describe, expect, it } from "vitest"
import { handleMockAgentSkills } from "./mockAgentSkills"

describe("simulator agent skills", () => {
  it("persists a scoped catalog, rejects stale revisions and keeps import a draft", () => {
    const path = "/api/v5/chat-agents/main/skills"
    const imported = handleMockAgentSkills(path + "/import", {
      method: "POST",
      body: {
        text: "---\nname: weekly-review\ndescription: Review the week\nrequiredApps: [jira]\n---\nUse Jira",
      },
    })
    expect(imported?.status).toBe(200)
    expect(handleMockAgentSkills(path)?.body).toMatchObject({
      scope: { kgId: "sim-personal-main-kg" },
      skills: [],
      revision: 0,
    })
    expect(
      handleMockAgentSkills(path, {
        method: "PUT",
        body: { skills: [imported?.body], revision: 0 },
      })?.status
    ).toBe(200)
    expect(
      handleMockAgentSkills(path, {
        method: "PUT",
        body: { skills: [], revision: 0 },
      })?.status
    ).toBe(409)
    expect(
      handleMockAgentSkills(path + "?kg=app_sim_research")?.body
    ).toMatchObject({ skills: [], revision: 0 })
  })
})
