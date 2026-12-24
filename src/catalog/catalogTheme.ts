export const normalizeCatalogTheme = (value: unknown): "light" | "dark" =>
  value === "light" ? "light" : "dark"
