import {
  fireEvent,
  render,
  screen,
  waitForElementToBeRemoved,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { StoredRecording } from "@/lib/dictation/recordingStore"
import DictationRecoveryNotice from "./DictationRecoveryNotice"

// Every store call is answered by the test, so each step awaits the call it
// expects instead of polling a spy.
let listCalls: {
  uid: string
  answer: (list: StoredRecording[], recheckAt?: number | null) => void
}[] = []
let changeListener: (() => void) | undefined
let listWaiters: (() => void)[] = []
const deleted: string[] = []
let deleteSignal = Promise.withResolvers<string>()
let confirmSignal = Promise.withResolvers<(ok: boolean) => void>()

const nextListCall = async (index: number) => {
  while (listCalls.length <= index) {
    await new Promise<void>((resolve) => listWaiters.push(resolve))
  }
  return listCalls[index]!
}

vi.mock("@/lib/dictation/recordingStore", () => ({
  listRecordings: (uid: string) =>
    new Promise<{ recordings: StoredRecording[]; recheckAt: number | null }>(
      (resolve) => {
        listCalls.push({
          uid,
          answer: (recordings, recheckAt = null) =>
            resolve({ recordings, recheckAt }),
        })
        const waiters = listWaiters
        listWaiters = []
        for (const wake of waiters) wake()
      }
    ),
  onRecordingsChanged: (listener: () => void) => {
    changeListener = listener
    return () => {
      if (changeListener === listener) changeListener = undefined
    }
  },
  deleteRecording: async (id: string) => {
    deleted.push(id)
    deleteSignal.resolve(id)
  },
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    requestConfirmation: () =>
      new Promise<boolean>((resolve) => confirmSignal.resolve(resolve)),
  }),
}))

const saved = (id: string, seconds: number): StoredRecording => ({
  id,
  uid: "uid-a",
  startedAt: 1,
  updatedAt: 1,
  sampleRate: 16000,
  samples: seconds * 16000,
  chunks: Math.ceil(seconds / 3),
  state: "stopped",
})

describe("DictationRecoveryNotice", () => {
  beforeEach(() => {
    listCalls = []
    listWaiters = []
    changeListener = undefined
    deleted.length = 0
    deleteSignal = Promise.withResolvers<string>()
    confirmSignal = Promise.withResolvers<(ok: boolean) => void>()
  })

  it("offers the newest saved recording with its length and recovers it", async () => {
    const onRecover = vi.fn()
    render(() => (
      <DictationRecoveryNotice
        uid="uid-a"
        refreshKey={false}
        onRecover={onRecover}
      />
    ))
    const call = await nextListCall(0)
    expect(call.uid).toBe("uid-a")
    call.answer([saved("rec-new", 133), saved("rec-old", 20)])
    const notice = await screen.findByTestId("dictation-recovery-notice")
    expect(notice).toHaveTextContent("2:13")
    fireEvent.click(screen.getByTestId("dictation-recovery-recover"))
    expect(onRecover).toHaveBeenCalledWith("rec-new")
  })

  it("shows nothing without saved recordings, and never reads without an account", async () => {
    render(() => (
      <DictationRecoveryNotice uid="uid-a" refreshKey={0} onRecover={vi.fn()} />
    ))
    ;(await nextListCall(0)).answer([])
    await Promise.resolve()
    expect(screen.queryByTestId("dictation-recovery-notice")).toBeNull()

    render(() => (
      <DictationRecoveryNotice
        uid={undefined}
        refreshKey={0}
        onRecover={vi.fn()}
      />
    ))
    expect(listCalls).toHaveLength(1)
  })

  it("asks before discarding and keeps the recording when declined", async () => {
    render(() => (
      <DictationRecoveryNotice uid="uid-a" refreshKey={0} onRecover={vi.fn()} />
    ))
    ;(await nextListCall(0)).answer([saved("rec-1", 30)])
    fireEvent.click(await screen.findByTestId("dictation-recovery-discard"))
    const decline = await confirmSignal.promise
    decline(false)
    await Promise.resolve()
    expect(deleted).toEqual([])
    expect(screen.getByTestId("dictation-recovery-notice")).toBeInTheDocument()

    confirmSignal = Promise.withResolvers<(ok: boolean) => void>()
    fireEvent.click(screen.getByTestId("dictation-recovery-discard"))
    const accept = await confirmSignal.promise
    accept(true)
    expect(await deleteSignal.promise).toBe("rec-1")
    const notice = screen.getByTestId("dictation-recovery-notice")
    ;(await nextListCall(1)).answer([])
    await waitForElementToBeRemoved(notice)
  })

  it("re-reads the device when the recorder closes", async () => {
    const [key, setKey] = createSignal(true)
    render(() => (
      <DictationRecoveryNotice
        uid="uid-a"
        refreshKey={key()}
        onRecover={vi.fn()}
      />
    ))
    ;(await nextListCall(0)).answer([])
    setKey(false)
    ;(await nextListCall(1)).answer([saved("rec-left", 45)])
    expect(
      await screen.findByTestId("dictation-recovery-notice")
    ).toHaveTextContent("0:45")
  })

  it("refreshes when another tab stops or deletes a recording", async () => {
    render(() => (
      <DictationRecoveryNotice uid="uid-a" refreshKey={0} onRecover={vi.fn()} />
    ))
    ;(await nextListCall(0)).answer([saved("rec-1", 30)])
    const notice = await screen.findByTestId("dictation-recovery-notice")
    changeListener?.()
    ;(await nextListCall(1)).answer([])
    await waitForElementToBeRemoved(notice)
  })

  it("looks again when a just-left recording stops looking live", async () => {
    vi.useFakeTimers()
    try {
      render(() => (
        <DictationRecoveryNotice
          uid="uid-a"
          refreshKey={0}
          onRecover={vi.fn()}
        />
      ))
      ;(await nextListCall(0)).answer([], Date.now() + 5_000)
      await vi.advanceTimersByTimeAsync(6_000)
      ;(await nextListCall(1)).answer([saved("rec-left", 12)])
      await vi.advanceTimersByTimeAsync(0)
      expect(screen.getByTestId("dictation-recovery-notice")).toHaveTextContent(
        "0:12"
      )
    } finally {
      vi.useRealTimers()
    }
  })
})
