import { BrandedConnectorsResponseSchema } from "@/lib/brandedConnectors"
import { useDittoQuery } from "@/lib/useDittoQuery"

/**
 * The branded connector catalog (backend pkg/mcp/connectors). The Connect
 * apps sheet lists it; a connected server carries its own entry on its row.
 */
export function useBrandedConnectors() {
  return useDittoQuery({
    queryKey: "brandedConnectors",
    url: "/api/v5/branded-connectors",
    schema: BrandedConnectorsResponseSchema,
    staleTime: 10 * 60 * 1000,
  })
}
