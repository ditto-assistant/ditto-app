import { z } from "zod"
import type { HomeMemorySearch } from "@/api/homeMemorySearch"
import { HomeDataRequestSchema, type HomeDataset } from "@/lib/homeDataRequests"
import {
  type HomeMessage,
  type HomePanelsResult,
  HomePlanSchema,
} from "@/lib/homePanels"

/**
 * The Home conversation a reload or a return to Home should bring back
 * (DITTO-2146): each question, Ditto's answer and the cards it chose — the
 * last HOME_TURN_LIMIT turns of the thread (DITTO-2801).
 *
 * Device-local and isolated by principal + workspace, like the Home layout and
 * its pins, and stored on the same terms as a pin: the authored answer and the
 * RECIPES for its evidence, never the fetched private rows. Calendar events and
 * memory search results are fetched again on restore.
 */
export const HOME_SESSION_KEY_PREFIX = "ditto:home-session:v1:"
/** A Home answer is about "now"; a day-old one is not worth bringing back. */
export const HOME_SESSION_TTL_MS = 24 * 60 * 60 * 1000
const MAX_RAW_LENGTH = 200_000
/** The Home thread keeps at most this many question-and-answer turns. */
export const HOME_TURN_LIMIT = 6

const messageSchema = z.strictObject({
  id: z.string().min(1).max(100),
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(4_000),
})

const memoryRecipeSchema = z.strictObject({
  query: z.string().trim().min(1).max(300),
  additionalQueries: z
    .array(z.string().trim().min(1).max(300))
    .max(3)
    .optional(),
  window: z
    .strictObject({
      since: z.string().datetime({ offset: true }),
      until: z.string().datetime({ offset: true }),
    })
    .optional(),
  media: z.literal("images").optional(),
})
export type HomeMemoryRecipe = z.infer<typeof memoryRecipeSchema>

const dataRecipeSchema = z.strictObject({
  sourceId: z.string().min(1).max(200),
  request: HomeDataRequestSchema,
})
export type HomeDataRecipe = z.infer<typeof dataRecipeSchema>

const savedResultSchema = z.strictObject({
  plan: HomePlanSchema,
  requests: z.array(HomeDataRequestSchema).max(12),
  dataRecipes: z.array(dataRecipeSchema).max(12),
  memoryRecipe: memoryRecipeSchema.optional(),
})

const pendingSchema = z
  .strictObject({ instruction: z.string().trim().min(1).max(4_000) })
  .nullable()

/** Version 1: one answer. Still read, so an open Home survives the upgrade. */
const sessionV1Schema = z.strictObject({
  version: z.literal(1),
  backend: z.string().url().max(300),
  savedAt: z.number().int().nonnegative(),
  messages: z.array(messageSchema).max(8),
  result: savedResultSchema.nullable(),
  /** A question still being answered when this was written. */
  pending: pendingSchema,
})

const savedTurnSchema = z.strictObject({
  id: z.string().min(1).max(100),
  question: z.string().trim().min(1).max(4_000),
  result: savedResultSchema,
})

/** Version 2: the thread, oldest turn first. Only answered turns are kept. */
const sessionSchema = z.strictObject({
  version: z.literal(2),
  backend: z.string().url().max(300),
  savedAt: z.number().int().nonnegative(),
  /**
   * The main agent's Home session these turns belong to (DITTO-2915). Absent
   * on records written before Home chat lived in the main agent.
   */
  sessionId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,100}$/)
    .optional(),
  messages: z.array(messageSchema).max(8),
  turns: z.array(savedTurnSchema).max(HOME_TURN_LIMIT),
  pending: pendingSchema,
})
const anySessionSchema = z.union([sessionSchema, sessionV1Schema])
type SavedSession = z.infer<typeof sessionSchema>
type SavedResult = z.infer<typeof savedResultSchema>

/** One restored turn: its answer, plus what to fetch again for its cards. */
export interface RestoredHomeTurn {
  id: string
  question: string
  /** Datasets and memory search are empty until fetched again. */
  result: HomePanelsResult
  dataRecipes: HomeDataRecipe[]
  memoryRecipe: HomeMemoryRecipe | null
}

/** What a restore hands back: the thread, plus what to fetch again. */
export interface RestoredHomeSession {
  /** The main agent's Home session, when the record names one. */
  sessionId: string | null
  messages: HomeMessage[]
  /** Answered turns, oldest first. */
  turns: RestoredHomeTurn[]
  /** The latest turn's answer (the last of `turns`), or null. */
  result: HomePanelsResult | null
  /** The latest turn's recipes. */
  dataRecipes: HomeDataRecipe[]
  memoryRecipe: HomeMemoryRecipe | null
  /** The question a reload interrupted. Never re-sent automatically. */
  interrupted: string | null
}

export function homeSessionKey(scope: string): string {
  return HOME_SESSION_KEY_PREFIX + scope
}

function memoryRecipe(
  search: HomeMemorySearch | undefined
): HomeMemoryRecipe | undefined {
  if (!search) return undefined
  const parsed = memoryRecipeSchema.safeParse({
    query: search.query,
    ...(search.additionalQueries?.length
      ? { additionalQueries: search.additionalQueries }
      : {}),
    ...(search.window ? { window: search.window } : {}),
    ...(search.media ? { media: search.media } : {}),
  })
  return parsed.success ? parsed.data : undefined
}

function dataRecipes(datasets: HomeDataset[]): HomeDataRecipe[] {
  return datasets.flatMap((dataset) => {
    const parsed = dataRecipeSchema.safeParse({
      sourceId: dataset.id,
      request: dataset.request,
    })
    return parsed.success ? [parsed.data] : []
  })
}

/** Recipes a restored answer still owes, until its evidence is fetched again. */
export interface HomeSessionRecipes {
  dataRecipes: HomeDataRecipe[]
  memoryRecipe: HomeMemoryRecipe | null
}

/** A live turn as the store takes it: only answered turns are written. */
export interface HomeSessionTurnInput {
  id: string
  question: string
  result: HomePanelsResult
  /**
   * A restored answer's recipes. Its datasets and memory search are empty
   * until fetched again, so recipes derived from it would be empty; these
   * keep a write in that window from erasing them.
   */
  recipes?: HomeSessionRecipes | null
}

function savedResult(
  result: HomePanelsResult,
  recipes: HomeSessionRecipes | null | undefined
): SavedResult {
  const memory = memoryRecipe(result.memorySearch) ?? recipes?.memoryRecipe
  return {
    plan: {
      message: result.message,
      filter: result.filter,
      panels: result.panels,
    },
    requests: result.requests,
    dataRecipes: result.datasets.length
      ? dataRecipes(result.datasets)
      : (recipes?.dataRecipes ?? []),
    ...(memory ? { memoryRecipe: memory } : {}),
  }
}

/**
 * One answered turn's "view" as the main agent's Home session stores it
 * (DITTO-2915): the authored answer and the recipes for its evidence, never
 * the fetched private rows. The same shape this device keeps locally.
 */
export function homeTurnView(
  result: HomePanelsResult,
  recipes?: HomeSessionRecipes | null,
  maxBytes: number = HOME_TURN_VIEW_MAX_BYTES
): unknown {
  const full = savedResult(result, recipes)
  if (viewBytes(full) <= maxBytes) return full
  // Too large for the main agent's copy: keep the answer as a brief card, so
  // the turn is still recorded and still comes back as what Ditto said.
  return answerOnlyView(result.message)
}

/**
 * The most a turn's view may take in the main agent's session (DITTO-2915).
 * The backend refuses more (12 KiB; pair metadata is bounded at 16 KiB).
 */
export const HOME_TURN_VIEW_MAX_BYTES = 12_000

function viewBytes(view: unknown): number {
  return new TextEncoder().encode(JSON.stringify(view)).length
}

function answerOnlyView(answer: string): SavedResult | null {
  const text = answer.trim().slice(0, 2_000)
  const parsed = savedResultSchema.safeParse({
    plan: {
      message: text,
      filter: null,
      panels: [
        {
          id: "home-answer",
          title: "Ditto",
          layout: "brief",
          body: text,
          sourceIds: [],
        },
      ],
    },
    requests: [],
    dataRecipes: [],
  })
  return parsed.success ? parsed.data : null
}

/**
 * A stored view read back as a turn. A view that is missing or no longer
 * valid comes back as its answer text, when there is one; otherwise null.
 */
export function restoreHomeTurnView(
  id: string,
  question: string,
  view: unknown,
  answer?: string
): RestoredHomeTurn | null {
  const parsed = savedResultSchema.safeParse(view)
  if (parsed.success) return restoredTurn(id, question, parsed.data)
  const fallback = answer ? answerOnlyView(answer) : null
  return fallback ? restoredTurn(id, question, fallback) : null
}

/** The storable part of a live Home state; null when nothing is worth keeping. */
export function serializeHomeSession(input: {
  backend: string
  now: number
  /** The main agent's Home session these turns belong to. */
  sessionId?: string | null
  messages: HomeMessage[]
  /** The thread. When omitted, `result` is stored as a single turn. */
  turns?: HomeSessionTurnInput[]
  result?: HomePanelsResult | null
  pending: string | null
  /** Recipes for `result` when it is stored as a single turn. */
  recipes?: HomeSessionRecipes | null
}): string | null {
  const pending = input.pending?.trim() ? input.pending.trim() : null
  const turns: HomeSessionTurnInput[] =
    input.turns ??
    (input.result
      ? [
          {
            id: "turn-1",
            question:
              input.messages.filter((m) => m.role === "user").at(-1)?.content ??
              input.result.message,
            result: input.result,
            recipes: input.recipes,
          },
        ]
      : [])
  const kept = turns
    .filter((turn) => turn.question.trim())
    .slice(-HOME_TURN_LIMIT)
  if (!kept.length && !pending && !input.messages.length) return null
  const session: SavedSession = {
    version: 2,
    backend: input.backend,
    savedAt: input.now,
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    messages: input.messages.slice(-8),
    turns: kept.map((turn) => ({
      id: turn.id,
      question: turn.question.trim(),
      result: savedResult(turn.result, turn.recipes),
    })),
    pending: pending ? { instruction: pending } : null,
  }
  const parsed = sessionSchema.safeParse(session)
  if (!parsed.success) return null
  // A record too large to read back would lose the whole thread: give up the
  // oldest turns first.
  for (let drop = 0; drop <= parsed.data.turns.length; drop += 1) {
    const raw = JSON.stringify({
      ...parsed.data,
      turns: parsed.data.turns.slice(drop),
    })
    if (raw.length <= MAX_RAW_LENGTH) return raw
  }
  return null
}

function restoredTurn(
  id: string,
  question: string,
  saved: SavedResult
): RestoredHomeTurn {
  return {
    id,
    question,
    result: {
      ...saved.plan,
      requests: saved.requests,
      datasets: [],
    },
    dataRecipes: saved.dataRecipes,
    memoryRecipe: saved.memoryRecipe ?? null,
  }
}

/**
 * Parse a stored session. Anything malformed, too large, expired or written
 * against another backend restores nothing rather than throwing.
 */
export function parseHomeSession(
  raw: string | null,
  options: { backend: string; now: number }
): RestoredHomeSession | null {
  if (!raw || raw.length > MAX_RAW_LENGTH) return null
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  const parsed = anySessionSchema.safeParse(value)
  if (!parsed.success) return null
  const session = parsed.data
  if (session.backend !== options.backend) return null
  // A record from the future (clock change) is as unknown as a stale one.
  if (
    session.savedAt > options.now ||
    options.now - session.savedAt > HOME_SESSION_TTL_MS
  )
    return null
  const turns =
    session.version === 2
      ? session.turns.map((turn) =>
          restoredTurn(turn.id, turn.question, turn.result)
        )
      : session.result
        ? [
            restoredTurn(
              "turn-1",
              session.messages.filter((m) => m.role === "user").at(-1)
                ?.content ?? session.result.plan.message,
              session.result
            ),
          ]
        : []
  const latest = turns.at(-1)
  return {
    sessionId: session.version === 2 ? (session.sessionId ?? null) : null,
    messages: session.messages,
    turns,
    result: latest?.result ?? null,
    dataRecipes: latest?.dataRecipes ?? [],
    memoryRecipe: latest?.memoryRecipe ?? null,
    interrupted: session.pending?.instruction ?? null,
  }
}

type SessionStorage = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem" | "key" | "length"
>

function storage(): SessionStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage
  } catch {
    return null
  }
}

export function readHomeSession(
  scope: string,
  options: { backend: string; now?: number },
  store: SessionStorage | null = storage()
): RestoredHomeSession | null {
  try {
    return parseHomeSession(store?.getItem(homeSessionKey(scope)) ?? null, {
      backend: options.backend,
      now: options.now ?? Date.now(),
    })
  } catch {
    return null
  }
}

/** Returns false when the browser would not keep it (blocked or full storage). */
export function writeHomeSession(
  scope: string,
  input: Omit<Parameters<typeof serializeHomeSession>[0], "now"> & {
    now?: number
  },
  store: SessionStorage | null = storage()
): boolean {
  if (!store) return false
  try {
    const raw = serializeHomeSession({ ...input, now: input.now ?? Date.now() })
    if (raw === null) store.removeItem(homeSessionKey(scope))
    else store.setItem(homeSessionKey(scope), raw)
    return true
  } catch {
    return false
  }
}

export function clearHomeSession(
  scope: string,
  store: SessionStorage | null = storage()
): void {
  try {
    store?.removeItem(homeSessionKey(scope))
  } catch {
    // A session we cannot remove still expires and is account-scoped.
  }
}

/** At most this many saved Home sessions per account (one per context). */
export const HOME_SESSIONS_PER_USER = 8

/**
 * Keeps Home session storage bounded. Removes every other account's sessions
 * (keys are already principal-scoped, so this is not what prevents leakage; a
 * shared device simply does not keep one person's Home after another signs
 * in), this account's expired or future-dated ones, and all but the newest
 * HOME_SESSIONS_PER_USER of the rest. `keepKey`, the active context, is never
 * removed. Unreadable records and keys of an unknown shape are left alone.
 */
export function pruneHomeSessions(
  uid: string,
  options: { keepKey?: string | null; now?: number } = {},
  store: SessionStorage | null = storage()
): number {
  if (!store) return 0
  const now = options.now ?? Date.now()
  const doomed: string[] = []
  const mine: { key: string; savedAt: number }[] = []
  try {
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index)
      if (!key?.startsWith(HOME_SESSION_KEY_PREFIX)) continue
      let owner: unknown
      try {
        const parts: unknown = JSON.parse(
          key.slice(HOME_SESSION_KEY_PREFIX.length)
        )
        if (!Array.isArray(parts)) continue
        owner = parts[0]
      } catch {
        continue
      }
      if (owner !== uid) {
        doomed.push(key)
        continue
      }
      if (key === options.keepKey) continue
      let savedAt: number | null = null
      try {
        const raw = store.getItem(key)
        if (!raw || raw.length > MAX_RAW_LENGTH) continue
        const session = anySessionSchema.safeParse(JSON.parse(raw))
        if (!session.success) continue
        savedAt = session.data.savedAt
      } catch {
        continue
      }
      if (savedAt > now || now - savedAt > HOME_SESSION_TTL_MS) doomed.push(key)
      else mine.push({ key, savedAt })
    }
    const room = HOME_SESSIONS_PER_USER - (options.keepKey ? 1 : 0)
    mine.sort((a, b) => b.savedAt - a.savedAt)
    for (const extra of mine.slice(Math.max(0, room))) doomed.push(extra.key)
    for (const key of doomed) store.removeItem(key)
  } catch {
    return 0
  }
  return doomed.length
}
