import { createSignal } from "solid-js"
import type { PromptContextMention } from "@/api/LLM"

/**
 * Bridge between the always-mounted chat composer (`SendMessage`) and the
 * Code surface's start view.
 *
 * Code mode has one input, the chat composer: the same mentions, drafts,
 * keyboard handling and look as Chats. On the start view the composer does not
 * send a chat turn; it hands the prompt to the surface, which starts a code
 * task in the picked workspace (see `V2CodeSurface`). Like Temporary Chats,
 * the composer sits in ChatFeed's chrome and the surface inside its Switch, so
 * there is no shared provider — a module-level registration carries the
 * handoff.
 */

/** The draft key: a new code task has no server thread yet. */
export const CODE_NEW_TASK_DRAFT_AGENT = "code:new-task"

export interface CodeTaskStartInput {
  /** The prompt with mentions serialized to wire tokens (`@app:gmail`). */
  prompt: string
  /** The prompt as typed, with display tokens (`@Gmail`). */
  displayPrompt: string
  contextMentions: PromptContextMention[]
}

export type CodeTaskStartResult =
  | { status: "started"; jobId: string }
  | { status: "blocked" | "failed"; reason: string }

type CodeTaskStarter = (
  input: CodeTaskStartInput
) => Promise<CodeTaskStartResult>

let starter: CodeTaskStarter | null = null

/** The Code surface registers how a task starts while its start view is up. */
export function registerCodeTaskStarter(next: CodeTaskStarter): () => void {
  starter = next
  return () => {
    if (starter === next) starter = null
  }
}

/**
 * Start a code task from the composer. Resolves "blocked" when no start view
 * is mounted, so the composer keeps the draft rather than dropping it.
 */
export function startCodeTaskFromComposer(
  input: CodeTaskStartInput
): Promise<CodeTaskStartResult> {
  if (!starter) {
    return Promise.resolve({
      status: "blocked",
      reason: "Open Code to start a task.",
    })
  }
  return starter(input)
}

// The new-task draft text. It lives here, not in the chat draft signal, so the
// chat composer's draft and the new-task draft never overwrite each other when
// the user moves between Chats and Code (the same split Temporary Chats use).
const [draft, setDraft] = createSignal("")
export const codeTaskDraft = draft
export const setCodeTaskDraft = setDraft

// While a start request is in flight the composer shows Send as busy.
const [starting, setStarting] = createSignal(false)
export const codeTaskStarting = starting
export const setCodeTaskStarting = setStarting

// Whether GitHub is connected well enough to list repositories. The Code
// surface owns the gate and publishes this for the composer's picker, so the
// composer never runs the GitHub status queries on Chats.
const [githubReady, setGithubReady] = createSignal(false)
export const codeGithubReady = githubReady
export const setCodeGithubReady = setGithubReady
