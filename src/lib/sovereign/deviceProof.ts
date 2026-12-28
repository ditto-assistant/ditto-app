/**
 * What a device signs before a step the vault relies on, byte for byte as the
 * backend reads it (`pkg/services/sovereignsync/device_proof.go` and `mpc.go`).
 */
import type { MpcEnrollRequest } from "@/api/sovereignMemory"
import { bind, type Bytes, fromB64, toB64, u32be, u64be, utf8 } from "./bytes"
import { sign } from "./crypto"
import type { DeviceRecord } from "./opfsStore"

type Signer = Pick<DeviceRecord, "deviceId" | "signing">

export const mpcEnrollMessage = (
  uid: string,
  request: MpcEnrollRequest
): Bytes =>
  bind(
    "ditto.sovereign.mpc-enroll.v1",
    utf8(uid),
    utf8(request.deviceId ?? ""),
    fromB64(request.namespaceId),
    u32be(request.epoch),
    u32be(request.threshold),
    u32be(request.totalNodes),
    fromB64(request.pinnedLaunchMeasure),
    ...request.shares.flatMap((share) => [
      utf8(share.brokerId),
      fromB64(share.hpkeEnc),
      fromB64(share.hpkeCt),
    ])
  )

export const privateModeMessage = (
  uid: string,
  deviceId: string,
  timestamp: number
): Bytes =>
  bind(
    "ditto.sovereign.private-mode.v1",
    utf8(uid),
    utf8(deviceId),
    u64be(timestamp)
  )

export async function signMpcEnroll(
  uid: string,
  device: Signer,
  unsigned: MpcEnrollRequest
): Promise<MpcEnrollRequest> {
  const request = { ...unsigned, deviceId: device.deviceId }
  return {
    ...request,
    signature: toB64(
      await sign(device.signing.privateKey, mpcEnrollMessage(uid, request))
    ),
  }
}

/** This device says that its copy is complete. */
export async function signPrivateMode(uid: string, device: Signer) {
  const { deviceId, signing } = device
  const timestamp = Date.now()
  return {
    verified: true,
    deviceId,
    timestamp,
    signature: toB64(
      await sign(
        signing.privateKey,
        privateModeMessage(uid, deviceId, timestamp)
      )
    ),
  }
}
