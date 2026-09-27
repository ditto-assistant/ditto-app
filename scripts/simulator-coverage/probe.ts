/**
 * Runtime half of the simulator coverage check: offer every extracted app
 * request to the simulator's own dispatchers and record which ones escape to
 * the network.
 *
 * Reading the hand-written mock routing statically cannot answer "is this
 * request handled?": handlers match with regexes, `startsWith`, sub-resource
 * switches and method checks nested several levels deep, and the fallthrough
 * order between mockFetchDittoAPI, the scenario engine and mockFetch matters.
 * Executing the real dispatchers with `fetch` replaced by a recorder does not
 * guess: a request is backed exactly when the simulator answers it without
 * touching the network.
 */
import type { AppEndpoint, FetchLayer } from "./extract"

export type LayerDispatch = (path: string, method: string) => Promise<unknown>

export interface ProbeResult {
  method: string
  path: string
  layer: FetchLayer
  backed: boolean
  /** Variants that reached `fetch`, or why the layer cannot be backed. */
  escaped: string[]
  /** Variants whose handler threw (still answered locally). */
  threw: string[]
}

const PROBE_TIMEOUT_MS = 4000

export async function probeEndpoints(
  endpoints: AppEndpoint[],
  layers: Partial<Record<FetchLayer, LayerDispatch>>
): Promise<ProbeResult[]> {
  const original = globalThis.fetch
  const escaped: string[] = []
  const recorder = (async (input: RequestInfo | URL) => {
    escaped.push(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    )
    return new Response(JSON.stringify({ error: "escaped to network" }), {
      status: 599,
      headers: { "Content-Type": "application/json" },
    })
  }) as typeof fetch
  globalThis.fetch = recorder
  if (typeof window !== "undefined") window.fetch = recorder
  const results: ProbeResult[] = []
  try {
    for (const endpoint of endpoints) {
      const dispatch = layers[endpoint.layer]
      if (!dispatch) {
        results.push({
          method: endpoint.method,
          path: endpoint.path,
          layer: endpoint.layer,
          backed: false,
          escaped: [`${endpoint.layer} bypasses every simulator dispatcher`],
          threw: [],
        })
        continue
      }
      const failed: string[] = []
      const threw: string[] = []
      for (const variant of endpoint.variants) {
        escaped.length = 0
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          await Promise.race([
            dispatch(variant, endpoint.method),
            new Promise((resolve) => {
              timer = setTimeout(resolve, PROBE_TIMEOUT_MS)
            }),
          ])
        } catch {
          threw.push(variant)
        } finally {
          if (timer) clearTimeout(timer)
        }
        if (escaped.length > 0) failed.push(variant)
      }
      results.push({
        method: endpoint.method,
        path: endpoint.path,
        layer: endpoint.layer,
        backed: failed.length === 0,
        escaped: failed,
        threw,
      })
    }
  } finally {
    globalThis.fetch = original
    if (typeof window !== "undefined") window.fetch = original
  }
  return results
}
