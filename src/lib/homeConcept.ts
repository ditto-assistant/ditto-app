const key = "ditto:home-concept"
type ConceptStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">

/**
 * The constellation Home concept (DITTO-2926) is opt-in for review only:
 * `?homeConcept=constellation` turns it on for this tab, `?homeConcept=0`
 * turns it off again. Nothing else ever enables it.
 */
export function resolveHomeConcept(
  search: string,
  storage?: ConceptStorage
): boolean {
  const choice = new URLSearchParams(search).get("homeConcept")
  try {
    if (choice === "0") {
      storage?.removeItem(key)
      return false
    }
    if (choice === "constellation") {
      storage?.setItem(key, "constellation")
      return true
    }
    return storage?.getItem(key) === "constellation"
  } catch {
    return choice === "constellation"
  }
}

function initialConcept(): boolean {
  if (typeof window === "undefined") return false
  try {
    return resolveHomeConcept(window.location.search, window.sessionStorage)
  } catch {
    return resolveHomeConcept(window.location.search)
  }
}

export const homeConstellationEnabled = initialConcept()
