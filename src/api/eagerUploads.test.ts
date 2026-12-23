import type { User } from "firebase/auth"
import { beforeEach, expect, it, vi } from "vitest"
import { uploadEagerFile } from "./eagerUploads"

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  api: vi.fn(),
  parseError: vi.fn(),
}))
vi.mock("@/firebaseConfig", () => ({ getAPIBaseURL: mocks.api }))
vi.mock("@/lib/fetch", () => ({ fetchWithDittoHeadersForUser: mocks.fetch }))
vi.mock("@/lib/fetchDittoAPI", () => ({
  parseDittoErrorResponse: mocks.parseError,
}))

const receipt = {
  contentId: "62a0b3c9-50a6-44bd-a755-ff1a772106e1",
  hash: "a".repeat(64),
  storageKey: "owner/content-addressed-file",
  url: "https://storage.example.test/signed-file",
  mime: "image/png",
  size: 3,
  deduped: false,
}
const actor = { uid: "captured-owner" } as User
beforeEach(() => {
  mocks.api.mockReset().mockReturnValue("https://pr-123-api.heyditto.ai")
  mocks.fetch
    .mockReset()
    .mockResolvedValue(new Response(JSON.stringify(receipt)))
  mocks.parseError.mockReset().mockReturnValue(new Error("safe parsed error"))
})

it("uploads multipart bytes to the captured v5 API with the exact owner and signal", async () => {
  const file = new File(["png"], "screen.png", { type: "image/png" })
  const signal = new AbortController().signal
  expect(await uploadEagerFile(file, { user: actor, signal })).toEqual(receipt)
  const [user, url, options] = mocks.fetch.mock.calls[0]
  expect(user).toBe(actor)
  expect(url).toBe("https://pr-123-api.heyditto.ai/api/v5/uploads")
  expect(options.method).toBe("POST")
  expect(options.signal).toBe(signal)
  expect(options.headers).toBeUndefined() // The browser supplies the multipart boundary.
  const uploaded = (options.body as FormData).get("file") as File
  expect(uploaded.name).toBe("screen.png")
  expect(uploaded.size).toBe(3)
})

it("keeps the original API/principal when active settings change during an upload", async () => {
  let complete!: (response: Response) => void
  mocks.fetch.mockReturnValueOnce(
    new Promise<Response>((resolve) => {
      complete = resolve
    })
  )
  const upload = uploadEagerFile(new File(["png"], "screen.png"), {
    user: actor,
  })
  mocks.api.mockReturnValue("https://api.heyditto.ai")
  complete(new Response(JSON.stringify(receipt)))
  await upload
  expect(mocks.fetch.mock.calls[0][0]).toBe(actor)
  expect(mocks.fetch.mock.calls[0][1]).toBe(
    "https://pr-123-api.heyditto.ai/api/v5/uploads"
  )
})

it("does not start an already-aborted upload", async () => {
  const controller = new AbortController()
  controller.abort()
  await expect(
    uploadEagerFile(new File(["png"], "screen.png"), {
      user: actor,
      signal: controller.signal,
    })
  ).rejects.toMatchObject({ name: "AbortError" })
  expect(mocks.fetch).not.toHaveBeenCalled()
})

it("does not return a staged reference after cancellation during upload", async () => {
  const controller = new AbortController()
  let complete!: (response: Response) => void
  mocks.fetch.mockReturnValueOnce(
    new Promise<Response>((resolve) => {
      complete = resolve
    })
  )
  const upload = uploadEagerFile(new File(["png"], "screen.png"), {
    user: actor,
    signal: controller.signal,
  })
  controller.abort()
  complete(new Response(JSON.stringify(receipt)))
  await expect(upload).rejects.toMatchObject({ name: "AbortError" })
})

it("preserves structured backend error handling instead of returning an upload ID", async () => {
  const response = new Response('{"status":403,"ref":"qa-reference"}', {
    status: 403,
  })
  mocks.fetch.mockResolvedValue(response)
  await expect(
    uploadEagerFile(new File(["png"], "screen.png"), { user: actor })
  ).rejects.toThrow("safe parsed error")
  expect(mocks.parseError).toHaveBeenCalledWith(
    response,
    '{"status":403,"ref":"qa-reference"}'
  )
})

it.each([
  { fileID: "legacy-v2-id" },
  { ...receipt, contentId: "not-a-blob-uuid" },
  { ...receipt, hash: "wrong-hash" },
  { ...receipt, storageKey: "" },
  { ...receipt, mime: "" },
  { ...receipt, size: -1 },
])("rejects an unverified reference %j", async (payload) => {
  mocks.fetch.mockResolvedValue(new Response(JSON.stringify(payload)))
  await expect(
    uploadEagerFile(new File(["png"], "screen.png"), { user: actor })
  ).rejects.toThrow("could not be verified")
})
