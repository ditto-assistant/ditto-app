export type CatalogDevice = "both" | "desktop" | "mobile"
export function normalizeCatalogDevice(value: string | null): CatalogDevice {
  return value === "desktop" || value === "mobile" ? value : "both"
}
export function catalogIconVariant(
  fixture: unknown,
  variants: readonly string[] | undefined
): string | undefined {
  if (!fixture || typeof fixture !== "object" || Array.isArray(fixture)) {
    return undefined
  }
  const fields = fixture as Record<string, unknown>
  return [fields.name, fields.iconName, fields.localComponent].find(
    (value): value is string =>
      typeof value === "string" && !!variants?.includes(value)
  )
}
