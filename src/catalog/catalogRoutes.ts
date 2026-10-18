/** Match only the catalog JSON allowlist, independently of cache-busting queries. */
export function catalogDataRoute(requestURL?: string): string | undefined {
  return requestURL
    ?.split("?")[0]
    ?.match(/^\/catalog-data\/(screens|elements|assets)\.json$/)?.[1]
}
