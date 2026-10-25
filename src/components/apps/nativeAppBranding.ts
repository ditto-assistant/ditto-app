// Official TeamSnap master icon, kept unmodified. Version names come from the
// catalog, never from an invented product logo. See the asset provenance file.
export const TEAMSNAP_ICON_URL = "/assets/integrations/teamsnap-icon.png"

export const nativeAppIconURL = (app: { id: string; iconUrl: string }) => {
  if (app.id === "teamsnap") return TEAMSNAP_ICON_URL
  if (app.id === "telegram") return telegramIconURL
  if (app.id === "slack") return slackIconURL
  if (app.id === "whatsapp") return whatsappIconURL
  return app.iconUrl
}
import telegramIconURL from "@/components/connectors/brand-icons/telegram.svg?url"
import slackIconURL from "@/components/connectors/brand-icons/slack.svg?url"
import whatsappIconURL from "@/components/connectors/brand-icons/whatsapp.svg?url"
