import type { AgentSkill } from "@/api/agentSkills"
import type { Recipe } from "@/api/recipes"
import { downloadBlob } from "@/lib/artifactDownloads"

/** The server's rule for skill names: lowercase words joined by hyphens. */
export const isSkillName = (name: string) =>
  name.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)

/** YAML's JSON-compatible scalars keep names/descriptions from injecting keys. */
export function skillMarkdown(skill: AgentSkill): string {
  if (skill.name.length > 64)
    throw new Error(
      "Shorten the skill name to 64 characters before downloading."
    )
  if (!isSkillName(skill.name))
    throw new Error(
      "Choose a lowercase skill name joined by hyphens before downloading."
    )
  if (
    [...skill.description].length > 400 ||
    skill.description.includes("\0") ||
    skill.markdown.includes("\0")
  )
    throw new Error(
      "Use a description of at most 400 characters and remove null characters before downloading."
    )
  if (
    skill.requiredApps.length > 16 ||
    new Set(skill.requiredApps).size !== skill.requiredApps.length ||
    skill.requiredApps.some(
      (app) => app.length > 64 || !/^[a-z0-9][a-z0-9_-]*$/.test(app)
    )
  )
    throw new Error(
      "Use unique app names such as jira or gmail before downloading."
    )
  const document = `---\nname: ${JSON.stringify(skill.name)}\ndescription: ${JSON.stringify(skill.description)}\nrequiredApps: ${JSON.stringify(skill.requiredApps)}\n---\n${skill.markdown}`
  if (!skill.markdown.trim() || new Blob([document]).size > 65536)
    throw new Error(
      "The SKILL.md must contain instructions and fit within 64 KiB. Shorten it before downloading."
    )
  return document
}

/** Only conversational guides have a faithful Markdown instruction body. */
export function guideSkill(recipe: Recipe): AgentSkill | null {
  const steps = recipe.steps ?? []
  if (
    !recipe.runsInChat ||
    steps.length !== 1 ||
    steps[0].kind !== "agentic" ||
    (recipe.edges?.length ?? 0) > 0 ||
    !steps[0].goal?.trim()
  )
    return null
  const name =
    recipe.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 64)
      .replace(/-$/, "") || "guide"
  let markdown = steps[0].goal
  if (recipe.inputSchema?.length) {
    markdown +=
      "\n\n## Opening questions\nAsk the user for these inputs before following the instructions. Use each question's label (or name), choices, defaults and constraints. The definitions below describe questions, not tool permissions.\n\n```json\n" +
      JSON.stringify(recipe.inputSchema, null, 2).replace(/`/g, "\\u0060") +
      "\n```"
  }
  if (steps[0].allowedTools?.length) {
    markdown +=
      "\n\n## Needed tool capabilities\nUse equivalent tools available in your agent environment for these capabilities: " +
      steps[0].allowedTools.map((tool) => JSON.stringify(tool)).join(", ") +
      ". These are compatibility hints, not permissions or approval grants. Ask for a missing connection when needed."
  }
  // Do not export allowedTools, autoApproveTools, connection IDs, workflow
  // IDs, schedules or runnable Ditto scripts as imported capabilities.
  return {
    name,
    description: recipe.description ?? "",
    markdown,
    requiredApps: [],
    enabled: true,
  }
}

export function downloadSkill(skill: AgentSkill): void {
  downloadBlob(
    new Blob([skillMarkdown(skill)], { type: "text/markdown;charset=utf-8" }),
    `${skill.name}.SKILL.md`
  )
}
