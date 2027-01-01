import type { AgentSkill } from "@/api/agentSkills"

/**
 * Saving an agent's skills writes the whole list, and the server refuses it
 * when the list was saved elsewhere since it was opened (DITTO-5248). This
 * combines the two lists: a skill that was not changed here is taken as it is
 * now, and one that was changed in both places is for the person to decide.
 *
 * Skills have no id, only a unique name. A renamed skill therefore counts as
 * the old name removed and the new one added.
 */

const same = (a: AgentSkill | undefined, b: AgentSkill | undefined) =>
  a === b ||
  (!!a &&
    !!b &&
    a.name === b.name &&
    a.description === b.description &&
    a.markdown === b.markdown &&
    a.enabled === b.enabled &&
    a.requiredApps.join() === b.requiredApps.join())

const byName = (skills: readonly AgentSkill[]) =>
  new Map(skills.map((skill) => [skill.name, skill]))

export interface SkillConflict {
  name: string
  /** This window no longer has a skill of this name: removed or renamed. */
  goneHere: boolean
}

/**
 * The list to save, and the skills changed both here and elsewhere. For those
 * the list holds this window's version: ask before saving it.
 */
export function mergeAgentSkills(input: {
  mine: readonly AgentSkill[]
  opened: readonly AgentSkill[]
  latest: readonly AgentSkill[]
}): { skills: AgentSkill[]; conflicts: SkillConflict[] } {
  const mine = byName(input.mine)
  const opened = byName(input.opened)
  const latest = byName(input.latest)
  const skills: AgentSkill[] = []
  const conflicts: SkillConflict[] = []
  // The saved order, then what only this window has.
  for (const name of new Set([...latest.keys(), ...mine.keys()])) {
    const here = mine.get(name)
    const before = opened.get(name)
    const there = latest.get(name)
    const changedHere = !same(here, before)
    if (changedHere && !same(there, before) && !same(here, there))
      conflicts.push({ name, goneHere: !here })
    const keep = changedHere ? here : there
    if (keep) skills.push(keep)
  }
  return { skills, conflicts }
}
