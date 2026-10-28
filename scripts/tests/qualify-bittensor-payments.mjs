// Read-only mainnet metadata/composition qualification. Never signs or submits.
import { ApiPromise, HttpProvider } from "@polkadot/api"
import { writeFile, mkdir } from "node:fs/promises"
const timeout = setTimeout(() => {
  process.stderr.write("Finney unsigned composition timed out\n")
  process.exit(1)
}, 20000)
let api
try {
  await mkdir(".tmp", { recursive: true })
  api = await ApiPromise.create({
    provider: new HttpProvider("https://entrypoint-finney.opentensor.ai:443"),
    noInitWarn: true,
  })
  const genesis = api.genesisHash.toHex()
  if (
    genesis !==
    "0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03"
  )
    throw new Error("Wrong genesis")
  const treasury = "5F1J63kFryPf1PKeU7fFzhT4gKqsEDRsaJDmRt3pVFpEuL15"
  const fixtureHotkey = treasury
  const remark =
    "0x" +
    Buffer.from("ditto-pay:v1:dd0d613e-39ca-4e9b-8c8a-e3eeb6f53614").toString(
      "hex"
    )
  const calls = [
    ["tao", api.tx.balances.transferKeepAlive(treasury, "1000000")],
    [
      "alpha",
      api.tx.subtensorModule.transferStake(
        treasury,
        fixtureHotkey,
        1,
        1,
        "1000000"
      ),
    ],
  ]
  const result = {
    observedAt: new Date().toISOString(),
    genesis,
    spec: api.runtimeVersion.specVersion.toNumber(),
    transactionVersion: api.runtimeVersion.transactionVersion.toNumber(),
    signed: false,
    submitted: false,
    calls: calls.map(([asset, payment]) => {
      const batch = api.tx.utility.batchAll([
        payment,
        api.tx.system.remarkWithEvent(remark),
      ])
      return {
        asset,
        unsignedHash: batch.hash.toHex(),
        encodedBytes: (batch.toHex().length - 2) / 2,
        paymentArgs: payment.meta.args.map((a) => ({
          name: a.name.toString(),
          type: a.type.toString(),
        })),
        batchArgs: batch.meta.args.map((a) => a.name.toString()),
      }
    }),
  }
  await writeFile(
    ".tmp/finney-unsigned-composition.json",
    JSON.stringify(result, null, 2) + "\n"
  )
  console.log(JSON.stringify(result))
} finally {
  clearTimeout(timeout)
  await api?.disconnect()
}
