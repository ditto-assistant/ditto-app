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
 * (DITTO-2146): the question, Ditto's answer and the cards it chose.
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

const sessionSchema = z.strictObject({
  version: z.literal(1),
  backend: z.string().url().max(300),
  savedAt: z.number().int().nonnegative(),
  messages: z.array(messageSchema).max(8),
  result: savedResultSchema.nullable(),
  /** A question still being answered when this was written. */
  pending: z
    .strictObject({ instruction: z.string().trim().min(1).max(4_000) })
    .nullable(),
})
type SavedSession = z.infer<typeof sessionSchema>

/** What a restore hands back: the answer, plus what to fetch again. */
export interface RestoredHomeSession {
  messages: HomeMessage[]
  /** Datasets and memory search are empty until fetched again. */
  result: HomePanelsResult | null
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

/** The storable part of a live Home state; null when nothing is worth keeping. */
export function serializeHomeSession(input: {
  backend: string
  now: number
  messages: HomeMessage[]
  result: HomePanelsResult | null
  pending: string | null
  /**
   * A restored answer's recipes. Its datasets and memory search are empty
   * until fetched again, so recipes derived from it would be empty; these
   * keep a write in that window from erasing them.
   */
  recipes?: HomeSessionRecipes | null
}): string | null {
  const pending = input.pending?.trim() ? input.pending.trim() : null
  if (!input.result && !pending && !input.messages.length) return null
  const session: SavedSession = {
    version: 1,
    backend: input.backend,
    savedAt: input.now,
    messages: input.messages.slice(-8),
    result: input.result
      ? {
          plan: {
            message: input.result.message,
            filter: input.result.filter,
            panels: input.result.panels,
          },
          requests: input.result.requests,
          dataRecipes: input.result.datasets.length
            ? dataRecipes(input.result.datasets)
            : (input.recipes?.dataRecipes ?? []),
          ...((memoryRecipe(input.result.memorySearch) ??
          input.recipes?.memoryRecipe)
            ? {
                memoryRecipe:
                  memoryRecipe(input.result.memorySearch) ??
                  input.recipes!.memoryRecipe!,
              }
            : {}),
        }
      : null,
    pending: pending ? { instruction: pending } : null,
  }
  const parsed = sessionSchema.safeParse(session)
  return parsed.success ? JSON.stringify(parsed.data) : null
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
  const parsed = sessionSchema.safeParse(value)
  if (!parsed.success) return null
  const session = parsed.data
  if (session.backend !== options.backend) return null
  // A record from the future (clock change) is as unknown as a stale one.
  if (
    session.savedAt > options.now ||
    options.now - session.savedAt > HOME_SESSION_TTL_MS
  )
    return null
  return {
    messages: session.messages,
    result: session.result
      ? {
          ...session.result.plan,
          requests: session.result.requests,
          datasets: [],
        }
      : null,
    dataRecipes: session.result?.dataRecipes ?? [],
    memoryRecipe: session.result?.memoryRecipe ?? null,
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
        const session = sessionSchema.safeParse(JSON.parse(raw))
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
