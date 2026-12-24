// Website choices open an editable review only. Prices and eligibility always
// come from the current account's billing catalog.
export function pricingPlan(destination: string) {
  try {
    const url = new URL(destination, "https://assistant.heyditto.ai")
    if (
      url.origin !== "https://assistant.heyditto.ai" ||
      url.pathname !== "/onboarding" ||
      url.searchParams.get("landing") !== "pricing" ||
      url.searchParams.has("return") ||
      url.searchParams.has("template")
    )
      return null
    switch (url.searchParams.get("intent")) {
      case "choose-plus":
        return "plus"
      case "choose-pro":
        return "pro"
      default:
        return null
    }
  } catch {
    return null
  }
}
