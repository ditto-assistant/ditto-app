const key = "ditto:home-concept"
type ConceptStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">

/**
 * Home is Main's conversation (DITTO-3082), on by default.
 * `?homeConcept=0` (or another explicit concept such as
 * `?homeConcept=constellation`) opts this tab back out to the legacy dashboard;
 * `?homeConcept=main` re-enables it. It shares its storage key with the other
 * Home concepts so choosing one switches the others off.
 */
export function resolveHomeMainConcept(
  search: string,
  storage?: ConceptStorage
): boolean {
  const choice = new URLSearchParams(search).get("homeConcept")
  try {
    if (choice) {
      storage?.setItem(key, choice)
      return choice === "main"
    }
    const saved = storage?.getItem(key)
    return saved === null || saved === undefined ? true : saved === "main"
  } catch {
    return choice ? choice === "main" : true
  }
}

function initialConcept(): boolean {
  if (typeof window === "undefined") return true
  try {
    return resolveHomeMainConcept(window.location.search, window.sessionStorage)
  } catch {
    return resolveHomeMainConcept(window.location.search)
  }
}

export const homeMainConceptEnabled = initialConcept()
