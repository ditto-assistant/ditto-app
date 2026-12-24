"use strict"

const FRAME_HEADER_LEN = 5

const FRAME_OPEN = 0x01
const FRAME_OPEN_OK = 0x02
const FRAME_OPEN_ERR = 0x03
const FRAME_DATA = 0x04
const FRAME_WINDOW = 0x05
const FRAME_EOF = 0x06
const FRAME_CLOSE = 0x07

const MAX_CHUNK_BYTES = 64 * 1024
const INITIAL_STREAM_WINDOW = 256 * 1024
const WINDOW_REFILL_THRESHOLD = 64 * 1024
const MAX_CONCURRENT_STREAMS = 64

function encodeFrame(frameType, streamId, payload = Buffer.alloc(0)) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload)
  const buf = Buffer.allocUnsafe(FRAME_HEADER_LEN + body.length)
  buf[0] = frameType & 0xff
  buf.writeUInt32BE(streamId >>> 0, 1)
  if (body.length > 0) body.copy(buf, FRAME_HEADER_LEN)
  return buf
}

function decodeFrame(raw) {
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw)
  if (buf.length < FRAME_HEADER_LEN) return null
  return {
    type: buf[0],
    streamId: buf.readUInt32BE(1),
    payload: buf.subarray(FRAME_HEADER_LEN),
  }
}

function encodeOpenErr(streamId, code, message = "") {
  return encodeFrame(
    FRAME_OPEN_ERR,
    streamId,
    Buffer.from(JSON.stringify({ code, message }), "utf8")
  )
}

function encodeWindow(streamId, delta) {
  const payload = Buffer.allocUnsafe(4)
  payload.writeUInt32BE(delta >>> 0, 0)
  return encodeFrame(FRAME_WINDOW, streamId, payload)
}

module.exports = {
  FRAME_HEADER_LEN,
  FRAME_OPEN,
  FRAME_OPEN_OK,
  FRAME_OPEN_ERR,
  FRAME_DATA,
  FRAME_WINDOW,
  FRAME_EOF,
  FRAME_CLOSE,
  MAX_CHUNK_BYTES,
  INITIAL_STREAM_WINDOW,
  WINDOW_REFILL_THRESHOLD,
  MAX_CONCURRENT_STREAMS,
  encodeFrame,
  decodeFrame,
  encodeOpenErr,
  encodeWindow,
}
