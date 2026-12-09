import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp", isReady: () => true },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: { showMessageBox: vi.fn(), showOpenDialog: vi.fn() },
  ipcMain: { handle: vi.fn() },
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
import { FileInstagramScheduleStore } from "./instagramScheduleStore"
import {
  FileInstagramWriteProposalLedger,
  type InstagramPublisherLike,
  InstagramWriteService,
} from "./instagramWriteService"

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
})
