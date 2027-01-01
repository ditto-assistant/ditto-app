/** What the relay's Go code signs for spaces and agents (`__fixtures__/README.md`). */
import "./testing/nodeWebCrypto"
import { expect, it } from "vitest"
import vectors from "./__fixtures__/go-agent-vectors.json"
import { addNamespaceMessage, agentGrantMessage, agentKeyHash } from "./agents"
import { fromB64, toB64 } from "./bytes"
import { verify } from "./crypto"

const signer = fromB64(vectors.signerPub)

it("signs a new namespace as the relay reads it", async () => {
  const { signature, ...request } = vectors.addNamespace
  const message = addNamespaceMessage(vectors.uid, request)
  expect(await verify(signer, fromB64(signature), message)).toBe(true)
})

it("signs an agent's approval as the relay reads it", async () => {
  const { signature, ...grant } = vectors.grant
  expect(
    toB64(await agentKeyHash(fromB64(grant.hpkeEnc), fromB64(grant.hpkeCt)))
  ).toBe(grant.keyHash)
  const message = agentGrantMessage(vectors.uid, grant)
  expect(await verify(signer, fromB64(signature), message)).toBe(true)
})
