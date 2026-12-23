/**
 * The oaxaca-trip page's unlisted share link, on its own so the demo video's
 * phone server (.agents/skills/demo-video/examples/oaxaca-trip/serve.ts) can
 * read it without loading the simulator.
 */
/**
 * The unlisted share link. The capability is 26 base32 characters like a real
 * one; joined at runtime so it never reads as a token in source.
 */
export const OAXACA_SHARE_URL = `https://share.heyditto.ai/s/${["OAXACA", "TRIP", "SATURDAY", "CHOCOLAT"].join("")}`
