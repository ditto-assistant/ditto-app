/** Stands in for the API client: canned answers after one round trip. */
export type Row = {
  id: string
  title: string
  description: string
  prompt: string
  response: string
}
export const server = {
  latency: 0,
  answerMs: 0,
  calls: 0,
  enabled: false,
  rows: [] as Row[],
}
const PAGE = 256
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** One simulated request: counted, and as slow as the chosen network. */
export async function roundTrip<T>(answer: () => Promise<T> | T, extra = 0) {
  server.calls++
  await wait(server.latency + extra)
  return answer()
}

export function fetchDittoAPIOrThrow(
  url: string,
  schema: { parse: (value: unknown) => unknown },
  options: { method?: string; body?: unknown } = {}
) {
  const { pathname, searchParams } = new URL(url, "https://api.test")
  const route = pathname.split("/").at(-1)
  return roundTrip(
    () => {
      if (route === "private-mode") {
        if (options.method === "POST") server.enabled = true
        return schema.parse({ enabled: server.enabled })
      }
      if (route === "private-memory-page") {
        const asOf = "2026-01-01T00:00:00Z"
        if (searchParams.get("since"))
          return schema.parse({ records: [], next: "", asOf })
        const from = Number(searchParams.get("after") || 0)
        const records = server.rows.slice(from, from + PAGE)
        const next = records.length < PAGE ? "" : String(from + PAGE)
        return schema.parse({ records, next, asOf })
      }
      if (route === "private-answer")
        return schema.parse({ answer: "A synthetic answer. ".repeat(20) })
      if (route === "policy")
        return schema.parse({
          model: "synthetic",
          dataCollection: "deny",
          zdr: true,
          allowFallbacks: false,
          nativeVendorRoute: false,
          persistTrace: false,
        })
      throw new Error("Unexpected request: " + pathname)
    },
    route === "private-answer" ? server.answerMs : 0
  )
}
export const fetchDittoAPI = fetchDittoAPIOrThrow
