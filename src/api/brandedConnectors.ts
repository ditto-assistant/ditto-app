import {
  BrandedConnectorsResponseSchema,
  rememberBrandedConnectors,
} from "@/lib/brandedConnectors"
import { useDittoQuery } from "@/lib/useDittoQuery"

// Every loaded catalog feeds the index logos and mentions draw from.
const CatalogSchema = BrandedConnectorsResponseSchema.transform((catalog) => {
  rememberBrandedConnectors(catalog.connectors)
  return catalog
})

/**
 * The branded connector catalog (backend pkg/mcp/connectors). The Connect
 * apps sheet lists it; a connected server carries its own entry on its row.
 */
export function useBrandedConnectors(
  enabled: boolean | (() => boolean) = true
) {
  return useDittoQuery({
    queryKey: "brandedConnectors",
    url: "/api/v5/branded-connectors",
    schema: CatalogSchema,
    staleTime: 10 * 60 * 1000,
    enabled,
  })
}
