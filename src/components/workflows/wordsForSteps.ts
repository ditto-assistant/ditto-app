import type { RecipeWriteSpec } from "@/api/recipes"

/** A step as far as its words go: what it is called and what it is told. */
export interface WordedStep {
  name?: string
  kind: string
  goal?: string
  script?: string
  control?: unknown
}

/**
 * The step names and sentences Ditto wrote, each with the steps it wrote them
 * for. A change made to the steps by hand leaves those words behind: "Plan
 * seven dinners" above a step that now writes a poem. Words that are not in
 * here were written by a person, or by nobody knows who, and always stand.
 */
export interface DittoWords {
  // A step's name, by everything it was written to name.
  names: Record<string, string[]>
  // A sentence about the whole workflow, by every list of steps it was about.
  sentences: Record<string, string[]>
}

export const noWords: DittoWords = { names: {}, sentences: {} }

// Renaming an input rewrites the steps that read it, and changes nothing about
// what they do.
const told = (text: string | undefined) =>
  (text ?? "").trim().replace(/\binputs\.\w+/g, "inputs")

const stepText = (s: WordedStep): string =>
  s.kind === "agentic"
    ? told(s.goal)
    : s.kind === "script"
      ? told(s.script)
      : JSON.stringify(s.control ?? null)

const stepKey = (s: WordedStep): string => JSON.stringify([s.kind, stepText(s)])

// A step added and not filled in yet does nothing, so it changes no sentence.
const stepsKey = (steps: readonly WordedStep[]): string =>
  JSON.stringify(steps.filter((s) => stepText(s) !== "").map(stepKey))

const add = (
  all: Record<string, string[]>,
  words: string | undefined,
  key: string
): Record<string, string[]> => {
  const said = words?.trim()
  if (!said) return all
  const keys = Object.hasOwn(all, said) ? all[said] : []
  return keys.includes(key) ? all : { ...all, [said]: [...keys, key] }
}

/**
 * Remember what Ditto wrote with these steps. `before` is the workflow it
 * changed, if it changed one: a name or description already there that Ditto
 * did not write is the person's, and stays theirs when a draft hands it back.
 */
export function rememberWords(
  words: DittoWords,
  written: {
    steps: readonly WordedStep[]
    sentences: readonly (string | undefined)[]
  },
  before?: Pick<RecipeWriteSpec, "description" | "steps"> | null
): DittoWords {
  const theirs = (all: Record<string, string[]>, said: string | undefined) =>
    !!said?.trim() && !Object.hasOwn(all, said.trim())
  const theirNames = new Set(
    (before?.steps ?? [])
      .filter((s) => theirs(words.names, s.name))
      .map((s) => s.name!.trim())
  )
  const theirSentence = theirs(words.sentences, before?.description)
    ? before!.description!.trim()
    : undefined
  let { names, sentences } = words
  for (const step of written.steps)
    if (!theirNames.has(step.name?.trim() ?? ""))
      names = add(names, step.name, stepKey(step))
  for (const sentence of written.sentences)
    if (sentence?.trim() !== theirSentence)
      sentences = add(sentences, sentence, stepsKey(written.steps))
  return { names, sentences }
}

const stands = (
  all: Record<string, string[]>,
  said: string | undefined,
  key: string
): boolean => {
  const words = said?.trim() ?? ""
  return !Object.hasOwn(all, words) || all[words].includes(key)
}

/** Whether a step's name still goes with what the step is told. */
export const nameStands = (words: DittoWords, step: WordedStep): boolean =>
  stands(words.names, step.name, stepKey(step))

/** Whether a sentence about the workflow still goes with its steps. */
export const sentenceStands = (
  words: DittoWords,
  sentence: string | undefined,
  steps: readonly WordedStep[]
): boolean => stands(words.sentences, sentence, stepsKey(steps))
