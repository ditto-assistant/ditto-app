import { describe, expect, it, vi } from "vitest"
import {
  AttachmentUploadAbortedError,
  type AttachmentUploadFn,
  AttachmentUploadOfflineError,
  AttachmentUploadQueue,
  type AttachmentUploadQueueOptions,
  type AttachmentUploadScope,
  backoffDelayMs,
  isTransientUploadError,
} from "./attachmentUploads"

const scope: AttachmentUploadScope = { uid: "u1", sessionId: "main" }

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

/** A network the test switches on and off, like CDP offline emulation. */
function fakeNetwork() {
  let online = true
  const waiters: Array<() => void> = []
  return {
    isOnline: () => online,
    goOffline: () => {
      online = false
    },
    goOnline: () => {
      online = true
      waiters.splice(0).forEach((resolve) => resolve())
    },
    waitForOnline: (signal: AbortSignal) =>
      new Promise<void>((resolve, reject) => {
        if (online) return resolve()
        waiters.push(resolve)
        signal.addEventListener("abort", () =>
          reject(new AttachmentUploadAbortedError())
        )
      }),
  }
}

function makeQueue(
  upload: AttachmentUploadFn<string>,
  extra: Partial<AttachmentUploadQueueOptions<string>> = {}
) {
  const delays: number[] = []
  const queue = new AttachmentUploadQueue<string>({
    upload,
    random: () => 0.5,
    sleep: async (ms) => {
      delays.push(ms)
    },
    ...extra,
  })
  return { queue, delays }
}

describe("isTransientUploadError", () => {
  it.each([
    [new TypeError("Failed to fetch"), true],
    [new Error("Failed to upload file: HTTP 503 - unavailable"), true],
    [new Error("Failed to upload file: HTTP 429 - slow down"), true],
    [Object.assign(new Error("gateway"), { status: 502 }), true],
    [new Error("NetworkError when attempting to fetch resource."), true],
    [new Error("Load failed"), true],
    [new Error("Failed to upload file: HTTP 413 - too large"), false],
    [Object.assign(new Error("bad"), { status: 400 }), false],
    [new Error("User not logged in"), false],
    [new AttachmentUploadAbortedError(), false],
  ])("%s → %s", (error, expected) => {
    expect(isTransientUploadError(error)).toBe(expected)
  })
})

describe("backoffDelayMs", () => {
  it("doubles per retry, caps, and jitters within the upper half", () => {
    const opts = { baseDelayMs: 1000, maxDelayMs: 8000 }
    expect(backoffDelayMs(1, { ...opts, random: () => 0 })).toBe(500)
    expect(backoffDelayMs(1, { ...opts, random: () => 1 })).toBe(1000)
    expect(backoffDelayMs(3, { ...opts, random: () => 1 })).toBe(4000)
    expect(backoffDelayMs(10, { ...opts, random: () => 1 })).toBe(8000)
  })
})

describe("AttachmentUploadQueue", () => {
  it("starts on attach and a send reuses the finished upload", async () => {
    const upload = vi.fn<AttachmentUploadFn<string>>(async () => "url-1")
    const { queue } = makeQueue(upload)
    const file = new File(["a"], "a.png", { type: "image/png" })

    queue.start(file, "image", scope)
    queue.start(file, "image", scope) // reactive re-run: no second attempt
    await flush()
    expect(queue.snapshot(file)?.status).toBe("ready")

    await expect(queue.resultFor(file, "image", scope)).resolves.toBe("url-1")
    expect(upload).toHaveBeenCalledTimes(1)
  })

  it("uploads again at Send when the finished result is too old to trust", async () => {
    let now = 0
    let n = 0
    const upload = vi.fn<AttachmentUploadFn<string>>(async () => `url-${++n}`)
    const { queue } = makeQueue(upload, {
      now: () => now,
      maxResultAgeMs: 1_000,
    })
    const file = new File(["a"], "a.png")
    queue.start(file, "image", scope)
    await flush()
    now = 500
    await expect(queue.resultFor(file, "image", scope)).resolves.toBe("url-1")
    now = 2_000
    await expect(queue.resultFor(file, "image", scope)).resolves.toBe("url-2")
    expect(upload).toHaveBeenCalledTimes(2)
  })

  it("a send joins the in-flight attempt instead of starting another", async () => {
    const gate = deferred<string>()
    const upload = vi.fn<AttachmentUploadFn<string>>(() => gate.promise)
    const { queue } = makeQueue(upload)
    const file = new File(["a"], "a.pdf")

    queue.start(file, "document", scope)
    const sent = queue.resultFor(file, "document", scope)
    expect(queue.hasPending([file])).toBe(true)
    gate.resolve("doc-url")
    await expect(sent).resolves.toBe("doc-url")
    expect(upload).toHaveBeenCalledTimes(1)
    expect(queue.hasPending([file])).toBe(false)
  })

  it("retries a network interruption with backoff and uploads once successfully", async () => {
    let calls = 0
    const upload = vi.fn<AttachmentUploadFn<string>>(async () => {
      calls += 1
      if (calls < 3) throw new TypeError("Failed to fetch")
      return "url"
    })
    const { queue, delays } = makeQueue(upload)
    const file = new File(["a"], "a.png")

    await expect(queue.resultFor(file, "image", scope)).resolves.toBe("url")
    expect(upload).toHaveBeenCalledTimes(3)
    expect(delays).toEqual([750, 1500])
    expect(queue.snapshot(file)).toMatchObject({ status: "ready", attempt: 3 })
  })

  it("waits out an offline period without spending attempts, then completes once", async () => {
    const net = fakeNetwork()
    let resolveAttempt: ((v: string) => void) | undefined
    const upload = vi.fn<AttachmentUploadFn<string>>(async () => {
      if (!net.isOnline()) throw new TypeError("Failed to fetch")
      return new Promise<string>((resolve) => {
        resolveAttempt = resolve
      })
    })
    const { queue, delays } = makeQueue(upload, {
      isOnline: net.isOnline,
      waitForOnline: net.waitForOnline,
      maxAttempts: 2,
    })
    const file = new File(["a"], "a.png")

    net.goOffline()
    queue.start(file, "image", scope)
    await flush()
    expect(queue.snapshot(file)?.status).toBe("waiting-online")
    expect(upload).not.toHaveBeenCalled()

    net.goOnline()
    await flush()
    expect(upload).toHaveBeenCalledTimes(1)
    resolveAttempt?.("url")
    await expect(queue.resultFor(file, "image", scope)).resolves.toBe("url")
    expect(upload).toHaveBeenCalledTimes(1)
    expect(delays).toEqual([])
  })

  it("a connection dropped mid-upload resumes when the network returns", async () => {
    const net = fakeNetwork()
    let calls = 0
    const upload = vi.fn<AttachmentUploadFn<string>>(async () => {
      calls += 1
      if (calls === 1) {
        net.goOffline()
        throw new TypeError("Failed to fetch")
      }
      return "url"
    })
    const { queue } = makeQueue(upload, {
      isOnline: net.isOnline,
      waitForOnline: net.waitForOnline,
      maxAttempts: 1,
    })
    const file = new File(["a"], "a.png")
    const sent = queue.resultFor(file, "image", scope)
    await flush()
    expect(queue.snapshot(file)?.status).toBe("waiting-online")
    net.goOnline()
    await expect(sent).resolves.toBe("url")
    expect(upload).toHaveBeenCalledTimes(2)
  })

  it("a send fails fast when offline while the upload completes on reconnect", async () => {
    const net = fakeNetwork()
    const upload = vi.fn<AttachmentUploadFn<string>>(async () => "url")
    const { queue } = makeQueue(upload, {
      isOnline: net.isOnline,
      waitForOnline: net.waitForOnline,
    })
    const file = new File(["a"], "a.png")
    net.goOffline()
    queue.start(file, "image", scope)
    await expect(
      queue.resultFor(file, "image", scope, { failWhenOffline: true })
    ).rejects.toBeInstanceOf(AttachmentUploadOfflineError)
    expect(queue.snapshot(file)?.status).toBe("waiting-online")

    // Dropping mid-send also releases the send.
    const file2 = new File(["b"], "b.png")
    net.goOnline()
    await flush() // the first file uploads now, before the one-shot below
    expect(queue.snapshot(file)?.status).toBe("ready")
    upload.mockImplementationOnce(async () => {
      net.goOffline()
      throw new TypeError("Failed to fetch")
    })
    const sent = queue.resultFor(file2, "image", scope, {
      failWhenOffline: true,
    })
    await expect(sent).rejects.toBeInstanceOf(AttachmentUploadOfflineError)
    expect(queue.snapshot(file2)?.status).toBe("waiting-online")

    net.goOnline()
    await flush()
    await expect(queue.resultFor(file, "image", scope)).resolves.toBe("url")
    await expect(queue.resultFor(file2, "image", scope)).resolves.toBe("url")
    // One successful upload each; the send never started another.
    expect(upload).toHaveBeenCalledTimes(3)
  })

  it("keeps a file FAILED and visible after retries run out; retry recovers it", async () => {
    let fail = true
    const upload = vi.fn<AttachmentUploadFn<string>>(async () => {
      if (fail) return new Error("Failed to upload file: HTTP 503 - down")
      return "url"
    })
    const onChange = vi.fn()
    const { queue } = makeQueue(upload, { maxAttempts: 3, onChange })
    const file = new File(["a"], "a.pdf")

    await expect(queue.resultFor(file, "document", scope)).rejects.toThrow(
      /HTTP 503/
    )
    expect(upload).toHaveBeenCalledTimes(3)
    expect(queue.snapshot(file)?.status).toBe("failed")
    // Still tracked — the composer keeps showing it.
    queue.retain([file])
    expect(queue.snapshot(file)?.status).toBe("failed")

    // A reactive pass must not re-hammer a failed file.
    queue.start(file, "document", scope)
    await flush()
    expect(upload).toHaveBeenCalledTimes(3)

    fail = false
    queue.retry(file)
    await flush()
    expect(queue.snapshot(file)?.status).toBe("ready")
    expect(upload).toHaveBeenCalledTimes(4)
    expect(onChange).toHaveBeenCalled()
  })

  it("does not retry a permanent rejection", async () => {
    const upload = vi.fn<AttachmentUploadFn<string>>(async () =>
      Object.assign(new Error("too large"), { status: 413 })
    )
    const { queue } = makeQueue(upload)
    const file = new File(["a"], "a.pdf")
    await expect(queue.resultFor(file, "document", scope)).rejects.toThrow()
    expect(upload).toHaveBeenCalledTimes(1)
    expect(queue.snapshot(file)?.status).toBe("failed")
  })

  it("Send gives a failed file one more round", async () => {
    let calls = 0
    const upload = vi.fn<AttachmentUploadFn<string>>(async () => {
      calls += 1
      return calls === 1
        ? Object.assign(new Error("x"), { status: 400 })
        : "url"
    })
    const { queue } = makeQueue(upload)
    const file = new File(["a"], "a.pdf")
    queue.start(file, "document", scope)
    await flush()
    expect(queue.snapshot(file)?.status).toBe("failed")
    await expect(queue.resultFor(file, "document", scope)).resolves.toBe("url")
  })

  it("removing a file aborts its upload and a late success never lands", async () => {
    const gate = deferred<string>()
    let seenSignal: AbortSignal | undefined
    const upload = vi.fn<AttachmentUploadFn<string>>((_i, _k, _s, signal) => {
      seenSignal = signal
      return gate.promise
    })
    const { queue } = makeQueue(upload)
    const file = new File(["a"], "a.png")
    queue.start(file, "image", scope)
    queue.retain([])
    expect(seenSignal?.aborted).toBe(true)
    gate.resolve("late")
    await flush()
    expect(queue.snapshot(file)).toBeUndefined()
  })

  it("a superseded attempt cannot overwrite the newer result", async () => {
    const first = deferred<string>()
    const second = deferred<string>()
    const gates = [first, second]
    const upload = vi.fn<AttachmentUploadFn<string>>(
      () => gates.shift()!.promise
    )
    const { queue } = makeQueue(upload)
    const file = new File(["a"], "a.png")
    queue.start(file, "image", scope)
    // An account switch alone never moves the upload…
    queue.start(file, "image", { uid: "u2", sessionId: "main" })
    expect(upload).toHaveBeenCalledTimes(1)
    // …a send under the new account does, superseding the old attempt.
    const sent = queue.resultFor(file, "image", {
      uid: "u2",
      sessionId: "main",
    })
    first.resolve("stale-u1")
    second.resolve("fresh-u2")
    await expect(sent).resolves.toBe("fresh-u2")
    expect(upload).toHaveBeenCalledTimes(2)
  })

  it("reuses an upload across threads but never across accounts", async () => {
    const upload = vi.fn<AttachmentUploadFn<string>>(
      async (_i, kind, s) => `${kind}:${s.uid}:${s.sessionId}`
    )
    const { queue } = makeQueue(upload)
    const img = new File(["i"], "i.png")
    queue.start(img, "image", scope)
    await flush()
    // A new chat gets its thread id only at Send.
    await expect(
      queue.resultFor(img, "image", { uid: "u1", sessionId: "thread-2" })
    ).resolves.toBe("image:u1:main")
    await expect(
      queue.resultFor(img, "image", { uid: "u2", sessionId: "main" })
    ).resolves.toBe("image:u2:main")
    expect(upload).toHaveBeenCalledTimes(2)
  })

  it("an awaiting send is not aborted by a composer clear or an account switch", async () => {
    const gate = deferred<string>()
    const upload = vi.fn<AttachmentUploadFn<string>>(() => gate.promise)
    const { queue } = makeQueue(upload)
    const file = new File(["a"], "a.png")
    const sent = queue.resultFor(file, "image", scope)
    queue.retain([])
    queue.remove(file)
    queue.start(file, "image", { uid: "u2", sessionId: "main" })
    gate.resolve("url")
    await expect(sent).resolves.toBe("url")
    expect(upload).toHaveBeenCalledTimes(1)
  })

  it("a file removed while a send awaits it is dropped once the send is done", async () => {
    const gate = deferred<string>()
    const upload = vi.fn<AttachmentUploadFn<string>>(() => gate.promise)
    const { queue } = makeQueue(upload)
    const removed = new File(["a"], "a.png")
    const cleared = new File(["b"], "b.png")
    const sentRemoved = queue.resultFor(removed, "image", scope)
    const sentCleared = queue.resultFor(cleared, "image", scope)
    queue.remove(removed)
    queue.retain([])
    gate.resolve("url")
    await expect(sentRemoved).resolves.toBe("url")
    await expect(sentCleared).resolves.toBe("url")
    expect(queue.snapshot(removed)).toBeUndefined()
    expect(queue.snapshot(cleared)).toBeUndefined()
  })

  it("a file restored to the composer during a send is kept afterwards", async () => {
    const gate = deferred<string>()
    const upload = vi.fn<AttachmentUploadFn<string>>(() => gate.promise)
    const { queue } = makeQueue(upload)
    const file = new File(["a"], "a.png")
    const sent = queue.resultFor(file, "image", scope)
    queue.retain([])
    queue.retain([file])
    gate.resolve("url")
    await sent
    expect(queue.snapshot(file)?.status).toBe("ready")
  })

  it("a send follows a manual retry that superseded its attempt", async () => {
    const gates = [deferred<string>(), deferred<string>(), deferred<string>()]
    let call = 0
    const upload = vi.fn<AttachmentUploadFn<string>>(
      () => gates[call++]!.promise
    )
    const { queue } = makeQueue(upload, { maxAttempts: 1 })
    const file = new File(["a"], "a.pdf")
    queue.start(file, "document", scope)
    gates[0]!.reject(Object.assign(new Error("x"), { status: 400 }))
    await flush()
    const sent = queue.resultFor(file, "document", scope) // relaunch #2
    // Retry is a no-op while uploading; only failed entries relaunch.
    queue.retry(file)
    gates[1]!.resolve("url")
    await expect(sent).resolves.toBe("url")
    expect(upload).toHaveBeenCalledTimes(2)
  })

  it("reports isReady only for fresh ready uploads matching the scope", async () => {
    let now = 0
    const gate = deferred<string>()
    const upload = vi.fn<AttachmentUploadFn<string>>(() => gate.promise)
    const { queue } = makeQueue(upload, {
      now: () => now,
      maxResultAgeMs: 1_000,
    })
    const file = new File(["a"], "a.pdf")

    expect(queue.isReady(file, scope)).toBe(false)
    queue.start(file, "document", scope)
    expect(queue.isReady(file, scope)).toBe(false)

    gate.resolve("url")
    await flush()
    expect(queue.isReady(file, scope)).toBe(true)
    expect(queue.isReady(file, { uid: "u2", sessionId: "main" })).toBe(false)

    now = 1_001
    expect(queue.isReady(file, scope)).toBe(false)
  })
})
