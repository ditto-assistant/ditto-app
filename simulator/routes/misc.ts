import {
  createSimulatorTerms,
  SIMULATOR_TERMS,
} from "../../src/simulator/termsState"
import { route } from "../lib/router"

const demoCollections = [
  {
    id: "col-bookmarked",
    user_id: "sim-user",
    title: "Bookmarked",
    description: "Quick saves from conversations",
    created_at: "2026-04-20T14:00:00.000Z",
    updated_at: "2026-04-20T14:00:00.000Z",
  },
  {
    id: "col-research",
    user_id: "sim-user",
    title: "Research",
    description: "References and follow-up ideas",
    created_at: "2026-04-21T14:00:00.000Z",
    updated_at: "2026-04-21T14:00:00.000Z",
  },
]

let demoBookmarks = [
  {
    id: "bookmark-browser-check",
    user_id: "sim-user",
    collection_id: "col-bookmarked",
    conversation_id: "pair-browser-check",
    bookmarked_at: "2026-04-29T16:35:00.000Z",
    user_message: "Can you check the browser artifact layout on mobile?",
    assistant_message:
      "The artifact panel should keep documents and saved exchanges in one searchable workspace, with bookmarks available as a filter instead of a separate tab.",
  },
  {
    id: "bookmark-research-note",
    user_id: "sim-user",
    collection_id: "col-research",
    conversation_id: "pair-research-note",
    bookmarked_at: "2026-04-28T11:20:00.000Z",
    user_message: "Save the outline for the launch research notes.",
    assistant_message:
      "Use the research folder for synthesis links, source notes, and the final markdown artifact so follow-up work stays grouped.",
  },
]

// Current and historical acceptance kept apart (src/simulator/termsState.ts),
// so the standalone simulator can answer a re-acceptance too.
export const simulatorTerms = createSimulatorTerms(SIMULATOR_TERMS.never)

let simulatorGraphSharingSettings = {
  userId: "sim-user",
  publicSubscriptionsEnabled: false,
  title: "Demo Knowledge Graph",
  description: "Saved simulator memories and subject context.",
  createdAt: "2026-06-16T12:00:00.000Z",
  updatedAt: "2026-06-16T12:00:00.000Z",
}

let simulatorGraphSubscriptions = [
  {
    id: 1,
    subscriberUserId: "sim-user",
    graphUserId: "minos-user",
    graphUsername: "minos",
    graphFirstName: "Minos",
    graphLastName: "",
    graphTitle: "Minos Miner Mentor",
    graphDescription: "Onboarding guides and miner operations notes.",
    graphEnabled: true,
    createdAt: "2026-06-16T12:00:00.000Z",
    updatedAt: "2026-06-16T12:00:00.000Z",
  },
]

let simulatorGraphSubscribers = [
  {
    id: 1,
    subscriberUserId: "miner-user",
    subscriberUsername: "miner",
    subscriberFirstName: "Demo",
    subscriberLastName: "Miner",
    createdAt: "2026-06-16T12:00:00.000Z",
    updatedAt: "2026-06-16T12:00:00.000Z",
  },
]

export function setSimulatorTOSAccepted(accepted: boolean) {
  simulatorTerms.set({ accepted })
}

export function registerMiscRoutes() {
  // Health check
  route("GET", "/api/v4/health", () => {
    return Response.json({ status: "ok", simulator: true })
  })

  // Build info
  route("GET", "/api/v4/info/build", () => {
    return Response.json({
      version: "simulator-0.1.0",
      environment: "simulator",
    })
  })

  // Region status
  route("GET", "/api/v4/region/status", () => {
    return Response.json({ blocked: false, region: "US" })
  })

  // Terms of service
  route("GET", "/api/v2/terms-of-service", () => {
    return Response.json({
      id: 1,
      version: "2.0",
      content:
        "# Terms of Service\n\nDemo terms of service. You must be at least 18 years old to use Ditto.",
      published_at: "2026-01-01T00:00:00.000Z",
    })
  })

  route("POST", "/api/v2/terms-of-service/accept", async (req) => {
    const body = (await req.json().catch(() => ({}))) as {
      ageAcknowledged?: boolean
    }
    if (!body.ageAcknowledged) {
      return Response.json(
        { error: "Age acknowledgement is required" },
        { status: 400 }
      )
    }

    setSimulatorTOSAccepted(true)
    return Response.json({ success: true })
  })

  // Drafts (v2 + v3)
  route("GET", "/api/v2/users/:user_id/drafts", () => {
    return Response.json({ prompt: "" })
  })

  route("GET", "/api/v3/users/:user_id/drafts", () => {
    return Response.json({ prompt: "" })
  })

  route("PATCH", "/api/v3/users/:user_id/drafts", () => {
    return new Response(null, { status: 204 })
  })

  // Personality sync
  route("GET", "/api/v3/users/:user_id/personality-sync-status", () => {
    return Response.json({ synced: true })
  })

  // What's new
  route("GET", "/api/v3/users/:user_id/app-preferences/whats-new", () => {
    return Response.json({ dismissedVersions: [] })
  })

  route("POST", "/api/v3/users/:user_id/app-preferences/whats-new", () => {
    return new Response(null, { status: 204 })
  })

  // Bookmarks
  route("GET", "/api/v4/users/:user_id/bookmarks", (_req, url) => {
    const collectionId = url.searchParams.get("collection_id")
    const bookmarks = collectionId
      ? demoBookmarks.filter(
          (bookmark) => bookmark.collection_id === collectionId
        )
      : demoBookmarks

    return Response.json({ bookmarks })
  })

  route(
    "PATCH",
    "/api/v4/users/:user_id/bookmarks/:bookmark_id",
    async (req, _url, params) => {
      const body = await req.json().catch(() => ({}))
      const bookmark = demoBookmarks.find(
        (item) => item.id === params.bookmark_id
      )
      if (!bookmark) {
        return Response.json({ error: "Bookmark not found" }, { status: 404 })
      }

      if (
        typeof body === "object" &&
        body !== null &&
        "collection_id" in body &&
        typeof body.collection_id === "string"
      ) {
        bookmark.collection_id = body.collection_id
      }

      return Response.json(bookmark)
    }
  )

  route(
    "DELETE",
    "/api/v4/users/:user_id/bookmarks/:bookmark_id",
    (_req, _url, params) => {
      demoBookmarks = demoBookmarks.filter(
        (bookmark) => bookmark.id !== params.bookmark_id
      )
      return new Response(null, { status: 204 })
    }
  )

  route("POST", "/api/v4/users/:user_id/bookmarks", async (req) => {
    const body = await req.json().catch(() => ({}))
    const bookmark = {
      id: `bookmark-${Date.now()}`,
      user_id: "sim-user",
      collection_id:
        typeof body.collection_id === "string"
          ? body.collection_id
          : "col-bookmarked",
      conversation_id:
        typeof body.conversation_id === "string"
          ? body.conversation_id
          : `pair-${Date.now()}`,
      bookmarked_at: new Date().toISOString(),
      user_message:
        typeof body.user_message === "string" ? body.user_message : "",
      assistant_message:
        typeof body.assistant_message === "string"
          ? body.assistant_message
          : "",
    }
    demoBookmarks = [bookmark, ...demoBookmarks]
    return Response.json(bookmark)
  })

  // Collections
  route("GET", "/api/v4/users/:user_id/collections", () => {
    return Response.json({ collections: demoCollections })
  })

  // Goals
  route("GET", "/api/v4/users/:user_id/goals", () => {
    return Response.json({ items: [] })
  })

  route("GET", "/api/v4/users/:user_id/goals/active", () => {
    return Response.json({ items: [] })
  })

  // Thought trains
  route("GET", "/api/v4/users/:user_id/thought-trains", () => {
    return Response.json({ items: [] })
  })

  // Personality assessments
  route("GET", "/api/v4/users/:user_id/personality/assessments", () => {
    return Response.json({ results: [] })
  })

  // Friends
  route("GET", "/api/v4/users/:user_id/friends", () => {
    return Response.json({ items: [] })
  })

  route("GET", "/api/v4/users/:user_id/friends/requests", () => {
    return Response.json({ items: [] })
  })

  // Shares
  route("GET", "/api/v4/users/:user_id/shares", () => {
    return Response.json({ items: [] })
  })

  // MCP
  route("GET", "/api/v2/mcp/keys", () => {
    return Response.json({ keys: [] })
  })

  route("GET", "/api/v2/mcp/servers", () => {
    return Response.json({ servers: [] })
  })

  // Voices
  route("GET", "/api/v3/voices", () => {
    return Response.json({ voices: [] })
  })

  // Starter prompts
  route("POST", "/api/v4/users/:user_id/starter-prompts", () => {
    return Response.json({
      prompts: [
        "What have we talked about recently?",
        "Help me brainstorm ideas for my project",
        "Summarize what you know about me",
        "What are the connections between my interests?",
      ],
    })
  })

  // Feedback
  route("POST", "/v1/feedback", () => {
    return Response.json({ success: true })
  })

  // Balance (v1)
  route("GET", "/v1/balance", (_req, _url, _params, scenario) => {
    return Response.json({ balance: scenario.user?.balance ?? 100000 })
  })

  // Stripe (no-op in simulator)
  route("POST", "/v1/stripe/checkout-session", () => {
    return Response.json({ url: "#simulator-no-stripe" })
  })

  route("POST", "/v1/stripe/portal-session", () => {
    return Response.json({ url: "#simulator-no-stripe" })
  })

  // Upload (no-op)
  route("POST", "/api/v2/users/:user_id/upload/presigned", () => {
    return Response.json({
      uploadURL: "https://example.com/fake-upload",
      fileURL: "https://example.com/simulator-upload",
      expiration: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    })
  })

  route("POST", "/api/v2/users/:user_id/upload", async (req) => {
    const form = await req.formData().catch(() => null)
    const file = form?.get("file")
    const uploadFile = file instanceof File ? file : null
    const filename = uploadFile?.name || "simulator-upload.md"
    const contentType =
      uploadFile?.type ||
      (filename.toLowerCase().endsWith(".md")
        ? "text/markdown"
        : "application/pdf")
    const encodedFilename = encodeURIComponent(filename)

    return Response.json({
      fileID: `sim-file-${Date.now()}`,
      downloadURL: `https://example.com/simulator/${encodedFilename}`,
      fileURL: `https://storage.example.com/simulator/${encodedFilename}`,
      filename,
      sanitizedFilename: filename.replace(/[^a-zA-Z0-9._-]/g, "_"),
      contentType,
      originalType: contentType,
      size: uploadFile?.size ?? 0,
      expiration: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      converted: false,
    })
  })

  // Profile visibility
  route("GET", "/api/v4/users/:user_id/profile-visibility", () => {
    return Response.json({ visibility: "private" })
  })

  // Memory sharing
  route("GET", "/api/v4/users/:user_id/memory-sharing", () => {
    return Response.json({ items: [] })
  })

  route("GET", "/api/v4/users/:user_id/kg/sharing-settings", () => {
    return Response.json(simulatorGraphSharingSettings)
  })

  route("PATCH", "/api/v4/users/:user_id/kg/sharing-settings", async (req) => {
    const body = await req.json().catch(() => ({}))
    simulatorGraphSharingSettings = {
      ...simulatorGraphSharingSettings,
      publicSubscriptionsEnabled: Boolean(body.publicSubscriptionsEnabled),
      title: String(body.title ?? ""),
      description: String(body.description ?? ""),
      updatedAt: new Date().toISOString(),
    }
    return Response.json(simulatorGraphSharingSettings)
  })

  route("GET", "/api/v4/users/:user_id/kg/subscriptions", () => {
    return Response.json(simulatorGraphSubscriptions)
  })

  route("POST", "/api/v4/users/:user_id/kg/subscriptions", async (req) => {
    const body = await req.json().catch(() => ({}))
    const username = String(body.username ?? "")
      .trim()
      .replace(/^@/, "")
    const existing = simulatorGraphSubscriptions.find(
      (subscription) => subscription.graphUsername === username
    )
    if (existing) return Response.json(existing)
    const subscription = {
      id: Date.now(),
      subscriberUserId: "sim-user",
      graphUserId: `${username}-user`,
      graphUsername: username,
      graphFirstName: "",
      graphLastName: "",
      graphTitle: username ? `@${username}` : "Untitled graph",
      graphDescription: "",
      graphEnabled: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    simulatorGraphSubscriptions = [...simulatorGraphSubscriptions, subscription]
    return Response.json(subscription, { status: 201 })
  })

  route(
    "DELETE",
    "/api/v4/users/:user_id/kg/subscriptions/:username",
    (_req, _url, params) => {
      simulatorGraphSubscriptions = simulatorGraphSubscriptions.filter(
        (subscription) => subscription.graphUsername !== params.username
      )
      return new Response(null, { status: 204 })
    }
  )

  route("GET", "/api/v4/users/:user_id/kg/subscribers", () => {
    return Response.json(simulatorGraphSubscribers)
  })

  // Google workspace
  route("GET", "/api/v4/users/:user_id/google/status", () => {
    return Response.json({ connected: false })
  })

  // Sync status
  route("POST", "/api/v3/users/:user_id/sync-status", () => {
    return Response.json({ status: "complete" })
  })

  route("POST", "/api/v4/users/:user_id/sync", () => {
    return Response.json({ messageId: "sim-sync-001", status: "complete" })
  })
}
