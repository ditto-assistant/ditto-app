import { describe, expect, it } from "vitest"
import type { ChatSocketClient, ChatSocketEvent } from "@/api/chatSocket"
import { watchTurnAcceptance } from "./chatTurnAcceptance"

function createFakeSocket() {
  const listeners = new Set<(event: ChatSocketEvent) => void>()
  const client = {
    onEvent(listener: (event: ChatSocketEvent) => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  } as unknown as ChatSocketClient
  const emit = (event: Partial<ChatSocketEvent>) => {
    for (const listener of listeners) {
      listener(event as ChatSocketEvent)
    }
  }
  return { client, emit }
}

describe("watchTurnAcceptance", () => {
  it("matches direct frames by clientMessageID and ignores rejections", async () => {
    const { client, emit } = createFakeSocket()
    const watch = watchTurnAcceptance(client, "cmid-1")

    emit({ type: "command.nack", clientMessageID: "cmid-1", id: "turn-nack" })
    emit({ type: "error", clientMessageID: "cmid-1", id: "turn-err" })
    expect(watch.accepted()).toBeNull()

    emit({
      type: "message",
      clientMessageID: "cmid-1",
      id: "turn-42",
      status: "queued",
    })
    expect(watch.accepted()).toEqual({ turnID: "turn-42" })
    await expect(watch.wait(10)).resolves.toEqual({ turnID: "turn-42" })
    await expect(watch.named(10)).resolves.toBe("turn-42")
    watch.dispose()
  })

  it("ignores queue.messages.snapshot frames unless observeSnapshots is enabled", async () => {
    const { client, emit } = createFakeSocket()
    const defaultWatch = watchTurnAcceptance(client, "cmid-snap")
    const guardedWatch = watchTurnAcceptance(client, "cmid-snap", {
      observeSnapshots: true,
    })

    emit({
      type: "queue.messages.snapshot",
      data: {
        items: [
          {
            type: "message",
            clientMessageID: "cmid-snap",
            id: "turn-snap-1",
            status: "completed",
          },
        ],
      },
    })

    expect(defaultWatch.accepted()).toBeNull()
    expect(guardedWatch.accepted()).toEqual({
      turnID: "turn-snap-1",
      terminal: true,
    })
    await expect(guardedWatch.wait(10)).resolves.toEqual({
      turnID: "turn-snap-1",
      terminal: true,
    })
    defaultWatch.dispose()
    guardedWatch.dispose()
  })

  it("supports array-shaped queue.messages.snapshot payloads and terminal direct frames", () => {
    const { client, emit } = createFakeSocket()
    const snapWatch = watchTurnAcceptance(client, "cmid-arr", {
      observeSnapshots: true,
    })
    emit({
      type: "queue.messages.snapshot",
      data: [
        {
          type: "message",
          clientMessageID: "cmid-arr",
          turnID: "turn-arr-1",
          status: "running",
        },
      ],
    })
    expect(snapWatch.accepted()).toEqual({ turnID: "turn-arr-1" })

    emit({
      type: "stream.done",
      clientMessageID: "cmid-arr",
      turnID: "turn-arr-1",
    })
    expect(snapWatch.accepted()).toEqual({
      turnID: "turn-arr-1",
      terminal: true,
    })
    snapWatch.dispose()
  })

  it("resolves pending waiters when observeQueueItems matches a REST-refetched completed row", async () => {
    const { client } = createFakeSocket()
    const watch = watchTurnAcceptance(client, "cmid-rest", {
      observeSnapshots: true,
    })
    const pending = watch.wait(500)

    const matched = watch.observeQueueItems([
      {
        type: "message",
        clientMessageID: "cmid-rest",
        id: "turn-rest-9",
        status: "completed",
      } as ChatSocketEvent,
    ])

    expect(matched).toEqual({ turnID: "turn-rest-9", terminal: true })
    await expect(pending).resolves.toEqual({
      turnID: "turn-rest-9",
      terminal: true,
    })
    watch.dispose()
  })
})
