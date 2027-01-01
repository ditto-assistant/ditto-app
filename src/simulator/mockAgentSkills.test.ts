import { describe, expect, it, vi } from "vitest"
import {
  changeSimulatorSkillsElsewhere,
  handleMockAgentSkills,
} from "./mockAgentSkills"

describe("simulator agent skills", () => {
  it("rejects malformed IDs and normalizes headings and the Personal Main alias", () => {
    expect(handleMockAgentSkills("/api/v5/chat-agents/%/skills")?.status).toBe(
      400
    )
    const plain = handleMockAgentSkills("/api/v5/chat-agents/main/skills")
    expect(
      handleMockAgentSkills(
        "/api/v5/chat-agents/main/skills?kg=user_memories_simulator"
      )?.body
    ).toEqual(plain?.body)
    expect(
      handleMockAgentSkills(
        "/api/v5/chat-threads/main%3Auser_memories_simulator/skills?kg=user_memories_simulator"
      )?.body
    ).toEqual(plain?.body)
    expect(
      handleMockAgentSkills("/api/v5/chat-agents/main/skills/import", {
        method: "POST",
        body: { text: "# Weekly Review!\nReview." },
      })?.body
    ).toMatchObject({ name: "weekly-review" })
  })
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
  it("changes skills as another tab would, in the given space only", () => {
    const skill = {
      name: "greeting-style",
      description: "",
      markdown: "Say hello",
      requiredApps: [],
      enabled: true,
    }
    const kg = "app_sim_elsewhere"
    const agent = `main:${kg}`
    const before = handleMockAgentSkills("/api/v5/chat-agents/main/skills")
    expect(
      changeSimulatorSkillsElsewhere(agent, (s) => [...s, skill], kg)?.status
    ).toBe(200)
    expect(
      handleMockAgentSkills(
        `/api/v5/chat-agents/${encodeURIComponent(agent)}/skills?kg=${kg}`
      )?.body
    ).toMatchObject({ skills: [skill], revision: 1 })
    expect(
      handleMockAgentSkills("/api/v5/chat-agents/main/skills")?.body
    ).toEqual(before?.body)
  })
  it("doesn't change the skills of an unknown agent", () => {
    const change = vi.fn()
    expect(changeSimulatorSkillsElsewhere("nobody", change)?.status).toBe(404)
    expect(change).not.toHaveBeenCalled()
  })
})
