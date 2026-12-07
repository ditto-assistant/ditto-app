/**
 * `?scenario=publish-a-link`: Maya's Files hold a short, believable set of
 * documents Ditto wrote for her instead of the QA corpus (the 120 numbered
 * decision logs, the nested repo notes and the app project). The newest is a
 * long-weekend trip plan she publishes to a public link for a friend who is
 * not on Ditto, for the "Publish a link" demo video
 * (.ditto/videos/publish-a-link). Every person and plan here is fictional.
 *
 * The files are markdown, the type the simulator (like the backend) lets
 * publish to a public page.
 */
export const PUBLISH_A_LINK_TRIP_ID = "sim-oaxaca-weekend"

export const PUBLISH_A_LINK_TRIP = `# Oaxaca long weekend: Maya and Theo

Thursday night to Monday morning. Everything below is walkable from the
casita on Calle Reforma unless it says otherwise.

## At a glance

| What | Plan |
| --- | --- |
| Dates | Thu Mar 12 to Mon Mar 16 |
| Stay | Casita off Calle Reforma, 2 rooms, check-in after 3 pm |
| Budget | About $420 each, flights not included |
| Getting around | On foot in Centro, one shared driver on Saturday |

## Friday: markets and mezcal

- **Breakfast:** Mercado 20 de Noviembre. Tlayudas and hot chocolate at the long tables.
- **Late morning:** Templo de Santo Domingo and the ethnobotanical garden (book the 11 am English tour).
- **Afternoon:** Siesta. It gets hot by 2.
- **Evening:** Walk Calle Macedonio Alcalá at sunset, then a mezcal tasting flight (three pours, go slow).

## Saturday: the ruins and the falls

- **7:30 am:** Driver picks us up. Theo, bring a hat and two litres of water.
- **Morning:** Monte Albán before the crowds. Allow two hours.
- **Afternoon:** Hierve el Agua. Swimsuits under clothes; the trail down is short but steep.
- **Dinner:** Back in town by 7. Mole negro, our one fancy meal (reservation under Maya, 8:30 pm).

## Sunday: slow day

- Tlacolula Sunday market in the morning, the biggest of the week.
- Pick up the black clay mugs for Theo's sister.
- Rooftop dinner, then pack.

## Packing

- Light layers. Mornings are cool, afternoons are not.
- Cash in small bills for markets.
- Sunscreen, a refillable bottle, comfortable shoes for the ruins.

## Who's paying what

| Item | Paid by | Split |
| --- | --- | --- |
| Casita, 4 nights | Maya | Theo owes $190 |
| Saturday driver | Theo | Maya owes $45 |
| Tasting and dinner | As we go | Even |

Questions? Text Maya. Theo, you only need this page.`

export type PublishALinkFile = {
  id: string
  path: string
  title: string
  content: string
  /** Minutes before the scenario's "now", so the list sorts newest first. */
  ageMinutes: number
}

export const publishALinkFiles: readonly PublishALinkFile[] = [
  {
    id: PUBLISH_A_LINK_TRIP_ID,
    path: "trips/oaxaca-long-weekend.md",
    title: "Oaxaca long weekend",
    content: PUBLISH_A_LINK_TRIP,
    ageMinutes: 12,
  },
  {
    id: "sim-pal-move-checklist",
    path: "home/apartment-move-checklist.md",
    title: "Apartment move checklist",
    content:
      "# Apartment move checklist\n\n- Book the elevator for Saturday 9 to 12.\n- Forward mail from the 1st.\n- Measure the bedroom doorway before the couch arrives.\n- Return the old router.",
    ageMinutes: 60 * 26,
  },
  {
    id: "sim-pal-book-club",
    path: "notes/book-club-spring-picks.md",
    title: "Book club spring picks",
    content:
      "# Book club spring picks\n\n1. A novel under 300 pages for March.\n2. Something translated for April.\n3. Nonfiction, voted in May.",
    ageMinutes: 60 * 50,
  },
  {
    id: "sim-pal-sunday-groceries",
    path: "notes/sunday-groceries.md",
    title: "Sunday groceries",
    content:
      "# Sunday groceries\n\n- Oats, berries, yogurt\n- Limes and cilantro\n- Black beans, tortillas\n- Coffee beans (the medium roast)",
    ageMinutes: 60 * 74,
  },
  {
    id: "sim-pal-running-plan",
    path: "health/10k-training-plan.md",
    title: "10K training plan",
    content:
      "# 10K training plan\n\n| Week | Long run | Easy runs |\n| --- | --- | --- |\n| 1 | 5 km | 2 x 3 km |\n| 2 | 6 km | 2 x 4 km |\n| 3 | 7 km | 3 x 4 km |",
    ageMinutes: 60 * 120,
  },
]

/** The timestamp of a file `ageMinutes` before `now`. */
export const publishALinkTimestamp = (
  ageMinutes: number,
  now: number = Date.now()
): string => new Date(now - ageMinutes * 60_000).toISOString()
