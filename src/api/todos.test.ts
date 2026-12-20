import { expect, it, vi } from "vitest"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { exportTodoAudit } from "./todos"
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: vi.fn() }))
it("exports every audit page for one authenticated Space", async () => {
  const fetcher = vi.mocked(fetchDittoAPIOrThrow)
  fetcher
    .mockResolvedValueOnce({ events: [{ id: "11" }], nextBefore: "11" })
    .mockResolvedValueOnce({ events: [{ id: "10" }] })
  const signal = new AbortController().signal
  const file = await exportTodoAudit("app_eng_org", "user", signal)
  expect(fetcher).toHaveBeenLastCalledWith(
    "/api/v5/todos/audit?graph=app_eng_org&before=11",
    expect.anything(),
    { expectedUserID: "user", cache: "no-store", signal }
  )
  expect(JSON.parse(await file.text())).toEqual({
    graph: "app_eng_org",
    events: [{ id: "11" }, { id: "10" }],
  })
})
it("fails instead of endlessly requesting the same page", async () => {
  vi.mocked(fetchDittoAPIOrThrow).mockResolvedValue({
    events: [],
    nextBefore: "1",
  })
  await expect(
    exportTodoAudit("main", "user", new AbortController().signal)
  ).rejects.toThrow("Repeated audit cursor")
})
