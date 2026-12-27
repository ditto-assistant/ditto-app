/**
 * Memories, subjects, insights, graph subscriptions, friends, feedback and the
 * media endpoints (uploads, read-aloud, voice preview, transcription) that no
 * legacy simulator handler answers. Detail and write routes resolve against the
 * same fixtures the legacy list handlers serve (see memoryFixtures.ts).
 */
import { structuredMemoryRoutes } from "./structuredMemories"
import {
  deleteSimulatorConversation,
  simulatorTimestamp,
} from "../mockChatState"
import {
  simulatorExternalMemories,
  type SimulatorFeedbackReport,
  simulatorFeedbackReports,
  simulatorFriendDirectory,
  simulatorInsightReport,
  simulatorKGSubscriptions,
  simulatorScopedInsightReport,
  simulatorUser,
  simulatorUserResponse,
} from "../mockFetchDittoAPI"
import {
  recordSimulatorUpload,
  SIMULATOR_UPLOAD_ORIGIN,
  simulatorUploadURL,
} from "../mockUploads"
import { SIMULATOR_USER_ID } from "../simulatorConfig"
import {
  simulatorBatchTranscript,
  simulatorRealtimeToken,
} from "../simulatorDictation"
import { setLargeSpaceMemoryFeedback } from "../scenarios/largeSpace"
import {
  isPersonalityReadScenario,
  startPersonalityReadJob,
} from "../scenarios/personalityRead"
import {
  editSimulatorSubject,
  findSimulatorMemory,
  findSimulatorSubject,
  markSimulatorPairDeleted,
  simulatorMemoryText,
  simulatorPairDetails,
  simulatorPairIDsForSubject,
  simulatorSubjectMemoryPreview,
} from "./memoryFixtures"
import { failure, noContent, reply, route, type SimulatorRoute } from "./router"
import {
  isNoveltySearchScenario,
  NOVELTY_SEARCH_DESCRIPTION,
  NOVELTY_SEARCH_OWNER,
  NOVELTY_SEARCH_SLUG,
  NOVELTY_SEARCH_TITLE,
} from "../scenarios/noveltySearch"
import {
  isShareMemoryFriendScenario,
  isShareMemoryScenario,
  SHARE_MEMORY_OWNER,
} from "../scenarios/shareMemory"

/** Presigned URLs in the simulator never expire within a demo session. */
// One page of a subject's memories, as on the backend.
const SUBJECT_MEMORY_PAGE = 25

const SIMULATOR_URL_EXPIRATION = "2026-12-31T23:59:59.000Z"
/** Shown when a presign asks for a file this page never uploaded. */
const SIMULATOR_FALLBACK_ASSET = "/assets/simulator/memory-map-sketch.png"

const textField = (value: unknown) =>
  typeof value === "string" ? value.trim() : ""

// --- Audio --------------------------------------------------------------------

let silentClip: string | undefined

/** A quarter second of 8 kHz mono silence as a WAV data URL. */
function silentAudioURL(): string {
  if (silentClip) return silentClip
  const samples = 2000
  const bytes = new Uint8Array(44 + samples)
  const view = new DataView(bytes.buffer)
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i)
  }
  ascii(0, "RIFF")
  view.setUint32(4, 36 + samples, true)
  ascii(8, "WAVE")
  ascii(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, 8000, true)
  view.setUint32(28, 8000, true)
  view.setUint16(32, 1, true)
  view.setUint16(34, 8, true)
  ascii(36, "data")
  view.setUint32(40, samples, true)
  bytes.fill(128, 44) // 8-bit PCM silence is the midpoint
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  silentClip = `data:audio/wav;base64,${btoa(binary)}`
  return silentClip
}

const dictations = [
  "Remind me to send the onboarding flow review to Priya before Thursday's design crit.",
  "Draft a note to the team that the pricing page mocks are ready for feedback.",
  "Add a follow-up to check activation numbers once the checklist experiment ends.",
]
let dictationCount = 0

// --- Uploads ------------------------------------------------------------------

let uploadCount = 0

const safeFilename = (name: string) =>
  name
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "upload"

/** Storage key for a new upload: `<uid>/attachments/<folder>/<n>-<name>`. */
function uploadKey(userID: string, folder: string, filename: string) {
  uploadCount += 1
  return `${userID}/attachments/${folder}/sim-${uploadCount}-${safeFilename(filename)}`
}

// --- Knowledge graph subscriptions --------------------------------------------

const subscribableGraphs = () => [
  ...simulatorFriendDirectory.map((user) => ({
    uid: user.uid,
    username: user.username,
    firstName: user.firstName,
    lastName: user.lastName,
  })),
  {
    uid: "sim-sharer",
    username: "ariadne",
    firstName: "Ariadne",
    lastName: "Tester",
  },
  // Sam can subscribe to the Space Maya shared with him.
  ...(isShareMemoryFriendScenario() ? [SHARE_MEMORY_OWNER] : []),
  // The public Novelty Search Space (scenarios/noveltySearch.ts).
  ...(isNoveltySearchScenario() ? [NOVELTY_SEARCH_OWNER] : []),
]
let subscriptionID = 81

// --- Per-friend sharing of your own graphs --------------------------------------

type FriendShare = {
  id: number
  ownerUserId: string
  friendUserId: string
  friendUsername: string
  friendFirstName: string
  friendLastName: string
  status: string
  createdAt: string
  updatedAt: string
}

/** Friend shares per graph; "" is the user's main memory (no ?kg=). */
const friendShares = new Map<string, FriendShare[]>()
let friendShareID = 61

const friendShareKG = (query: URLSearchParams) => (query.get("kg") ?? "").trim()

function friendSharesFor(kg: string): FriendShare[] {
  let shares = friendShares.get(kg)
  if (!shares) {
    shares = []
    // Main memory starts shared with one accepted friend, so "Specific
    // friends" has a row to show and "Make private" has something to revoke.
    // The share-memory demo starts private, with nothing shared.
    const jordan =
      kg === "" && !isShareMemoryScenario()
        ? simulatorFriendDirectory[0]
        : undefined
    if (jordan)
      shares.push({
        id: friendShareID,
        ownerUserId: SIMULATOR_USER_ID,
        friendUserId: jordan.uid,
        friendUsername: jordan.username,
        friendFirstName: jordan.firstName,
        friendLastName: jordan.lastName,
        status: "active",
        createdAt: simulatorTimestamp,
        updatedAt: simulatorTimestamp,
      })
    friendShares.set(kg, shares)
  }
  return shares
}

export const memoryRoutes: SimulatorRoute[] = [
  ...structuredMemoryRoutes,
  // Terms of service by version (the accepted version's text).
  route("GET", "/api/v2/terms-of-service/:version", ({ params }) => ({
    id: 1,
    content:
      "# Terms of Service\n\nSimulator terms of service. You must be at least 18 years old to use Ditto.",
    version: params.version,
    published_at: simulatorTimestamp,
  })),

  // --- Single memory reads ---------------------------------------------------
  route("GET", "/api/v2/users/:userID/conversations/:pairID", ({ params }) => {
    const memory = findSimulatorMemory(params.pairID)
    return memory ?? failure(404, "memory not found")
  }),
  route("GET", "/api/v5/users/:userID/conversations/:pairID", ({ params }) => {
    const memory = findSimulatorMemory(params.pairID)
    return memory ? { memory } : failure(404, "memory not found")
  }),
  route("GET", "/api/v3/users/:userId/memories/:pairID", ({ params }) => {
    const memory = findSimulatorMemory(params.pairID)
    return { memories: memory ? [memory] : [] }
  }),
  route(
    "DELETE",
    "/api/v4/users/:userId/conversations/:conversationID",
    ({ params }) => {
      const pairID = params.conversationID
      const deleted = deleteSimulatorConversation(pairID)
      markSimulatorPairDeleted(pairID)
      return {
        success: deleted,
        message: deleted
          ? "Conversation deleted successfully"
          : "Conversation not found",
        cleanupStats: {
          firestoreDeleted: deleted,
          kgPairDeleted: deleted,
          subjectsOrphaned: 0,
          attachmentsClean: true,
          orphanPairsCleaned: 0,
          orphanSubjectsCleaned: 0,
        },
      }
    }
  ),

  // Thumbs up / down on a reply. The feed reads feedbackType off the memory.
  route(
    "POST",
    "/api/v4/users/:userId/pairs/:pairId/feedback",
    ({ params, body }) => {
      const feedbackType = body.feedbackType
      if (feedbackType !== "like" && feedbackType !== "dislike")
        return failure(400, "feedbackType must be like or dislike")
      const memory = findSimulatorMemory(params.pairId)
      if (!memory) return failure(404, "memory not found")
      const comment = textField(body.comment)
      memory.feedbackType = feedbackType
      memory.feedbackComment = comment || undefined
      setLargeSpaceMemoryFeedback(memory.id, feedbackType, comment || undefined)
      return {
        success: true,
        pairId: params.pairId,
        feedbackType,
        comment: comment || null,
        message: "Feedback saved",
      }
    }
  ),
  route(
    "DELETE",
    "/api/v4/users/:userId/pairs/:pairId/feedback",
    ({ params }) => {
      const memory = findSimulatorMemory(params.pairId)
      if (memory) {
        delete memory.feedbackType
        delete memory.feedbackComment
        setLargeSpaceMemoryFeedback(memory.id)
      }
      return {
        success: true,
        pairId: params.pairId,
        message: "Feedback removed",
      }
    }
  ),
  route("GET", "/api/v4/users/:userId/pairs/details", ({ query }) => ({
    results: (query.get("pairIds") ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean)
      .map(simulatorPairDetails)
      .filter((details) => details !== null),
  })),

  // --- Subjects ----------------------------------------------------------------
  // `pairs` must precede `:subjectId`, which would otherwise capture it.
  route("GET", "/api/v4/users/:userId/kg/subjects/pairs", ({ query }) => {
    const subjectIDs = (query.get("subjectIds") ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean)
    const pairIds = [
      ...new Set(subjectIDs.flatMap((id) => simulatorPairIDsForSubject(id))),
    ]
    return {
      pairIds,
      subjectCount: subjectIDs.length,
      totalPairs: pairIds.length,
    }
  }),
  route("GET", "/api/v4/users/:userId/kg/subjects/:subjectId", ({ params }) =>
    findSimulatorSubject(params.subjectId)
  ),
  route(
    "PATCH",
    "/api/v4/users/:userId/kg/subjects/:subjectId",
    ({ params, body }) => {
      const edit: { subjectText?: string; description?: string } = {}
      if (typeof body.subjectText === "string") {
        const subjectText = body.subjectText.trim()
        if (!subjectText) return failure(400, "subjectText cannot be empty")
        edit.subjectText = subjectText
      }
      if (typeof body.description === "string")
        edit.description = body.description.trim()
      if (edit.subjectText === undefined && edit.description === undefined)
        return failure(
          400,
          "At least one field (subjectText or description) is required"
        )
      return {
        success: true,
        subject: editSimulatorSubject(params.subjectId, edit),
        message: "Subject updated",
      }
    }
  ),
  route(
    "GET",
    "/api/v5/users/:userID/kg/subjects/:subjectID",
    ({ params, query }) => {
      const subject = findSimulatorSubject(params.subjectID)
      const offset = Number(query.get("offset") ?? "0") || 0
      const pairIDs = simulatorPairIDsForSubject(subject.id)
      const end = offset + SUBJECT_MEMORY_PAGE
      return {
        subject: {
          id: subject.id,
          subjectText: subject.subjectText,
          description: subject.description,
        },
        memories: pairIDs
          .slice(offset, end)
          .map(simulatorSubjectMemoryPreview)
          .filter((preview) => preview !== null),
        files: [],
        memoryCount: pairIDs.length,
        ...(end < pairIDs.length ? { nextOffset: end } : {}),
      }
    }
  ),

  // --- External (agent-saved) memories -----------------------------------------
  route("GET", "/api/v4/users/:userId/memories/external", ({ query }) => {
    const page = Math.max(Number(query.get("page") ?? "1") || 1, 1)
    const pageSize = Math.max(Number(query.get("pageSize") ?? "50") || 50, 1)
    const items = simulatorExternalMemories
      .slice((page - 1) * pageSize, page * pageSize)
      .map((memory) => ({
        ...memory,
        subjectsGenerated: true,
        kgLinked: true,
      }))
    return {
      items,
      page,
      nextPage: page + 1,
      ...(page > 1 ? { prevPage: page - 1 } : {}),
      pageSize,
    }
  }),
  route(
    "DELETE",
    "/api/v4/users/:userId/memories/external/:id",
    ({ params }) => {
      const index = simulatorExternalMemories.findIndex(
        (memory) => memory.id === params.id
      )
      if (index < 0) return failure(404, "external memory not found")
      simulatorExternalMemories.splice(index, 1)
      return { success: true }
    }
  ),

  // --- Insights and personality ------------------------------------------------
  route("GET", "/api/v4/users/:userId/insights/:reportId", ({ params }) => {
    const report = [simulatorInsightReport, simulatorScopedInsightReport].find(
      (candidate) => candidate.id === params.reportId
    )
    return report
      ? { ...report, status: "ready" }
      : failure(404, "insight report not found")
  }),
  route("POST", "/api/v4/users/:userId/personality/assessment", () =>
    isPersonalityReadScenario()
      ? startPersonalityReadJob()
      : {
          success: true,
          message: "Personality assessment started",
          jobId: "sim-personality-job-1",
          status: "processing",
        }
  ),

  // --- Graph subscriptions -----------------------------------------------------
  route("GET", "/api/v4/users/:userId/kg/subscribable", ({ query }) => {
    const term = (query.get("q") ?? "").trim().replace(/^@/, "").toLowerCase()
    if (term.length < 2) return []
    const subscribed = new Set(
      simulatorKGSubscriptions.map((graph) => graph.graphUsername)
    )
    return subscribableGraphs()
      .filter(
        (user) =>
          !subscribed.has(user.username) &&
          (user.username.startsWith(term) ||
            `${user.firstName} ${user.lastName}`.toLowerCase().startsWith(term))
      )
      .map((user) => ({
        uid: user.uid,
        username: user.username,
        first_name: user.firstName,
        last_name: user.lastName,
      }))
  }),
  route("POST", "/api/v4/users/:userId/kg/subscriptions", ({ body }) => {
    const username = textField(body.username).replace(/^@/, "").toLowerCase()
    const owner = subscribableGraphs().find(
      (user) => user.username === username
    )
    if (!owner) return failure(404, `No shared graph found for @${username}`)
    if (simulatorKGSubscriptions.some((g) => g.graphUsername === username))
      return failure(409, `You already subscribe to @${username}`)
    subscriptionID += 1
    const subscription = {
      id: subscriptionID,
      subscriberUserId: SIMULATOR_USER_ID,
      graphUserId: owner.uid,
      graphUsername: owner.username,
      graphFirstName: owner.firstName,
      graphLastName: owner.lastName,
      graphTitle: "",
      graphDescription: "",
      graphEnabled: true,
      createdAt: simulatorTimestamp,
      updatedAt: simulatorTimestamp,
    }
    if (
      isNoveltySearchScenario() &&
      owner.username === NOVELTY_SEARCH_OWNER.username &&
      textField(body.graphSlug) === NOVELTY_SEARCH_SLUG
    ) {
      subscription.graphTitle = NOVELTY_SEARCH_TITLE
      subscription.graphDescription = NOVELTY_SEARCH_DESCRIPTION
    }
    simulatorKGSubscriptions.push(subscription)
    return reply(subscription, 201)
  }),
  route(
    "DELETE",
    "/api/v4/users/:userId/kg/subscriptions/:normalized",
    ({ params }) => {
      const username = params.normalized.split("/")[0]!.toLowerCase()
      const index = simulatorKGSubscriptions.findIndex(
        (graph) => graph.graphUsername.toLowerCase() === username
      )
      if (index < 0) return failure(404, "subscription not found")
      simulatorKGSubscriptions.splice(index, 1)
      return noContent()
    }
  ),

  // --- Per-friend sharing ("Specific friends", "Make private") ----------------
  route("GET", "/api/v4/users/:userId/kg/friend-shares", ({ query }) =>
    friendSharesFor(friendShareKG(query)).map((share) => ({ ...share }))
  ),
  route("POST", "/api/v4/users/:userId/kg/friend-shares", ({ query, body }) => {
    const username = textField(body.username).replace(/^@/, "").toLowerCase()
    if (!username) return failure(400, "username is required")
    // The backend only shares with an accepted friend and answers 409 otherwise.
    const friend = simulatorFriendDirectory.find(
      (user) => user.username === username
    )
    if (!friend)
      return failure(409, "You can only share with an accepted friend")
    const shares = friendSharesFor(friendShareKG(query))
    const existing = shares.find((share) => share.friendUsername === username)
    if (existing) return { ...existing }
    friendShareID += 1
    const share: FriendShare = {
      id: friendShareID,
      ownerUserId: SIMULATOR_USER_ID,
      friendUserId: friend.uid,
      friendUsername: friend.username,
      friendFirstName: friend.firstName,
      friendLastName: friend.lastName,
      status: "active",
      createdAt: simulatorTimestamp,
      updatedAt: simulatorTimestamp,
    }
    shares.push(share)
    return reply({ ...share }, 201)
  }),
  // Idempotent like the backend: revoking a grant that is already gone still 204s.
  route(
    "DELETE",
    "/api/v4/users/:userId/kg/friend-shares/:username",
    ({ params, query }) => {
      const username = params.username.replace(/^@/, "").toLowerCase()
      const kg = friendShareKG(query)
      friendShares.set(
        kg,
        friendSharesFor(kg).filter(
          (share) => share.friendUsername.toLowerCase() !== username
        )
      )
      return noContent()
    }
  ),

  // --- Friends -----------------------------------------------------------------
  // Numeric friendship ids are handled (and mutated) by the legacy friends
  // handler; anything else is an id the backend would not recognise either.
  route("PATCH", "/api/v4/users/:userId/friends/:friendshipId", () =>
    failure(404, "friendship not found")
  ),
  route("DELETE", "/api/v4/users/:userId/friends/:friendshipId", () =>
    failure(404, "friendship not found")
  ),

  // --- Agent context (thought trains) -------------------------------------------
  // Numeric train ids are served by mockAgentSettings.ts; this answers the rest.
  route("POST", "/api/v4/users/:uid/thought-trains/:thoughtTrainId/items", () =>
    failure(404, "Thought train not found")
  ),
  route(
    "DELETE",
    "/api/v4/users/:uid/thought-trains/:thoughtTrainId/items/:itemId",
    () => failure(404, "Thought train not found")
  ),

  // --- Feedback reports ---------------------------------------------------------
  // Filed into the list Settings -> Feedback reads (simulatorFeedbackReports),
  // idempotent on the chat tool call like the backend.
  route("POST", "/api/v4/users/:userId/feedback-reports", ({ body }) => {
    const toolCallID = textField(body.sourceToolCallId)
    const existing = toolCallID
      ? simulatorFeedbackReports.find(
          (report) => report.sourceToolCallId === toolCallID
        )
      : undefined
    if (existing) return existing
    const title = textField(body.title)
    const summary = textField(body.summary)
    if (!title || !summary)
      return failure(400, "title and summary are required")
    const ticketNumber =
      Math.max(0, ...simulatorFeedbackReports.map((r) => r.ticketNumber)) + 1
    const report: SimulatorFeedbackReport = {
      id: `sim-feedback-${ticketNumber}`,
      userId: SIMULATOR_USER_ID,
      category: textField(body.category) || "other",
      status: "new",
      statusSource: "system",
      title,
      summary,
      userMessageQuote: textField(body.userMessageQuote),
      expectedBehavior: textField(body.expectedBehavior) || null,
      actualBehavior: textField(body.actualBehavior) || null,
      impact: textField(body.impact) || null,
      requestedFollowUp: body.requestedFollowUp === true,
      reproductionSteps: Array.isArray(body.reproductionSteps)
        ? body.reproductionSteps.filter((step) => typeof step === "string")
        : [],
      ticketNumber,
      draftRevision: 1,
      createdAt: simulatorTimestamp,
      updatedAt: simulatorTimestamp,
      submittedAt: simulatorTimestamp,
      attachments: [],
      engineering: { state: "untracked", linkedCount: 0 },
      ...(toolCallID ? { sourceToolCallId: toolCallID } : {}),
    }
    simulatorFeedbackReports.unshift(report)
    return reply(report, 201)
  }),

  // --- Profile and prompt control -------------------------------------------------
  route("PATCH", "/api/v2/users/:userId/name", ({ body }) => {
    const firstName = textField(body.firstName)
    const lastName = textField(body.lastName)
    if (!firstName) return failure(400, "First name is required")
    if (body.onlyIfEmpty === true) {
      if (!simulatorUser.firstName.trim()) {
        simulatorUser.firstName = firstName
        if (!simulatorUser.lastName.trim() && lastName) {
          simulatorUser.lastName = lastName
        }
      }
    } else {
      simulatorUser.firstName = firstName
      simulatorUser.lastName = lastName
    }
    return simulatorUserResponse()
  }),
  // The simulator streams replies locally, so there is never a server-side
  // prompt to cancel beyond acknowledging the request.
  route("POST", "/api/v2/users/:userId/prompt/stop", () => noContent()),

  // --- Uploads ---------------------------------------------------------------------
  // Presigned image upload: the client PUTs the bytes to uploadURL, which
  // mockFetch's fetchPresignedUpload keeps in the page as an object URL.
  route(
    "POST",
    "/api/v2/users/:userId/upload/presigned",
    ({ params, body }) => {
      const key = uploadKey(
        params.userId,
        "gallery",
        textField(body.filename) || "image.jpg"
      )
      const url = `${SIMULATOR_UPLOAD_ORIGIN}/${key}`
      return {
        uploadURL: url,
        fileURL: url,
        storageKey: key,
        expiration: SIMULATOR_URL_EXPIRATION,
      }
    }
  ),
  route("POST", "/api/v2/users/:userID/presign-url", ({ body }) => ({
    presignedURL:
      simulatorUploadURL(textField(body.filePath)) ?? SIMULATOR_FALLBACK_ASSET,
    expiration: SIMULATOR_URL_EXPIRATION,
  })),
  // Multipart attachment upload (FormData with `file` and optional `subfolder`).
  route("POST", "/api/v2/users/:userID/upload", ({ params, body }) => {
    const file = body.file
    if (typeof File === "undefined" || !(file instanceof File))
      return failure(400, "No file provided")
    const folder = safeFilename(textField(body.subfolder) || "uploads")
    const key = uploadKey(params.userID, folder, file.name)
    const fileURL = `${SIMULATOR_UPLOAD_ORIGIN}/${key}`
    recordSimulatorUpload(fileURL, file)
    const contentType = file.type || "application/octet-stream"
    return {
      fileID: `sim-file-${uploadCount}`,
      downloadURL: simulatorUploadURL(key) ?? SIMULATOR_FALLBACK_ASSET,
      fileURL,
      filename: file.name,
      sanitizedFilename: key.split("/").pop()!,
      contentType,
      originalType: contentType,
      size: file.size,
      expiration: SIMULATOR_URL_EXPIRATION,
      converted: false,
    }
  }),

  // --- Voice ------------------------------------------------------------------------
  // Both audio endpoints answer with the JSON `{url}` form (the cached-audio
  // path in readAloud.ts / voicePreview.ts), pointing at a short silent clip.
  route(
    "GET",
    "/api/v3/users/:userID/conversations/:pairID/:target/readaloud",
    ({ params }) => {
      const memory = findSimulatorMemory(params.pairID)
      if (!memory) return failure(404, "memory not found")
      const side = params.target === "prompt" ? "prompt" : "response"
      return {
        url: silentAudioURL(),
        transcript: simulatorMemoryText(memory, side),
      }
    }
  ),
  route("GET", "/api/v3/users/:userID/voices/preview", () => ({
    url: silentAudioURL(),
  })),
  route("POST", "/api/v4/users/:userID/transcribe", () => {
    const scripted = simulatorBatchTranscript()
    if (scripted !== null) return { text: scripted }
    const text = dictations[dictationCount % dictations.length]!
    dictationCount += 1
    return { text }
  }),
  // Scripted voice capture (see simulatorDictation.ts); otherwise the
  // composer falls back to batch transcription.
  route(
    "POST",
    "/api/v4/users/:userID/transcribe/realtime-token",
    () =>
      simulatorRealtimeToken() ??
      failure(503, "realtime dictation unavailable in simulator")
  ),
]
