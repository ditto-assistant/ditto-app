import { route, json } from "@omniaura/scenario-sim";

export default route.get("/api/v5/features", () =>
  json({ companies: true, enterprise_managed_auth: true }),
);
