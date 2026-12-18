/**
 * Runtime resolution of x.com's Relay persisted GraphQL operation ids.
 *
 * x.com's web client sends `{ queryId, variables }` to
 * `https://api.x.com/graphql/<id>/<name>`, where `<id>` is a persisted-operation hash
 * that changes when x.com deploys. Shipping only the ids that were current at
 * release time would break posting on the next x.com deploy, so Ditto Desktop
 * starts from the last ids it knew and, when X answers that an id is unknown,
 * re-reads the current ids from x.com's public JavaScript bundle.
 *
 * The resolver only downloads public, cookie-free static files: the x.com
 * landing page (to find the current entry script) and bundle chunks under
 * `https://abs.twimg.com/x-web/x-web/`. It never sends the user's X session.
 */

export type XGraphqlOperationName =
  | "CreateTweet"
  | "createTweetNoteTweetMutation"
  | "CreateRetweet"

/** Ids read from x.com's `x-web` bundle on 2026-12-18. */
export const PINNED_X_GRAPHQL_OPERATION_IDS: Readonly<
  Record<XGraphqlOperationName, string>
> = {
  CreateTweet: "oKlYZV1KHeYaWdjAe3eDWQ",
  createTweetNoteTweetMutation: "pbgK9H5EcmgC_3jp0_k4hg",
  CreateRetweet: "lBRHQaQKWQwF0eaGzH209w",
}

export const X_GRAPHQL_BASE_URL = "https://api.x.com/graphql"
export const X_WEB_LANDING_URL = "https://x.com/"
export const X_WEB_BUNDLE_BASE_URL = "https://abs.twimg.com/x-web/x-web/"

const OPERATION_ID_RE = /^[A-Za-z0-9_-]{16,64}$/
const OPERATION_DEFINITION_RE =
  /params:\{id:`([A-Za-z0-9_-]{16,64})`,metadata:\{[^}]*\},name:`(\w+)`,operationKind:`(?:query|mutation)`/g
const ENTRY_SCRIPT_RE =
  /https:\/\/abs\.twimg\.com\/x-web\/x-web\/([A-Za-z0-9_-]+\.js)/g
// Entry scripts import `./assets/<chunk>.js`, chunks import `./<chunk>.js` and
// list preloads as `"assets/<chunk>.js"`; all live under `assets/`.
const CHUNK_REF_RE =
  /(?:["'`](?:\.\/)?assets\/|\.\/)([A-Za-z0-9_-]{4,}\.js)["'`]/g
const CHUNK_NAME_RE = /^[A-Za-z0-9_-]{4,}\.js$/

export type XBundleFetch = (
  input: string,
  init?: RequestInit
) => Promise<Response>

export interface ResolveXGraphqlOperationIdsOptions {
  readonly fetchImpl?: XBundleFetch
  readonly userAgent?: string
  readonly signal?: AbortSignal
  /** Upper bound on bundle files fetched (x.com ships ~1,300). */
  readonly maxFiles?: number
  /** Largest single file read; x.com's largest chunk is ~0.75 MB. */
  readonly maxFileBytes?: number
  /** Bytes read across the whole walk (the full bundle is ~45 MB). */
  readonly maxTotalBytes?: number
  /** Wall-clock bound on the whole resolution. */
  readonly timeoutMs?: number
  readonly concurrency?: number
}

export const DEFAULT_X_RESOLUTION_TIMEOUT_MS = 30_000
const DEFAULT_MAX_FILE_BYTES = 8 * 1024 * 1024
const DEFAULT_MAX_TOTAL_BYTES = 96 * 1024 * 1024

export class XGraphqlOperationResolutionError extends Error {
  constructor(
    message: string,
    /** Ids found before the walk stopped; callers may keep them. */
    readonly partial: Readonly<
      Partial<Record<XGraphqlOperationName, string>>
    > = {},
    /**
     * A single chunk that can be skipped without stopping the walk: it is
     * missing (404) or over the size limit.
     */
    readonly skippableChunk = false
  ) {
    super(message)
    this.name = "XGraphqlOperationResolutionError"
  }
}

/**
 * After a resolution, repeat 404s within this window reuse its result rather
 * than re-walk the bundle. Kept short: if x.com rotates an id just after a
 * resolution, posts recover once the window passes.
 */
export const X_RESOLUTION_REUSE_MS = 60 * 1000

/** Extracts every `name -> id` persisted operation defined in one bundle file. */
export function extractXGraphqlOperationIds(
  source: string
): Map<string, string> {
  const found = new Map<string, string>()
  for (const match of source.matchAll(OPERATION_DEFINITION_RE)) {
    found.set(match[2]!, match[1]!)
  }
  return found
}

function extractChunkRefs(source: string): string[] {
  const refs: string[] = []
  for (const match of source.matchAll(CHUNK_REF_RE)) {
    refs.push(`assets/${match[1]!}`)
  }
  return refs
}

/** Reads a body, refusing (and cancelling) one larger than `maxBytes`. */
async function readBounded(
  response: Response,
  maxBytes: number
): Promise<string> {
  const declared = Number(response.headers.get("content-length"))
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined)
    throw new XGraphqlOperationResolutionError(
      "x.com bundle file too large",
      {},
      true
    )
  }
  if (!response.body) return ""
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let text = ""
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined)
      throw new XGraphqlOperationResolutionError(
        "x.com bundle file too large",
        {},
        true
      )
    }
    text += decoder.decode(value, { stream: true })
  }
  return text + decoder.decode()
}

async function fetchText(
  fetchImpl: XBundleFetch,
  url: string,
  userAgent: string | undefined,
  signal: AbortSignal | undefined,
  maxBytes: number
): Promise<string> {
  const response = await fetchImpl(url, {
    method: "GET",
    // Static public files: never attach the user's X session.
    credentials: "omit",
    redirect: "error",
    headers: userAgent ? { "User-Agent": userAgent } : undefined,
    signal,
  })
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new XGraphqlOperationResolutionError(
      `x.com bundle file answered HTTP ${response.status}`,
      {},
      response.status === 404
    )
  }
  return readBounded(response, maxBytes)
}

/**
 * Walks x.com's public bundle from the landing page's entry scripts until
 * every requested operation's current id is found.
 */
export async function resolveXGraphqlOperationIds(
  names: readonly XGraphqlOperationName[],
  options: ResolveXGraphqlOperationIdsOptions = {}
): Promise<Record<XGraphqlOperationName, string>> {
  const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init))
  const maxFiles = options.maxFiles ?? 2500
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES
  const concurrency = Math.max(1, options.concurrency ?? 8)
  const { userAgent } = options
  // One deadline for the whole walk, on top of any caller cancellation.
  const timeout = AbortSignal.timeout(
    options.timeoutMs ?? DEFAULT_X_RESOLUTION_TIMEOUT_MS
  )
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeout])
    : timeout

  const landing = await fetchText(
    fetchImpl,
    X_WEB_LANDING_URL,
    userAgent,
    signal,
    maxFileBytes
  ).catch((error: unknown) => {
    if (signal.aborted) {
      throw new XGraphqlOperationResolutionError("resolution timed out")
    }
    // The landing page is required: never report its failure as a skippable
    // chunk, whatever the status.
    throw new XGraphqlOperationResolutionError(
      `x.com landing page failed: ${error instanceof Error ? error.message : "fetch failed"}`
    )
  })
  const queue: string[] = []
  for (const match of landing.matchAll(ENTRY_SCRIPT_RE)) queue.push(match[1]!)
  if (queue.length === 0) {
    throw new XGraphqlOperationResolutionError(
      "x.com landing page referenced no x-web entry script"
    )
  }

  const wanted = new Set<string>(names)
  const resolved = new Map<string, string>()
  const seen = new Set<string>()
  let fetched = 0
  let totalBytes = 0
  const partial = () =>
    Object.fromEntries(resolved) as Partial<
      Record<XGraphqlOperationName, string>
    >

  while (queue.length > 0 && resolved.size < wanted.size) {
    if (signal.aborted) {
      throw new XGraphqlOperationResolutionError(
        "resolution timed out or was cancelled",
        partial()
      )
    }
    const batch: string[] = []
    while (queue.length > 0 && batch.length < concurrency) {
      const next = queue.shift()!
      const base = next.split("/").pop() ?? ""
      if (seen.has(next) || !CHUNK_NAME_RE.test(base)) continue
      seen.add(next)
      batch.push(next)
    }
    if (batch.length === 0) continue
    if (fetched + batch.length > maxFiles) {
      throw new XGraphqlOperationResolutionError(
        `x.com bundle exceeded ${maxFiles} files without the needed operations`,
        partial()
      )
    }
    fetched += batch.length
    const sources = await Promise.all(
      batch.map((path) =>
        fetchText(
          fetchImpl,
          `${X_WEB_BUNDLE_BASE_URL}${path}`,
          userAgent,
          signal,
          maxFileBytes
        ).catch((error: unknown) => {
          // An abort is reported at the top of the next batch. A missing or
          // oversized chunk is skipped; anything else (403, 429, 5xx, network)
          // means x.com is refusing us, so stop instead of fetching on.
          if (signal.aborted) return ""
          if (
            error instanceof XGraphqlOperationResolutionError &&
            error.skippableChunk
          ) {
            return ""
          }
          throw error
        })
      )
    ).catch((error: unknown) => {
      throw new XGraphqlOperationResolutionError(
        `x.com bundle walk stopped: ${error instanceof Error ? error.message : "fetch failed"}`,
        partial()
      )
    })
    for (const source of sources) {
      // The budget is in bytes; JS string length counts UTF-16 units.
      totalBytes += Buffer.byteLength(source, "utf8")
      if (totalBytes > maxTotalBytes) {
        throw new XGraphqlOperationResolutionError(
          `x.com bundle exceeded ${maxTotalBytes} bytes without the needed operations`,
          partial()
        )
      }
      for (const [name, id] of extractXGraphqlOperationIds(source)) {
        if (wanted.has(name) && OPERATION_ID_RE.test(id)) resolved.set(name, id)
      }
      for (const ref of extractChunkRefs(source)) {
        if (!seen.has(ref)) queue.push(ref)
      }
    }
  }

  const missing = names.filter((name) => !resolved.has(name))
  if (missing.length > 0) {
    throw new XGraphqlOperationResolutionError(
      `x.com bundle did not define ${missing.join(", ")}`,
      partial()
    )
  }
  return Object.fromEntries(resolved) as Record<XGraphqlOperationName, string>
}

/**
 * Current operation ids: the pinned ids until X rejects one, then whatever
 * x.com's bundle defines now. Resolution is single-flight.
 */
export class XGraphqlOperationIds {
  private current: Record<XGraphqlOperationName, string>
  private inFlight: Promise<boolean> | null = null
  private readonly resolve: () => Promise<Record<XGraphqlOperationName, string>>
  private readonly now: () => number
  private lastResolvedAt: number | null = null

  constructor(
    options: {
      readonly initial?: Readonly<Record<XGraphqlOperationName, string>>
      readonly resolve?: () => Promise<Record<XGraphqlOperationName, string>>
      readonly now?: () => number
    } & ResolveXGraphqlOperationIdsOptions = {}
  ) {
    this.now = options.now ?? (() => Date.now())
    this.current = { ...(options.initial ?? PINNED_X_GRAPHQL_OPERATION_IDS) }
    this.resolve =
      options.resolve ??
      (() =>
        resolveXGraphqlOperationIds(
          Object.keys(this.current) as XGraphqlOperationName[],
          options
        ))
  }

  get(name: XGraphqlOperationName): string {
    return this.current[name]
  }

  url(name: XGraphqlOperationName): string {
    return `${X_GRAPHQL_BASE_URL}/${this.current[name]}/${name}`
  }

  /**
   * Re-reads the ids from x.com. Resolves true when `name`'s id changed (a
   * retry can use it), false when x.com still defines the same id. Rejects
   * when the bundle cannot be read.
   */
  async refresh(name: XGraphqlOperationName): Promise<boolean> {
    const before = this.current[name]
    // A 404 that is not about a stale id (e.g. a deleted reply target) would
    // otherwise re-walk the bundle on every retry. The ids were read moments
    // ago, so they are current: report "unchanged" without another walk.
    if (
      !this.inFlight &&
      this.lastResolvedAt !== null &&
      this.now() - this.lastResolvedAt < X_RESOLUTION_REUSE_MS
    ) {
      return false
    }
    if (!this.inFlight) {
      this.inFlight = this.resolve()
        .then((ids) => {
          this.current = { ...this.current, ...ids }
          this.lastResolvedAt = this.now()
          return true
        })
        .catch((error: unknown) => {
          // Keep whatever ids the walk did find, even if another was missing.
          if (error instanceof XGraphqlOperationResolutionError) {
            this.current = { ...this.current, ...error.partial }
          }
          throw error
        })
        .finally(() => {
          this.inFlight = null
        })
    }
    try {
      await this.inFlight
    } catch (error) {
      // The id this caller needs was found even though another was not.
      if (
        error instanceof XGraphqlOperationResolutionError &&
        error.partial[name] !== undefined
      ) {
        return this.current[name] !== before
      }
      throw error
    }
    return this.current[name] !== before
  }
}
