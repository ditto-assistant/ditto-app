/**
 * Build an SSE response that streams canned text as chat.content events
 * with artificial typing delays.
 */
export interface StreamEvent {
  event: string
  data: unknown
}

export function streamCannedResponse(
  text: string,
  options: {
    pairId?: string
    sessionId?: string
    chunkSize?: number
    delayMs?: number
    preludeEvents?: StreamEvent[]
  } = {}
): Response {
  const {
    pairId = `sim-pair-${Date.now()}`,
    sessionId = "sim-session-001",
    chunkSize = 4,
    delayMs = 25,
    preludeEvents = [],
  } = options

  const encoder = new TextEncoder()

  const stream = new ReadableStream({
    async start(controller) {
      const sendEvent = (event: string, data: any) => {
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        )
      }

      for (const streamEvent of preludeEvents) {
        sendEvent(streamEvent.event, streamEvent.data)
        await new Promise((r) => setTimeout(r, delayMs))
      }

      // Stream text in chunks
      for (let i = 0; i < text.length; i += chunkSize) {
        const chunk = text.slice(i, i + chunkSize)
        sendEvent("chat.content", { data: chunk, content: chunk })
        await new Promise((r) => setTimeout(r, delayMs))
      }

      // Emit pair.created after content so the app finalizes the pending
      // assistant message with the streamed output intact.
      sendEvent("pair.created", {
        id: pairId,
        pairId,
        sessionId,
        timestamp: new Date().toISOString(),
      })

      // Emit done
      sendEvent("chat.done", {
        pairId,
        model: "simulator",
        tokensUsed: Math.ceil(text.length / 4),
      })

      controller.close()
    },
  })

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "Access-Control-Allow-Origin": "*",
    },
  })
}
