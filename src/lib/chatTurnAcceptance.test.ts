import { describe, expect, it, vi } from "vitest"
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
      terminalOutcome: "completed",
    })
    await expect(guardedWatch.wait(10)).resolves.toEqual({
      turnID: "turn-snap-1",
      terminal: true,
      terminalOutcome: "completed",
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
      terminalOutcome: "completed",
    })
    snapWatch.dispose()
  })

  it("recognizes legacy stream.chat.done, stream.error, and canceled rows with distinct terminal outcomes", () => {
    const { client, emit } = createFakeSocket()
    const legacyDone = watchTurnAcceptance(client, "cmid-legacy", {
      observeSnapshots: true,
    })
    const failedTurn = watchTurnAcceptance(client, "cmid-fail", {
      observeSnapshots: true,
    })
    const canceledTurn = watchTurnAcceptance(client, "cmid-cancel", {
      observeSnapshots: true,
    })

    emit({
      type: "stream.chat.done",
      clientMessageID: "cmid-legacy",
      turnID: "turn-legacy-1",
    })
    emit({
      type: "stream.error",
      clientMessageID: "cmid-fail",
      turnID: "turn-fail-1",
    })
    canceledTurn.observeQueueItems([
      {
        type: "message",
        clientMessageID: "cmid-cancel",
        id: "turn-cancel-1",
        status: "canceled",
      } as ChatSocketEvent,
    ])

    expect(legacyDone.accepted()).toEqual({
      turnID: "turn-legacy-1",
      terminal: true,
      terminalOutcome: "completed",
    })
    expect(failedTurn.accepted()).toEqual({
      turnID: "turn-fail-1",
      terminal: true,
      terminalOutcome: "failed",
    })
    expect(canceledTurn.accepted()).toEqual({
      turnID: "turn-cancel-1",
      terminal: true,
      terminalOutcome: "canceled",
    })

    legacyDone.dispose()
    failedTurn.dispose()
    canceledTurn.dispose()
  })

  it("prefers failed when a stale completed snapshot precedes a matching stream.error", () => {
    const { client, emit } = createFakeSocket()
    const watch = watchTurnAcceptance(client, "cmid-conflict", {
      observeSnapshots: true,
    })

    emit({
      type: "queue.messages.snapshot",
      data: {
        items: [
          {
            type: "message",
            clientMessageID: "cmid-conflict",
            id: "turn-conflict-1",
            status: "completed",
          },
        ],
      },
    })
    expect(watch.accepted()).toEqual({
      turnID: "turn-conflict-1",
      terminal: true,
      terminalOutcome: "completed",
    })

    emit({
      type: "stream.error",
      clientMessageID: "cmid-conflict",
      turnID: "turn-conflict-1",
    })
    expect(watch.accepted()).toEqual({
      turnID: "turn-conflict-1",
      terminal: true,
      terminalOutcome: "failed",
    })
    watch.dispose()
  })

  it("inspects snapshot rows even when the outer snapshot frame carries clientMessageID and lets canceled supersede completed", () => {
    const { client, emit } = createFakeSocket()
    const watch = watchTurnAcceptance(client, "cmid-outer", {
      observeSnapshots: true,
    })

    emit({
      type: "queue.messages.snapshot",
      clientMessageID: "cmid-outer",
      data: {
        items: [
          {
            type: "message",
            clientMessageID: "cmid-outer",
            id: "turn-outer-1",
            status: "completed",
          },
        ],
      },
    })
    expect(watch.accepted()).toEqual({
      turnID: "turn-outer-1",
      terminal: true,
      terminalOutcome: "completed",
    })

    emit({
      type: "message",
      clientMessageID: "cmid-outer",
      id: "turn-outer-1",
      status: "canceled",
    })
    expect(watch.accepted()).toEqual({
      turnID: "turn-outer-1",
      terminal: true,
      terminalOutcome: "canceled",
    })

    // A later stale completed snapshot must not overwrite canceled.
    emit({
      type: "queue.messages.snapshot",
      data: {
        items: [
          {
            type: "message",
            clientMessageID: "cmid-outer",
            id: "turn-outer-1",
            status: "completed",
          },
        ],
      },
    })
    expect(watch.accepted()).toEqual({
      turnID: "turn-outer-1",
      terminal: true,
      terminalOutcome: "canceled",
    })
    watch.dispose()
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

    expect(matched).toEqual({
      turnID: "turn-rest-9",
      terminal: true,
      terminalOutcome: "completed",
    })
    await expect(pending).resolves.toEqual({
      turnID: "turn-rest-9",
      terminal: true,
      terminalOutcome: "completed",
    })
    watch.dispose()
  })

  it("treats stream.done {requeued: true} as accepted non-terminal and stream.done {canceled: true} as canceled", () => {
    const { client, emit } = createFakeSocket()
    const requeueWatch = watchTurnAcceptance(client, "cmid-requeued", {
      observeSnapshots: true,
    })
    const cancelWatch = watchTurnAcceptance(client, "cmid-canceled-done", {
      observeSnapshots: true,
    })

    emit({
      type: "stream.done",
      clientMessageID: "cmid-requeued",
      turnID: "turn-requeued-1",
      data: { requeued: true },
    })
    expect(requeueWatch.accepted()).toEqual({ turnID: "turn-requeued-1" })

    emit({
      type: "stream.done",
      clientMessageID: "cmid-canceled-done",
      turnID: "turn-canceled-done-1",
      data: { canceled: true },
    })
    expect(cancelWatch.accepted()).toEqual({
      turnID: "turn-canceled-done-1",
      terminal: true,
      terminalOutcome: "canceled",
    })

    requeueWatch.dispose()
    cancelWatch.dispose()
  })

  it("clears pending wait and named timers immediately when disposed", async () => {
    vi.useFakeTimers()
    try {
      const { client } = createFakeSocket()
      const watch = watchTurnAcceptance(client, "cmid-dispose-1")
      const pendingWait = watch.wait(60_000)
      const pendingNamed = watch.named(60_000)
      expect(vi.getTimerCount()).toBe(2)

      watch.dispose()
      expect(vi.getTimerCount()).toBe(0)
      await expect(pendingWait).resolves.toBeNull()
      await expect(pendingNamed).resolves.toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})
