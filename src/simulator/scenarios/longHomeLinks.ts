/**
 * `?scenario=long-links`: Home's Links module with titles, refs, URLs and
 * sender names that do not fit a phone (DITTO-2557).
 *
 * On an iPhone the module made Home wider than the screen: a Slack archive
 * link with no fetched title renders its host + path as one unbroken token,
 * and a nowrap title like that sized the module's grid column to its full
 * width. The default fixtures all have short titles, so nothing exercised it.
 * Rows cover every branch of a row: fetched title vs URL-derived title, a
 * ref line, unread, mention count, a long sender, and the dismiss button.
 */
export type HomeLinkFixture = (
  id: string,
  url: string,
  provider: string,
  kind: string,
  ref: string,
  hours: number,
  extra?: Record<string, unknown>
) => Record<string, unknown>

/** Marks the scenario's rows so a probe can require that they rendered. */
export const LONG_HOME_LINK_IDS = ["101", "102", "103", "104", "105", "106"]

/**
 * A recent document whose title is one unbroken token. Home's documents list
 * sits in a grid shaped like the Links one, so it gets the same phone check.
 * Newer than every default fixture, so it is first in Home's five documents.
 */
export const LONG_HOME_DOCUMENT = {
  id: "sim-long-home-document",
  path: "notes/Q4_planning_offsite_notes_final_FINAL_v12_with_everyones_comments_merged_2026-11-07.md",
  title:
    "Q4_planning_offsite_notes_final_FINAL_v12_with_everyones_comments_merged_2026-11-07",
  updatedAt: "2026-10-01T00:00:00.000Z",
}

export function longHomeLinks(link: HomeLinkFixture) {
  return {
    recent: [
      // No preview and no ref: the title is the URL's host + path.
      link(
        "101",
        "https://heyditto.slack.com/archives/C08QW3RTY7ZK/p1762560431227839?thread_ts=1762560012.112939&cid=C08QW3RTY7ZK",
        "slack",
        "message",
        "",
        1,
        { senderName: "Omar" }
      ),
      // A fetched title with no spaces in its longest token, plus a ref line.
      link(
        "102",
        "https://github.com/ditto-assistant/backend/pull/4403",
        "github",
        "pull_request",
        "ditto-assistant/backend #4403",
        3,
        {
          preview: {
            title:
              "fix(router):replay_redacted_thinking_blocks_across_multi_round_tool_use_without_signature_drift",
            siteName: "GitHub",
          },
          mentionCount: 12,
        }
      ),
      // A preview title that is itself a long URL.
      link(
        "103",
        "https://docs.google.com/document/d/1QpZx7vR3kLmN8bT2wYc5HjF0aSdEgUi9oPlKjHgFdSa/edit?tab=t.0#heading=h.4k2n9x0p1q7r",
        "google_docs",
        "document",
        "",
        9,
        {
          preview: {
            title:
              "https://docs.google.com/document/d/1QpZx7vR3kLmN8bT2wYc5HjF0aSdEgUi9oPlKjHgFdSa/edit",
          },
          senderName: "Bartholomew-Alexandria Featherstonehaugh-Worthington",
        }
      ),
    ],
    missed: [
      // Unread, dismissible, URL-derived title from an unknown host.
      link(
        "104",
        "https://observability.internal-tools.example-company-with-a-long-domain.com/dashboards/d/a8f3k2m9x7q1w5e4r6t8y0u2i4o6p8/inference-latency-p99-by-provider-and-region",
        "web",
        "link",
        "",
        30,
        {
          unread: true,
          source: "telegram",
          senderName: "Sam",
          mentionCount: 3,
        }
      ),
      // A ref that is longer than a phone row.
      link(
        "105",
        "https://omniaura-team.atlassian.net/browse/DITTO-2557",
        "jira",
        "issue",
        "DITTO-2557-mobile-home-links-overflow-make-the-page-wider-than-the-viewport",
        48,
        {
          preview: { title: "Mobile: Links module overflows Home" },
          source: "whatsapp",
          senderName: "Peyton",
        }
      ),
      // An ordinary short row next to the long ones.
      link(
        "106",
        "https://linear.app/ditto/issue/ENG-77/short",
        "linear",
        "issue",
        "ENG-77",
        72,
        { source: "slack", senderName: "Alex" }
      ),
    ],
  }
}
