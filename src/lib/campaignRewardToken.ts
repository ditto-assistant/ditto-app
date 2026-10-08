const KEY = "ditto.pendingCampaignReward"
const TOKEN = /^[0-9a-f]{64}$/

/** Fragment tokens never reach server access logs or referrer headers. Keep
 * one only in this tab for sign-in and later receipt reads; never redeem automatically. */
export function readCampaignRewardToken() {
  const fragment = window.location.hash.slice(1)
  if (TOKEN.test(fragment)) {
    try {
      sessionStorage.setItem(KEY, fragment)
    } catch {
      /* In-page use still works. */
    }
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + window.location.search
    )
    return fragment
  }
  try {
    const token = sessionStorage.getItem(KEY) ?? ""
    return TOKEN.test(token) ? token : ""
  } catch {
    return ""
  }
}
export function clearCampaignRewardToken() {
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    /* Storage can be disabled. */
  }
}
