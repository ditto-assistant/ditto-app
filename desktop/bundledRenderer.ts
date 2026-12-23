import { createReadStream, existsSync, lstatSync, realpathSync } from "node:fs"
import { stat } from "node:fs/promises"
import { extname, join, resolve, sep } from "node:path"
import { Readable } from "node:stream"

export const BUNDLED_APP_SCHEME = "ditto-desktop"
export const BUNDLED_APP_HOST = "app"
export const BUNDLED_APP_ORIGIN = `${BUNDLED_APP_SCHEME}://${BUNDLED_APP_HOST}`
export const BUNDLED_APP_URL = `${BUNDLED_APP_ORIGIN}/`

export const BUNDLED_APP_SCHEME_PRIVILEGE = {
  scheme: BUNDLED_APP_SCHEME,
  privileges: {
    allowServiceWorkers: false,
    // Reuse compiled JS for the local renderer across restarts. This does
    // not cache conversation responses or bypass asset validation.
    codeCache: true,
    corsEnabled: true,
    secure: true,
    standard: true,
    stream: true,
    supportFetchAPI: true,
  },
} as const

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".cjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".htm": "text/html; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".ogg": "audio/ogg",
  ".onnx": "application/octet-stream",
  ".otf": "font/otf",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".wav": "audio/wav",
  ".webm": "video/webm",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".webp": "image/webp",
  ".safetensors": "application/octet-stream",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".xml": "application/xml; charset=utf-8",
}

const RESERVED_NON_SPA_PREFIXES = ["/api/", "/__/"] as const

export function isBundledAppURL(url: URL): boolean {
  return (
    url.protocol === `${BUNDLED_APP_SCHEME}:` &&
    url.hostname === BUNDLED_APP_HOST &&
    !url.port &&
    !url.username &&
    !url.password
  )
}

/**
 * Node's WHATWG URL parser returns `"null"` for `.origin` on custom schemes
 * even though Electron's renderer treats `ditto-desktop:` as a standard secure
 * scheme with `window.location.origin === "ditto-desktop://app"`. Always use
 * this helper in main-process code instead of reading `url.origin` directly.
 */
export function getDesktopURLOrigin(url: URL): string {
  if (isBundledAppURL(url)) {
    return BUNDLED_APP_ORIGIN
  }
  return url.origin
}

export function getBundledAssetContentType(filePath: string): string {
  const extension = extname(filePath).toLowerCase()
  return MIME_TYPES[extension] ?? "application/octet-stream"
}

function isWithinRoot(root: string, candidate: string): boolean {
  if (process.platform === "win32") {
    const normalizedRoot = root.toLowerCase()
    const normalizedCandidate = candidate.toLowerCase()
    return (
      normalizedCandidate === normalizedRoot ||
      normalizedCandidate.startsWith(`${normalizedRoot}${sep}`)
    )
  }
  return candidate === root || candidate.startsWith(`${root}${sep}`)
}

function resolveContainedRealPath(
  rootReal: string,
  candidatePath: string
): string | null {
  try {
    const resolvedReal = realpathSync(candidatePath)
    return isWithinRoot(rootReal, resolvedReal) ? resolvedReal : null
  } catch {
    return null
  }
}

export type BundledFileResolution =
  | { kind: "file"; path: string; contentType: string }
  | { kind: "missing"; safePathname: string }
  | { kind: "invalid" }

/**
 * Resolves a request pathname from `ditto-desktop://app` against the bundled
 * renderer directory while blocking traversal, backslashes, NUL bytes, and
 * symlink escapes outside the renderer root.
 */
export function resolveBundledRendererFilePath(
  rendererRoot: string,
  rawPathname: string
): BundledFileResolution {
  let decoded: string
  try {
    decoded = decodeURIComponent(rawPathname)
  } catch {
    return { kind: "invalid" }
  }

  if (
    !decoded.startsWith("/") ||
    decoded.includes("\0") ||
    decoded.includes("\\")
  ) {
    return { kind: "invalid" }
  }

  const segments = decoded.split("/")
  for (const segment of segments) {
    if (segment === "..") return { kind: "invalid" }
  }

  const normalizedRoot = resolve(rendererRoot)
  let rootReal = normalizedRoot
  try {
    rootReal = realpathSync(normalizedRoot)
  } catch {
    // Missing renderer root fails closed below.
  }

  const trimmed = decoded.replace(/^\/+/, "")
  const candidate = trimmed
    ? resolve(normalizedRoot, trimmed)
    : join(normalizedRoot, "index.html")

  if (!isWithinRoot(normalizedRoot, candidate)) {
    return { kind: "invalid" }
  }

  if (existsSync(candidate)) {
    try {
      const stats = lstatSync(candidate)
      if (stats.isSymbolicLink()) {
        const contained = resolveContainedRealPath(rootReal, candidate)
        if (!contained) return { kind: "invalid" }
        const targetStats = lstatSync(contained)
        if (targetStats.isFile()) {
          return {
            kind: "file",
            path: contained,
            contentType: getBundledAssetContentType(contained),
          }
        }
      } else if (stats.isFile()) {
        const contained = resolveContainedRealPath(rootReal, candidate)
        if (!contained) return { kind: "invalid" }
        return {
          kind: "file",
          path: contained,
          contentType: getBundledAssetContentType(contained),
        }
      } else if (stats.isDirectory()) {
        const directoryIndex = join(candidate, "index.html")
        if (existsSync(directoryIndex)) {
          const contained = resolveContainedRealPath(rootReal, directoryIndex)
          if (!contained) return { kind: "invalid" }
          if (lstatSync(contained).isFile()) {
            return {
              kind: "file",
              path: contained,
              contentType: getBundledAssetContentType(contained),
            }
          }
        }
      }
    } catch {
      return { kind: "invalid" }
    }
  }

  return { kind: "missing", safePathname: decoded }
}

function shouldFallbackToSpaIndex(
  safePathname: string,
  request: Request
): boolean {
  if (
    RESERVED_NON_SPA_PREFIXES.some(
      (prefix) =>
        safePathname === prefix.slice(0, -1) || safePathname.startsWith(prefix)
    )
  ) {
    return false
  }

  const extension = extname(safePathname).toLowerCase()
  if (extension && Object.hasOwn(MIME_TYPES, extension)) {
    return false
  }

  const accept = request.headers.get("accept")
  if (
    request.mode === "navigate" ||
    request.destination === "document" ||
    !accept ||
    accept.includes("text/html") ||
    accept.includes("*/*")
  ) {
    return true
  }

  return false
}

export interface BundledRendererHandlerOptions {
  contentSecurityPolicy?: string
  createFileStream?: (
    path: string,
    options: { highWaterMark: number }
  ) => Readable
  logError?: (message: string, error?: unknown) => void
  rendererRoot: string
}

function buildFileHeaders(
  contentType: string,
  isHtml: boolean,
  contentSecurityPolicy?: string
): Headers {
  const headers = new Headers({
    "Cache-Control": isHtml ? "no-store" : "no-cache",
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
  })
  if (isHtml && contentSecurityPolicy) {
    headers.set("Content-Security-Policy", contentSecurityPolicy)
  }
  return headers
}

export function createBundledRendererHandler({
  contentSecurityPolicy,
  createFileStream = createReadStream,
  logError,
  rendererRoot,
}: BundledRendererHandlerOptions): (request: Request) => Promise<Response> {
  const normalizedRoot = resolve(rendererRoot)

  return async (request: Request): Promise<Response> => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", {
        headers: {
          Allow: "GET, HEAD",
          "Content-Type": "text/plain; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
        },
        status: 405,
      })
    }

    let url: URL
    try {
      url = new URL(request.url)
    } catch {
      return new Response("Bad Request", {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
        },
        status: 400,
      })
    }

    if (!isBundledAppURL(url)) {
      return new Response("Not Found", {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
        },
        status: 404,
      })
    }

    const resolution = resolveBundledRendererFilePath(
      normalizedRoot,
      url.pathname
    )
    if (resolution.kind === "invalid") {
      return new Response("Bad Request", {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
        },
        status: 400,
      })
    }

    let targetPath: string | null = null
    let contentType = "text/html; charset=utf-8"

    if (resolution.kind === "file") {
      targetPath = resolution.path
      contentType = resolution.contentType
    } else if (shouldFallbackToSpaIndex(resolution.safePathname, request)) {
      const indexResolution = resolveBundledRendererFilePath(
        normalizedRoot,
        "/index.html"
      )
      if (indexResolution.kind === "file") {
        targetPath = indexResolution.path
        contentType = indexResolution.contentType
      }
    }

    if (!targetPath) {
      return new Response("Not Found", {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
        },
        status: 404,
      })
    }

    try {
      const info = await stat(targetPath)
      const isHtml = contentType.startsWith("text/html")
      const headers = buildFileHeaders(
        contentType,
        isHtml,
        contentSecurityPolicy
      )
      headers.set("Content-Length", String(info.size))
      const stream =
        request.method === "HEAD"
          ? null
          : createFileStream(targetPath, {
              // A desktop shell is several MiB. Avoid a main-process stream
              // handoff for every 64 KiB while bounding small asset allocations.
              highWaterMark: Math.min(512 * 1024, Math.max(1, info.size)),
            })
      stream?.on("error", (error) => {
        logError?.("Failed to serve bundled renderer asset", error)
      })
      const body = stream
        ? (Readable.toWeb(stream) as unknown as BodyInit)
        : null
      return new Response(body, {
        headers,
        status: 200,
      })
    } catch (error) {
      logError?.("Failed to serve bundled renderer asset", error)
      return new Response("Internal Server Error", {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
        },
        status: 500,
      })
    }
  }
}

export function registerBundledRendererProtocol(
  protocolLike: {
    handle(
      scheme: string,
      handler: (request: Request) => Promise<Response>
    ): void
  },
  options: BundledRendererHandlerOptions
): void {
  protocolLike.handle(BUNDLED_APP_SCHEME, createBundledRendererHandler(options))
}
