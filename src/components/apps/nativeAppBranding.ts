// Official TeamSnap master icon, kept unmodified. Version names come from the
// catalog, never from an invented product logo. See the asset provenance file.
export const TEAMSNAP_ICON_URL = "/assets/integrations/teamsnap-icon.png"

export const nativeAppIconURL = (app: { id: string; iconUrl: string }) =>
  app.id === "teamsnap" ? TEAMSNAP_ICON_URL : app.iconUrl
