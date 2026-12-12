import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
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

import { ipcMain } from "electron"
import {
  InstagramCdpError,
  type InstagramNativeScheduleInput,
  type InstagramNativeScheduleResult,
} from "./instagramCdpDriver"
import {
  type InstagramDriverLike,
  InstagramLocalSessionManager,
} from "./instagramLocalAuth"
import { InstagramLocalStateStore } from "./instagramLocalState"
import {
  FileInstagramScheduleStore,
  INSTAGRAM_MAX_SCHEDULED_ENTRIES,
  type InstagramScheduledPostRecord,
  MemoryInstagramScheduleStore,
} from "./instagramScheduleStore"
import {
  FileInstagramWriteProposalLedger,
  INSTAGRAM_WRITE_CHANNEL,
  type InstagramPublisherLike,
  InstagramWriteService,
  registerInstagramWriteService,
} from "./instagramWriteService"

const SAMPLE_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
])
const NOW = Date.parse("2026-12-10T14:00:00.000Z")
const IN_TWO_DAYS = "2026-12-12T14:00:00.000Z"

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function setup(
  scheduleNative?: (
    input: InstagramNativeScheduleInput
  ) => Promise<InstagramNativeScheduleResult>,
  options: { nativeEnabled?: boolean; requireUserPresence?: boolean } = {}
) {
  const dir = mkdtempSync(join(tmpdir(), "ditto-ig-native-"))
  tempDirs.push(dir)
  const img = join(dir, "photo.jpg")
  writeFileSync(img, SAMPLE_JPEG)
  const stateStore = new InstagramLocalStateStore(dir)
  stateStore.save({
    connectedAt: "2026-12-09T14:00:00.000Z",
    account: { username: "studio.ditto", name: "Ditto Studio" },
    policy: {
      requireUserPresence: options.requireUserPresence ?? false,
      writeApprovalMode: "always_ask",
    },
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
  const publisher: InstagramPublisherLike = {
    publishPost: vi.fn(async () => {
      throw new Error("composer publish must not run while scheduling")
    }),
    ...(scheduleNative ? { scheduleNative: vi.fn(scheduleNative) } : {}),
  }
  const ledger = new FileInstagramWriteProposalLedger(join(dir, "ledger.json"))
  const service = new InstagramWriteService({
    authManager: new InstagramLocalSessionManager({
      store: stateStore,
      driver,
    }),
    publisher,
    confirmWriteAction: vi.fn(async () => true),
    ledger,
    scheduleStore: new FileInstagramScheduleStore(dir),
    allowedMediaRoots: [dir],
    now: () => NOW,
  })
  service.setNativeScheduleEnabled(options.nativeEnabled ?? true)
  const schedule = (proposalId: string, scheduledFor = IN_TWO_DAYS) =>
    service.execute({
      proposalId,
      action: "schedule_post",
      caption: "Holiday drop",
      mediaFiles: [{ filePath: img }],
      scheduledFor,
    })
  return { service, publisher, schedule }
}

describe("Instagram-held scheduling (instagram_native_schedule)", () => {
  it("lets Instagram hold the post, records dispatch before configure, and refuses a local cancel", async () => {
    let dispatchedBeforeConfigure = false
    const ctx = setup(async (input) => {
      expect(input.expectedUsername).toBe("studio.ditto")
      expect(input.scheduledForMs).toBe(Date.parse(IN_TWO_DAYS))
      expect(input.media).toHaveLength(1)
      input.onBeforeConfigure?.()
      dispatchedBeforeConfigure =
        ctx.service.getProposalStatus("p-held").outcome !== "pending"
      return {
        outcome: "scheduled",
        mediaId: "3500000000000000001",
        postUrl: "https://www.instagram.com/p/DHeld123/",
      }
    })

    const receipt = await ctx.schedule("p-held")

    expect(dispatchedBeforeConfigure).toBe(true)
    expect(receipt.heldBy).toBe("instagram")
    expect(receipt.postUrl).toBe("https://www.instagram.com/p/DHeld123/")
    expect(ctx.service.getProposalStatus("p-held").outcome).toBe("confirmed")
    const [post] = ctx.service.listScheduledPosts()
    expect(post.status).toBe("scheduled_on_instagram")
    await expect(
      ctx.service.cancelScheduledPost(post.id, { skipConfirm: true })
    ).rejects.toMatchObject({ code: "already_executed" })
    // The same proposal is never scheduled twice.
    await expect(ctx.schedule("p-held")).rejects.toMatchObject({
      code: "already_executed",
    })
    expect(ctx.publisher.scheduleNative).toHaveBeenCalledTimes(1)
  })

  it("falls back to this computer's scheduler when Instagram created nothing", async () => {
    const ctx = setup(async () => ({
      outcome: "not_created",
      reason: "schedule_unsupported",
    }))

    const receipt = await ctx.schedule("p-fallback")

    expect(receipt.heldBy).toBe("this_computer")
    expect(ctx.service.listScheduledPosts()[0].status).toBe("scheduled")
  })

  it("falls back locally when Chrome is unavailable before anything is sent", async () => {
    const ctx = setup(async () => {
      throw new InstagramCdpError("browser_unavailable", "Chrome not running")
    })

    const receipt = await ctx.schedule("p-nochrome")

    expect(receipt.heldBy).toBe("this_computer")
    expect(ctx.service.listScheduledPosts()[0].status).toBe("scheduled")
  })

  it("cancels and reports a signed-out or wrong account instead of scheduling a post that would fail later", async () => {
    const ctx = setup(async () => {
      throw new InstagramCdpError("account_mismatch", "Signed in as @other")
    })

    await expect(ctx.schedule("p-mismatch")).rejects.toMatchObject({
      code: "account_mismatch",
    })
    expect(ctx.service.listScheduledPosts()[0].status).toBe("cancelled")
    // Nothing reached Instagram, so the proposal can be approved again.
    expect(ctx.service.getProposalStatus("p-mismatch").outcome).toBe("pending")
  })

  it("marks an unconfirmed configure uncertain and never retries it", async () => {
    const ctx = setup(async (input) => {
      input.onBeforeConfigure?.()
      return { outcome: "uncertain" }
    })

    await expect(ctx.schedule("p-unknown")).rejects.toMatchObject({
      code: "outcome_uncertain",
    })
    expect(ctx.service.listScheduledPosts()[0].status).toBe("uncertain")
    expect(ctx.service.getProposalStatus("p-unknown").outcome).toBe("uncertain")
    await expect(ctx.schedule("p-unknown")).rejects.toMatchObject({
      code: "outcome_uncertain",
    })
    expect(ctx.publisher.scheduleNative).toHaveBeenCalledTimes(1)
  })

  it("treats a throw after configure was sent as uncertain, not as a fallback", async () => {
    const ctx = setup(async (input) => {
      input.onBeforeConfigure?.()
      throw new InstagramCdpError("failed", "tab crashed")
    })

    await expect(ctx.schedule("p-crash")).rejects.toMatchObject({
      code: "outcome_uncertain",
    })
    expect(ctx.service.listScheduledPosts()[0].status).toBe("uncertain")
  })

  it("records a post Instagram published immediately as published, not scheduled", async () => {
    const ctx = setup(async (input) => {
      input.onBeforeConfigure?.()
      return {
        outcome: "published_immediately",
        postUrl: "https://www.instagram.com/p/DNow123/",
      }
    })

    const receipt = await ctx.schedule("p-now")

    expect(receipt.publishedNow).toBe(true)
    const [post] = ctx.service.listScheduledPosts()
    expect(post.status).toBe("published")
    expect(post.errorMessage).toMatch(/right away/)
  })

  it("does not ask Instagram when the flag is off or the time is too close", async () => {
    const off = setup(async () => ({ outcome: "scheduled" }), {
      nativeEnabled: false,
    })
    expect((await off.schedule("p-off")).heldBy).toBe("this_computer")
    expect(off.publisher.scheduleNative).not.toHaveBeenCalled()

    const soon = setup(async () => ({ outcome: "scheduled" }))
    const tenMinutes = new Date(NOW + 10 * 60 * 1000).toISOString()
    expect((await soon.schedule("p-soon", tenMinutes)).heldBy).toBe(
      "this_computer"
    )
    expect(soon.publisher.scheduleNative).not.toHaveBeenCalled()
  })

  it("keeps the post on this computer when Touch ID is required for every write", async () => {
    const ctx = setup(async () => ({ outcome: "scheduled" }), {
      requireUserPresence: true,
    })
    // Presence prompts are unavailable in tests; stub the check itself.
    vi.spyOn(
      InstagramLocalSessionManager.prototype,
      "verifyWriteAuthorization"
    ).mockResolvedValue({ signal: new AbortController().signal, generation: 0 })

    expect((await ctx.schedule("p-presence")).heldBy).toBe("this_computer")
    expect(ctx.publisher.scheduleNative).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })

  it("rejects a local fallback that resolves after Ditto sign-out cleared the store", async () => {
    let release: (v: InstagramNativeScheduleResult) => void = () => {}
    const called = Promise.withResolvers<void>()
    const ctx = setup(
      (input) =>
        new Promise<InstagramNativeScheduleResult>((resolve) => {
          input.onBeforeConfigure?.()
          release = resolve
          called.resolve()
        })
    )
    const pending = ctx.schedule("p-signout")
    await called.promise
    ctx.service.clearForSignOut()
    release({ outcome: "not_created", reason: "schedule_unsupported" })

    await expect(pending).rejects.toMatchObject({ code: "cancelled" })
    expect(ctx.service.listScheduledPosts()).toHaveLength(0)
    expect(ctx.service.getProposalStatus("p-signout").outcome).toBe("pending")
  })

  it("never evicts a post Instagram still holds, but treats a past one as history", () => {
    const store = new MemoryInstagramScheduleStore()
    const now = Date.now()
    const rec = (
      id: string,
      status: InstagramScheduledPostRecord["status"],
      offsetMs: number
    ): InstagramScheduledPostRecord => ({
      id,
      proposalId: `p-${id}`,
      status,
      scheduledFor: new Date(now + offsetMs).toISOString(),
      caption: id,
      mediaFiles: [],
      isCarousel: false,
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
    })
    // Latest-due future record is normally the eviction pick; Instagram holds it.
    store.upsert(rec("held-future", "scheduled_on_instagram", 70 * 86_400_000))
    store.upsert(rec("held-past", "scheduled_on_instagram", -86_400_000))
    for (let i = 0; i < INSTAGRAM_MAX_SCHEDULED_ENTRIES - 1; i++) {
      store.upsert(rec(`local-${i}`, "scheduled", (i + 1) * 60_000))
    }
    expect(store.get("held-past")).toBeNull()
    expect(store.get("held-future")).not.toBeNull()
    store.upsert(rec("one-more", "scheduled", 30_000))
    expect(store.get("held-future")).not.toBeNull()
  })

  it("keeps every Instagram-held record when the store is full, and evicts ones with a malformed time", () => {
    const store = new MemoryInstagramScheduleStore()
    const now = Date.now()
    const rec = (
      id: string,
      status: InstagramScheduledPostRecord["status"],
      scheduledFor: string
    ): InstagramScheduledPostRecord => ({
      id,
      proposalId: `p-${id}`,
      status,
      scheduledFor,
      caption: id,
      mediaFiles: [],
      isCarousel: false,
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
    })
    const future = (i: number) =>
      new Date(now + (i + 1) * 3_600_000).toISOString()
    store.upsert(rec("broken", "scheduled_on_instagram", "not-a-date"))
    store.upsert(rec("unsure", "uncertain", future(0)))
    for (let i = 0; i < INSTAGRAM_MAX_SCHEDULED_ENTRIES - 2; i++) {
      store.upsert(rec(`held-${i}`, "scheduled_on_instagram", future(i)))
    }
    store.upsert(rec("extra-held", "scheduled_on_instagram", future(300)))
    expect(store.get("broken")).toBeNull()
    store.upsert(rec("one-more", "scheduled_on_instagram", future(301)))
    for (let i = 0; i < INSTAGRAM_MAX_SCHEDULED_ENTRIES - 2; i++) {
      expect(store.get(`held-${i}`)).not.toBeNull()
    }
    expect(store.get("extra-held")).not.toBeNull()
    expect(store.get("one-more")).not.toBeNull()
  })

  it("enables native scheduling only when main-process verification reports the flag", async () => {
    const handle = vi.mocked(ipcMain.handle)
    handle.mockClear()
    let flags: { enabled: boolean; nativeSchedule: boolean } = {
      enabled: true,
      nativeSchedule: true,
    }
    const service = registerInstagramWriteService({
      authManager: new InstagramLocalSessionManager({
        store: new InstagramLocalStateStore(
          mkdtempSync(join(tmpdir(), "ditto-ig-native-ipc-"))
        ),
        driver: {
          openLoginTab: vi.fn(),
          openHomeTab: vi.fn(),
          probeSession: vi.fn(),
          clearOriginSession: vi.fn(),
        } as unknown as InstagramDriverLike,
      }),
      publisher: { publishPost: vi.fn() },
      trustedSender: () => true,
      isAppContents: () => true,
      isQuitting: () => false,
      logError: () => {},
      verifyFeatureFlags: async () => flags,
    })
    const handler = handle.mock.calls.find(
      ([channel]) => channel === INSTAGRAM_WRITE_CHANNEL
    )?.[1] as (
      event: unknown,
      op: unknown,
      payload?: unknown
    ) => Promise<unknown>
    const enable = () =>
      handler({}, "set-feature-enabled", {
        enabled: true,
        apiBaseUrl: "https://api.heyditto.ai",
        bearerToken: "token",
      })

    await enable()
    expect(service.isFeatureEnabled()).toBe(true)
    expect(service.isNativeScheduleEnabled()).toBe(true)

    flags = { enabled: true, nativeSchedule: false }
    await enable()
    expect(service.isNativeScheduleEnabled()).toBe(false)

    flags = { enabled: true, nativeSchedule: true }
    await enable()
    await handler({}, "set-feature-enabled", { enabled: false })
    expect(service.isNativeScheduleEnabled()).toBe(false)
    service.shutdown()
  })
})
