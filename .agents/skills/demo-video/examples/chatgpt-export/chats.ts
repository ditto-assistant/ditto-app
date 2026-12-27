/** A made-up ChatGPT account: 412 chats, newest first, four of them about Maya's home. */
const DAY = 86_400_000
const NEWEST = Date.parse("2026-12-20T15:00:00.000Z")

const TITLES = [
  "Gift ideas for my manager",
  "Sourdough not rising",
  "Rewrite this email politely",
  "Weekend in Chicago",
  "Spreadsheet formula for totals",
  "Birthday toast for Priya",
  "Headphones under $100",
  "Is this mole poisonous",
  "Marathon training plan",
  "Explain compound interest",
  "Lentil soup for eight",
  "Resume bullet points",
  "Best time to visit Kyoto",
  "Dog won’t eat breakfast",
  "Book club questions",
  "Translate a menu",
  "Cover letter draft",
  "How to fold a fitted sheet",
  "Podcast name ideas",
  "Quick pasta with chickpeas",
  "Meeting notes summary",
  "Plants for low light",
  "Learn chess openings",
  "Haiku about Mondays",
  "Packing list for a week",
  "Fix a zipper",
  "Ideas for a rainy day",
  "What is a deductible",
  "Crossword clue help",
  "Trivia night team names",
  "Baby shower games",
  "Bike tire pressure",
  "Stretch for tight hips",
  "Poem for a retirement card",
  "Compare two phone plans",
  "Movie with a twist ending",
  "Learn basic Spanish",
  "Substitute for buttermilk",
  "Difficult conversation script",
  "Name a houseplant",
  "Explain the offside rule",
  "Playlist for a road trip",
  "Slide deck outline",
]

/**
 * Where the home chats sit, with ordinary chats between them. Titles and times
 * match HOME_CHATS in src/simulator/scenarios/chatgptImport.ts, so the import
 * card and its samples show the same dates.
 */
const HOME: Record<number, { title: string; at: string }> = {
  221: { title: "Hallway paint color", at: "2024-12-07T16:20:00.000Z" },
  222: { title: "Fixing a squeaky stair", at: "2024-12-05T19:02:00.000Z" },
  224: { title: "Shelf anchors for plaster", at: "2024-12-03T18:11:00.000Z" },
  225: { title: "Furnace filter size", at: "2024-12-02T13:40:00.000Z" },
}
export const HOME_TITLES = Object.values(HOME).map((chat) => chat.title)
const HOME_AT = Date.parse(HOME[221]!.at)

export const CHATS = Array.from({ length: 412 }, (_, i) => ({
  title: HOME[i]?.title ?? TITLES[i % TITLES.length]!,
  create_time:
    (HOME[i]
      ? Date.parse(HOME[i].at)
      : i <= 221
      ? NEWEST - ((NEWEST - HOME_AT) * i) / 221
      : HOME_AT - (i - 221) * 1.4 * DAY) / 1000,
  mapping: {},
}))
