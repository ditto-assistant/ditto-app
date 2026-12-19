import { beforeEach, expect, it, vi } from "vitest"
import { ask, readerSpace, sourcesFor } from "./reader"
import { getKGGraph } from "@/api/kg"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

vi.mock("@/api/kg", () => ({ getKGGraph: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: vi.fn() }))
const scope = {
  kg: "app_research_owner",
  uid: "viewer",
  signal: new AbortController().signal,
}
const graph = {
  alias: "@heydittoai/novelty-search",
  kgID: scope.kg,
  ready: true,
  status: "resolved",
  label: "Novelty Search",
  role: "viewer",
  canWrite: false,
} as const
const nodes = ["Diversity", "Novelty archive"].map((title, i) => ({
  title,
  id: String(i),
  description: title,
  pairCount: 1,
  isKey: false,
}))
beforeEach(() => {
  vi.resetAllMocks()
})
it("only replaces a resolved viewer home", () => {
  expect(readerSpace(graph)).toBe(scope.kg)
  for (const role of ["editor", "owner", "student", "admin"] as const)
    expect(readerSpace({ ...graph, role })).toBeNull()
  expect(readerSpace({ ...graph, canChat: true })).toBeNull()
  expect(readerSpace({ ...graph, status: "missing" })).toBeNull()
  expect(readerSpace({ ...graph, kgID: "" })).toBeNull()
})
it("prioritizes the inspected node and includes only live sources", () => {
  expect(sourcesFor(nodes, "archive")[0].id).toBe("1")
  expect(sourcesFor(nodes, "archive", undefined, "0")[0].id).toBe("0")
})
it("rechecks the viewer on follow-up and stops on revocation", async () => {
  vi.mocked(getKGGraph)
    .mockResolvedValueOnce({ ok: { nodes, edges: [] } })
    .mockRejectedValueOnce(new Error("revoked"))
  vi.mocked(fetchDittoAPIOrThrow).mockResolvedValue({
    choices: [{ message: { content: "Archive [1]" } }],
  })
  const first = await ask(scope, "Archive?", "simple", [])
  expect(first.sources[0]?.title).toBe("Novelty archive")
  expect(getKGGraph).toHaveBeenCalledWith(
    expect.objectContaining({
      kg: scope.kg,
      reader: { uid: scope.uid, signal: scope.signal },
    })
  )
  expect(fetchDittoAPIOrThrow).toHaveBeenCalledWith(
    expect.any(Function),
    expect.anything(),
    expect.objectContaining({
      expectedUserID: scope.uid,
      cache: "no-store",
      body: expect.objectContaining({ focus: "simple" }),
    })
  )
  await expect(ask(scope, "Why?", "simple", [first])).rejects.toThrow("revoked")
  expect(fetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
})
