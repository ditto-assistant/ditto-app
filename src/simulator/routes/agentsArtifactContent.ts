/**
 * `GET /api/v5/agents/{agent}/artifacts/{id}/content`: the raw bytes behind an
 * artifact (downloads, Markdown/PDF export, the Word viewer). The route table
 * only speaks JSON, so mockFetch.ts calls this before it, and the body is the
 * artifact the Files feed lists, with its own Content-Type.
 */
import { simulatorArtifactsSnapshot } from "../mockFetchDittoAPI"

const CONTENT_PATH =
  /^\/api\/v5\/agents\/[^/]+\/artifacts\/([^/]+)\/content\/?$/

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })

function disposition(filename: string) {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_")
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`
}

export async function simulatorArtifactContentResponse(
  url: URL,
  method: string
): Promise<Response | null> {
  if (method.toUpperCase() !== "GET") return null
  const match = url.pathname.match(CONTENT_PATH)
  if (!match) return null
  const id = decodeURIComponent(match[1])
  const artifact = simulatorArtifactsSnapshot().find((row) => row.id === id)
  if (!artifact) return json({ error: "artifact not found" }, 404)

  const filename =
    artifact.originalFilename ||
    artifact.path.split("/").pop() ||
    artifact.title ||
    "artifact"
  const headers: Record<string, string> = {
    "X-Artifact-Revision": String(artifact.revision ?? 1),
  }
  if (url.searchParams.get("download") === "1")
    headers["Content-Disposition"] = disposition(filename)

  if (artifact.artifactType === "bookmark") {
    return new Response(JSON.stringify(artifact.metadata, null, 2), {
      headers: { ...headers, "Content-Type": "application/json" },
    })
  }

  // Images and other uploads carry no inline text: their bytes are the
  // simulator's own bundled asset (the same file the Files grid previews).
  const assetCandidates = [
    artifact.fileURL,
    artifact.downloadURL,
    artifact.previewURL,
  ].filter(
    (candidate) =>
      candidate.startsWith("/") ||
      candidate.startsWith("blob:") ||
      candidate.startsWith("data:")
  )
  if (!artifact.content && assetCandidates.length > 0) {
    for (const assetURL of assetCandidates) {
      try {
        const asset = await fetch(assetURL)
        if (!asset.ok) {
          await asset.body?.cancel()
          continue
        }
        return new Response(await asset.blob(), {
          headers: {
            ...headers,
            "Content-Type": artifact.contentType || "application/octet-stream",
          },
        })
      } catch {
        // A stale upload URL must not hide another available asset candidate.
      }
    }
    return json({ error: "file content unavailable" }, 404)
  }

  return new Response(artifact.content, {
    headers: {
      ...headers,
      "Content-Type": artifact.contentType || "text/plain; charset=utf-8",
    },
  })
}
