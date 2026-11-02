import type { User } from "firebase/auth"
import { createRoot, createSignal, flush } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { EagerUpload } from "@/api/eagerUploads"
import type { RemoteSessionScope } from "@/hooks/useRemoteSession"
import { useRemoteAttachments } from "./useRemoteAttachments"

const mocks = vi.hoisted(() => ({ upload: vi.fn(), api: vi.fn() }))
vi.mock("@/api/eagerUploads", () => ({
  uploadEagerFile: (...args: unknown[]) => mocks.upload(...args),
}))
vi.mock("@/firebaseConfig", () => ({ getAPIBaseURL: mocks.api }))
function receipt(n = 1): EagerUpload {
  return {
    contentId: `62a0b3c9-50a6-44bd-a755-${String(n).padStart(12, "0")}`,
    hash: String(n).repeat(64),
    storageKey: `private-${n}`,
    url: `https://storage.test/private-${n}`,
    mime: "image/png",
    size: 3,
    deduped: false,
  }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
const initialScope: RemoteSessionScope = {
  user: { uid: "owner" } as User,
  accountVersion: 1,
  generation: 1,
  graphKgId: "app_team",
  threadId: "visible",
  controlId: "raw-alias",
}
const disposeAll: (() => void)[] = []
function mount() {
  return createRoot((dispose) => {
    disposeAll.push(dispose)
    const [scope, setScope] = createSignal<RemoteSessionScope | null>(
      initialScope
    )
    const [allowed, setAllowed] = createSignal(true)
    const changed = vi.fn()
    const files = useRemoteAttachments({
      scope,
      canUpload: allowed,
      onChange: changed,
    })
    return { files, scope, setScope, setAllowed, changed, dispose }
  })
}
const image = (name = "screen.png") =>
  new File(["png"], name, { type: "image/png" })
beforeEach(() => {
  mocks.api.mockReset().mockReturnValue("https://pr-123-api.heyditto.ai")
  mocks.upload.mockReset().mockResolvedValue(receipt())
})
afterEach(() => {
  while (disposeAll.length) disposeAll.pop()!()
})

it("stages content IDs with original names under the captured principal and keeps signed URLs out of drafts", async () => {
  const h = mount(),
    file = image()
  h.files.add([file])
  const ready = await h.files.stage(initialScope)
  expect(ready).toMatchObject({
    kind: "ready",
    ids: [receipt().contentId],
    names: [{ id: receipt().contentId, name: "screen.png" }],
  })
  expect(mocks.upload).toHaveBeenCalledWith(file, {
    user: initialScope.user,
    signal: expect.any(AbortSignal),
  })
  expect(h.files.draftRefs()).toEqual([
    { name: "screen.png", size: 3, type: "image/png", sha256: receipt().hash },
  ])
  expect(JSON.stringify(h.files.draftRefs())).not.toContain("storage.test")
})

it("retains successful stages after a partial failure and retries only the failed file", async () => {
  const h = mount()
  mocks.upload
    .mockResolvedValueOnce(receipt(1))
    .mockRejectedValueOnce(new Error("second failed"))
    .mockResolvedValueOnce(receipt(2))
  h.files.add([image("one.png"), image("two.png")])
  expect(await h.files.stage(initialScope)).toMatchObject({ kind: "failed" })
  expect(h.files.selected()[0].uploaded?.receipt.contentId).toBe(
    receipt(1).contentId
  )
  expect(h.files.selected()[1].failed).toBe(true)
  const next = await h.files.stage(initialScope)
  expect(next).toMatchObject({
    kind: "ready",
    ids: [receipt(1).contentId, receipt(2).contentId],
  })
  expect(mocks.upload).toHaveBeenCalledTimes(3)
  expect(h.files.count()).toBe(2)
})

it("reuses known stages after rejected admission without uploading again", async () => {
  const h = mount()
  h.files.add([image()])
  await h.files.stage(initialScope)
  await h.files.stage(initialScope)
  expect(mocks.upload).toHaveBeenCalledTimes(1)
})

it("invalidates the file intent when the selection changes during upload", async () => {
  const h = mount(),
    pending = deferred<EagerUpload>()
  mocks.upload.mockReturnValueOnce(pending.promise)
  h.files.add([image("first.png")])
  const staging = h.files.stage(initialScope)
  const signal = mocks.upload.mock.calls[0][1].signal as AbortSignal
  h.files.add([image("next.png")])
  expect(signal.aborted).toBe(true)
  pending.resolve(receipt())
  expect(await staging).toEqual({ kind: "changed" })
  expect(h.files.selected().map((x) => x.file.name)).toEqual([
    "first.png",
    "next.png",
  ])
  expect(h.files.selected().every((x) => !x.uploaded)).toBe(true)
})

it("keeps a new account's in-flight upload independent of the old completion", async () => {
  const h = mount(),
    old = deferred<EagerUpload>(),
    next = deferred<EagerUpload>()
  mocks.upload
    .mockReturnValueOnce(old.promise)
    .mockReturnValueOnce(next.promise)
  h.files.add([image()])
  const first = h.files.stage(initialScope)
  const nextScope = {
    ...initialScope,
    user: { uid: "another" } as User,
    accountVersion: 2,
    generation: 2,
  }
  h.setScope(nextScope)
  flush()
  h.files.hydrate([])
  h.files.add([image()])
  const second = h.files.stage(nextScope)
  old.resolve(receipt(1))
  expect(await first).toEqual({ kind: "stale" })
  expect(h.files.uploading()).toBe(true)
  expect(h.files.selected()[0].uploaded).toBeUndefined()
  expect(mocks.upload.mock.calls[1][1].user).toBe(nextScope.user)
  next.resolve(receipt(2))
  expect(await second).toMatchObject({
    kind: "ready",
    ids: [receipt(2).contentId],
  })
})

it("aborts on permission loss without discarding selected files", async () => {
  const h = mount(),
    pending = deferred<EagerUpload>()
  mocks.upload.mockReturnValueOnce(pending.promise)
  h.files.add([image()])
  const staged = h.files.stage(initialScope)
  h.setAllowed(false)
  flush()
  expect((mocks.upload.mock.calls[0][1].signal as AbortSignal).aborted).toBe(
    true
  )
  pending.resolve(receipt())
  expect(await staged).toEqual({ kind: "stale" })
  expect(h.files.count()).toBe(1)
})

it("restores names as explicit reattachment requirements instead of uploading empty placeholders", async () => {
  const h = mount()
  h.files.hydrate([{ name: "screen.png", size: 3, type: "image/png" }])
  expect(h.files.selected()).toHaveLength(0)
  expect(await h.files.stage(initialScope)).toEqual({ kind: "missing" })
  expect(mocks.upload).not.toHaveBeenCalled()
  h.files.add([image()])
  expect(h.files.missing()).toHaveLength(0)
  expect(await h.files.stage(initialScope)).toMatchObject({ kind: "ready" })
})

it("consumes only confirmed file keys, preserving a reselected identical file", async () => {
  const h = mount(),
    file = image()
  h.files.add([file])
  const oldKey = h.files.selected()[0].key
  await h.files.stage(initialScope)
  h.files.remove(oldKey)
  h.files.add([file])
  const revision = h.files.revision()
  h.files.consume([oldKey])
  expect(h.files.selected()).toHaveLength(1)
  expect(h.files.selected()[0].key).not.toBe(oldKey)
  expect(h.files.revision()).toBe(revision)
})

it("bounds simultaneous multipart uploads to two", async () => {
  const h = mount(),
    pending: ReturnType<typeof deferred<EagerUpload>>[] = []
  let active = 0,
    highest = 0
  mocks.upload.mockImplementation(() => {
    const item = deferred<EagerUpload>()
    pending.push(item)
    active++
    highest = Math.max(highest, active)
    return item.promise.finally(() => {
      active--
    })
  })
  h.files.add(Array.from({ length: 5 }, (_, i) => image(`${i}.png`)))
  const staged = h.files.stage(initialScope)
  expect(pending).toHaveLength(2)
  for (let i = 0; i < 5; i++) {
    pending[i].resolve(receipt(i + 1))
    for (let turn = 0; turn < 5; turn++) await Promise.resolve()
  }
  expect(await staged).toMatchObject({ kind: "ready" })
  expect(highest).toBe(2)
})

it("rejects an old API's reference after a backend-origin change", async () => {
  const h = mount(),
    pending = deferred<EagerUpload>()
  mocks.upload.mockReturnValueOnce(pending.promise)
  h.files.add([image()])
  const staged = h.files.stage(initialScope)
  mocks.api.mockReturnValue("https://another-api.heyditto.ai")
  pending.resolve(receipt())
  expect(await staged).toEqual({ kind: "stale" })
  expect(h.files.selected()[0].uploaded).toBeUndefined()
})

it("does not block a delegated plain-text send when no files are selected", async () => {
  const h = mount()
  h.setAllowed(false)
  flush()
  expect(await h.files.stage(initialScope)).toMatchObject({
    kind: "ready",
    ids: [],
  })
  expect(mocks.upload).not.toHaveBeenCalled()
})

it("does not publish a reference after disposal", async () => {
  const h = mount(),
    pending = deferred<EagerUpload>()
  mocks.upload.mockReturnValueOnce(pending.promise)
  h.files.add([image()])
  const staged = h.files.stage(initialScope)
  h.changed.mockClear()
  h.dispose()
  pending.resolve(receipt())
  expect(await staged).toEqual({ kind: "stale" })
  expect(h.changed).not.toHaveBeenCalled()
})

it("rejects a retained restore callback after disposal without writing draft state", () => {
  const h = mount()
  const restore = h.files.restore
  h.dispose()
  h.changed.mockClear()
  expect(restore([], [{ name: "old.png", size: 3, type: "image/png" }])).toBe(
    false
  )
  expect(h.files.selected()).toEqual([])
  expect(h.files.missing()).toEqual([])
  expect(h.changed).not.toHaveBeenCalled()
})
