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
