import { ws } from "@omniaura/scenario-sim"

export const LIVE_MODE_WS_PATH = "/api/v2/realtime/ws"
export const LIVE_MODE_DEMO = {
  prompt: "Hey Ditto, introduce yourself to everyone at Exploit.",
  reply:
    "Hey everyone, I’m Ditto. Talk to me naturally, ask a question, or think out loud. I’m here to help you turn your ideas into action. What shall we explore together?",
  promptDelayMs: 1200,
  replyDelayMs: 5500,
  sampleRate: 24000,
} as const

/** Production PCM playback (including its amplitude meter) drives the face. */
export function pcmBase64(bytes: Uint8Array): string {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

export function liveModeStreams() {
  return [
    ws(LIVE_MODE_WS_PATH, {
      async onOpen(ctx, socket) {
        const abort = new AbortController()
        const prompt = new Audio("/assets/simulator/live-mode/prompt.wav")
        const timers: Array<{ cancel(): void }> = []
        socket.onClose(() => {
          abort.abort()
          prompt.pause()
          for (const timer of timers) timer.cancel()
        })
        try {
          const response = await fetch(
            "/assets/simulator/live-mode/reply.pcm",
            { signal: abort.signal }
          )
          if (!response.ok) throw new Error("Missing live-mode speech fixture")
          const bytes = new Uint8Array(await response.arrayBuffer())
          if (socket.readyState !== "open") return
          socket.send({ type: "session_started" })
          timers.push(
            ctx.clock.after(
              LIVE_MODE_DEMO.promptDelayMs,
              () => {
                socket.send({
                  type: "transcript",
                  role: "user",
                  text: LIVE_MODE_DEMO.prompt,
                })
                void prompt.play().catch(() => {
                  /* The transcript remains usable with autoplay blocked. */
                })
              },
              "live-mode.prompt"
            )
          )
          timers.push(
            ctx.clock.after(
              LIVE_MODE_DEMO.replyDelayMs,
              () => {
                socket.send({
                  type: "transcript",
                  role: "assistant",
                  text: LIVE_MODE_DEMO.reply,
                })
                socket.send({ type: "audio", data: pcmBase64(bytes) })
              },
              "live-mode.reply"
            )
          )
        } catch (error) {
          if (!abort.signal.aborted)
            socket.send({ type: "error", message: String(error) })
        }
      },
      onMessage(_ctx, socket, raw) {
        let frame: { type?: string }
        try {
          frame = JSON.parse(String(raw))
        } catch {
          return
        }
        if (frame.type === "stop_session") {
          socket.send({ type: "session_ended" })
          socket.close(1000, "Demo ended")
        }
      },
    }),
  ]
}
