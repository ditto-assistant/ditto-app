/**
 * `GET /api/v5/agents/{agent}/artifacts/{id}/content`: the raw bytes behind an
 * artifact (downloads, Markdown/PDF export, the Word viewer). The route table
 * only speaks JSON, so mockFetch.ts calls this before it, and the body is the
 * artifact the Files feed lists, with its own Content-Type.
 *
 * `…/artifacts/{id}/workbook` answers here too: the .xlsx a Library spreadsheet
 * links to, or the server's 404 when there is none to serve.
 */
import { workbookSourceURL, XLSX_CONTENT_TYPE } from "@/lib/workbookArtifact"
import { simulatorArtifactsSnapshot } from "../mockFetchDittoAPI"
import {
  registerSimulatorResponseBodyBytes,
  simulatorJSONResponse,
  simulatorUTF8ByteLength,
} from "../simulatorLatency"

const CONTENT_PATH =
  /^\/api\/v5\/agents\/[^/]+\/artifacts\/([^/]+)\/(content|workbook)\/?$/

const json = (body: unknown, status: number) =>
  simulatorJSONResponse(body, { status })

function disposition(filename: string) {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_")
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`
}

async function workbookResponse(
  artifact: ReturnType<typeof simulatorArtifactsSnapshot>[number]
): Promise<Response> {
  const missing = () => json({ error: "workbook not found" }, 404)
  const source = workbookSourceURL(artifact.content, artifact.metadata)
  if (!source) return missing()
  try {
    const upload = await fetch(source)
    if (!upload.ok) {
      await upload.body?.cancel()
      return missing()
    }
    const blob = await upload.blob()
    return registerSimulatorResponseBodyBytes(
      new Response(blob, { headers: { "Content-Type": XLSX_CONTENT_TYPE } }),
      blob.size
    )
  } catch {
    return missing()
  }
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

  if (match[2] === "workbook") return workbookResponse(artifact)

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
    const text = JSON.stringify(artifact.metadata, null, 2)
    return registerSimulatorResponseBodyBytes(
      new Response(text, {
        headers: { ...headers, "Content-Type": "application/json" },
      }),
      simulatorUTF8ByteLength(text)
    )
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
        const blob = await asset.blob()
        return registerSimulatorResponseBodyBytes(
          new Response(blob, {
            headers: {
              ...headers,
              "Content-Type":
                artifact.contentType || "application/octet-stream",
            },
          }),
          blob.size
        )
      } catch {
        // A stale upload URL must not hide another available asset candidate.
      }
    }
    return json({ error: "file content unavailable" }, 404)
  }

  return registerSimulatorResponseBodyBytes(
    new Response(artifact.content, {
      headers: {
        ...headers,
        "Content-Type": artifact.contentType || "text/plain; charset=utf-8",
      },
    }),
    simulatorUTF8ByteLength(artifact.content)
  )
}
