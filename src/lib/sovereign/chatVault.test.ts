import { expect, it } from "vitest"
import { applyChanges } from "./chatVault"
import { matchingAnswer } from "./profileAgents"
import { encodeProfile } from "./profiles"

const city = { label: "City", value: "London" }
const phone = { label: "Phone", value: "0123" }
const raw = encodeProfile({ fields: [city, phone], agents: ["agent"] })!
const answer = JSON.stringify([{ label: "City", value: "Bath" }])
it("applies only the authorized fields and preserves recipient grants", () => {
  expect(JSON.parse(applyChanges(answer, ["City"], "agent", raw))).toEqual({
    fields: [{ label: "City", value: "Bath" }, phone],
    agents: ["agent"],
  })
  expect(JSON.parse(applyChanges(answer, ["City"], "agent"))).toEqual({
    fields: [{ label: "City", value: "Bath" }],
    agents: ["agent"],
  })
  for (const invalid of [
    JSON.stringify([phone]),
    JSON.stringify([city, city]),
    JSON.stringify([{ ...city, agents: ["other"] }]),
    "[]",
    JSON.stringify([{ label: "City", value: " " }]),
  ])
    expect(() => applyChanges(invalid, ["City"], "agent", raw)).toThrow()
  expect(() => applyChanges(answer, ["City"], "other", raw)).toThrow()
})
it("only accepts the scoped answer to this exact chat request", () => {
  const request = { uid: "u", thread: "a", prompt: "unique" }
  const row = {
    sessionID: "a",
    authorUID: "u",
    agentSaved: false,
    input: [{ type: "text", content: "unique" }],
    output: [{ type: "text", content: answer }],
  }
  expect(matchingAnswer([row], request)).toBe(answer)
  for (const changed of [
    { sessionID: "b" },
    { authorUID: "b" },
    { agentSaved: true },
    { input: [{ type: "text", content: "other" }] },
    { output: [{ type: "text", content: answer, truncated: {} }] },
  ])
    expect(matchingAnswer([{ ...row, ...changed }], request)).toBeUndefined()
})

it("keeps the original label when updating with a template", () => {
  const current = encodeProfile({
    agents: ["agent"],
    fields: [{ label: "CITY", value: "London" }],
  })!
  expect(
    JSON.parse(applyChanges(answer, ["City"], "agent", current)).fields
  ).toEqual([{ label: "CITY", value: "Bath" }])
})
