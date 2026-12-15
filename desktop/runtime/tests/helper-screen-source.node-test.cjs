const { test } = require("node:test")
const assert = require("node:assert/strict")
const { createHelperScreenSource } = require("../src/helper-screen-source.cjs")
const { ComputerLiveStreamManager } = require("../src/computer-live-stream.cjs")

test("no on-demand enable, no capture when stopped, helper-specific permission recovery", async () => {
  const sent = []
  const service = {
    enabled: false,
    localPolicy: { status: () => ({localStopped: stopped}) },
    status: async () => ({enabled:true, permissionsChecked:true, screenRecording:false}),
  }
  let stopped = false
  const manager = new ComputerLiveStreamManager({send: msg => sent.push(msg)})
  manager.registerSource("screen", createHelperScreenSource(service, null))
  await manager.startStream({streamId:"1"})
  assert.equal(sent.pop().code, "computer_use_unavailable")
  service.enabled = true
  stopped = true
  await manager.startStream({streamId:"2"})
  assert.equal(sent.pop().status, "stopped")
  stopped = false
  await manager.startStream({streamId:"3"})
  const msg = sent.pop()
  assert.equal(msg.status, "permissions_needed")
  assert.match(msg.message, /Ditto Computer Use/)
  assert.equal(manager.streams.size, 0)
})

test("closing during session creation drops the capture and releases the late session", async () => {
  const {promise, resolve} = Promise.withResolvers()
  let calls = 0, closes = 0
  const source = createHelperScreenSource({enabled:true, createSession: () => promise}, null)
  const capture = source.capture({})
  source.stop()
  resolve({call: () => calls++, close: () => closes++})
  assert.equal(await capture, null)
  assert.equal(calls, 0)
  assert.equal(closes, 1)
})

test("repeated capture errors stop the viewer without blaming a granted permission", async () => {
  const source = createHelperScreenSource({
    enabled: true,
    status: async () => ({ enabled: true, permissionsChecked: true, screenRecording: true }),
    createSession: async () => ({call: async () => ({isError:true}), close() {}}),
  }, null)
  for (let i = 0; i < 3; i++) assert.equal(await source.capture({}), null)
  assert.equal((await source.checkPermission()).code, "computer_use_unavailable")
  source.stop()
  assert.equal((await source.checkPermission()).granted, true)
})

test("optional status fields never turn a failed helper probe into a revocation", async () => {
  let status = { enabled: true, screenRecording: true }
  const source = createHelperScreenSource({ enabled: true, status: async () => status }, null)
  assert.equal((await source.checkPermission()).granted, true)
  status = { enabled: true, screenRecording: false, probeError: true }
  assert.equal((await source.checkPermission()).code, "computer_use_unavailable")
  assert.match((await source.checkPermission()).message, /could not verify/)
  status = { enabled: true, screenRecording: false, permissionsChecked: false }
  assert.equal((await source.checkPermission()).code, "computer_use_unavailable")
})

test("a stale lapse cannot close the replacement session", async () => {
  const manager = new ComputerLiveStreamManager({captureScreen: async () => null})
  await manager.startStream({streamId:"same"})
  const old = manager.streams.get("same")
  await manager.startStream({streamId:"same"})
  const current = manager.streams.get("same")
  await manager.handlePermissionLapse(old, "computer_use_unavailable", "stale")
  assert.equal(manager.streams.get("same"), current)
  manager.stopAll()
})

test("a rejected permission recheck after capture failure does not publish a lapse", async () => {
  const lapses = []
  let checked = false
  const manager = new ComputerLiveStreamManager({onPermissionLapse: value => lapses.push(value)})
  manager.registerSource("screen", {
    checkPermission: async () => {
      if (checked) throw Error("probe failed")
      checked = true
      return {granted:true}
    },
    capture: async () => { throw Error("permission denied") },
  })
  await manager.startStream({streamId:"probe"})
  await manager.captureTick(manager.streams.get("probe"))
  assert.deepEqual(lapses, [])
  assert.equal(manager.streams.size, 0)
  manager.stopAll()
})

test("pending viewers and one shared session rejection do not exhaust capture retries", async () => {
  const {promise, reject} = Promise.withResolvers()
  const source = createHelperScreenSource({
    enabled: true,
    status: async () => ({ enabled: true, screenRecording: true }),
    createSession: () => promise,
  }, null)
  const viewers = Array.from({length:3}, () => source.capture({}))
  assert.equal((await source.checkPermission()).granted, true)
  reject(Error("transient failure"))
  await Promise.all(viewers)
  assert.equal((await source.checkPermission()).granted, true)
  source.stop()
})
