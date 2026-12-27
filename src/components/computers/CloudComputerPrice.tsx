import { Show } from "solid-js"
import {
  buildCloudComputerPriceUrl,
  CloudComputerPriceSchema,
} from "@/api/computers"
import "@/components/computers/ComputerPicker.css"
import { msg, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"

function hourlyUSD(microUSD: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 3,
  }).format(microUSD / 1_000_000)
}

/**
 * What the cloud computer costs in this graph. Renders nothing while it is not
 * charged, or while the graph (`undefined`) is still being resolved.
 */
export function CloudComputerPrice(props: { kgId: string | undefined }) {
  const t = useT()
  const kgId = () => props.kgId?.trim() || ""
  const query = useDittoQuery({
    queryKey: () => ["cloud-computer-price", kgId()],
    url: () => buildCloudComputerPriceUrl(kgId()),
    schema: CloudComputerPriceSchema,
    enabled: () => props.kgId !== undefined,
    staleTime: 60_000,
    retry: 1,
  })
  const price = () => queryData(query)

  return (
    <Show when={(price()?.maxHourMicroUsd ?? 0) > 0}>
      <small class="cloud-computer-price">
        {price()?.minHourMicroUsd === price()?.maxHourMicroUsd
          ? t(msg("{{price}} an hour while it runs"), {
              price: hourlyUSD(price()?.maxHourMicroUsd ?? 0),
            })
          : t(msg("{{low}} to {{high}} an hour while it runs"), {
              low: hourlyUSD(price()?.minHourMicroUsd ?? 0),
              high: hourlyUSD(price()?.maxHourMicroUsd ?? 0),
            })}
      </small>
    </Show>
  )
}
