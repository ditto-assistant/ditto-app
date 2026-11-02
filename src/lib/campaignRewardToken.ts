const KEY = "ditto.pendingCampaignReward"
const TOKEN = /^[0-9a-f]{64}$/
let inPageToken = ""

/** Fragment tokens never reach server access logs or referrer headers. Keep
 * one only in this tab for sign-in and later receipt reads; never redeem automatically. */
export function readCampaignRewardToken() {
  const fragment = window.location.hash.slice(1)
  if (TOKEN.test(fragment)) {
    inPageToken = fragment
    let stored = false
    try {
      sessionStorage.setItem(KEY, fragment)
      stored = true
    } catch {
      /* Keep the fragment for reloads and memory for same-page sign-in navigation. */
    }
    if (stored)
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname + window.location.search
      )
    return fragment
  }
  try {
    const token = sessionStorage.getItem(KEY) ?? ""
    return TOKEN.test(token) ? token : inPageToken
  } catch {
    return inPageToken
  }
}
export function clearCampaignRewardToken() {
  inPageToken = ""
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    /* Storage can be disabled. */
  }
}
