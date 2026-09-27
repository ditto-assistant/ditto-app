/**
 * Vitest entry for the probe. Runs under vite.config.ts with
 * VITE_SIMULATOR=true (see vitest.probe.config.mjs), so every `@/lib/fetch*`
 * import resolves to the simulator mocks exactly as in the simulator build.
 * Driven by scripts/check-simulator-coverage.ts; not part of `bun run test`.
 */
import { readFileSync, writeFileSync } from "node:fs"
import { expect, test } from "vitest"
import { z } from "zod"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { AppEndpoint } from "./extract"
import { probeEndpoints } from "./probe"

const body = (method: string) =>
  method === "GET" || method === "DELETE" ? undefined : {}

test("probe simulator dispatchers", async () => {
  // Fail loudly if the aliases are not active: probing the production
  // modules would record every request as escaped.
  expect(String(fetchDittoAPI)).toContain("handleSimulatorRequest")
  const input = process.env.SIMULATOR_COVERAGE_INPUT
  const output = process.env.SIMULATOR_COVERAGE_OUTPUT
  if (!input || !output)
    throw new Error("SIMULATOR_COVERAGE_INPUT/OUTPUT unset")
  const endpoints = JSON.parse(readFileSync(input, "utf8")) as AppEndpoint[]
  const results = await probeEndpoints(endpoints, {
    fetchDittoAPI: (path, method) =>
      fetchDittoAPI(path, z.unknown(), {
        method: method as "GET",
        body: body(method),
      }),
    fetchWithDittoHeaders: (path, method) => {
      const payload = body(method)
      return fetchWithDittoHeaders(path, {
        method,
        body: payload === undefined ? undefined : JSON.stringify(payload),
      })
    },
  })
  writeFileSync(output, JSON.stringify(results, null, 2))
}, 600_000)
