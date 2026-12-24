import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { createHash } from "node:crypto"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp", isReady: () => true, isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: { showMessageBox: vi.fn(), showOpenDialog: vi.fn() },
  ipcMain: { handle: vi.fn() },
  powerMonitor: { on: vi.fn(), removeListener: vi.fn() },
  systemPreferences: {
    canPromptTouchID: () => false,
    promptTouchID: vi.fn(),
  },
}))
import {
  type InstagramDriverLike,
  InstagramLocalSessionManager,
} from "./instagramLocalAuth"
import { InstagramLocalStateStore } from "./instagramLocalState"
import {
  FileInstagramScheduleStore,
  INSTAGRAM_MAX_SCHEDULED_ENTRIES,
  INSTAGRAM_SCHEDULE_FILE,
  type InstagramScheduleStore,
  MemoryInstagramScheduleStore,
} from "./instagramScheduleStore"
import {
  assertAllowedInstagramArtifactDownloadUrl,
  FileInstagramWriteProposalLedger,
  INSTAGRAM_WRITE_CHANNEL,
  type InstagramPublisherLike,
  InstagramWriteService,
  isAllowedDittoFeatureApiOrigin,
  MemoryInstagramWriteProposalLedger,
  registerInstagramWriteService,
} from "./instagramWriteService"
import { InstagramCdpError } from "./instagramCdpDriver"
import { ipcMain } from "electron"

// Minimal valid JPEG & PNG headers for magic-byte validation tests.
const SAMPLE_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
])
const SAMPLE_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00,
])

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "ditto-ig-write-test-"))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeAuthManager(dir: string) {
  const store = new InstagramLocalStateStore(dir)
  store.save({
    connectedAt: "2026-12-09T14:00:00.000Z",
    account: { username: "studio.ditto", name: "Ditto Studio" },
    policy: { requireUserPresence: false, writeApprovalMode: "always_ask" },
  })
  const driver: InstagramDriverLike = {
    openLoginTab: vi.fn(async () => ({ targetId: "t1" })),
    openHomeTab: vi.fn(async () => ({ targetId: "t1" })),
    probeSession: vi.fn(async () => ({
      signedIn: true,
      onLoginOrChallenge: false,
      username: "studio.ditto",
      displayName: "Ditto Studio",
      currentUrl: "https://www.instagram.com/",
    })),
    clearOriginSession: vi.fn(async () => true),
  }
  return new InstagramLocalSessionManager({ store, driver })
}

describe("InstagramWriteService", () => {
  it("publishes single image and carousel posts after main-process confirmation and dedupes proposalId", async () => {
    const dir = makeTempDir()
    const img1 = join(dir, "slide1.jpg")
    const img2 = join(dir, "slide2.png")
    writeFileSync(img1, SAMPLE_JPEG)
    writeFileSync(img2, SAMPLE_PNG)

    const authManager = makeAuthManager(dir)
    const publisher: InstagramPublisherLike = {
      publishPost: vi.fn(async (input) => ({
        postId: "C9abc123",
        postUrl: "https://www.instagram.com/p/C9abc123/",
        profileUrl: "https://www.instagram.com/studio.ditto/",
        mediaCount: input.mediaPaths.length,
        isCarousel: input.mediaPaths.length >= 2,
        publishedAt: "2026-12-09T14:05:00.000Z",
      })),
    }
    const confirmWriteAction = vi.fn(async () => true)
    const service = new InstagramWriteService({
      authManager,
      publisher,
      confirmWriteAction,
      ledger: new FileInstagramWriteProposalLedger(join(dir, "ledger.json")),
      scheduleStore: new FileInstagramScheduleStore(dir),
      allowedMediaRoots: [dir],
      now: () => Date.parse("2026-12-09T14:00:00.000Z"),
    })

    const receipt = await service.execute({
      proposalId: "prop-carousel-1",
      action: "create_post",
      caption: "Launch day carousel!",
      mediaFiles: [
        { filePath: img1, altText: "First slide" },
        { filePath: img2, altText: "Second slide" },
      ],
    })

    expect(confirmWriteAction).toHaveBeenCalledTimes(1)
    expect(receipt.isCarousel).toBe(true)
    expect(receipt.mediaCount).toBe(2)
    expect(receipt.postId).toBe("C9abc123")
    expect(service.getProposalStatus("prop-carousel-1").outcome).toBe(
      "confirmed"
    )

    // Replay of the same proposalId is blocked.
    await expect(
      service.execute({
        proposalId: "prop-carousel-1",
        action: "create_post",
        caption: "Launch day carousel!",
        mediaFiles: [{ filePath: img1 }],
      })
    ).rejects.toMatchObject({ code: "already_executed" })
  })

  it("refuses symlinks, non-images, and forbidden credential keys", async () => {
    const dir = makeTempDir()
    const realImg = join(dir, "real.jpg")
    const linkImg = join(dir, "link.jpg")
    const fakeImg = join(dir, "fake.jpg")
    writeFileSync(realImg, SAMPLE_JPEG)
    symlinkSync(realImg, linkImg)
    writeFileSync(fakeImg, "not a jpeg")

    const service = new InstagramWriteService({
      authManager: makeAuthManager(dir),
      publisher: { publishPost: vi.fn() },
      confirmWriteAction: vi.fn(async () => true),
      allowedMediaRoots: [dir],
    })

    await expect(
      service.execute({
        action: "create_post",
        caption: "Symlink test",
        mediaFiles: [{ filePath: linkImg }],
      })
    ).rejects.toMatchObject({ code: "invalid_request" })

    await expect(
      service.execute({
        action: "create_post",
        caption: "Fake image",
        mediaFiles: [{ filePath: fakeImg }],
      })
    ).rejects.toMatchObject({ code: "invalid_request" })

    await expect(
      service.execute({
        action: "create_post",
        caption: "Secret leak",
        mediaFiles: [{ filePath: realImg }],
        sessionid: "LEAKED_COOKIE",
      } as never)
    ).rejects.toMatchObject({ code: "invalid_request" })
  })

  it("stages scheduled posts durably, fires when due, and supports cancel + missed-on-restart", async () => {
    const dir = makeTempDir()
    const img1 = join(dir, "photo.jpg")
    writeFileSync(img1, SAMPLE_JPEG)

    let currentNow = Date.parse("2026-12-09T14:00:00.000Z")
    const publishedCalls: string[] = []
    const publisher: InstagramPublisherLike = {
      publishPost: vi.fn(async (input) => {
        publishedCalls.push(input.caption)
        return {
          postId: "C9sched1",
          postUrl: "https://www.instagram.com/p/C9sched1/",
          mediaCount: input.mediaPaths.length,
          isCarousel: input.mediaPaths.length >= 2,
          publishedAt: new Date(currentNow).toISOString(),
        }
      }),
    }

    const scheduleStore = new FileInstagramScheduleStore(dir)
    const service = new InstagramWriteService({
      authManager: makeAuthManager(dir),
      publisher,
      confirmWriteAction: vi.fn(async () => true),
      scheduleStore,
      allowedMediaRoots: [dir],
      now: () => currentNow,
    })

    // 1. Schedule a post 10 minutes in the future.
    const schedReceipt = await service.execute({
      proposalId: "prop-sched-1",
      action: "schedule_post",
      caption: "Scheduled launch post",
      scheduledFor: "2026-12-09T14:10:00.000Z",
      timezone: "America/New_York",
      mediaFiles: [{ filePath: img1 }],
    })
    expect(schedReceipt.scheduledPostId).toBeTruthy()
    expect(service.listScheduledPosts()).toHaveLength(1)
    expect(service.listScheduledPosts()[0].status).toBe("scheduled")

    // Remove the original file on disk to prove staged copy survives independently!
    rmSync(img1)

    // Advance clock past scheduled time and run due posts.
    currentNow = Date.parse("2026-12-09T14:10:05.000Z")
    await service.runDueScheduledPosts()
    expect(publishedCalls).toEqual(["Scheduled launch post"])
    expect(service.listScheduledPosts()[0].status).toBe("published")
    expect(service.listScheduledPosts()[0].postUrl).toBe(
      "https://www.instagram.com/p/C9sched1/"
    )

    // 2. Schedule a second post and cancel it.
    const img2 = join(dir, "photo2.png")
    writeFileSync(img2, SAMPLE_PNG)
    const sched2 = await service.execute({
      proposalId: "prop-sched-2",
      action: "schedule_post",
      caption: "Will be cancelled",
      scheduledFor: "2026-12-09T15:00:00.000Z",
      mediaFiles: [{ filePath: img2 }],
    })
    const cancelReceipt = await service.execute({
      proposalId: "prop-cancel-2",
      action: "cancel_scheduled_post",
      scheduledPostId: sched2.scheduledPostId,
    })
    expect(cancelReceipt.cancelled).toBe(true)
    const cancelledEntry = service
      .listScheduledPosts()
      .find((p) => p.id === sched2.scheduledPostId)
    expect(cancelledEntry?.status).toBe("cancelled")

    // 3. Verify overdue post past 15m grace window is marked "missed" on restart.
    const sched3 = await service.execute({
      proposalId: "prop-sched-3",
      action: "schedule_post",
      caption: "Missed post",
      scheduledFor: "2026-12-09T15:30:00.000Z",
      mediaFiles: [{ filePath: img2 }],
    })
    service.shutdown()

    const restarted = new InstagramWriteService({
      authManager: makeAuthManager(dir),
      publisher,
      confirmWriteAction: vi.fn(async () => true),
      scheduleStore: new FileInstagramScheduleStore(dir),
      allowedMediaRoots: [dir],
      now: () => Date.parse("2026-12-09T18:00:00.000Z"),
    })
    restarted.startScheduler()
    const missedEntry = restarted
      .listScheduledPosts()
      .find((p) => p.id === sched3.scheduledPostId)
    expect(missedEntry?.status).toBe("missed")
    restarted.shutdown()
  })

  it("rejects cancellation while a scheduled publish is in flight and preserves published state and staged media", async () => {
    const dir = makeTempDir()
    const img = join(dir, "photo.jpg")
    writeFileSync(img, SAMPLE_JPEG)

    let currentNow = Date.parse("2026-12-09T14:00:00.000Z")
    let releasePublish!: () => void
    const publishGate = new Promise<void>((resolve) => {
      releasePublish = resolve
    })
    let publishStarted!: () => void
    const publishStartedPromise = new Promise<void>((resolve) => {
      publishStarted = resolve
    })
    let stagedPathAtPublish = ""
    const publisher: InstagramPublisherLike = {
      publishPost: vi.fn(async (input) => {
        stagedPathAtPublish = input.mediaPaths[0]
        publishStarted()
        await publishGate
        expect(existsSync(stagedPathAtPublish)).toBe(true)
        return {
          postId: "C9inflight",
          postUrl: "https://www.instagram.com/p/C9inflight/",
          mediaCount: 1,
          isCarousel: false,
          publishedAt: new Date(currentNow).toISOString(),
        }
      }),
    }

    const service = new InstagramWriteService({
      authManager: makeAuthManager(dir),
      publisher,
      confirmWriteAction: vi.fn(async () => true),
      scheduleStore: new FileInstagramScheduleStore(dir),
      allowedMediaRoots: [dir],
      now: () => currentNow,
    })

    const sched = await service.execute({
      proposalId: "prop-race-cancel",
      action: "schedule_post",
      caption: "In flight post",
      scheduledFor: "2026-12-09T14:05:00.000Z",
      mediaFiles: [{ filePath: img }],
    })

    currentNow = Date.parse("2026-12-09T14:05:05.000Z")
    const runPromise = service.runDueScheduledPosts()
    await publishStartedPromise

    await expect(
      service.cancelScheduledPost(sched.scheduledPostId!)
    ).rejects.toMatchObject({ code: "already_executed" })
    expect(existsSync(stagedPathAtPublish)).toBe(true)

    releasePublish()
    await runPromise
    expect(service.listScheduledPosts()[0].status).toBe("published")
  })

  it("fences in-flight scheduled publish completion against sign-out clear (both success and error)", async () => {
    for (const shouldFail of [false, true]) {
      const dir = makeTempDir()
      const img = join(dir, "photo.jpg")
      writeFileSync(img, SAMPLE_JPEG)

      let currentNow = Date.parse("2026-12-09T14:00:00.000Z")
      let finishPublish!: () => void
      const publishGate = new Promise<void>((resolve) => {
        finishPublish = resolve
      })
      let started!: () => void
      const startedPromise = new Promise<void>((resolve) => {
        started = resolve
      })

      const scheduleEvents: number[] = []
      const service = new InstagramWriteService({
        authManager: makeAuthManager(dir),
        publisher: {
          publishPost: vi.fn(async () => {
            started()
            await publishGate
            if (shouldFail) throw new Error("network aborted")
            return {
              postId: "C9stale",
              postUrl: "https://www.instagram.com/p/C9stale/",
              mediaCount: 1,
              isCarousel: false,
              publishedAt: new Date(currentNow).toISOString(),
            }
          }),
        },
        confirmWriteAction: vi.fn(async () => true),
        scheduleStore: new FileInstagramScheduleStore(dir),
        allowedMediaRoots: [dir],
        onScheduleChange: (posts) => scheduleEvents.push(posts.length),
        now: () => currentNow,
      })

      await service.execute({
        proposalId: `prop-signout-${shouldFail ? "err" : "ok"}`,
        action: "schedule_post",
        caption: "Prior account post",
        scheduledFor: "2026-12-09T14:05:00.000Z",
        mediaFiles: [{ filePath: img }],
      })

      currentNow = Date.parse("2026-12-09T14:05:05.000Z")
      const runPromise = service.runDueScheduledPosts()
      await startedPromise

      // Sign out clears store while publish is in flight.
      service.clearForSignOut()
      expect(service.listScheduledPosts()).toHaveLength(0)
      const eventsAtClear = scheduleEvents.length

      finishPublish()
      await runPromise

      // Completion must NOT repopulate the cleared schedule store or emit stale events.
      expect(service.listScheduledPosts()).toHaveLength(0)
      expect(scheduleEvents.length).toBe(eventsAtClear)
    }
  })

  it("prevents a delayed second publishScheduledNow call from re-publishing or marking a published post failed", async () => {
    const dir = makeTempDir()
    const img = join(dir, "photo.jpg")
    writeFileSync(img, SAMPLE_JPEG)

    let releaseSecondConfirm!: () => void
    const secondConfirmGate = new Promise<void>((resolve) => {
      releaseSecondConfirm = resolve
    })
    let confirmCount = 0
    const confirmWriteAction = vi.fn(async () => {
      confirmCount += 1
      // Call 1 = schedule_post, Call 2 = first publishScheduledNow, Call 3 = delayed second publishScheduledNow
      if (confirmCount === 3) {
        await secondConfirmGate
      }
      return true
    })
    const publishPost = vi.fn(async () => ({
      postId: "C9once",
      postUrl: "https://www.instagram.com/p/C9once/",
      mediaCount: 1,
      isCarousel: false,
      publishedAt: "2026-12-09T14:02:00.000Z",
    }))

    const service = new InstagramWriteService({
      authManager: makeAuthManager(dir),
      publisher: { publishPost },
      confirmWriteAction,
      scheduleStore: new FileInstagramScheduleStore(dir),
      allowedMediaRoots: [dir],
      now: () => Date.parse("2026-12-09T14:00:00.000Z"),
    })

    const sched = await service.execute({
      proposalId: "prop-double-now",
      action: "schedule_post",
      caption: "Publish once",
      scheduledFor: "2026-12-09T14:30:00.000Z",
      mediaFiles: [{ filePath: img }],
    })

    const firstNow = service.publishScheduledNow(sched.scheduledPostId!)
    const secondNow = service.publishScheduledNow(sched.scheduledPostId!)
    const firstSummary = await firstNow
    expect(firstSummary.status).toBe("published")

    releaseSecondConfirm()
    const secondSummary = await secondNow
    expect(secondSummary.status).toBe("published")
    expect(publishPost).toHaveBeenCalledTimes(1)
    expect(service.listScheduledPosts()[0].status).toBe("published")
  })

  it("grants exact-file access for picked images without exposing sibling files in the same directory", async () => {
    const allowedDir = makeTempDir()
    const outsideDir = makeTempDir()
    const picked = join(outsideDir, "picked.jpg")
    const sibling = join(outsideDir, "sibling-secret.jpg")
    writeFileSync(picked, SAMPLE_JPEG)
    writeFileSync(sibling, SAMPLE_JPEG)

    const publishPost = vi.fn(async () => ({
      postId: "C9picked",
      mediaCount: 1,
      isCarousel: false,
      publishedAt: "2026-12-09T14:00:00.000Z",
    }))
    const service = new InstagramWriteService({
      authManager: makeAuthManager(allowedDir),
      publisher: { publishPost },
      confirmWriteAction: vi.fn(async () => true),
      allowedMediaRoots: [allowedDir],
      now: () => Date.parse("2026-12-09T14:00:00.000Z"),
    })

    service.allowPickedPath(picked)

    await expect(
      service.execute({
        proposalId: "prop-sibling-reject",
        action: "create_post",
        caption: "Should reject sibling",
        mediaFiles: [{ filePath: sibling }],
      })
    ).rejects.toMatchObject({ code: "invalid_request" })

    const ok = await service.execute({
      proposalId: "prop-picked-ok",
      action: "create_post",
      caption: "Should accept exact picked file",
      mediaFiles: [{ filePath: picked }],
    })
    expect(ok.postId).toBe("C9picked")
  })

  it("deduplicates scheduled posts by proposalId even when the ledger lost its entry before restart", async () => {
    const dir = makeTempDir()
    const img = join(dir, "photo.jpg")
    writeFileSync(img, SAMPLE_JPEG)

    const scheduleStore = new FileInstagramScheduleStore(dir)
    const service1 = new InstagramWriteService({
      authManager: makeAuthManager(dir),
      publisher: { publishPost: vi.fn() },
      confirmWriteAction: vi.fn(async () => true),
      scheduleStore,
      allowedMediaRoots: [dir],
      now: () => Date.parse("2026-12-09T14:00:00.000Z"),
    })

    const first = await service1.execute({
      proposalId: "prop-dedupe-crash",
      action: "schedule_post",
      caption: "Dedupe me",
      scheduledFor: "2026-12-09T15:00:00.000Z",
      mediaFiles: [{ filePath: img }],
    })

    // Simulate process restart with empty ledger but persisted scheduleStore.
    const service2 = new InstagramWriteService({
      authManager: makeAuthManager(dir),
      publisher: { publishPost: vi.fn() },
      confirmWriteAction: vi.fn(async () => true),
      scheduleStore: new FileInstagramScheduleStore(dir),
      allowedMediaRoots: [dir],
      now: () => Date.parse("2026-12-09T14:01:00.000Z"),
    })

    const second = await service2.execute({
      proposalId: "prop-dedupe-crash",
      action: "schedule_post",
      caption: "Dedupe me",
      scheduledFor: "2026-12-09T15:00:00.000Z",
      mediaFiles: [{ filePath: img }],
    })

    expect(second.scheduledPostId).toBe(first.scheduledPostId)
    expect(service2.listScheduledPosts()).toHaveLength(1)
  })

  it("rejects persisted scheduled records pointing outside stagedMediaRoot, propagates flush failures, and retains earliest-due records on eviction", () => {
    const dir = makeTempDir()
    const outsideDir = makeTempDir()
    const outsideImg = join(outsideDir, "outside.jpg")
    writeFileSync(outsideImg, SAMPLE_JPEG)
    const sha = createHash("sha256").update(SAMPLE_JPEG).digest("hex")

    // 1. Tampered scheduled-posts.json referencing a file outside stagedMediaRoot is rejected.
    writeFileSync(
      join(dir, INSTAGRAM_SCHEDULE_FILE),
      JSON.stringify([
        {
          id: "ig_sched_tampered",
          proposalId: "prop-tampered",
          status: "scheduled",
          scheduledFor: "2026-12-09T15:00:00.000Z",
          caption: "Tampered",
          mediaFiles: [
            {
              path: outsideImg,
              fileName: "outside.jpg",
              mimeType: "image/jpeg",
              sizeBytes: SAMPLE_JPEG.length,
              sha256: sha,
            },
          ],
          isCarousel: false,
          createdAt: "2026-12-09T14:00:00.000Z",
          updatedAt: "2026-12-09T14:00:00.000Z",
        },
      ])
    )
    const store = new FileInstagramScheduleStore(dir)
    expect(store.list()).toHaveLength(0)

    // 2. Eviction prefers terminal records and otherwise evicts latest-due (keeping earliest-due).
    const mem = new MemoryInstagramScheduleStore()
    const baseMs = Date.parse("2026-12-09T14:00:00.000Z")
    // Insert earliest-due FIRST, then later-due records, exceeding the 200-entry cap.
    mem.upsert({
      id: "earliest",
      proposalId: "p-earliest",
      status: "scheduled",
      scheduledFor: new Date(baseMs + 60_000).toISOString(),
      caption: "Earliest",
      mediaFiles: [],
      isCarousel: false,
      createdAt: new Date(baseMs).toISOString(),
      updatedAt: new Date(baseMs).toISOString(),
    })
    for (let i = 1; i <= INSTAGRAM_MAX_SCHEDULED_ENTRIES; i += 1) {
      mem.upsert({
        id: `later-${i}`,
        proposalId: `p-later-${i}`,
        status: "scheduled",
        scheduledFor: new Date(baseMs + (i + 1) * 60_000).toISOString(),
        caption: `Later ${i}`,
        mediaFiles: [],
        isCarousel: false,
        createdAt: new Date(baseMs).toISOString(),
        updatedAt: new Date(baseMs).toISOString(),
      })
    }
    expect(mem.list()).toHaveLength(INSTAGRAM_MAX_SCHEDULED_ENTRIES)
    expect(mem.get("earliest")).not.toBeNull()
    // Newly inserted later-dated record is protected; the previous latest-due record is evicted instead.
    expect(mem.get(`later-${INSTAGRAM_MAX_SCHEDULED_ENTRIES}`)).not.toBeNull()
    expect(mem.get(`later-${INSTAGRAM_MAX_SCHEDULED_ENTRIES - 1}`)).toBeNull()

    // 3. Flush failure (destination path is a directory so rename fails) rethrows and cleans up temp file.
    const badDir = makeTempDir()
    mkdirSync(join(badDir, INSTAGRAM_SCHEDULE_FILE))
    const failingStore = new FileInstagramScheduleStore(badDir)
    expect(() =>
      failingStore.upsert({
        id: "fail-1",
        proposalId: "p-fail-1",
        status: "scheduled",
        scheduledFor: "2026-12-09T15:00:00.000Z",
        caption: "Fail flush",
        mediaFiles: [],
        isCarousel: false,
        createdAt: "2026-12-09T14:00:00.000Z",
        updatedAt: "2026-12-09T14:00:00.000Z",
      })
    ).toThrow()
    expect(
      readdirSync(badDir).filter((name) => name.endsWith(".tmp"))
    ).toHaveLength(0)
  })

  it("passes expectedUsername, marks post-dispatch & mid-publish crash failures as uncertain (not one-click retriable), and respects the feature kill switch", async () => {
    const dir = makeTempDir()
    const img = join(dir, "photo.jpg")
    writeFileSync(img, SAMPLE_JPEG)

    let currentNow = Date.parse("2026-12-09T14:00:00.000Z")
    const receivedExpectedUsernames: Array<string | undefined> = []
    const publisher: InstagramPublisherLike = {
      publishPost: vi.fn(async (input) => {
        receivedExpectedUsernames.push(input.expectedUsername)
        // Simulate failure AFTER Share click (post-dispatch)
        input.onBeforeShareClick?.()
        throw new Error("Connection lost after Share click")
      }),
    }

    const scheduleStore = new FileInstagramScheduleStore(dir)
    const service = new InstagramWriteService({
      authManager: makeAuthManager(dir),
      publisher,
      confirmWriteAction: vi.fn(async () => true),
      scheduleStore,
      allowedMediaRoots: [dir],
      initialFeatureEnabled: false,
      now: () => currentNow,
    })

    // 1. Kill switch starts fail-closed: scheduling & posting are refused while disabled.
    await expect(
      service.execute({
        proposalId: "prop-disabled-1",
        action: "create_post",
        caption: "Blocked while disabled",
        mediaFiles: [{ filePath: img }],
      })
    ).rejects.toMatchObject({ code: "feature_disabled" })

    // Enable feature flags via kill-switch sync.
    service.setFeatureEnabled(true)
    const sched = await service.execute({
      proposalId: "prop-uncertain-1",
      action: "schedule_post",
      caption: "Uncertain post",
      scheduledFor: "2026-12-09T14:05:00.000Z",
      mediaFiles: [{ filePath: img }],
    })

    // Flip kill switch OFF before due time: runDueScheduledPosts must NOT fire.
    service.setFeatureEnabled(false)
    currentNow = Date.parse("2026-12-09T14:05:05.000Z")
    await service.runDueScheduledPosts()
    expect(publisher.publishPost).not.toHaveBeenCalled()
    expect(service.listScheduledPosts()[0].status).toBe("scheduled")

    // Re-enable and fire: post-dispatch error becomes status "uncertain" (NOT "failed")
    // and passes the approved expectedUsername ("studio.ditto").
    service.setFeatureEnabled(true)
    await service.runDueScheduledPosts()
    expect(receivedExpectedUsernames).toEqual(["studio.ditto"])
    expect(service.listScheduledPosts()[0].status).toBe("uncertain")

    // One-click publishScheduledNow MUST refuse "uncertain" posts to avoid double-posting.
    await expect(
      service.publishScheduledNow(sched.scheduledPostId!)
    ).rejects.toMatchObject({ code: "outcome_uncertain" })

    // Cancelling/dismissing STILL works even if flags are flipped off again.
    service.setFeatureEnabled(false)
    const dismissed = await service.cancelScheduledPost(
      sched.scheduledPostId!,
      { skipConfirm: true }
    )
    expect(dismissed.status).toBe("cancelled")

    // Crash mid-"publishing" on restart also transitions to "uncertain", not "failed".
    service.setFeatureEnabled(true)
    const img2 = join(dir, "photo2.jpg")
    writeFileSync(img2, SAMPLE_JPEG)
    const sched2 = await service.execute({
      proposalId: "prop-crash-publishing",
      action: "schedule_post",
      caption: "Crash mid publish",
      scheduledFor: "2026-12-09T14:20:00.000Z",
      mediaFiles: [{ filePath: img2 }],
    })
    const stored = scheduleStore.get(sched2.scheduledPostId!)!
    scheduleStore.upsert({ ...stored, status: "publishing" })
    service.shutdown()

    const restarted = new InstagramWriteService({
      authManager: makeAuthManager(dir),
      publisher,
      confirmWriteAction: vi.fn(async () => true),
      scheduleStore: new FileInstagramScheduleStore(dir),
      allowedMediaRoots: [dir],
      now: () => Date.parse("2026-12-09T14:21:00.000Z"),
    })
    restarted.startScheduler()
    const recovered = restarted
      .listScheduledPosts()
      .find((p) => p.id === sched2.scheduledPostId)
    expect(recovered?.status).toBe("uncertain")
    restarted.shutdown()
  })

  it("survives schedule-store upsert failures during startup recovery and due runs without aborting remaining posts or re-publishing blocked records", async () => {
    const dir = makeTempDir()
    const img = join(dir, "photo.jpg")
    writeFileSync(img, SAMPLE_JPEG)

    const backing = new MemoryInstagramScheduleStore()
    let failUpsertForId: string | null = null
    let failOnStatus: string | null = null
    const flakyStore: InstagramScheduleStore = {
      list: () => backing.list(),
      get: (id) => backing.get(id),
      upsert: (rec) => {
        if (
          failUpsertForId &&
          rec.id === failUpsertForId &&
          (!failOnStatus || rec.status === failOnStatus)
        ) {
          throw new Error("Simulated disk full during flush")
        }
        backing.upsert(rec)
      },
      stageMediaFiles: (scheduleId, items) =>
        backing.stageMediaFiles(scheduleId, items),
      cleanupStagedMedia: (id) => backing.cleanupStagedMedia(id),
      clearAll: () => backing.clearAll(),
    }

    let currentNow = Date.parse("2026-12-09T14:00:00.000Z")
    const publishedCaptions: string[] = []
    const onScheduleChange = vi.fn()
    const service = new InstagramWriteService({
      authManager: makeAuthManager(dir),
      publisher: {
        publishPost: vi.fn(async (input) => {
          publishedCaptions.push(input.caption)
          if (input.caption === "Failing post") {
            throw new Error("Simulated publish error")
          }
          return {
            postId: "C9ok2",
            postUrl: "https://www.instagram.com/p/C9ok2/",
            mediaCount: 1,
            isCarousel: false,
            publishedAt: new Date(currentNow).toISOString(),
          }
        }),
      },
      confirmWriteAction: vi.fn(async () => true),
      scheduleStore: flakyStore,
      allowedMediaRoots: [dir],
      onScheduleChange,
      now: () => currentNow,
    })

    const first = await service.execute({
      proposalId: "prop-flaky-1",
      action: "schedule_post",
      caption: "Failing post",
      scheduledFor: "2026-12-09T14:05:00.000Z",
      mediaFiles: [{ filePath: img }],
    })
    const second = await service.execute({
      proposalId: "prop-flaky-2",
      action: "schedule_post",
      caption: "Healthy second post",
      scheduledFor: "2026-12-09T14:06:00.000Z",
      mediaFiles: [{ filePath: img }],
    })

    // Start recovery with an un-persistable failure must not throw.
    failUpsertForId = first.scheduledPostId!
    failOnStatus = "failed"
    expect(() => service.startScheduler()).not.toThrow()

    // When both are due, first fails publish AND fails to persist its failed status,
    // yet second must still publish and a second runDueScheduledPosts must NOT re-attempt first.
    currentNow = Date.parse("2026-12-09T14:07:00.000Z")
    await expect(service.runDueScheduledPosts()).resolves.toBeUndefined()
    expect(publishedCaptions).toEqual(["Failing post", "Healthy second post"])
    expect(backing.get(second.scheduledPostId!)?.status).toBe("published")

    await expect(service.runDueScheduledPosts()).resolves.toBeUndefined()
    expect(publishedCaptions).toEqual(["Failing post", "Healthy second post"])

    // Once the store recovers, a subsequent tick flushes the deferred "failed"
    // status transition without re-publishing "Failing post" and emits once.
    failUpsertForId = null
    onScheduleChange.mockClear()
    await expect(service.runDueScheduledPosts()).resolves.toBeUndefined()
    expect(backing.get(first.scheduledPostId!)?.status).toBe("failed")
    expect(publishedCaptions).toEqual(["Failing post", "Healthy second post"])
    expect(onScheduleChange).toHaveBeenCalledTimes(1)
    service.shutdown()
  })

  it("marks overdue scheduled posts missed after sleep or flag re-enable without publishing, protects uncertain records from eviction, allows disconnected cancel/dismiss, and enforces authoritative main-process flag verification over IPC", async () => {
    const dir = makeTempDir()
    const img = join(dir, "photo.jpg")
    writeFileSync(img, SAMPLE_JPEG)

    let currentNow = Date.parse("2026-12-09T14:00:00.000Z")
    const publishPost = vi.fn(async () => ({
      postId: "C9shouldNotRun",
      mediaCount: 1,
      isCarousel: false,
      publishedAt: new Date(currentNow).toISOString(),
    }))
    const authManager = makeAuthManager(dir)
    const scheduleStore = new FileInstagramScheduleStore(dir)
    const service = new InstagramWriteService({
      authManager,
      publisher: { publishPost },
      confirmWriteAction: vi.fn(async () => true),
      scheduleStore,
      allowedMediaRoots: [dir],
      now: () => currentNow,
    })

    // 1. Sleep / late timer grace check (> 15m overdue becomes missed, never publishes).
    const sleepPost = await service.execute({
      proposalId: "prop-sleep-late",
      action: "schedule_post",
      caption: "Morning post while laptop slept",
      scheduledFor: "2026-12-09T14:10:00.000Z",
      mediaFiles: [{ filePath: img }],
    })
    currentNow = Date.parse("2026-12-09T16:10:00.000Z") // 2 hours past due
    await service.runDueScheduledPosts()
    expect(publishPost).not.toHaveBeenCalled()
    expect(scheduleStore.get(sleepPost.scheduledPostId!)?.status).toBe("missed")

    // 2. Kill-switch re-enable past grace window also marks missed without publishing.
    const flagPost = await service.execute({
      proposalId: "prop-flag-reenable-late",
      action: "schedule_post",
      caption: "Paused across grace window",
      scheduledFor: "2026-12-09T16:20:00.000Z",
      mediaFiles: [{ filePath: img }],
    })
    service.setFeatureEnabled(false)
    currentNow = Date.parse("2026-12-09T17:00:00.000Z") // 40 min past due
    service.setFeatureEnabled(true)
    expect(scheduleStore.get(flagPost.scheduledPostId!)?.status).toBe("missed")
    await service.runDueScheduledPosts()
    expect(publishPost).not.toHaveBeenCalled()

    // 3. Disconnected user can still cancel scheduled / dismiss uncertain posts and clean up staged media.
    const uncertainPost = await service.execute({
      proposalId: "prop-disconnected-cancel",
      action: "schedule_post",
      caption: "Dismiss while disconnected",
      scheduledFor: "2026-12-09T18:00:00.000Z",
      mediaFiles: [{ filePath: img }],
    })
    const rec = scheduleStore.get(uncertainPost.scheduledPostId!)!
    scheduleStore.upsert({ ...rec, status: "uncertain" })
    const stagedPath = rec.mediaFiles[0].path
    expect(existsSync(stagedPath)).toBe(true)

    await authManager.disconnect()
    expect(authManager.status().connected).toBe(false)

    const dismissed = await service.cancelScheduledPost(
      uncertainPost.scheduledPostId!
    )
    expect(dismissed.status).toBe("cancelled")
    expect(existsSync(stagedPath)).toBe(false)
    service.shutdown()

    // 4. Eviction protects "uncertain" records even when they have the latest scheduledFor.
    const mem = new MemoryInstagramScheduleStore()
    const baseMs = Date.parse("2026-12-09T14:00:00.000Z")
    for (let i = 1; i < INSTAGRAM_MAX_SCHEDULED_ENTRIES; i += 1) {
      mem.upsert({
        id: `sched-${i}`,
        proposalId: `p-${i}`,
        status: "scheduled",
        scheduledFor: new Date(baseMs + i * 60_000).toISOString(),
        caption: `Scheduled ${i}`,
        mediaFiles: [],
        isCarousel: false,
        createdAt: new Date(baseMs).toISOString(),
        updatedAt: new Date(baseMs).toISOString(),
      })
    }
    mem.upsert({
      id: "uncertain-latest",
      proposalId: "p-uncertain-latest",
      status: "uncertain",
      scheduledFor: new Date(baseMs + 999 * 60_000).toISOString(),
      caption: "Uncertain outcome must survive eviction",
      mediaFiles: [],
      isCarousel: false,
      createdAt: new Date(baseMs).toISOString(),
      updatedAt: new Date(baseMs).toISOString(),
    })
    mem.upsert({
      id: "new-201",
      proposalId: "p-201",
      status: "scheduled",
      scheduledFor: new Date(baseMs + 500 * 60_000).toISOString(),
      caption: "New post",
      mediaFiles: [],
      isCarousel: false,
      createdAt: new Date(baseMs).toISOString(),
      updatedAt: new Date(baseMs).toISOString(),
    })
    expect(mem.get("uncertain-latest")).not.toBeNull()
    expect(mem.get("new-201")).not.toBeNull()

    // Verify staging-lane API hosts are accepted while unrelated hosts are rejected.
    expect(
      isAllowedDittoFeatureApiOrigin("https://staging-api-1.heyditto.ai")
        ?.hostname
    ).toBe("staging-api-1.heyditto.ai")
    expect(
      isAllowedDittoFeatureApiOrigin("https://pr-4900-api.heyditto.ai")
        ?.hostname
    ).toBe("pr-4900-api.heyditto.ai")
    expect(isAllowedDittoFeatureApiOrigin("https://evil.example")).toBeNull()

    // 5. IPC-level authoritative flag check: renderer cannot enable scheduler while flags are off.
    let ipcHandler:
      | ((
          event: unknown,
          operation: unknown,
          payload?: unknown
        ) => Promise<unknown>)
      | undefined
    vi.mocked(ipcMain.handle).mockImplementation((channel, listener) => {
      if (channel === INSTAGRAM_WRITE_CHANNEL) {
        ipcHandler = listener as typeof ipcHandler
      }
    })
    let cloudFlagsEnabled = false
    const registered = registerInstagramWriteService({
      authManager: makeAuthManager(dir),
      publisher: { publishPost: vi.fn() },
      trustedSender: () => true,
      isAppContents: () => true,
      isQuitting: () => false,
      logError: vi.fn(),
      verifyFeatureFlags: async () => cloudFlagsEnabled,
    })
    expect(ipcHandler).toBeDefined()
    const denied = (await ipcHandler!({}, "set-feature-enabled", {
      enabled: true,
      apiBaseUrl: "https://api.heyditto.ai",
      bearerToken: "t",
    })) as { ok: boolean; enabled?: boolean }
    expect(denied).toEqual({ ok: true, enabled: false })
    expect(registered.isFeatureEnabled()).toBe(false)

    cloudFlagsEnabled = true
    const allowed = (await ipcHandler!({}, "set-feature-enabled", {
      enabled: true,
      apiBaseUrl: "https://api.heyditto.ai",
      bearerToken: "t",
    })) as { ok: boolean; enabled?: boolean }
    expect(allowed).toEqual({ ok: true, enabled: true })
    expect(registered.isFeatureEnabled()).toBe(true)
    registered.shutdown()
  })

  it("stages Ditto artifact images from allowlisted hosts, refuses arbitrary external hosts, and enforces 2/10/11 carousel bounds", async () => {
    const dir = makeTempDir()
    const testAgentId = "1797022063782"
    const testArtifactId = "831db2f5-d8a6-4d5f-bd20-71e269b59868"
    const allowedUrl = `https://api.heyditto.ai/api/v5/agents/${testAgentId}/artifacts/${testArtifactId}/content`

    // Host validator allows Ditto artifact content URLs and refuses arbitrary external hosts.
    expect(assertAllowedInstagramArtifactDownloadUrl(allowedUrl).hostname).toBe(
      "api.heyditto.ai"
    )
    expect(
      assertAllowedInstagramArtifactDownloadUrl(
        `https://pr-5301-api.heyditto.ai/api/v5/agents/${testAgentId}/artifacts/${testArtifactId}/content`
      ).hostname
    ).toBe("pr-5301-api.heyditto.ai")

    for (const badUrl of [
      "https://evil.example/api/v5/agents/1797022063782/artifacts/831db2f5-d8a6-4d5f-bd20-71e269b59868/content",
      "https://api.heyditto.ai.evil.com/api/v5/agents/1797022063782/artifacts/831db2f5-d8a6-4d5f-bd20-71e269b59868/content",
      "https://cdn.example.com/photo.png",
      "http://api.heyditto.ai/api/v5/agents/1797022063782/artifacts/831db2f5-d8a6-4d5f-bd20-71e269b59868/content",
      "https://api.heyditto.ai:8443/api/v5/agents/1797022063782/artifacts/831db2f5-d8a6-4d5f-bd20-71e269b59868/content",
      "https://api.heyditto.ai/api/v5/features",
      "about:blank",
    ]) {
      expect(() => assertAllowedInstagramArtifactDownloadUrl(badUrl)).toThrow()
    }

    const requestedUrls: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input))
      return new Response(new Uint8Array(SAMPLE_PNG), {
        status: 200,
        headers: { "Content-Type": "image/png" },
      })
    }) as unknown as typeof fetch

    const publisher: InstagramPublisherLike = {
      publishPost: vi.fn(async (input) => {
        input.onBeforeShareClick?.()
        return {
          postId: "C9art1",
          postUrl: "https://www.instagram.com/p/C9art1/",
          mediaCount: input.mediaPaths.length,
          isCarousel: input.mediaPaths.length >= 2,
          publishedAt: "2026-12-11T16:10:00.000Z",
        }
      }),
    }

    const service = new InstagramWriteService({
      authManager: makeAuthManager(dir),
      publisher,
      confirmWriteAction: vi.fn(async () => true),
      allowedMediaRoots: [dir],
      fetchFn: fetchMock,
    })

    // Arbitrary external apiBaseUrl is refused before any fetch runs.
    await expect(
      service.stageArtifactMedia({
        apiBaseUrl: "https://evil.example",
        bearerToken: "tok",
        items: [{ agentId: testAgentId, artifactId: testArtifactId }],
      })
    ).rejects.toMatchObject({ code: "disallowed_host" })
    expect(requestedUrls).toHaveLength(0)

    // Artifact image from allowlisted Ditto API host stages cleanly and publishes.
    const stagedOne = await service.stageArtifactMedia({
      apiBaseUrl: "https://api.heyditto.ai",
      bearerToken: "tok",
      items: [
        {
          agentId: testAgentId,
          artifactId: testArtifactId,
          name: "whats-new-in-ditto.png",
          altText: "What's new in Ditto",
        },
      ],
    })
    expect(stagedOne).toHaveLength(1)
    expect(stagedOne[0].mimeType).toBe("image/png")
    expect(stagedOne[0].artifactId).toBe(testArtifactId)
    expect(requestedUrls[0]).toBe(allowedUrl)

    const receiptOne = await service.execute({
      proposalId: "prop-art-single",
      action: "create_post",
      caption: "What's new in Ditto",
      mediaFiles: [
        { filePath: stagedOne[0].filePath, altText: stagedOne[0].altText },
      ],
    })
    expect(receiptOne.mediaCount).toBe(1)
    expect(receiptOne.isCarousel).toBe(false)

    // 2-image carousel accepted.
    const twoItems = Array.from({ length: 2 }, (_, i) => ({
      agentId: testAgentId,
      artifactId: `art-slide-${i + 1}`,
      name: `slide-${i + 1}.png`,
    }))
    const stagedTwo = await service.stageArtifactMedia({
      apiBaseUrl: "https://api.heyditto.ai",
      bearerToken: "tok",
      items: twoItems,
    })
    const receiptTwo = await service.execute({
      proposalId: "prop-art-car-2",
      action: "create_post",
      caption: "2-slide carousel",
      mediaFiles: stagedTwo.map((f) => ({ filePath: f.filePath })),
    })
    expect(receiptTwo.isCarousel).toBe(true)
    expect(receiptTwo.mediaCount).toBe(2)

    // 10-image carousel accepted.
    const tenItems = Array.from({ length: 10 }, (_, i) => ({
      agentId: testAgentId,
      artifactId: `art-ten-${i + 1}`,
      name: `ten-${i + 1}.png`,
    }))
    const stagedTen = await service.stageArtifactMedia({
      apiBaseUrl: "https://api.heyditto.ai",
      bearerToken: "tok",
      items: tenItems,
    })
    const receiptTen = await service.execute({
      proposalId: "prop-art-car-10",
      action: "create_post",
      caption: "10-slide carousel",
      mediaFiles: stagedTen.map((f) => ({ filePath: f.filePath })),
    })
    expect(receiptTen.isCarousel).toBe(true)
    expect(receiptTen.mediaCount).toBe(10)

    // 11-image carousel refused at both staging and execute.
    const elevenItems = Array.from({ length: 11 }, (_, i) => ({
      agentId: testAgentId,
      artifactId: `art-eleven-${i + 1}`,
    }))
    await expect(
      service.stageArtifactMedia({
        apiBaseUrl: "https://api.heyditto.ai",
        bearerToken: "tok",
        items: elevenItems,
      })
    ).rejects.toMatchObject({ code: "invalid_request" })

    await expect(
      service.execute({
        proposalId: "prop-art-car-11",
        action: "create_post",
        caption: "11-slide carousel",
        mediaFiles: [...stagedTen, stagedOne[0]].map((f) => ({
          filePath: f.filePath,
        })),
      })
    ).rejects.toMatchObject({ code: "invalid_request" })
  })

  it("keeps pre-Share create_post failures retryable instead of locking into outcome_uncertain, and marks post-Share timeouts uncertain", async () => {
    const dir = makeTempDir()
    const img = join(dir, "slide.png")
    writeFileSync(img, SAMPLE_PNG)

    let attempt = 0
    const publisher: InstagramPublisherLike = {
      publishPost: vi.fn(async (input) => {
        attempt += 1
        if (attempt === 1) {
          // Fails before Share is ever clicked (e.g. composer did not open).
          throw new InstagramCdpError(
            "composer_unavailable",
            "Could not open Instagram's Create post dialog in Ditto Desktop Chrome."
          )
        }
        if (attempt === 2) {
          // Retry succeeds cleanly.
          input.onBeforeShareClick?.()
          return {
            postId: "C9retry1",
            postUrl: "https://www.instagram.com/p/C9retry1/",
            mediaCount: 1,
            isCarousel: false,
            publishedAt: "2026-12-11T16:15:00.000Z",
          }
        }
        // Third call (new proposal): Share IS clicked, then confirmation times out.
        input.onBeforeShareClick?.()
        throw new InstagramCdpError(
          "share_timeout",
          "Instagram did not confirm sharing before timing out."
        )
      }),
    }

    const service = new InstagramWriteService({
      authManager: makeAuthManager(dir),
      publisher,
      confirmWriteAction: vi.fn(async () => true),
      allowedMediaRoots: [dir],
    })

    // 1. Pre-Share failure returns clear error and leaves ledger pending (NOT uncertain).
    await expect(
      service.execute({
        proposalId: "prop-pre-share-1",
        action: "create_post",
        caption: "First try",
        mediaFiles: [{ filePath: img }],
      })
    ).rejects.toMatchObject({ code: "composer_unavailable" })
    expect(service.getProposalStatus("prop-pre-share-1").outcome).toBe(
      "pending"
    )

    // 2. Retrying the same proposal succeeds because Share was never clicked.
    const retryReceipt = await service.execute({
      proposalId: "prop-pre-share-1",
      action: "create_post",
      caption: "First try",
      mediaFiles: [{ filePath: img }],
    })
    expect(retryReceipt.postId).toBe("C9retry1")
    expect(service.getProposalStatus("prop-pre-share-1").outcome).toBe(
      "confirmed"
    )

    // 3. Post-Share timeout DOES mark the ledger uncertain and blocks replay.
    await expect(
      service.execute({
        proposalId: "prop-post-share-1",
        action: "create_post",
        caption: "Timed out after Share",
        mediaFiles: [{ filePath: img }],
      })
    ).rejects.toMatchObject({ code: "outcome_uncertain" })
    expect(service.getProposalStatus("prop-post-share-1").outcome).toBe(
      "uncertain"
    )
    await expect(
      service.execute({
        proposalId: "prop-post-share-1",
        action: "create_post",
        caption: "Timed out after Share",
        mediaFiles: [{ filePath: img }],
      })
    ).rejects.toMatchObject({ code: "outcome_uncertain" })
  })
  it("keeps a create_post uncertain when Share may have been clicked, and retryable only when the driver proves it was not", async () => {
    const dir = makeTempDir()
    const img = join(dir, "slide.png")
    writeFileSync(img, SAMPLE_PNG)

    let mode: "lost_reply" | "never_clicked" | "later_error" = "lost_reply"
    const publisher: InstagramPublisherLike = {
      publishPost: vi.fn(async (input) => {
        input.onBeforeShareClick?.()
        if (mode === "never_clicked") {
          input.onShareNotClicked?.()
          throw new InstagramCdpError(
            "composer_unavailable",
            'Could not find or click Instagram\'s "Share" button.'
          )
        }
        if (mode === "later_error") {
          // An explicit-rejection code after the click must not reopen retry.
          throw new InstagramCdpError(
            "session_expired",
            "Instagram signed out while sharing."
          )
        }
        // The click may have run; the CDP reply was lost.
        throw new Error("Target closed while awaiting Runtime.evaluate")
      }),
    }
    const service = new InstagramWriteService({
      authManager: makeAuthManager(dir),
      publisher,
      confirmWriteAction: vi.fn(async () => true),
      allowedMediaRoots: [dir],
    })
    const run = (proposalId: string) =>
      service.execute({
        proposalId,
        action: "create_post",
        caption: `Share ${proposalId}`,
        mediaFiles: [{ filePath: img }],
      })

    await expect(run("prop-share-lost")).rejects.toMatchObject({
      code: "outcome_uncertain",
    })
    expect(service.getProposalStatus("prop-share-lost").outcome).toBe(
      "uncertain"
    )
    await expect(run("prop-share-lost")).rejects.toMatchObject({
      code: "outcome_uncertain",
    })
    expect(publisher.publishPost).toHaveBeenCalledTimes(1)

    mode = "later_error"
    await expect(run("prop-share-later")).rejects.toMatchObject({
      code: "outcome_uncertain",
    })
    expect(service.getProposalStatus("prop-share-later").outcome).toBe(
      "uncertain"
    )

    mode = "never_clicked"
    await expect(run("prop-share-missing")).rejects.toMatchObject({
      code: "composer_unavailable",
    })
    expect(service.getProposalStatus("prop-share-missing").outcome).toBe(
      "pending"
    )
  })

  it("suppresses a second card with the same idempotencyKey while executing, after timeout/unknown, and after confirmed publish", async () => {
    const dir = makeTempDir()
    const img = join(dir, "slide.jpg")
    writeFileSync(img, SAMPLE_JPEG)

    let releaseFirst!: () => void
    let firstStarted!: () => void
    const started = new Promise<void>((resolve) => {
      firstStarted = resolve
    })
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })

    const publishPost = vi.fn(async () => {
      firstStarted()
      await gate
      return {
        postId: "C9idem1",
        postUrl: "https://www.instagram.com/p/C9idem1/",
        profileUrl: "https://www.instagram.com/studio.ditto/",
        mediaCount: 1,
        isCarousel: false,
        publishedAt: "2026-12-11T21:48:00.000Z",
      }
    })

    const ledgerPath = join(dir, "ig-idem-ledger.json")
    const service = new InstagramWriteService({
      authManager: makeAuthManager(dir),
      publisher: { publishPost },
      confirmWriteAction: vi.fn(async () => true),
      ledger: new FileInstagramWriteProposalLedger(ledgerPath),
      allowedMediaRoots: [dir],
      now: () => Date.parse("2026-12-11T21:48:00.000Z"),
    })

    const key = "ig:aaaa1111bbbb2222cccc3333dddd4444"
    const firstPromise = service.execute({
      proposalId: "ig-card-first",
      idempotencyKey: key,
      action: "create_post",
      caption: "What is new in Ditto",
      mediaFiles: [{ filePath: img }],
    })
    await started

    // Second card with different proposalId but same idempotencyKey is rejected while first executes.
    await expect(
      service.execute({
        proposalId: "ig-card-second",
        idempotencyKey: key,
        action: "create_post",
        caption: "What is new in Ditto",
        mediaFiles: [{ filePath: img }],
      })
    ).rejects.toMatchObject({ code: "duplicate_in_flight" })
    expect(publishPost).toHaveBeenCalledTimes(1)

    releaseFirst()
    const receipt = await firstPromise
    expect(receipt.postUrl).toBe("https://www.instagram.com/p/C9idem1/")

    // After first confirms, a second card with same idempotencyKey is rejected (even across reload).
    const reloaded = new InstagramWriteService({
      authManager: makeAuthManager(dir),
      publisher: { publishPost },
      confirmWriteAction: vi.fn(async () => true),
      ledger: new FileInstagramWriteProposalLedger(ledgerPath),
      allowedMediaRoots: [dir],
      now: () => Date.parse("2026-12-11T21:49:00.000Z"),
    })
    await expect(
      reloaded.execute({
        proposalId: "ig-card-third",
        idempotencyKey: key,
        action: "create_post",
        caption: "What is new in Ditto",
        mediaFiles: [{ filePath: img }],
      })
    ).rejects.toMatchObject({ code: "already_executed" })
    expect(publishPost).toHaveBeenCalledTimes(1)
    expect(reloaded.getProposalStatus("ig-card-third")).toMatchObject({
      executed: true,
      outcome: "confirmed",
      receipt: { postUrl: "https://www.instagram.com/p/C9idem1/" },
    })

    // Unknown outcome on timeout blocks both same-card and second-card retries with no second publish.
    const timeoutPublish = vi.fn(
      async (input: { onBeforeShareClick?: () => void }) => {
        input.onBeforeShareClick?.()
        throw new InstagramCdpError(
          "share_timeout",
          "Instagram did not confirm sharing before timing out. Check Instagram before retrying."
        )
      }
    )
    const timeoutKey = "ig:99998888777766665555444433332222"
    const timeoutSvc = new InstagramWriteService({
      authManager: makeAuthManager(dir),
      publisher: { publishPost: timeoutPublish },
      confirmWriteAction: vi.fn(async () => true),
      ledger: new MemoryInstagramWriteProposalLedger(),
      allowedMediaRoots: [dir],
      now: () => Date.parse("2026-12-11T21:50:00.000Z"),
    })
    await expect(
      timeoutSvc.execute({
        proposalId: "ig-timeout-1",
        idempotencyKey: timeoutKey,
        action: "create_post",
        caption: "Timeout post",
        mediaFiles: [{ filePath: img }],
      })
    ).rejects.toMatchObject({ code: "outcome_uncertain" })
    expect(timeoutPublish).toHaveBeenCalledTimes(1)

    await expect(
      timeoutSvc.execute({
        proposalId: "ig-timeout-2",
        idempotencyKey: timeoutKey,
        action: "create_post",
        caption: "Timeout post",
        mediaFiles: [{ filePath: img }],
      })
    ).rejects.toMatchObject({ code: "outcome_uncertain" })
    expect(timeoutPublish).toHaveBeenCalledTimes(1)
  })

  it("derives fallback idempotency key from staged media content digest, allows deliberate repost after confirmation, and never evicts uncertain ledger entries", async () => {
    const dir = makeTempDir()
    const pngA = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64"
    )
    const pngB = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64"
    )

    const firstStarted = Promise.withResolvers<void>()
    const firstGate = Promise.withResolvers<void>()
    let publishCalls = 0
    const publishPost = vi.fn(
      async (input: { onBeforeShareClick?: () => void }) => {
        const callIndex = ++publishCalls
        input.onBeforeShareClick?.()
        if (callIndex === 1) {
          firstStarted.resolve()
          await firstGate.promise
        }
        return {
          postId: `C9staged${callIndex}`,
          postUrl: `https://www.instagram.com/p/C9staged${callIndex}/`,
          mediaCount: 1,
          isCarousel: false,
          publishedAt: "2026-12-13T16:00:00.000Z",
        }
      }
    )

    const fetchFn = vi.fn(async (url: string) => {
      const body = url.includes("art-b") ? pngB : pngA
      return new Response(body, {
        status: 200,
        headers: { "content-type": "image/png" },
      })
    }) as unknown as typeof fetch

    const svc = new InstagramWriteService({
      authManager: makeAuthManager(dir),
      publisher: { publishPost },
      confirmWriteAction: vi.fn(async () => true),
      ledger: new MemoryInstagramWriteProposalLedger(),
      allowedMediaRoots: [dir],
      stagedArtifactsDir: join(dir, "staged"),
      fetchFn,
      now: () => Date.parse("2026-12-13T16:00:00.000Z"),
    })

    const staged1 = await svc.stageArtifactMedia({
      apiBaseUrl: "https://api.heyditto.ai",
      bearerToken: "tok",
      items: [{ agentId: "main", artifactId: "art-a", name: "slide.png" }],
    })
    const staged2 = await svc.stageArtifactMedia({
      apiBaseUrl: "https://api.heyditto.ai",
      bearerToken: "tok",
      items: [{ agentId: "main", artifactId: "art-a", name: "slide.png" }],
    })
    const stagedDistinct = await svc.stageArtifactMedia({
      apiBaseUrl: "https://api.heyditto.ai",
      bearerToken: "tok",
      items: [{ agentId: "main", artifactId: "art-b", name: "slide.png" }],
    })
    // Different UUID staging directories for identical bytes.
    expect(staged1[0]!.filePath).not.toBe(staged2[0]!.filePath)

    // Without an explicit idempotencyKey, a second card with the same staged
    // artifact bytes is blocked while the first is in-flight.
    const firstPromise = svc.execute({
      proposalId: "ig-staged-1",
      action: "create_post",
      caption: "Staged carousel",
      mediaFiles: [{ filePath: staged1[0]!.filePath }],
    })
    await firstStarted.promise

    await expect(
      svc.execute({
        proposalId: "ig-staged-2",
        action: "create_post",
        caption: "Staged carousel",
        mediaFiles: [{ filePath: staged2[0]!.filePath }],
      })
    ).rejects.toMatchObject({ code: "duplicate_in_flight" })

    // Distinct image bytes remain distinct and are NOT blocked.
    const distinctRes = await svc.execute({
      proposalId: "ig-staged-distinct",
      action: "create_post",
      caption: "Staged carousel",
      mediaFiles: [{ filePath: stagedDistinct[0]!.filePath }],
    })
    expect(distinctRes.postId).toBe("C9staged2")

    firstGate.resolve()
    const firstRes = await firstPromise
    expect(firstRes.postId).toBe("C9staged1")

    // After confirmation, a deliberate second proposal with identical content
    // and NO explicit idempotencyKey is allowed to execute.
    const secondIntentRes = await svc.execute({
      proposalId: "ig-staged-deliberate-2",
      action: "create_post",
      caption: "Staged carousel",
      mediaFiles: [{ filePath: staged2[0]!.filePath }],
    })
    expect(secondIntentRes.postId).toBe("C9staged3")

    // Both Memory and File ledgers never evict unresolved uncertain entries.
    const memLedger = new MemoryInstagramWriteProposalLedger()
    const uncertainKey = "ig:deadbeefdeadbeefdeadbeefdeadbeef"
    const evictionPath = join(dir, "evict-ledger.json")
    const evictionEntries = Array.from(
      { length: 510 },
      (_, i) =>
        ({
          proposalId: `ig-confirmed-${i}`,
          idempotencyKey: `ig:${i.toString(16).padStart(32, "0")}`,
          outcome: "confirmed",
          executedAt: "2026-12-13T16:01:00.000Z",
          receipt: { action: "create_post", postId: `p${i}` },
        }) as const
    )
    // Seed the file at capacity, then exercise the real eviction path.
    const evictionSeed = [
      {
        proposalId: "ig-uncertain-sticky",
        idempotencyKey: uncertainKey,
        outcome: "uncertain",
        executedAt: "2026-12-13T16:00:00.000Z",
        receipt: { action: "create_post" },
      } as const,
      ...evictionEntries.slice(0, 499),
    ]
    for (const entry of evictionSeed) memLedger.record(entry)
    writeFileSync(evictionPath, JSON.stringify(evictionSeed))
    const fileLedger = new FileInstagramWriteProposalLedger(evictionPath)
    for (const ledger of [memLedger, fileLedger]) {
      expect(ledger.get(evictionSeed[499]!.proposalId)).toBeDefined()
      for (const entry of evictionEntries.slice(499)) ledger.record(entry)
      expect(ledger.get(evictionEntries[0]!.proposalId)).toBeFalsy()
      expect(ledger.findByIdempotencyKey(uncertainKey)).toMatchObject({
        proposalId: "ig-uncertain-sticky",
        outcome: "uncertain",
      })
    }

    // Recording a confirmed entry when the ledger is full of uncertain entries retains the new entry.
    const fullUncertainMem = new MemoryInstagramWriteProposalLedger()
    const uncertainPath = join(dir, "full-uncertain-ig-ledger.json")
    const uncertainEntries = Array.from(
      { length: 500 },
      (_, i) =>
        ({
          proposalId: `ig-uncertain-fill-${i}`,
          idempotencyKey: `ig:${(10000 + i).toString(16).padStart(32, "0")}`,
          outcome: "uncertain",
          executedAt: "2026-12-13T16:00:00.000Z",
          receipt: { action: "create_post" },
        }) as const
    )
    // Seed the file at capacity, then exercise the real eviction path.
    for (const entry of uncertainEntries) fullUncertainMem.record(entry)
    writeFileSync(uncertainPath, JSON.stringify(uncertainEntries))
    const fullUncertainFile = new FileInstagramWriteProposalLedger(
      uncertainPath
    )
    for (const ledger of [fullUncertainMem, fullUncertainFile]) {
      expect(ledger.get(uncertainEntries[499]!.proposalId)).toBeDefined()
      const confirmedKey = "ig:cafebabecafebabecafebabecafebabe"
      ledger.record({
        proposalId: "ig-confirmed-after-full-uncertain",
        idempotencyKey: confirmedKey,
        outcome: "confirmed",
        executedAt: "2026-12-13T16:02:00.000Z",
        receipt: { action: "create_post", postId: "C9kept1" },
      })
      expect(ledger.get("ig-confirmed-after-full-uncertain")).toMatchObject({
        outcome: "confirmed",
        receipt: { postId: "C9kept1" },
      })
      expect(ledger.findByIdempotencyKey(confirmedKey)).toMatchObject({
        proposalId: "ig-confirmed-after-full-uncertain",
        outcome: "confirmed",
      })
    }
  })
})
