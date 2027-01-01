import { describe, expect, it } from "vitest"
import type { AgentSkill } from "@/api/agentSkills"
import { mergeAgentSkills } from "./mergeAgentSkills"

const skill = (name: string, change: Partial<AgentSkill> = {}): AgentSkill => ({
  name,
  description: "",
  markdown: `About ${name}`,
  requiredApps: [],
  enabled: true,
  ...change,
})
const a = skill("a")
const b = skill("b")
const mineA = skill("a", { markdown: "Mine" })
const theirA = skill("a", { markdown: "Theirs" })

describe("mergeAgentSkills", () => {
  it.each([
    ["adds from both places", [a, b], [a], [a, skill("c")], ["a", "c", "b"]],
    [
      "a removal elsewhere of a skill left alone here",
      [a, b],
      [a, b],
      [b],
      ["b"],
    ],
    [
      "a removal here of a skill left alone elsewhere",
      [b],
      [a, b],
      [a, b],
      ["b"],
    ],
    ["a removal in both places", [b], [a, b], [b], ["b"]],
    ["the same skill added in both places", [a, b], [a], [a, b], ["a", "b"]],
    ["a rename here", [skill("z"), b], [a, b], [a, b], ["b", "z"]],
  ])("keeps %s", (_, mine, opened, latest, names) => {
    const merged = mergeAgentSkills({ mine, opened, latest })
    expect(merged.skills.map((s) => s.name)).toEqual(names)
    expect(merged.conflicts).toEqual([])
  })

  it("keeps edits to different skills", () => {
    const theirB = skill("b", { enabled: false })
    expect(
      mergeAgentSkills({
        mine: [mineA, b],
        opened: [a, b],
        latest: [a, theirB],
      })
    ).toEqual({ skills: [mineA, theirB], conflicts: [] })
  })

  it.each([
    { enabled: false },
    { description: "New" },
    { requiredApps: ["gmail"] },
  ])("sees a change of %o elsewhere", (change) => {
    expect(
      mergeAgentSkills({
        mine: [mineA],
        opened: [a],
        latest: [skill("a", change)],
      }).conflicts
    ).toEqual([{ name: "a", goneHere: false }])
  })

  it.each([
    ["edited in both places", [mineA], [a], [theirA], [mineA], false],
    ["added differently in both places", [mineA], [], [theirA], [mineA], false],
    ["edited here, removed elsewhere", [mineA], [a], [], [mineA], false],
    ["removed here, edited elsewhere", [], [a], [theirA], [], true],
  ])("asks about a skill %s", (_, mine, opened, latest, skills, goneHere) => {
    expect(mergeAgentSkills({ mine, opened, latest })).toEqual({
      skills,
      conflicts: [{ name: "a", goneHere }],
    })
  })
})
