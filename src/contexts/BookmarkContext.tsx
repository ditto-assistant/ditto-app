import {
  type Accessor,
  createContext,
  createSignal,
  type JSX,
  useContext,
} from "solid-js"

interface BookmarkContextType {
  lastUsedCollectionId: Accessor<string | null>
  setLastUsedCollectionId: (collectionId: string) => void
}

const BookmarkContext = createContext<BookmarkContextType | undefined>(
  undefined
)

/**
 * BookmarkProvider - Manages session state for bookmark preferences
 *
 * Tracks the last-used collection so bookmarks default to the most recently
 * used collection (YouTube-style UX).
 */
export function BookmarkProvider(props: { children: JSX.Element }) {
  const [lastUsedCollectionId, setLastUsedCollectionId] = createSignal<
    string | null
  >(null)

  const value: BookmarkContextType = {
    lastUsedCollectionId,
    setLastUsedCollectionId,
  }

  return (
    <BookmarkContext.Provider value={value}>
      {props.children}
    </BookmarkContext.Provider>
  )
}

export function useBookmarkContext() {
  const context = useContext(BookmarkContext)
  if (!context) {
    throw new Error("useBookmarkContext must be used within BookmarkProvider")
  }
  return context
}
