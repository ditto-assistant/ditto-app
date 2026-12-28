import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"

// Run the real API modules against the simulator dispatchers, exactly as the
// simulator build aliases them, so every response goes through the schema the
// app itself parses with. The factories forward lazily: simulator modules
// import @/api modules themselves, so an async factory that imports the
// simulator dispatcher would wait on its own evaluation.
const sim = vi.hoisted(() => {
  type Table = Record<string, (...args: never[]) => unknown>
  const api: Table = {}
  const fetch: Table = {}
  const forward =
    (table: Table, name: string) =>
    (...args: never[]) =>
      table[name]!(...args)
  return { api, fetch, forward }
})
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: sim.forward(sim.api, "fetchDittoAPI"),
  fetchDittoAPIOrThrow: sim.forward(sim.api, "fetchDittoAPIOrThrow"),
  parseDittoErrorResponse: sim.forward(sim.api, "parseDittoErrorResponse"),
}))
vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: sim.forward(sim.fetch, "fetchWithDittoHeaders"),
  fetchWithDittoHeadersForUser: sim.forward(
    sim.fetch,
    "fetchWithDittoHeadersForUser"
  ),
  fetchPresignedUpload: sim.forward(sim.fetch, "fetchPresignedUpload"),
  waitForAuthReady: sim.forward(sim.fetch, "waitForAuthReady"),
}))

import { presignURLV2 } from "@/api/bucket"
import { UserSchema } from "@/api/getUser"
import { fetchMemoryByPairID, fetchSingleMemory } from "@/api/getSingleMemory"
import { fetchSubjectWithMemories } from "@/api/getSubjectWithMemories"
import {
  createFeedbackReport,
  getFeedbackReportByToolCall,
  getFeedbackSummary,
  listFeedbackReports,
} from "@/api/feedbackReports"
import { getInsight } from "@/api/insights"
import {
  getComprehensivePairDetails,
  getKGGraph,
  getPairIdsBySubjectId,
  getSubjectById,
  getTopSubjects,
  patchSubject,
  searchSubjects,
} from "@/api/kg"
import {
  dismissKnowledgeGraphShare,
  KnowledgeGraphFriendSharesSchema,
  KnowledgeGraphSubscriptionsSchema,
  listKnowledgeGraphSharesToMe,
  revokeKnowledgeGraphFriendShare,
  shareKnowledgeGraphWithFriend,
  subscribeKnowledgeGraph,
  unsubscribeKnowledgeGraph,
} from "@/api/knowledgeGraphs"
import { UserSearchResultsSchema } from "@/api/friends"
import {
  deleteExternalMemory,
  getExternalMemories,
  getMemoryById,
  MemorySchema,
} from "@/api/memories"
import { deletePairFeedback, submitPairFeedback } from "@/api/pairFeedback"
import { triggerPersonalityAssessment } from "@/api/personalitySync"
import { requestReadAloud } from "@/api/readAloud"
import { transcribeAudio } from "@/api/transcription"
import { updateUserName } from "@/api/updateUserName"
import { deleteConversation, uploadFile } from "@/api/userContent"
import { requestVoicePreview } from "@/api/voicePreview"
import { simulatorSeedMemories } from "../mockChatState"
import * as simulatorFetch from "../mockFetch"
import * as simulatorFetchDittoAPI from "../mockFetchDittoAPI"
import { SIMULATOR_UPLOAD_ORIGIN } from "../mockUploads"
import { SIMULATOR_USER_ID } from "../simulatorConfig"

Object.assign(sim.api, simulatorFetchDittoAPI)
Object.assign(sim.fetch, simulatorFetch)
const { fetchDittoAPI } = simulatorFetchDittoAPI
const { fetchPresignedUpload, fetchWithDittoHeaders } = simulatorFetch
const uid = SIMULATOR_USER_ID
const ConversationPageSchema = z.object({ items: z.array(MemorySchema) })
const mainFeed = () =>
  fetchDittoAPI(
    `/api/v2/users/${uid}/conversations?session_id=main&limit=50`,
    ConversationPageSchema
  )
const textOf = (parts: { type: string; content: string }[] | undefined) =>
  (parts ?? []).map((part) => part.content).join(" ")

let network: ReturnType<typeof vi.fn>
const createObjectURL = URL.createObjectURL
const revokeObjectURL = URL.revokeObjectURL
let objectURLs = 0

beforeEach(() => {
  network = vi.fn().mockRejectedValue(new Error("Network escaped"))
  vi.stubGlobal("fetch", network)
  // jsdom has no object URLs; the simulator keeps uploaded bytes as one.
  URL.createObjectURL = vi.fn(() => `blob:simulator/${++objectURLs}`)
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  expect(network).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
  URL.createObjectURL = createObjectURL
  URL.revokeObjectURL = revokeObjectURL
})

describe("simulator memory routes", () => {
  it("opens, rates and deletes a memory the conversation feed lists", async () => {
    const feed = await mainFeed()
    const listed = feed.ok!.items.find((memory) => memory.id === "sim-main-1")
    expect(listed).toBeDefined()
    const answer = textOf(listed!.output)

    const v2 = await fetchSingleMemory("sim-main-1")
    expect(textOf(v2.output)).toBe(answer)
    const v5 = await fetchMemoryByPairID("sim-main-1")
    expect(v5.id).toBe("sim-main-1")
    expect(textOf(v5.output)).toBe(answer)
    const v3 = await getMemoryById("sim-main-1")
    expect(v3[0]?.id).toBe("sim-main-1")

    const liked = await submitPairFeedback({
      pairId: "sim-main-1",
      feedbackType: "like",
      comment: "Exactly the framing I needed",
    })
    expect(liked.ok).toMatchObject({ success: true, feedbackType: "like" })
    const rated = await mainFeed()
    expect(
      rated.ok!.items.find((memory) => memory.id === "sim-main-1")
    ).toMatchObject({ feedbackType: "like" })
    expect(
      (await deletePairFeedback({ pairId: "sim-main-1" })).ok?.success
    ).toBe(true)
    const cleared = await mainFeed()
    expect(
      cleared.ok!.items.find((memory) => memory.id === "sim-main-1")
        ?.feedbackType
    ).toBeUndefined()

    // The graph-scoped delete carries ?kg=, which the legacy handler skips.
    const deleted = await deleteConversation("sim-main-1", "app_sim_writing")
    expect(deleted).toMatchObject({ success: true })
    const after = await mainFeed()
    expect(after.ok!.items.some((memory) => memory.id === "sim-main-1")).toBe(
      false
    )
    await expect(fetchMemoryByPairID("sim-main-1")).rejects.toThrow()
  })

  it("opens each memory a simulated reply recalls", async () => {
    for (const recalled of simulatorSeedMemories) {
      const memory = await fetchMemoryByPairID(recalled.pairID)
      expect(memory.id).toBe(recalled.pairID)
      expect(`User: ${textOf(memory.input)}`).toBe(recalled.preview)
    }
  })

  it("resolves every listed subject and keeps edits in step with the map", async () => {
    const top = await getTopSubjects({ limit: 15 })
    expect(top.results.length).toBeGreaterThan(0)
    for (const listed of top.results) {
      const detail = await getSubjectById({ subjectId: listed.id })
      expect(detail.ok?.id).toBe(listed.id)
    }

    const drive = await fetchSubjectWithMemories("sim-subject-artifacts")
    expect(drive.subject.subjectText).toBe("Drive Access")
    expect(drive.memories.length).toBeGreaterThan(0)
    for (const preview of drive.memories) {
      const memory = await fetchMemoryByPairID(preview.pairId)
      expect(memory.id).toBe(preview.pairId)
      expect(preview.preview).not.toBe("")
    }

    const renamed = await patchSubject({
      subjectId: "sim-subject-ops",
      updates: { subjectText: "Deploy operations" },
    })
    expect(renamed.ok?.subject.subjectText).toBe("Deploy operations")
    const reread = await getSubjectById({ subjectId: "sim-subject-ops" })
    expect(reread.ok?.subjectText).toBe("Deploy operations")
    const graph = await getKGGraph()
    expect(
      graph.ok?.nodes.find((node) => node.id === "sim-subject-ops")?.title
    ).toBe("Deploy operations")
    expect(
      (await patchSubject({ subjectId: "sim-subject-ops", updates: {} })).err
    ).toBeTruthy()
  })

  it("finds top subjects without matching single letters", async () => {
    expect((await searchSubjects({ query: "H" })).ok?.results).toEqual([])
    const hiring = await searchSubjects({ query: "Hiring" })
    expect(hiring.ok?.results.map((subject) => subject.id)).toEqual([
      "sim-subject-hiring",
    ])
  })

  it("carries a subject rename into the chips search returns", async () => {
    const renamed = "Ditto launch roadmap"
    await patchSubject({
      subjectId: "subject-ditto-roadmap",
      updates: { subjectText: renamed },
    })
    const unified = await searchSubjects({ query: "launch roadmap" })
    expect(unified.ok?.results.map((s) => [s.id, s.subjectText])).toEqual([
      ["subject-ditto-roadmap", renamed],
    ])

    const combined = await searchSubjects({ query: "launch" })
    expect(combined.ok?.results.map((s) => s.id)).toEqual([
      "subject-ditto-roadmap",
      "sim-subject-launch",
    ])

    // The agent editor uses typed search, while raw requests use a separate mock.
    await patchSubject({
      subjectId: "sim-subject-pricing",
      updates: { subjectText: "Pricing tiers" },
    })
    const typed = await searchSubjects({ query: "tiers" })
    expect(typed.ok?.results.map((s) => [s.id, s.subjectText])).toEqual([
      ["sim-subject-pricing", "Pricing tiers"],
    ])
    const picker = await fetchWithDittoHeaders(
      `/api/v4/users/${uid}/kg/subjects/search?query=tiers`
    )
    const { results } = (await picker.json()) as {
      results: { id: string; subjectText: string }[]
    }
    expect(results.map((s) => [s.id, s.subjectText])).toEqual([
      ["sim-subject-pricing", "Pricing tiers"],
    ])

    await patchSubject({
      subjectId: "subject-ditto-roadmap",
      updates: { subjectText: "Ditto roadmap" },
    })
    await patchSubject({
      subjectId: "sim-subject-pricing",
      updates: { subjectText: "Pricing" },
    })
  })

  it("links search subjects to pairs with details and full memories", async () => {
    const pairs = await getPairIdsBySubjectId("subject-ditto-roadmap")
    expect(pairs.ok?.pairIds).toContain("memory-search-1")
    const details = await getComprehensivePairDetails({
      pairIDs: pairs.ok!.pairIds,
    })
    expect(details.ok?.["memory-search-1"]).toMatchObject({
      firestorePairId: "memory-search-1",
      subjects: [expect.objectContaining({ id: "subject-ditto-roadmap" })],
    })
    const [memory] = await getMemoryById("memory-search-1")
    expect(textOf(memory?.output)).toContain("V2 shell")
  })

  it("lists and deletes external memories", async () => {
    const before = await getExternalMemories()
    expect(before.items.map((item) => item.id)).toContain(
      "sim-external-memory-2"
    )
    expect(await deleteExternalMemory("sim-external-memory-2")).toEqual({
      success: true,
    })
    const after = await getExternalMemories()
    expect(after.items).toHaveLength(before.items.length - 1)
    expect(after.items.map((item) => item.id)).not.toContain(
      "sim-external-memory-2"
    )
  })

  it("subscribes to and unsubscribes from a shared graph", async () => {
    const search = () =>
      fetchDittoAPI(
        `/api/v4/users/${uid}/kg/subscribable?q=jor`,
        UserSearchResultsSchema
      )
    const subscriptions = () =>
      fetchDittoAPI(
        `/api/v4/users/${uid}/kg/subscriptions`,
        KnowledgeGraphSubscriptionsSchema
      )
    expect((await search()).ok?.map((user) => user.username)).toEqual([
      "jordanlee",
    ])

    const created = await subscribeKnowledgeGraph("@jordanlee")
    expect(created.graphUsername).toBe("jordanlee")
    expect(
      (await subscriptions()).ok?.map((graph) => graph.graphUsername)
    ).toContain("jordanlee")
    expect((await search()).ok).toEqual([])
    await expect(subscribeKnowledgeGraph("@nobody-here")).rejects.toThrow()

    await unsubscribeKnowledgeGraph("jordanlee")
    expect(
      (await subscriptions()).ok?.map((graph) => graph.graphUsername)
    ).not.toContain("jordanlee")
  })

  it("shares main memory with a friend and makes it private again", async () => {
    const shares = async (kg = "") =>
      (
        await fetchDittoAPI(
          `/api/v4/users/${uid}/kg/friend-shares${kg ? `?kg=${kg}` : ""}`,
          KnowledgeGraphFriendSharesSchema
        )
      ).ok!.map((share) => share.friendUsername)
    expect(await shares()).toEqual(["jordanlee"])

    const added = await shareKnowledgeGraphWithFriend("@rivertan")
    expect(added.friendUsername).toBe("rivertan")
    expect(await shares()).toEqual(["jordanlee", "rivertan"])
    await expect(shareKnowledgeGraphWithFriend("stranger")).rejects.toThrow()

    // Group graphs keep their own list.
    await shareKnowledgeGraphWithFriend("sampatel", "app_sim_writing")
    expect(await shares("app_sim_writing")).toEqual(["sampatel"])

    // "Make private" revokes every listed share; the real route answers 204,
    // which the client parses as void, and repeating a revoke is harmless.
    for (const username of await shares())
      await revokeKnowledgeGraphFriendShare(username)
    await revokeKnowledgeGraphFriendShare("mayarivera")
    expect(await shares()).toEqual([])
    expect(await shares("app_sim_writing")).toEqual(["sampatel"])
    await revokeKnowledgeGraphFriendShare("sampatel", "app_sim_writing")
  })

  it("dismisses a graph a friend shared with Maya", async () => {
    const invites = async () =>
      (await listKnowledgeGraphSharesToMe()).map((share) => share.graphUsername)
    expect(await invites()).toEqual(["ariadne"])
    // The real route answers 204, which the client parses as void.
    await dismissKnowledgeGraphShare("ariadne", "shared_graph")
    expect(await invites()).toEqual([])
  })

  it("lists a feedback report filed from the demo", async () => {
    const before = await listFeedbackReports(uid)
    const summaryBefore = await getFeedbackSummary(uid)
    const filed = await createFeedbackReport(uid, {
      sourceToolCallId: "sim-tool-call-demo-feedback",
      category: "improvement",
      title: "Let me reorder pinned threads",
      summary: "Dragging a pinned thread should change its position.",
      userMessageQuote: "can I drag these around",
    })
    const report = filed.ok!
    expect(report.ticketNumber).toBeGreaterThan(
      Math.max(...before.map((entry) => entry.ticketNumber ?? 0))
    )
    const after = await listFeedbackReports(uid)
    expect(after[0]?.id).toBe(report.id)
    expect(after).toHaveLength(before.length + 1)
    expect((await listFeedbackReports(uid, "open")).map((r) => r.id)).toContain(
      report.id
    )
    expect((await getFeedbackSummary(uid)).total).toBe(summaryBefore.total + 1)
    expect(
      (await getFeedbackReportByToolCall(uid, "sim-tool-call-demo-feedback"))
        ?.id
    ).toBe(report.id)
  })

  it("serves insight reports, personality runs, feedback and name changes", async () => {
    expect((await getInsight("sim-insight-2")).ok?.status).toBe("ready")
    expect((await getInsight("sim-insight-missing")).err).toBeTruthy()
    expect((await triggerPersonalityAssessment()).ok?.success).toBe(true)

    const spec = {
      sourceToolCallId: "sim-tool-call-feedback",
      category: "bug",
      title: "Read aloud skips code blocks",
      summary: "Code blocks are silently dropped when a reply is read aloud.",
      userMessageQuote: "it skipped the whole snippet",
    }
    const filed = await createFeedbackReport(uid, spec)
    expect(filed.ok).toMatchObject({ status: "new", title: spec.title })
    expect((await createFeedbackReport(uid, spec)).ok?.id).toBe(filed.ok?.id)

    const renamed = await updateUserName({
      firstName: "Maya",
      lastName: "Rivera-Chen",
    })
    expect(renamed.ok?.lastName).toBe("Rivera-Chen")
    const profile = await fetchDittoAPI(`/api/v2/users/${uid}`, UserSchema)
    expect(profile.ok?.lastName).toBe("Rivera-Chen")
    await updateUserName({ firstName: "Maya", lastName: "Rivera" })
  })

  it("answers terms, stop, friends and context-item edge ids locally", async () => {
    const tos = await fetchWithDittoHeaders(
      "/api/v2/terms-of-service/2.0-simulator"
    )
    expect(await tos.json()).toMatchObject({ id: 1, version: "2.0-simulator" })
    expect(
      (
        await fetchDittoAPI(`/api/v2/users/${uid}/prompt/stop`, z.void(), {
          method: "POST",
        })
      ).err
    ).toBeFalsy()
    const friendship = await fetchDittoAPI(
      `/api/v4/users/${uid}/friends/not-a-number`,
      z.void(),
      { method: "PATCH", body: { status: "accepted" } }
    )
    expect(friendship.err).toBeTruthy()
    const item = await fetchWithDittoHeaders(
      `/api/v4/users/${uid}/thought-trains/draft/items`,
      { method: "POST", body: JSON.stringify({ item_type: "subject" }) }
    )
    expect(item.status).toBe(404)
  })

  it("keeps uploads in the page from presign through download", async () => {
    const presigned = await fetchWithDittoHeaders(
      `/api/v2/users/${uid}/upload/presigned`,
      {
        method: "POST",
        body: JSON.stringify({ contentType: "image/png", filename: "a b.png" }),
      }
    )
    const { uploadURL, fileURL } = (await presigned.json()) as {
      uploadURL: string
      fileURL: string
    }
    expect(uploadURL.startsWith(`${SIMULATOR_UPLOAD_ORIGIN}/${uid}/`)).toBe(
      true
    )
    const put = await fetchPresignedUpload(uploadURL, {
      method: "PUT",
      body: new Blob(["png"], { type: "image/png" }),
    })
    expect(put.ok).toBe(true)
    // uploadImage presigns the path after the user id segment.
    const filePath = new URL(fileURL).pathname.split(`/${uid}/`)[1]!
    const signed = await presignURLV2(filePath)
    expect(signed.presignedURL).toMatch(/^blob:simulator\//)

    const attachment = await uploadFile(
      new File(["hello"], "notes.txt", { type: "text/plain" }),
      "docs"
    )
    if (attachment instanceof Error) throw attachment
    expect(attachment.filename).toBe("notes.txt")
    expect(attachment.downloadURL).toMatch(/^blob:simulator\//)
    const reopened = await presignURLV2(
      new URL(attachment.fileURL).pathname.split(`/${uid}/`)[1]!
    )
    expect(reopened.presignedURL).toBe(attachment.downloadURL)
  })

  it("plays read-aloud and voice previews and transcribes dictation", async () => {
    const preview = await requestVoicePreview("en-US-Chirp3-HD-Charon", "Hi")
    expect(preview.audioUrl).toMatch(/^data:audio\/wav;base64,/)
    const aloud = await requestReadAloud("sim-main-2", "response")
    expect(aloud.audioUrl).toMatch(/^data:audio\/wav;base64,/)
    expect(aloud.transcript).toContain("four buckets")
    const dictated = await transcribeAudio(
      new File(["voice"], "note.webm", { type: "audio/webm" })
    )
    expect(dictated.ok?.text.length).toBeGreaterThan(10)
  })
})
