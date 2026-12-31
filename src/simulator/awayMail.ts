/**
 * The inbox behind ?awayDigest=actions (docs/away-actions.md): one person
 * waiting for an answer and two drafts that were never sent. What was sent
 * lasts for the tab.
 */
const minutesAgo = (n: number) =>
  new Date(Date.now() - n * 60_000).toISOString()

const mail = [
  {
    ref: { account: "sim-gmail", thread: "sim-mail-1", waiting: true },
    row: {
      state: "waiting",
      messageId: "sim-mail-1-m1",
      sentAt: minutesAgo(42),
      name: "Priya Raman",
      subject: "Venue walkthrough on Thursday",
      text: "Hi! The venue can show us around on Thursday at 2 or at 4.\n\nWhich one works for you? I need to tell them by tomorrow morning.\n\nPriya",
      to: ["priya@northwind.example"],
    },
    draft: {
      draft:
        "Hi Priya,\n\nThanks for setting this up. Let me check Thursday and get back to you tonight.",
      needsDecision: true,
    },
  },
  {
    ref: { account: "sim-gmail", thread: "sim-mail-2", draft: "sim-draft-2" },
    row: {
      state: "draft",
      messageId: "sim-draft-2-m1",
      sentAt: minutesAgo(26 * 60),
      name: "Sam Okafor",
      subject: "Re: Photos from the launch",
      text: "Sam, these are great. Can we use the third one on the home page? I will credit you below it.",
      to: ["sam@okafor.example"],
    },
  },
  {
    ref: { account: "sim-gmail", thread: "sim-mail-3", draft: "sim-draft-3" },
    row: {
      state: "draft",
      messageId: "sim-draft-3-m1",
      sentAt: minutesAgo(3 * 24 * 60),
      name: "Lena Fischer",
      subject: "Contract for January",
      text: "Hi Lena,\n\nThe signed contract is attached. We can start on the 11th.",
      to: ["lena@fischer.example"],
      attachment: true,
    },
  },
]

const sentKey = (thread: string) => "sim-away-mail-sent-" + thread

/** What was chosen about an entry in this tab, as the server would save it. */
export function simulatorAwayChoice(entry: string) {
  const saved = sessionStorage.getItem("sim-away-" + entry) ?? ""
  const until = saved.match(/^snooze (.+)$/)?.[1]
  return {
    ...(saved === "skip" && { state: "skipped" as const }),
    ...(saved === "open" && { state: "opened" as const }),
    ...(until && { snoozedUntil: until }),
  }
}

export const simulatorAwayEmails = () =>
  mail.map(({ ref, row }) => ({ ...ref, label: row.name }))

export function simulatorAwayMail(
  path: string,
  body: unknown
): { status: number; body: unknown } {
  const [route, query] = path.split("?")
  const thread =
    new URLSearchParams(query).get("thread") ??
    (body as { thread?: string } | undefined)?.thread
  const found = mail.find(({ ref }) => ref.thread === thread)
  const gone = { status: 404, body: { code: "away_mail_gone" } }
  if (!found) return gone
  if (route.endsWith("/draft-reply"))
    return { status: 200, body: found.draft ?? { draft: "" } }
  if (route.endsWith("/send")) {
    sessionStorage.setItem(sentKey(found.ref.thread), "1")
    return { status: 200, body: { state: "sent" } }
  }
  const sent = sessionStorage.getItem(sentKey(found.ref.thread))
  if (sent && found.ref.draft) return gone
  return {
    status: 200,
    body: {
      ...found.row,
      url: "https://mail.google.com/mail/#all/" + found.ref.thread,
      ...(sent ? { state: "answered" } : {}),
    },
  }
}
