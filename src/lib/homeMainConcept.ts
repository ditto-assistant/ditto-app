const key = "ditto:home-concept"
type ConceptStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">

/**
 * "Home is Main" concept (DITTO-3082), opt-in for review only:
 * `?homeConcept=main` turns it on for this tab, `?homeConcept=0` turns it off
 * again. It shares its storage key with the other Home concepts, so picking
 * one concept switches the others off. Nothing else ever enables it.
 */
export function resolveHomeMainConcept(
  search: string,
  storage?: ConceptStorage
): boolean {
  const choice = new URLSearchParams(search).get("homeConcept")
  try {
    if (choice === "0") {
      storage?.removeItem(key)
      return false
    }
    if (choice) {
      storage?.setItem(key, choice)
      return choice === "main"
    }
    return storage?.getItem(key) === "main"
  } catch {
    return choice === "main"
  }
}

function initialConcept(): boolean {
  if (typeof window === "undefined") return false
  try {
    return resolveHomeMainConcept(window.location.search, window.sessionStorage)
  } catch {
    return resolveHomeMainConcept(window.location.search)
  }
}

export const homeMainConceptEnabled = initialConcept()
