import { expect, it } from "vitest"
import { catalogDataRoute } from "./catalogRoutes"
it.each(["screens", "elements", "assets"])(
  "matches %s JSON with and without queries",
  (name) => {
    expect(catalogDataRoute(`/catalog-data/${name}.json`)).toBe(name)
    expect(catalogDataRoute(`/catalog-data/${name}.json?v=2`)).toBe(name)
  }
)
it.each([
  undefined,
  "/catalog-data/secret.json",
  "/catalog-data/../assets.json",
  "/catalog-data/assets.json/more",
  "/catalog-data/assetsXjson",
])("retains the route allowlist for %s", (url) => {
  expect(catalogDataRoute(url)).toBeUndefined()
})
