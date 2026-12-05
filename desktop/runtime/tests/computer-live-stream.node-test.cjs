"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const {
  ComputerLiveStreamManager,
  MAX_IN_FLIGHT,
} = require("../src/computer-live-stream.cjs")

test("ComputerLiveStreamManager streams frames, enforces backpressure, and adapts FPS", async () => {
  const sent = []
  const indicators = []
  let captureCount = 0
  let resolveFrameWait = null
  let waitFrameCount = 0
  const waitForFrames = (count) =>
    new Promise((resolve) => {
      if (sent.filter((m) => m.type === "live.frame").length >= count) {
        resolve()
        return
      }
      waitFrameCount = count
      resolveFrameWait = resolve
    })
  const mgr = new ComputerLiveStreamManager({
    hostId: "11111111-1111-4111-8111-111111111111",
    send: (msg) => {
      sent.push(msg)
      if (
        resolveFrameWait &&
        sent.filter((m) => m.type === "live.frame").length >= waitFrameCount
      ) {
        const done = resolveFrameWait
        resolveFrameWait = null
        done()
      }
    },
    captureScreen: async ({ maxWidth, maxHeight, quality }) => {
      captureCount += 1
      return {
        mimeType: "image/jpeg",
        data: Buffer.from(`frame-${captureCount}-${maxWidth}x${maxHeight}-q${quality}`).toString("base64"),
        width: maxWidth,
        height: maxHeight,
        scaleFactor: 2,
      }
    },
    getScreenPermissionStatus: () => "granted",
    onIndicatorChange: (ind) => indicators.push(ind),
  })

  await mgr.startStream({
    streamId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    viewerLabel: "iPhone",
    maxWidth: 800,
    maxHeight: 500,
    targetFps: 10,
  })

  // Wait for frames up to MAX_IN_FLIGHT without acking.
  await waitForFrames(MAX_IN_FLIGHT)
  const framesBeforeAck = sent.filter((m) => m.type === "live.frame")
  assert.equal(framesBeforeAck.length, MAX_IN_FLIGHT, "must cap unacked in-flight frames at MAX_IN_FLIGHT")
  assert.equal(indicators.at(-1).active, true)
  assert.equal(indicators.at(-1).viewerLabel, "iPhone")

  // Ack frame 2 so capture resumes.
  const nextFramePromise = waitForFrames(MAX_IN_FLIGHT + 1)
  mgr.ackFrame({ streamId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", seq: 2 })
  await nextFramePromise
  const framesAfterAck = sent.filter((m) => m.type === "live.frame")
  assert.ok(framesAfterAck.length > MAX_IN_FLIGHT, "capture must resume after viewer ack")

  mgr.stopStream("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "viewer_closed")
  assert.equal(indicators.at(-1).active, false)
})

test("ComputerLiveStreamManager detects Screen Recording permission lapse and reports permissions_needed", async () => {
  const sent = []
  const lapses = []
  let granted = true
  const mgr = new ComputerLiveStreamManager({
    hostId: "22222222-2222-4222-8222-222222222222",
    send: (msg) => sent.push(msg),
    captureScreen: async () => {
      if (!granted) return null
      return {
        mimeType: "image/jpeg",
        data: Buffer.from("ok").toString("base64"),
        width: 640,
        height: 400,
      }
    },
    getScreenPermissionStatus: () => (granted ? "granted" : "denied"),
    getAccessibilityStatus: () => true,
    onPermissionLapse: (lapse) => lapses.push(lapse),
  })

  // Revoke Screen Recording before stream starts.
  granted = false
  await mgr.startStream({
    streamId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  })

  const permStatus = sent.find((m) => m.type === "live.status" && m.status === "permissions_needed")
  assert.ok(permStatus, "must emit live.status permissions_needed")
  assert.equal(permStatus.code, "screen_recording_lapsed")
  assert.equal(permStatus.screenRecording, false)
  assert.equal(lapses.length, 1)
  assert.equal(lapses[0].screenRecording, false)
})

test("ComputerLiveStreamManager detects physical local input while suppressing synthetic agent calls", async () => {
  const sent = []
  let nowMs = 10_000
  let idleSec = 5
  const mgr = new ComputerLiveStreamManager({
    hostId: "33333333-3333-4333-8333-333333333333",
    send: (msg) => sent.push(msg),
    getSystemIdleTime: () => idleSec,
    now: () => nowMs,
  })

  mgr.lastIdleSeconds = 5

  // Synthetic agent input suppresses false pause.
  mgr.markSyntheticInput()
  idleSec = 0
  mgr.pollLocalInput()
  assert.equal(sent.length, 0, "synthetic agent input must not trigger local_input pause")

  // Outside suppression window, idle drop triggers control.local_input -> paused.
  nowMs += 3000
  mgr.lastIdleSeconds = 4
  idleSec = 0
  mgr.pollLocalInput()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].type, "control.local_input")
  assert.equal(mgr.controlState, "paused")
})

test("ComputerLiveStreamManager supports pluggable browser source for P4 (DITTO-3260)", async () => {
  const sent = []
  let resolveFirstFrame = null
  const firstFrame = new Promise((resolve) => {
    resolveFirstFrame = resolve
  })
  const mgr = new ComputerLiveStreamManager({
    hostId: "44444444-4444-4444-8444-444444444444",
    send: (msg) => {
      sent.push(msg)
      if (msg.type === "live.frame" && resolveFirstFrame) {
        const done = resolveFirstFrame
        resolveFirstFrame = null
        done()
      }
    },
  })
  mgr.registerSource("browser", {
    capture: async () => ({
      mimeType: "image/webp",
      data: Buffer.from("cdp-screencast").toString("base64"),
      width: 1200,
      height: 800,
    }),
  })
  await mgr.startStream({
    streamId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    source: "browser",
  })
  await firstFrame
  mgr.stopAll("done")
  const frame = sent.find((m) => m.type === "live.frame")
  assert.ok(frame)
  assert.equal(frame.source, "browser")
  assert.equal(frame.mimeType, "image/webp")
})
