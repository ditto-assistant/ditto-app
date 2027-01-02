/**
 * Accounts and addresses on Maya's profile, held in memory. The simulator
 * can't check signatures, so any signature of the right length counts.
 */
import type {
  ProfileIdentity,
  ProfileIdentityEvent,
} from "@/api/profileIdentities"
import { failure, noContent, reply, route, type SimulatorRoute } from "./router"

const day = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString()

let nextID = 4
let identities: ProfileIdentity[] = [
  {
    id: "sim-identity-1",
    kind: "github",
    value: "maya-sim",
    url: "https://github.com/maya-sim",
    githubUserID: 1,
    public: true,
    verified: true,
    verifiable: true,
    addedAt: day(40),
    verifiedAt: day(40),
  },
  {
    id: "sim-identity-2",
    kind: "bittensor_coldkey",
    value: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
    public: true,
    verified: false,
    verifiable: true,
    addedAt: day(12),
    changedAt: day(3),
  },
  {
    id: "sim-identity-3",
    kind: "bitcoin",
    value: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
    public: false,
    verified: false,
    verifiable: false,
    addedAt: day(2),
  },
]
let history: ProfileIdentityEvent[] = [
  {
    at: day(3),
    action: "changed",
    kind: "bittensor_coldkey",
    value: identities[1]!.value,
    previousValue: "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty",
  },
]

const record = (action: string, entry: ProfileIdentity, previousValue = "") => {
  history = [
    {
      at: new Date().toISOString(),
      action,
      kind: entry.kind,
      network: entry.network,
      value: entry.value,
      previousValue,
    },
    ...history,
  ]
}

const change = (
  id: string,
  update: (entry: ProfileIdentity) => ProfileIdentity
) => {
  const before = identities.find((entry) => entry.id === id)
  if (!before) return failure(404, "This account isn't on your profile.")
  const after = update(before)
  identities = identities.map((entry) => (entry.id === id ? after : entry))
  return reply(after)
}

const BASE = "/api/v5/profile/identities"

export const profileIdentityRoutes: SimulatorRoute[] = [
  route("GET", BASE, () => reply({ identities, history })),
  route("POST", BASE, ({ body }) => {
    const kind = String(body.kind)
    const value = String(body.value)
    const entry: ProfileIdentity = {
      id: `sim-identity-${nextID++}`,
      kind,
      network: String(body.network ?? "") || undefined,
      value,
      url: kind === "github" ? `https://github.com/${value}` : undefined,
      public: body.public === true,
      verified: false,
      verifiable: kind !== "bitcoin" && kind !== "other",
      addedAt: new Date().toISOString(),
    }
    identities = [...identities, entry]
    record("added", entry)
    return reply(entry)
  }),
  route("POST", `${BASE}/github/verify`, ({ body }) => {
    const before = identities.find((entry) => entry.kind === "github")
    const entry: ProfileIdentity = {
      id: before?.id ?? `sim-identity-${nextID++}`,
      kind: "github",
      value: "maya-sim",
      url: "https://github.com/maya-sim",
      githubUserID: 1,
      public: before?.public ?? body.public === true,
      verified: true,
      verifiable: true,
      addedAt: before?.addedAt ?? new Date().toISOString(),
      verifiedAt: new Date().toISOString(),
    }
    identities = before
      ? identities.map((e) => (e.id === entry.id ? entry : e))
      : [...identities, entry]
    record("verified", entry)
    return reply(entry)
  }),
  route("PATCH", `${BASE}/:id`, ({ params, body }) =>
    change(params.id!, (before) => {
      if (typeof body.public === "boolean") {
        const after = { ...before, public: body.public }
        record(body.public ? "shown" : "hidden", after)
        return after
      }
      const after = {
        ...before,
        value: String(body.value),
        verified: false,
        verifiedAt: undefined,
        githubUserID: undefined,
        changedAt: new Date().toISOString(),
      }
      record("changed", after, before.value)
      return after
    })
  ),
  route("DELETE", `${BASE}/:id`, ({ params }) => {
    const entry = identities.find((e) => e.id === params.id)
    if (!entry) return failure(404, "This account isn't on your profile.")
    identities = identities.filter((e) => e !== entry)
    record("removed", entry)
    return noContent()
  }),
  route("POST", `${BASE}/:id/challenge`, ({ params }) => {
    const entry = identities.find((e) => e.id === params.id)
    if (!entry) return failure(404, "This account isn't on your profile.")
    const expiresAt = new Date(Date.now() + 3_600_000).toISOString()
    return reply({
      message: `I control ${entry.value} and want it on the profile of @maya (account sim-user) on heyditto.ai | purpose: profile-address | nonce: c2ltdWxhdG9yLW5vbmNl | expires: ${expiresAt.slice(0, 19)}Z | no transaction, no fee`,
      expiresAt,
    })
  }),
  route("POST", `${BASE}/:id/verify`, ({ params }) =>
    change(params.id!, (before) => {
      const after = {
        ...before,
        verified: true,
        verifiedAt: new Date().toISOString(),
      }
      record("verified", after)
      return after
    })
  ),
]
