import {
  type Accessor,
  createContext,
  createSignal,
  onCleanup,
  useContext,
} from "solid-js"

type Join = (waiting: Accessor<boolean>) => void

/** Where the cards inside a reply say that they need the person's answer. */
export const WaitingContext = createContext<Join>(() => {})

/** Keeps track of the cards in one reply that may be waiting for the person. */
export function createWaiting() {
  const [cards, setCards] = createSignal<readonly Accessor<boolean>[]>([], {
    // Cards join while they are being created.
    ownedWrite: true,
  })
  const join: Join = (waiting) => {
    setCards((all) => [...all, waiting])
    onCleanup(() => setCards((all) => all.filter((one) => one !== waiting)))
  }
  return { join, waiting: () => cards().some((waiting) => waiting()) }
}

/**
 * Call in a card that asks for approval or an answer, with whether it is still
 * undecided. Pixel holds up its question sign beside the reply until it isn't.
 */
export const useWaiting: Join = (waiting) => useContext(WaitingContext)(waiting)
