import "./testing/nodeWebCrypto"
import { expect, it } from "vitest"
import { toB64, toHex } from "./bytes"
import { sha256 } from "./crypto"
import { mpcEnrollMessage, privateModeMessage } from "./deviceProof"

// The server reads the same bytes: TestProofMessagesMatchTheApp in the
// backend's pkg/services/sovereignsync has these hashes.
it("signs the bytes that the server checks", async () => {
  const deviceId = "dev_" + "ab".repeat(16)
  const filled = (byte: number, size: number) =>
    toB64(new Uint8Array(size).fill(byte))
  const hash = async (message: Parameters<typeof sha256>[0]) =>
    toHex(await sha256(message))
  expect(
    await hash(privateModeMessage("user-1", deviceId, 1798450000123))
  ).toBe("8e496496e9dc9173b94a32c5ec2637450a0d186a2e7204702445df4c973717e6")
  expect(
    await hash(
      mpcEnrollMessage("user-1", {
        deviceId,
        namespaceId: filled(7, 32),
        epoch: 3,
        threshold: 2,
        totalNodes: 3,
        pinnedLaunchMeasure: filled(9, 48),
        shares: [
          { brokerId: "a", hpkeEnc: filled(1, 32), hpkeCt: filled(2, 48) },
          { brokerId: "b", hpkeEnc: filled(3, 32), hpkeCt: filled(4, 48) },
        ],
      })
    )
  ).toBe("57580db67fa7c685c924d21221a56006a85a478cedda979768492db38e768a2f")
})
