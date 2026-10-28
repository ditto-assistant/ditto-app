import { FINNEY_GENESIS, PaymentWalletError } from "./bittensorPaymentWallet"

export const HOLDINGS_RPC = "wss://entrypoint-finney.opentensor.ai:443"
export type AlphaHolding = {
  id: string
  netuid: number
  hotkey: string
  availableRao: string
  subnetName: string
}
type StakeRow = { get(key: string): { toString(): string } | undefined }

/** Keep chain integers as strings: a large stake must never pass through Number. */
export function parseAlphaHoldings(
  rows: Iterable<StakeRow>,
  address: string
): AlphaHolding[] {
  const result: AlphaHolding[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    const value = (key: string) => row.get(key)?.toString() ?? ""
    if (value("coldkey") !== address) throw new PaymentWalletError("unsafe")
    const netuid = Number(value("netuid")),
      hotkey = value("hotkey")
    if (
      !/^\d+$/.test(value("netuid")) ||
      !Number.isInteger(netuid) ||
      netuid < 0 ||
      netuid > 65535 ||
      !/^[1-9A-HJ-NP-Za-km-z]{47,48}$/.test(hotkey) ||
      !/^\d+$/.test(value("stake")) ||
      !/^\d+$/.test(value("locked"))
    )
      throw new PaymentWalletError("unsafe")
    const available = BigInt(value("stake")) - BigInt(value("locked"))
    // Root stake is TAO, not subnet alpha. Fully locked positions cannot pay.
    if (netuid === 0 || available <= 0n) continue
    const id = `${netuid}:${hotkey}`
    if (seen.has(id)) throw new PaymentWalletError("unsafe")
    seen.add(id)
    result.push({
      id,
      netuid,
      hotkey,
      availableRao: available.toString(),
      subnetName: `SN${netuid}`,
    })
  }
  return result.sort(
    (a, b) => a.netuid - b.netuid || a.hotkey.localeCompare(b.hotkey)
  )
}

/** Explicit alpha/account selection triggers one public, finalized Finney lookup; no indexer fallback. */
export async function discoverAlphaHoldings(
  address: string
): Promise<AlphaHolding[]> {
  const { ApiPromise, WsProvider } = await import("@polkadot/api")
  const provider = new WsProvider(HOLDINGS_RPC, false)
  let api: Awaited<ReturnType<typeof ApiPromise.create>> | undefined
  let closed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      (async () => {
        await provider.connect()
        api = await ApiPromise.create({ provider, noInitWarn: true })
        if (closed) {
          await api.disconnect()
          throw new PaymentWalletError("unavailable")
        }
        if (api.genesisHash.toHex().toLowerCase() !== FINNEY_GENESIS)
          throw new PaymentWalletError("unsafe")
        const at = await api.at(await api.rpc.chain.getFinalizedHead())
        const query = at.call.stakeInfoRuntimeApi?.getStakeInfoForColdkey
        if (!query) throw new PaymentWalletError("unavailable")
        const rows = await query(address)
        const holdings = parseAlphaHoldings(
          rows as unknown as Iterable<StakeRow>,
          address
        )
        const names = new Map<number, string>()
        for (const netuid of new Set(holdings.map((h) => h.netuid))) {
          const identity =
            await at.query.subtensorModule?.subnetIdentitiesV3?.(netuid)
          const record = (
            identity as unknown as
              | {
                  unwrapOr(value: null): {
                    get(key: string): { toUtf8(): string } | undefined
                  } | null
                }
              | undefined
          )?.unwrapOr(null)
          const name = record?.get("subnetName")?.toUtf8()
          if (name)
            names.set(netuid, name.replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 80))
        }
        return holdings.map((h) => ({
          ...h,
          subnetName: names.get(h.netuid) || h.subnetName,
        }))
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new PaymentWalletError("unavailable")),
          15000
        )
      }),
    ])
  } finally {
    closed = true
    clearTimeout(timer)
    if (api) await api.disconnect()
    else await provider.disconnect()
  }
}
