import type {
  LiveCryptoIntent,
  LiveCryptoStatus,
} from "@/api/liveCryptoPayments"
export const payer = "5GrwvaEF5zXb26Fz9rcQpDWS64VaWgkpK6sR8yRC1VdAKia"
export const treasury = "5F1J63kFryPf1PKeU7fFzhT4gKqsEDRsaJDmRt3pVFpEuL15"
export const validator = "5FHneW46xGXgs5mUiveU4sbTyGBzmstU2ZUgMZfHWTZwoB8x"
export const genesis =
  "0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03"
export function paymentIntent(): LiveCryptoIntent {
  const id = "dd0d613e-39ca-4e9b-8c8a-e3eeb6f53614"
  const remark =
    "0x" +
    Array.from(new TextEncoder().encode(`ditto-pay:v1:${id}`), (b) =>
      b.toString(16).padStart(2, "0")
    ).join("")
  return {
    id,
    status: "ready",
    asset: "tao",
    amount: "0.1",
    usdCents: 2500,
    method: "wallet",
    senderAddress: payer,
    prepared: {
      chain: {
        rpc: "wss://entrypoint-finney.opentensor.ai:443",
        genesis,
        runtimeSpec: 486,
        transactionVersion: 1,
        runtimeCodeHash:
          "0x49781ac4cfda0ac6cf6e53cfceea7c728394d9c28da7881f47e3fbfbc239800f",
      },
      treasuryAddress: treasury,
      validatorHotkey: validator,
      targetNetuid: 118,
      quote: {
        blockHash: "0x" + "1".repeat(64),
        blockNumber: 9380766,
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        taoRao: "100000000",
        usdCents: 2500,
        minDittoRao: "10000000",
        feeRao: "1000000",
        payerFeeRao: "500000",
        maxSlippageBps: 50,
        taoUsdMicros: "250000000",
      },
      walletCall: {
        module: "Utility",
        function: "batch_all",
        args: {
          calls: [
            {
              module: "Balances",
              function: "transfer_keep_alive",
              args: { dest: treasury, value: "100000000" },
            },
            {
              module: "System",
              function: "remark_with_event",
              args: { remark },
            },
          ],
        },
      },
    },
  }
}
export function paymentStatus(): LiveCryptoStatus {
  return {
    enabled: true,
    mode: "live",
    methods: ["wallet", "deposit"],
    treasuryAddress: treasury,
    validatorHotkey: validator,
    targetNetuid: 118,
    intents: [],
  }
}
