import { BrandedConnectorsResponseSchema } from "@/lib/brandedConnectorSchema"
import fixture from "./branded-connectors.generated.json"

/**
 * The backend's branded connector catalog, exactly as GET
 * /api/v5/branded-connectors serves it (backend
 * pkg/mcp/connectors/testdata/branded_connectors.json, copied here when a
 * connector is added). Tests render every entry on every surface, so a new
 * partner is checked to draw as branded without anyone writing a test for
 * it. Never imported by the app.
 */
export const FIXTURE_CONNECTORS =
  BrandedConnectorsResponseSchema.parse(fixture).connectors
