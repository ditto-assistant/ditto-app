import { route } from "../lib/router"

interface Artifact {
  id: string
  agentId: string
  path: string
  title: string
  artifactType: string
  fileType: string
  contentType: string
  content?: string
  downloadURL?: string
  revision: number
  editable: boolean
  sizeBytes: number
  totalLines: number
  messageRole?: string
  contentIndex?: number
  createdAt: string
  updatedAt: string
  metadata?: Record<string, unknown>
}

interface ArtifactShare {
  artifactId: string
  agentId: string
  shareId: string
  published: boolean
  publicUrl: string
  username: string
  title: string
  contentType: string
  createdAt: string
  updatedAt: string
}

const now = "2026-04-29T18:45:00Z"

const contents = new Map<string, string>([
  [
    "artifact-drive-rollout",
    `# Google Drive Access Rollout Memo

## Recommendation
Start with selected-file workflows, then graduate to folder and workspace search after launch-partner evidence is strong enough for restricted-scope verification.

## Proof to collect
- Picker flow screenshots
- File deletion and retention behavior
- Partner workflows that cannot work with drive.file
- CASA/security budget estimate`,
  ],
  [
    "artifact-launch-notes",
    `# Launch Partner Notes

Keep every partner note tied to a next action.

## Tracker columns
- Owner
- Current ask
- Proof point
- Blocker
- Follow-up date`,
  ],
])

const artifacts: Artifact[] = [
  {
    id: "artifact-drive-rollout",
    agentId: "main",
    path: "reports/google-drive-access-rollout.md",
    title: "Google Drive Access Rollout Memo",
    artifactType: "markdown",
    fileType: "markdown",
    contentType: "text/markdown",
    revision: 3,
    editable: true,
    sizeBytes: contents.get("artifact-drive-rollout")!.length,
    totalLines: contents.get("artifact-drive-rollout")!.split("\n").length,
    messageRole: "output",
    contentIndex: 0,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: "artifact-launch-notes",
    agentId: "main",
    path: "plans/launch-partner-notes.md",
    title: "Launch Partner Notes",
    artifactType: "markdown",
    fileType: "markdown",
    contentType: "text/markdown",
    revision: 1,
    editable: true,
    sizeBytes: contents.get("artifact-launch-notes")!.length,
    totalLines: contents.get("artifact-launch-notes")!.split("\n").length,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: "artifact-diagram",
    agentId: "main",
    path: "messages/output-1/memory-map-sketch.png",
    title: "Memory Map Sketch",
    artifactType: "image_generation",
    fileType: "png",
    contentType: "image/png",
    downloadURL: "/assets/simulator/memory-map-sketch.png",
    revision: 1,
    editable: false,
    sizeBytes: 428512,
    totalLines: 0,
    messageRole: "output",
    contentIndex: 1,
    createdAt: now,
    updatedAt: now,
  },
]

const shares = new Map<string, ArtifactShare>()

const visibleArtifacts = (agentId: string) =>
  artifacts.filter((artifact) => artifact.agentId === (agentId || "main"))

const toListArtifact = (artifact: Artifact) => ({
  ...artifact,
  content: "",
})

function listArtifacts(url: URL, agentId: string) {
  const artifactType = url.searchParams.get("artifactType") ?? ""
  const fileType = url.searchParams.get("fileType") ?? ""
  const contentType = url.searchParams.get("contentType") ?? ""
  const path = url.searchParams.get("path") ?? ""
  const maxItems = Number(url.searchParams.get("maxItems") ?? "50")
  const filtered = visibleArtifacts(agentId).filter((artifact) => {
    if (artifactType && artifact.artifactType !== artifactType) return false
    if (fileType && artifact.fileType !== fileType) return false
    if (contentType && artifact.contentType !== contentType) return false
    if (path && artifact.path !== path) return false
    return true
  })
  const limit = Number.isFinite(maxItems) ? Math.min(maxItems, 100) : 50
  const page = filtered.slice(0, limit)
  return Response.json({
    artifacts: page.map(toListArtifact),
    limit,
    total: filtered.length,
    truncated: page.length < filtered.length,
  })
}

function getArtifact(agentId: string, artifactId: string) {
  return visibleArtifacts(agentId).find(
    (artifact) => artifact.id === artifactId
  )
}

const shareKey = (agentId: string, artifactId: string) =>
  `${agentId || "main"}:${artifactId}`

const toUnpublishedShare = (
  agentId: string,
  artifactId: string
): ArtifactShare => ({
  artifactId,
  agentId: agentId || "main",
  shareId: "",
  published: false,
  publicUrl: "",
  username: "",
  title: "",
  contentType: "",
  createdAt: "",
  updatedAt: "",
})

const canPublishArtifact = (artifact: Artifact) =>
  artifact.fileType === "markdown" ||
  artifact.fileType === "html" ||
  artifact.artifactType === "markdown" ||
  artifact.artifactType === "html" ||
  artifact.contentType.startsWith("image/") ||
  artifact.artifactType === "image_generation"

const artifactDocumentMetadataForPath = (path: string) => {
  const extension = path.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? ""
  return extension === "html" || extension === "htm"
    ? {
        artifactType: "html",
        fileType: "html",
        contentType: "text/html",
      }
    : {
        artifactType: "markdown",
        fileType: "markdown",
        contentType: "text/markdown",
      }
}

export function getSimulatorArtifactForPresentation(
  agentId: string,
  artifactId: string
) {
  const artifact = getArtifact(agentId, artifactId)
  return artifact ? toListArtifact(artifact) : null
}

export function registerArtifactRoutes() {
  route("GET", "/api/v5/agents/:agent_id/artifacts", (_req, url, params) => {
    return listArtifacts(url, params.agent_id)
  })

  route(
    "POST",
    "/api/v5/agents/:agent_id/artifacts",
    async (req, _url, params) => {
      const body = await req.json().catch(() => ({}))
      const content = String(body.content ?? "")
      const path = String(body.path ?? "untitled.md")
      const documentMetadata = artifactDocumentMetadataForPath(path)
      const artifact: Artifact = {
        id: `artifact-${Date.now()}`,
        agentId: params.agent_id || "main",
        path,
        title: String(body.title || body.path || "Untitled"),
        artifactType: String(
          body.artifactType || documentMetadata.artifactType
        ),
        fileType: String(body.fileType || documentMetadata.fileType),
        contentType: String(body.contentType || documentMetadata.contentType),
        revision: 1,
        editable: true,
        sizeBytes: content.length,
        totalLines: content ? content.split("\n").length : 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        metadata: body.metadata ?? {},
      }
      artifacts.unshift(artifact)
      contents.set(artifact.id, content)
      return Response.json(artifact, { status: 201 })
    }
  )

  route(
    "GET",
    "/api/v5/agents/:agent_id/artifacts/:artifact_id/share",
    (_req, _url, params) => {
      const artifact = getArtifact(params.agent_id, params.artifact_id)
      if (!artifact) {
        return Response.json({ error: "not found" }, { status: 404 })
      }
      return Response.json(
        shares.get(shareKey(params.agent_id, params.artifact_id)) ??
          toUnpublishedShare(params.agent_id, params.artifact_id)
      )
    }
  )

  route(
    "PUT",
    "/api/v5/agents/:agent_id/artifacts/:artifact_id/share",
    (_req, _url, params, scenario) => {
      const artifact = getArtifact(params.agent_id, params.artifact_id)
      if (!artifact) {
        return Response.json({ error: "not found" }, { status: 404 })
      }
      if (!canPublishArtifact(artifact)) {
        return Response.json(
          { status: 400, message: "unsupported artifact type" },
          { status: 400 }
        )
      }
      const handle = scenario.user.username?.trim()
      if (!handle) {
        return Response.json(
          { status: 403, message: "handle required for public sharing" },
          { status: 403 }
        )
      }

      const existing = shares.get(shareKey(params.agent_id, params.artifact_id))
      const timestamp = new Date().toISOString()
      const shareId =
        existing?.shareId ||
        `sim-${params.artifact_id.replace(/[^a-zA-Z0-9]/g, "-")}`
      const share: ArtifactShare = {
        artifactId: artifact.id,
        agentId: params.agent_id || "main",
        shareId,
        published: true,
        publicUrl: `https://share.heyditto.ai/s/${shareId}`,
        username: handle,
        title: artifact.title || artifact.path,
        contentType: artifact.contentType,
        createdAt: existing?.createdAt || timestamp,
        updatedAt: timestamp,
      }
      shares.set(shareKey(params.agent_id, params.artifact_id), share)
      return Response.json(share)
    }
  )

  route(
    "DELETE",
    "/api/v5/agents/:agent_id/artifacts/:artifact_id/share",
    (_req, _url, params) => {
      const existing = shares.get(shareKey(params.agent_id, params.artifact_id))
      if (existing) {
        shares.set(shareKey(params.agent_id, params.artifact_id), {
          ...existing,
          published: false,
          publicUrl: "",
          updatedAt: new Date().toISOString(),
        })
      }
      return new Response(null, { status: 204 })
    }
  )

  route(
    "GET",
    "/api/v5/agents/:agent_id/artifacts/:artifact_id",
    (_req, _url, params) => {
      const artifact = getArtifact(params.agent_id, params.artifact_id)
      if (!artifact) {
        return Response.json({ error: "not found" }, { status: 404 })
      }
      const content = contents.get(artifact.id) ?? ""
      return Response.json({
        artifact: toListArtifact(artifact),
        startLine: content ? 1 : 0,
        endLine: content ? content.split("\n").length : 0,
        totalLines: content ? content.split("\n").length : 0,
        totalBytes: content.length,
        revision: artifact.revision,
        truncated: false,
        logicalLineWrapping: false,
        maxDisplayLineBytes: 2000,
        content,
      })
    }
  )

  route(
    "PATCH",
    "/api/v5/agents/:agent_id/artifacts/:artifact_id",
    async (req, _url, params) => {
      const artifact = getArtifact(params.agent_id, params.artifact_id)
      if (!artifact) {
        return Response.json({ error: "not found" }, { status: 404 })
      }
      const body = await req.json().catch(() => ({}))
      if (body.path) artifact.path = String(body.path)
      if (body.title) artifact.title = String(body.title)
      if (body.content !== undefined) {
        const content = String(body.content)
        contents.set(artifact.id, content)
        artifact.sizeBytes = content.length
        artifact.totalLines = content ? content.split("\n").length : 0
      }
      artifact.revision += 1
      artifact.updatedAt = new Date().toISOString()
      return Response.json(toListArtifact(artifact))
    }
  )

  route(
    "DELETE",
    "/api/v5/agents/:agent_id/artifacts/:artifact_id",
    (_req, _url, params) => {
      const index = artifacts.findIndex(
        (artifact) =>
          artifact.agentId === params.agent_id &&
          artifact.id === params.artifact_id
      )
      if (index === -1) {
        return Response.json({ error: "not found" }, { status: 404 })
      }
      contents.delete(artifacts[index].id)
      artifacts.splice(index, 1)
      return new Response(null, { status: 204 })
    }
  )
}
