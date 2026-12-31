import { expect, it } from "vitest"
import type { TranslateFn } from "@/i18n"
import { fmtCost } from "./automationsShared"

const t: TranslateFn = (key, params) =>
  key.replace(/{{(\w+)}}/g, (_, name) => String(params?.[name] ?? ""))

it.each([
  // The run that prompted this: $0.0001.
  [10, "100K credits"],
  [15_340, "153.4M credits"],
  [100_000, "1B credits"],
  [0, "0 credits"],
])("shows %i millicents as the credits they took", (millicents, credits) => {
  expect(fmtCost(millicents, t)).toBe(credits)
})
