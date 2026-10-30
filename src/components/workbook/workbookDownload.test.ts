import { expect, it, vi } from "vitest"
import { readWorkbookResponse } from "./workbookDownload"

it("caps a headerless workbook stream before consuming the remaining chunks", async () => {
  const cancel = vi.fn()
  let reads = 0
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        reads++
        if (reads > 3) controller.close()
        else controller.enqueue(new Uint8Array(8))
      },
      cancel,
    },
    { highWaterMark: 0 }
  )
  await expect(readWorkbookResponse(new Response(body), 12)).rejects.toThrow(
    "under 12 bytes"
  )
  expect(reads).toBe(2)
  expect(cancel).toHaveBeenCalledTimes(1)
})
it("retains a workbook exactly at the streamed byte limit", async () => {
  const bytes = new Uint8Array([1, 2, 3, 4])
  expect(
    new Uint8Array(await readWorkbookResponse(new Response(bytes), 4))
  ).toEqual(bytes)
})
it("cancels a declared oversized response before reading its body", async () => {
  const cancel = vi.fn()
  const body = new ReadableStream<Uint8Array>({ cancel }, { highWaterMark: 0 })
  await expect(
    readWorkbookResponse(
      new Response(body, { headers: { "Content-Length": "10" } }),
      4
    )
  ).rejects.toThrow("under 4 bytes")
  expect(cancel).toHaveBeenCalledTimes(1)
})
it("reports a custom megabyte limit in the error", async () => {
  const limit = 5 * 1024 * 1024
  await expect(
    readWorkbookResponse(
      new Response(null, {
        headers: { "Content-Length": String(limit + 1) },
      }),
      limit
    )
  ).rejects.toThrow("under 5 MB")
})
