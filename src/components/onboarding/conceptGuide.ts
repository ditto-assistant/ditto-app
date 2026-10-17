import { msg } from "@/i18n"

/**
 * The first-run concept guide, as data: what each of Ditto's building blocks
 * is, how they nest, and which one to reach for. Keep the wording consistent
 * with the "How sharing and multiple Spaces work" capability prose — a Space
 * holds agents, their chats, files and memories, with its own sharing — so the
 * guide and Ditto's own explanations never disagree.
 */

export type ConceptID =
  | "space"
  | "agent"
  | "chat"
  | "memory"
  | "workflow"
  | "connected-chat"

export type Concept = {
  id: ConceptID
  name: string
  summary: string
  example: string
  /** Rendered indented under the Space: it lives inside one. */
  insideSpace: boolean
}

export const CONCEPTS: Concept[] = [
  {
    id: "space",
    name: msg("Space"),
    summary: msg(
      "A home for one area of your life or work. It keeps its own agents, chats, files and memories, and you choose who it's shared with. Everyone starts with a private Main Space."
    ),
    example: msg("e.g. Home, a client, your thesis"),
    insideSpace: false,
  },
  {
    id: "agent",
    name: msg("Agents"),
    summary: msg(
      "Helpers inside a Space, each with its own instructions and model. Every Space starts with Main, so you never need to make one to get going."
    ),
    example: msg("e.g. a writing coach in your thesis Space"),
    insideSpace: true,
  },
  {
    id: "chat",
    name: msg("Chats"),
    summary: msg(
      "Conversations with an agent. Start a new chat for each task; the agent keeps them all, so nothing is lost."
    ),
    example: msg("e.g. Draft the chapter 2 intro"),
    insideSpace: true,
  },
  {
    id: "memory",
    name: msg("Memories"),
    summary: msg(
      "What Ditto learns from your chats, saved automatically. Memories stay in the Space they came from, so separate Spaces keep separate memories. You can view, edit or delete any of them."
    ),
    example: msg("e.g. your supervisor prefers APA citations"),
    insideSpace: true,
  },
  {
    id: "workflow",
    name: msg("Workflows"),
    summary: msg(
      "Steps Ditto runs for you, when you start them or on a schedule. Describe one in chat and approve it before anything runs."
    ),
    example: msg("e.g. every weekday at 8, send me a briefing"),
    insideSpace: false,
  },
  {
    id: "connected-chat",
    name: msg("Connected chats"),
    summary: msg(
      "Talk to Ditto from Slack, Telegram or Discord instead of opening the app."
    ),
    example: msg("e.g. ask Ditto from your team's Slack channel"),
    insideSpace: false,
  },
]

export type GoalID = "just-ask" | "separate" | "repeat" | "schedule" | "share"

export type Goal = {
  id: GoalID
  label: string
  /** What to create, and why, for this goal. */
  recommendation: string
  concept: ConceptID | null
}

/**
 * "What should I create?" — each situation maps to the smallest thing that
 * handles it. Starting in Main is always a safe answer; everything else can
 * come later without losing work.
 */
export const GOALS: Goal[] = [
  {
    id: "just-ask",
    label: msg("Ask questions and get things done"),
    recommendation: msg(
      "Nothing to set up. Chat with Main in your Main Space — Ditto remembers as you go."
    ),
    concept: null,
  },
  {
    id: "separate",
    label: msg("Keep separate projects apart"),
    recommendation: msg(
      "Make one Space per project. Each keeps its own chats and memories, so one project's details never show up in another."
    ),
    concept: "space",
  },
  {
    id: "repeat",
    label: msg("Do the same kind of task again and again"),
    recommendation: msg(
      "Add an agent to the Space the work belongs to and give it standing instructions, instead of repeating them in every chat."
    ),
    concept: "agent",
  },
  {
    id: "schedule",
    label: msg("Have something happen on a schedule"),
    recommendation: msg(
      "Ask for a workflow in chat — say what it should do and when. You approve it before it ever runs."
    ),
    concept: "workflow",
  },
  {
    id: "share",
    label: msg("Work with teammates or friends"),
    recommendation: msg(
      "Create a Space for the shared work and share just that Space. They never see your other Spaces."
    ),
    concept: "space",
  },
]
