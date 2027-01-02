"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const {
  ComputerLiveStreamManager,
  MAX_IN_FLIGHT,
} = require("../src/computer-live-stream.cjs")

// The code under test uses unref'd timers. Without this, Node exits while a test
// waits on one and cancels the rest of the file.
const keepAlive = setInterval(() => {}, 1_000)
test.after(() => clearInterval(keepAlive))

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

test("ComputerLiveStreamManager detects local takeover during and after long or unapplied synthetic calls (DITTO-3577)", () => {
  // 1. Long pending synthetic call: after the bounded synthetic window expires,
  //    local physical input must NOT be absorbed into lastIdleSeconds and must pause immediately.
  const sentLong = []
  let nowMs = 10_000
  let idleSec = 8
  const mgrLong = new ComputerLiveStreamManager({
    hostId: "55555555-5555-4555-8555-555555555555",
    send: (msg) => sentLong.push(msg),
    getSystemIdleTime: () => idleSec,
    now: () => nowMs,
  })
  mgrLong.lastIdleSeconds = 8

  mgrLong.beginSyntheticInput()
  // Within the initial synthetic window, the synthetic click's own idle reset is suppressed.
  nowMs += 300
  idleSec = 0
  mgrLong.pollLocalInput()
  assert.equal(sentLong.length, 0)

  // Call stays pending for a long time (> 3s): idle climbs, then user physically moves mouse.
  nowMs += 2600
  idleSec = 3
  mgrLong.pollLocalInput()
  assert.equal(sentLong.length, 0)

  nowMs += 400
  idleSec = 0
  mgrLong.pollLocalInput()
  assert.equal(sentLong.length, 1, "local input during a long pending call must trigger takeover")
  assert.equal(sentLong[0].type, "control.local_input")
  assert.equal(mgrLong.controlState, "paused")
  mgrLong.endSyntheticInput()

  // 2. After a long synthetic call completes, endSyntheticInput must NOT open a fresh suppression
  //    window that swallows immediate post-call local input.
  const sentAfter = []
  nowMs = 20_000
  idleSec = 5
  const mgrAfter = new ComputerLiveStreamManager({
    hostId: "66666666-6666-4666-8666-666666666666",
    send: (msg) => sentAfter.push(msg),
    getSystemIdleTime: () => idleSec,
    now: () => nowMs,
  })
  mgrAfter.lastIdleSeconds = 5

  mgrAfter.beginSyntheticInput()
  nowMs += 3500
  idleSec = 8
  mgrAfter.pollLocalInput()
  mgrAfter.endSyntheticInput()

  nowMs += 200
  idleSec = 0
  mgrAfter.pollLocalInput()
  assert.equal(sentAfter.length, 1, "local input immediately after a long call must trigger takeover")
  assert.equal(mgrAfter.controlState, "paused")

  // 3. Unapplied/failed synthetic call (applied: false) must NOT open a post-call blind spot.
  const sentFailed = []
  nowMs = 30_000
  idleSec = 6
  const mgrFailed = new ComputerLiveStreamManager({
    hostId: "77777777-7777-4777-8777-777777777777",
    send: (msg) => sentFailed.push(msg),
    getSystemIdleTime: () => idleSec,
    now: () => nowMs,
  })
  mgrFailed.lastIdleSeconds = 6

  mgrFailed.beginSyntheticInput()
  nowMs += 100
  mgrFailed.endSyntheticInput({ applied: false })

  nowMs += 200
  idleSec = 0
  mgrFailed.pollLocalInput()
  assert.equal(sentFailed.length, 1, "local input after a refused/failed synthetic call must trigger takeover")
  assert.equal(mgrFailed.controlState, "paused")

  // 4. Overlapping calls: if call A succeeds and call B fails unapplied, call A's suppression window stays intact.
  const sentOverlap = []
  nowMs = 40_000
  idleSec = 6
  const mgrOverlap = new ComputerLiveStreamManager({
    hostId: "88888888-8888-4888-8888-888888888888",
    send: (msg) => sentOverlap.push(msg),
    getSystemIdleTime: () => idleSec,
    now: () => nowMs,
  })
  mgrOverlap.lastIdleSeconds = 6

  mgrOverlap.beginSyntheticInput()
  nowMs += 50
  mgrOverlap.beginSyntheticInput()
  nowMs += 50
  mgrOverlap.endSyntheticInput({ applied: true })
  nowMs += 50
  mgrOverlap.endSyntheticInput({ applied: false })
  nowMs += 50
  idleSec = 0
  mgrOverlap.pollLocalInput()
  assert.equal(sentOverlap.length, 0, "unapplied overlapping call must not erase sibling call suppression")
  assert.equal(mgrOverlap.controlState, "agent")

  // 5. Overlapping queued calls track per-call start timestamps independently so a stalled call A
  //    does not expire a newly started call B's suppression window.
  const sentQueued = []
  nowMs = 50_000
  idleSec = 6
  const mgrQueued = new ComputerLiveStreamManager({
    hostId: "99999999-9999-4999-8999-999999999999",
    send: (msg) => sentQueued.push(msg),
    getSystemIdleTime: () => idleSec,
    now: () => nowMs,
  })
  mgrQueued.lastIdleSeconds = 6

  const tokenA = mgrQueued.beginSyntheticInput()
  nowMs += 2500
  const tokenB = mgrQueued.beginSyntheticInput()
  nowMs += 200
  idleSec = 0
  mgrQueued.pollLocalInput()
  assert.equal(sentQueued.length, 0, "newly started call B must keep its own bounded suppression window")
  mgrQueued.endSyntheticInput({ applied: true, token: tokenB })
  nowMs += 200
  idleSec = 0
  mgrQueued.pollLocalInput()
  assert.equal(sentQueued.length, 0, "short call B completion must re-arm post-call suppression even if stalled call A is older")
  mgrQueued.endSyntheticInput({ applied: true, token: tokenA })

  // 6. Stale token after stopAll() must NOT end a newer call B or re-arm suppression.
  const sentStale = []
  nowMs = 60_000
  idleSec = 6
  const mgrStale = new ComputerLiveStreamManager({
    hostId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    send: (msg) => sentStale.push(msg),
    getSystemIdleTime: () => idleSec,
    now: () => nowMs,
  })
  mgrStale.lastIdleSeconds = 6

  const staleTok = mgrStale.beginSyntheticInput()
  mgrStale.stopAll("reset")
  const freshTok = mgrStale.beginSyntheticInput()
  // Ending the stale token must be a no-op and leave freshTok tracked.
  mgrStale.endSyntheticInput({ applied: false, token: staleTok })
  assert.equal(mgrStale.activeSyntheticCalls, 1, "stale token must not delete newer active call")
  nowMs += 100
  idleSec = 0
  mgrStale.pollLocalInput()
  assert.equal(sentStale.length, 0, "newer call suppression must remain active after stale token end")
  mgrStale.endSyntheticInput({ applied: true, token: freshTok })
  assert.equal(mgrStale.activeSyntheticCalls, 0)
})

test("physical pulses override synthetic suppression and pause once", () => {
  const frames = []
  const manager = new ComputerLiveStreamManager({ hostId: "host", send: (frame) => frames.push(frame) })
  manager.beginSyntheticInput()
  manager.physicalInput()
  manager.physicalInput()
  assert.equal(manager.controlState, "paused")
  assert.equal(frames.filter((f) => f.type === "control.local_input").length, 1)
})

test("ComputerLiveStreamManager says once that a protected page is open and resumes after it", async () => {
  const sent = []
  const blocked = { protected: true }
  const frame = { data: "aGk=", width: 10, height: 10 }
  const captures = [blocked, blocked, blocked, blocked, frame, blocked]
  const mgr = new ComputerLiveStreamManager({ hostId: "host", send: (msg) => sent.push(msg) })
  mgr.registerSource("browser", {
    checkPermission: async () => ({ granted: true }),
    capture: async () => captures.shift(),
  })
  await mgr.startStream({ streamId: "stream", source: "browser" })
  const state = mgr.streams.get("stream")
  for (let tick = 0; tick < 6; tick++) {
    clearTimeout(state.timer)
    await mgr.captureTick(state)
  }
  assert.equal(mgr.streams.has("stream"), true, "the stream must survive a protected page")
  mgr.stopStream("stream")
  assert.deepEqual(
    sent.map(({ type, status }) => [type, status]),
    // "permissions_needed" would end the viewer and report Screen Recording as lost.
    [
      ["live.status", "streaming"],
      ["live.status", "protected"],
      ["live.frame", undefined],
      ["live.status", "protected"],
    ],
  )
})

test("turning browser control off stops the browser stream without reporting lost permissions", async () => {
  const sent = []
  const mgr = new ComputerLiveStreamManager({ hostId: "host", send: (msg) => sent.push(msg) })
  mgr.registerSource("browser", {
    checkPermission: async () => ({ granted: false, code: "browser_control_disabled", message: "Off." }),
    capture: async () => null,
  })
  await mgr.startStream({ streamId: "stream", source: "browser" })
  assert.deepEqual(
    sent.map(({ status, code }) => [status, code]),
    [["stopped", "browser_control_disabled"]],
  )
  assert.equal(mgr.streams.has("stream"), false)
})
