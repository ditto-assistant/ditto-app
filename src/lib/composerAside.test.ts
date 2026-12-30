import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  ASIDE_BUSY_POLL_MS,
  ASIDE_BUSY_WAIT_MS,
  createAsideQueue,
  restoreAsideList,
  restoreAsideText,
  runAside,
} from "@/lib/composerAside"
import type { ComposeSubmitReceipt } from "@/contexts/ComposeContext"

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((yes) => {
    resolve = yes
  })
  return { promise, resolve }
}

describe("createAsideQueue", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("runs overlapping asides one after another, never at once", async () => {
    let busy = false
    const enqueue = createAsideQueue({ isBusy: () => busy })
    const events: string[] = []
    const firstDone = deferred<string>()
    const first = enqueue(async () => {
      events.push("first:start")
      busy = true
      const value = await firstDone.promise
      busy = false
      events.push("first:end")
      return value
    })
    const second = enqueue(async () => {
      events.push("second:start")
      return "second"
    })
    await vi.advanceTimersByTimeAsync(ASIDE_BUSY_POLL_MS * 3)
    expect(events).toEqual(["first:start"])
    firstDone.resolve("first")
    await vi.advanceTimersByTimeAsync(ASIDE_BUSY_POLL_MS)
    await expect(first).resolves.toBe("first")
    await expect(second).resolves.toBe("second")
    expect(events).toEqual(["first:start", "first:end", "second:start"])
  })

  it("waits for a busy composer instead of submitting into its guard", async () => {
    let busy = true
    const enqueue = createAsideQueue({ isBusy: () => busy })
    const task = vi.fn(async () => "sent")
    const run = enqueue(task)
    await vi.advanceTimersByTimeAsync(ASIDE_BUSY_POLL_MS * 10)
    expect(task).not.toHaveBeenCalled()
    busy = false
    await vi.advanceTimersByTimeAsync(ASIDE_BUSY_POLL_MS)
    await expect(run).resolves.toBe("sent")
    expect(task).toHaveBeenCalledOnce()
  })

  it("runs anyway after the wait so the composer can say why", async () => {
    const enqueue = createAsideQueue({ isBusy: () => true })
    const task = vi.fn(async () => "blocked")
    const run = enqueue(task)
    await vi.advanceTimersByTimeAsync(ASIDE_BUSY_WAIT_MS + ASIDE_BUSY_POLL_MS)
    await expect(run).resolves.toBe("blocked")
  })

  it("keeps going after an aside fails", async () => {
    const enqueue = createAsideQueue({ isBusy: () => false })
    const failed = enqueue(async () => {
      throw new Error("nope")
    })
    const next = enqueue(async () => "ok")
    await expect(failed).rejects.toThrow("nope")
    await expect(next).resolves.toBe("ok")
  })
})

describe("restoring the composer after an aside", () => {
  it("puts the draft back when nothing changed during the submit", () => {
    // Sent: the composer cleared. Refused: the aside text is still there.
    expect(restoreAsideText("my draft", "voice prompt", "")).toBe("my draft")
    expect(restoreAsideText("my draft", "voice prompt", "voice prompt")).toBe(
      "my draft"
    )
  })

  it("keeps text typed while the aside was submitting", () => {
    expect(restoreAsideText("my draft", "voice prompt", "and more")).toBe(
      "my draft and more"
    )
    expect(
      restoreAsideText("my draft", "voice prompt", "voice prompt and more")
    ).toBe("my draft and more")
    expect(restoreAsideText("", "voice prompt", "new words")).toBe("new words")
  })

  it("keeps attachments added while the aside was submitting", () => {
    expect(restoreAsideList(["a.png"], [])).toEqual(["a.png"])
    expect(restoreAsideList(["a.png"], ["b.png"])).toEqual(["a.png", "b.png"])
    // Re-adding the same data URL while the aside submitted is a second
    // attachment, not a duplicate to drop.
    expect(restoreAsideList(["a.png"], ["a.png", "b.png"])).toEqual([
      "a.png",
      "a.png",
      "b.png",
    ])
  })
})

function fakeComposer(
  initial: { message?: string; editing?: boolean; mentions?: string[] } = {}
) {
  const state = {
    message: initial.message ?? "",
    images: [] as string[],
    documents: [] as string[],
    audios: [] as string[],
    editing: initial.editing ?? false,
    mentions: (initial.mentions ?? []) as string[],
  }
  const seenAtSubmit: Array<{
    message: string
    editing: boolean
    mentions: string[]
  }> = []
  const composer = {
    message: () => state.message,
    setMessage: (value: string) => {
      state.message = value
    },
    images: () => state.images,
    setImages: (value: string[]) => {
      state.images = value
    },
    documents: () => state.documents,
    setDocuments: (value: string[]) => {
      state.documents = value
    },
    audios: () => state.audios,
    setAudios: (value: string[]) => {
      state.audios = value
    },
    mentions: () => state.mentions,
    setMentions: (value: string[]) => {
      state.mentions = value
    },
    isEditing: () => state.editing,
    submit: vi.fn(async (): Promise<ComposeSubmitReceipt> => {
      seenAtSubmit.push({
        message: state.message,
        editing: state.editing,
        mentions: state.mentions,
      })
      state.message = ""
      return { status: "queued" }
    }),
  }
  return { composer, state, seenAtSubmit }
}

describe("runAside", () => {
  it("sends its own files, and never leaves them in the person's draft", async () => {
    const { composer, state } = fakeComposer({ message: "draft" })
    state.images = ["draft image"]
    const submitted: string[][] = []
    composer.submit.mockImplementationOnce(async () => {
      submitted.push(state.images, state.documents)
      state.images = [...state.images, "added while sending"]
      return { status: "blocked" }
    })
    await runAside(composer, "look", undefined, undefined, {
      images: ["screenshot"],
      documents: ["notes"],
    })
    expect(submitted).toEqual([["screenshot"], ["notes"]])
    expect(state).toMatchObject({
      message: "draft",
      images: ["draft image", "added while sending"],
      documents: [],
    })
  })

  it("defers restoration when the real principal changes before the displayed account", async () => {
    const { composer, state } = fakeComposer({ message: "A draft" })
    let principalCurrent = true
    let deferredRestore: (() => void) | undefined
    const scopedComposer = {
      ...composer,
      accountScope: () => "A",
      canRestoreAccountScope: () => principalCurrent,
      registerAccountRestore: () => () => {},
      deferAccountRestore: (restore: () => void) => {
        deferredRestore = restore
      },
    }
    const action = runAside(scopedComposer, "voice prompt")
    principalCurrent = false
    await expect(action).resolves.toMatchObject({ status: "blocked" })
    expect(composer.submit).not.toHaveBeenCalled()
    expect(deferredRestore).toBeTypeOf("function")
    principalCurrent = true
    deferredRestore?.()
    expect(state.message).toBe("A draft")
  })

  it("restores the original draft before an account switch and never restores it into the next account", async () => {
    const { composer, state } = fakeComposer({
      message: "A private draft",
      mentions: ["A mention"],
    })
    state.images = ["A image"]
    state.documents = ["A document"]
    const send = deferred<ComposeSubmitReceipt>()
    composer.submit.mockReturnValueOnce(send.promise)
    let scope = "A"
    let prepareSwitch: (() => void) | undefined
    const scopedComposer = {
      ...composer,
      accountScope: () => scope,
      canRestoreAccountScope: (owner: string) => owner === scope,
      registerAccountRestore: (restore: () => void) => {
        prepareSwitch = restore
        return () => {
          prepareSwitch = undefined
        }
      },
    }
    const action = runAside(scopedComposer, "voice prompt")
    await Promise.resolve()
    expect(composer.submit).toHaveBeenCalledOnce()
    expect(prepareSwitch).toBeTypeOf("function")
    prepareSwitch?.()
    expect(state.message).toBe("A private draft")
    expect(state.images).toEqual(["A image"])
    expect(state.documents).toEqual(["A document"])
    expect(state.mentions).toEqual(["A mention"])
    scope = "B"
    state.message = "B draft"
    state.images = ["B image"]
    state.documents = ["B document"]
    state.mentions = ["B mention"]
    send.resolve({ status: "queued" })
    await action
    expect(state.message).toBe("B draft")
    expect(state.images).toEqual(["B image"])
    expect(state.documents).toEqual(["B document"])
    expect(state.mentions).toEqual(["B mention"])
  })

  it("does not submit an aside if its account changes before dispatch", async () => {
    const { composer, state } = fakeComposer({ message: "A draft" })
    let scope = "A"
    let prepareSwitch: (() => void) | undefined
    const scopedComposer = {
      ...composer,
      accountScope: () => scope,
      canRestoreAccountScope: (owner: string) => owner === scope,
      registerAccountRestore: (restore: () => void) => {
        prepareSwitch = restore
        return () => {
          prepareSwitch = undefined
        }
      },
    }
    const action = runAside(scopedComposer, "voice prompt")
    prepareSwitch?.()
    scope = "B"
    state.message = "B draft"
    await expect(action).resolves.toMatchObject({ status: "blocked" })
    expect(composer.submit).not.toHaveBeenCalled()
    expect(state.message).toBe("B draft")
  })

  it("refuses while a message edit is open, leaving the edit untouched", async () => {
    const { composer, state } = fakeComposer({
      message: "edited text",
      editing: true,
    })
    const accept = vi.fn()
    await expect(
      runAside(composer, "voice prompt", undefined, {
        signal: new AbortController().signal,
        accept,
      })
    ).resolves.toMatchObject({ status: "blocked" })
    expect(composer.submit).not.toHaveBeenCalled()
    expect(accept).not.toHaveBeenCalled()
    expect(state.message).toBe("edited text")
  })

  it("sends the aside text as a new message and restores the draft", async () => {
    const { composer, state, seenAtSubmit } = fakeComposer({
      message: "my draft",
    })
    await expect(runAside(composer, "voice prompt")).resolves.toEqual({
      status: "queued",
    })
    expect(seenAtSubmit).toEqual([
      { message: "voice prompt", editing: false, mentions: [] },
    ])
    expect(state.message).toBe("my draft")
  })

  it("sends without the draft's mentions and gives them back afterwards", async () => {
    const { composer, state, seenAtSubmit } = fakeComposer({
      message: "ask @Research about it",
      mentions: ["mention:research"],
    })
    await runAside(composer, "voice prompt")
    expect(seenAtSubmit[0]?.mentions).toEqual([])
    expect(state.message).toBe("ask @Research about it")
    expect(state.mentions).toEqual(["mention:research"])
  })
})
