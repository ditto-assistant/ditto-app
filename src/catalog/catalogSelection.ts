export type CatalogDevice = "both" | "desktop" | "mobile"
export function normalizeCatalogDevice(value: string | null): CatalogDevice {
  return value === "desktop" || value === "mobile" ? value : "both"
}
export function catalogIconVariant(
  fixture: Record<string, unknown>,
  variants: readonly string[] | undefined
): string | undefined {
  return [fixture.name, fixture.iconName, fixture.localComponent].find(
    (value): value is string =>
      typeof value === "string" && !!variants?.includes(value)
  )
}
