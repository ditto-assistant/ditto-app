import { afterEach, describe, expect, it, vi } from "vitest"
import {
  type SimSocket,
  type StreamContext,
  VirtualClock,
} from "@omniaura/scenario-sim"
import { LIVE_MODE_DEMO, liveModeStreams } from "./liveMode"

afterEach(() => vi.unstubAllGlobals())

describe("Live Mode talking scenario", () => {
  async function connect() {
    const play = vi.fn(async () => {})
    const pause = vi.fn()
    vi.stubGlobal(
      "Audio",
      class {
        play = play
        pause = pause
      }
    )
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(new Uint8Array([0, 0, 255, 127])))
    )
    const clock = new VirtualClock("manual")
    const send = vi.fn()
    let onClose = () => {}
    const socket = {
      readyState: "open",
      send,
      close: vi.fn(),
      onClose: (cb: () => void) => {
        onClose = cb
      },
    } as unknown as SimSocket
    const route = liveModeStreams()[0]
    await route.onOpen!({ clock } as StreamContext, socket)
    return { clock, send, onClose, play, pause, socket, route }
  }
  it("delivers a prompt then PCM to the real playback handler", async () => {
    const { clock, send, play } = await connect()
    expect(send).toHaveBeenCalledWith({ type: "session_started" })
    await clock.step(LIVE_MODE_DEMO.promptDelayMs)
    expect(play).toHaveBeenCalledOnce()
    expect(send).toHaveBeenCalledWith({
      type: "transcript",
      role: "user",
      text: LIVE_MODE_DEMO.prompt,
    })
    await clock.step(LIVE_MODE_DEMO.replyDelayMs - LIVE_MODE_DEMO.promptDelayMs)
    expect(send).toHaveBeenCalledWith({ type: "audio", data: "AAD/fw==" })
  })
  it("cancels pending speech when the call closes", async () => {
    const { clock, send, onClose, pause } = await connect()
    onClose()
    await clock.step(10000)
    expect(send).toHaveBeenCalledTimes(1)
    expect(pause).toHaveBeenCalledOnce()
  })
})
