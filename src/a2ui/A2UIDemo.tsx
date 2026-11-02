/**
 * Ditto A2UI showcase.
 *
 * Every panel below is produced by feeding REAL A2UI v0.9 messages through the
 * runtime and renderer — not by hand-writing markup. If a scene renders, the
 * protocol path (createSurface → updateComponents → updateDataModel → events)
 * genuinely works.
 *
 * Dev-only; not routed into the production app.
 */

import { createEffect, createMemo, createSignal, For } from "solid-js"
import { useT } from "@/i18n"
import { A2UISurface } from "./render/A2UIRenderer"
import { createSurface } from "./runtime/surface"
import type { A2UIComponent } from "./runtime/types"
import { type GenUICardValue, genUIToA2UI } from "./bridge/genUIBridge"
import { VIEW_SURFACE_CLASS, viewToA2UI } from "./bridge/viewBridge"
import servedViews from "@/components/chat-message/served-views.json"
import { ViewSchema } from "@/components/chat-message/viewProtocol"
import { DITTO_CATALOG_ID } from "./index"

interface Scene {
  title: string
  note: string
  /** Rendered inside a conversation → V2 light chat-card material. */
  conversation?: boolean
  /** A show_* view, which gets the view-only layout rules. */
  view?: boolean
  data: Record<string, unknown>
  components: A2UIComponent[]
}

/**
 * A real `gen_ui` card in backend#2125's validated shape. Everything below is
 * DATA the nested model supplied — the component tree is derived here, on the
 * client, by the bridge. That keeps the backend's security boundary intact
 * while rendering with the full luma vocabulary.
 */
const backendCard: GenUICardValue = {
  kind: "gen_ui",
  inputs: [],
  version: "1",
  uiId: "ui-launch-review",
  placement: "inline",
  presentation: "review",
  state: "approval",
  eyebrow: "Founder Ops",
  title: "Ready to share the launch brief?",
  summary:
    "Sharing notifies six people in Product and posts a link in the thread.",
  sections: [
    {
      type: "facts",
      title: "What will be shared",
      body: "",
      items: [
        {
          id: "f1",
          label: "File",
          value: "Launch brief.pdf",
          description: "",
          status: "ready",
        },
        {
          id: "f2",
          label: "Size",
          value: "2.4 MB",
          description: "",
          status: "ready",
        },
        {
          id: "f3",
          label: "Recipients",
          value: "6 people in Product",
          description: "",
          status: "ready",
        },
      ],
    },
    {
      type: "checklist",
      title: "Pre-flight",
      body: "",
      items: [
        {
          id: "c1",
          label: "Owner confirmed",
          value: "",
          description: "Founder Ops owns this file",
          status: "complete",
        },
        {
          id: "c2",
          label: "Links resolved",
          value: "",
          description: "3 external links checked",
          status: "complete",
        },
        {
          id: "c3",
          label: "Access review",
          value: "",
          description: "Waiting on workspace admin",
          status: "working",
        },
      ],
    },
    {
      type: "progress",
      title: "Indexing attachments",
      body: "",
      items: [
        {
          id: "p1",
          label: "Brief",
          value: "",
          description: "",
          status: "complete",
        },
        {
          id: "p2",
          label: "Appendix",
          value: "",
          description: "",
          status: "complete",
        },
        {
          id: "p3",
          label: "Recording",
          value: "",
          description: "",
          status: "working",
        },
        {
          id: "p4",
          label: "Transcript",
          value: "",
          description: "",
          status: "pending",
        },
      ],
    },
    {
      type: "options",
      title: "Who should get it?",
      body: "You can change this later from the file's sharing settings.",
      items: [
        {
          id: "product",
          label: "Product team",
          value: "",
          description: "6 people",
          status: "ready",
        },
        {
          id: "leads",
          label: "Leads only",
          value: "",
          description: "2 people",
          status: "ready",
        },
        {
          id: "everyone",
          label: "Whole workspace",
          value: "",
          description: "24 people",
          status: "ready",
        },
      ],
    },
  ],
  actions: [
    {
      id: "later",
      label: "Later",
      kind: "respond",
      response: "Save for later",
      style: "secondary",
    },
    {
      id: "send",
      label: "Share it",
      kind: "respond",
      response: "Share the launch brief",
      style: "primary",
    },
  ],
  settingControl: {
    key: "theme",
    label: "Card density",
    current: "comfortable",
    options: [
      { value: "compact", label: "Compact", description: "More on screen." },
      {
        value: "comfortable",
        label: "Comfortable",
        description: "Default spacing.",
      },
      { value: "spacious", label: "Spacious", description: "Easier to scan." },
    ],
  },
}

const bridged = genUIToA2UI(backendCard)

// The backend's own output for one show_<kind> call each, through the view
// bridge — the exact tree a chat answer draws.
const viewScenes: Scene[] = (servedViews as unknown[]).map((raw) => {
  const view = ViewSchema.parse(raw)
  const { components, data } = viewToA2UI(view)
  return {
    title: `View: ${view.type}`,
    conversation: true,
    view: true,
    note: "A show_* tool result from the backend fixture. The model chose the kind and the data; the backend wrote which rows differ, the date words and the trend; the bridge chose every component.",
    data,
    components,
  }
})

const scenes: Scene[] = [
  {
    title: "Backend gen_ui → full luma (the wiring)",
    conversation: true,
    note: "One real backend#2125 card, expanded by the bridge: facts→Table, checklist→List+StatusChip, progress→Progress, options→ChoicePanel, settingControl→RadioGroup, actions→Buttons. The model supplied only data; this tree is derived deterministically on the client.",
    data: bridged.data,
    components: bridged.components,
  },

  ...viewScenes,

  {
    title: "Metric and Timeline",
    conversation: true,
    note: "The two components views added. A trend is a glyph and a word, never a colour; an estimate says so. Timeline dates arrive already in words, with a machine date for <time>.",
    data: {
      steps: [6100, 7200, 5400, 8800, 9214],
      events: [
        {
          when: "Tue, Oct 6, 7:05 AM",
          datetime: "2026-10-06T07:05",
          title: "Fly to Lisbon",
          detail: "TP 1351",
        },
        {
          when: "Sat, Oct 10",
          datetime: "2026-10-10",
          title: "Fly home",
          tone: "caution",
        },
      ],
    },
    components: [
      {
        id: "root",
        component: "Column",
        gap: "lg",
        children: ["metrics", "timeline"],
      },
      {
        id: "metrics",
        component: "Row",
        gap: "lg",
        children: ["steps", "spend"],
      },
      {
        id: "steps",
        component: "Metric",
        weight: 1,
        label: "Steps today",
        value: "9,214",
        detail: "Goal 10,000",
        series: { path: "/steps" },
        trend: "up",
      },
      {
        id: "spend",
        component: "Metric",
        weight: 1,
        label: "Spent this month",
        value: "$1,240",
        trend: "down",
        estimate: true,
      },
      {
        id: "timeline",
        component: "Timeline",
        items: { path: "/events" },
        emptyState: "timelineEmpty",
      },
      {
        id: "timelineEmpty",
        component: "Text",
        variant: "caption",
        text: "No events yet.",
      },
    ],
  },

  {
    title: "Media, files, and citations",
    note: "The model never supplies a URL. `fileId` is looked up in the VIEWER's own files by the host, so an id they cannot access renders inert — as the third row does here, since this demo deliberately supplies no file host. `href` is never fetched on render: no favicon, no preview, no prefetch, so showing a citation cannot tell the linked host who read it. Non-http(s) refuses to render as a link at all.",
    data: {},
    components: [
      {
        id: "root",
        component: "Column",
        gap: "sm",
        children: ["m1", "f1", "f2", "c1", "c2", "c3"],
      },
      {
        id: "m1",
        component: "MediaPlayer",
        fileId: "demo-audio",
        title: "Standup recording",
        transcript: [
          { timeMs: 0, text: "Kicking off — three things today." },
          { timeMs: 62000, text: "Launch brief goes out Thursday." },
        ],
      },
      {
        id: "f1",
        component: "FileRefCard",
        fileId: "demo-doc",
        label: "Launch brief.pdf",
        caption: "Referenced at 1:02",
      },
      {
        id: "f2",
        component: "FileRefCard",
        fileId: "not-your-file",
        label: "Someone else's file",
      },
      {
        id: "c1",
        component: "CitationChip",
        href: "https://a2ui.org/specification/v0_9",
        label: "A2UI specification",
        index: 1,
      },
      {
        id: "c2",
        component: "CitationChip",
        href: "https://www.arxiv.org/abs/1706.03762",
        label: "Attention is all you need",
        index: 2,
      },
      {
        id: "c3",
        component: "CitationChip",
        href: "javascript:alert(1)",
        label: "Blocked scheme",
      },
    ],
  },
  {
    title: "Typography + primitives",
    note: "The DESIGN.md type ramp. Agents choose meaning (display/headline/title/body/label/caption), never size.",
    data: { user: { name: "Alan" } },
    components: [
      {
        id: "root",
        component: "Column",
        gap: "sm",
        children: ["t1", "t2", "t3", "t4", "t5", "t6", "d1", "chips"],
      },
      {
        id: "t1",
        component: "Text",
        variant: "display",
        text: "Everything important, ready when you are.",
      },
      {
        id: "t2",
        component: "Text",
        variant: "headline",
        text: "Hey ${/user/name}, here is what changed.",
      },
      { id: "t3", component: "Text", variant: "title", text: "Founder Ops" },
      {
        id: "t4",
        component: "Text",
        variant: "body",
        text: "Body copy is capped at roughly 68 characters per line so long explanations stay readable on any viewport, exactly as the design system requires.",
      },
      {
        id: "t5",
        component: "Text",
        variant: "label",
        text: "Source",
        uppercase: true,
        tone: "muted",
      },
      {
        id: "t6",
        component: "Text",
        variant: "caption",
        text: "Updated 4 minutes ago",
      },
      { id: "d1", component: "Divider" },
      {
        id: "chips",
        component: "Row",
        gap: "sm",
        children: ["c1", "c2", "c3", "c4", "c5", "c6"],
      },
      { id: "c1", component: "StatusChip", label: "Idle", status: "idle" },
      {
        id: "c2",
        component: "StatusChip",
        label: "Working",
        status: "working",
      },
      {
        id: "c3",
        component: "StatusChip",
        label: "Waiting",
        status: "waiting",
      },
      {
        id: "c4",
        component: "StatusChip",
        label: "Needs approval",
        status: "needs-approval",
      },
      { id: "c5", component: "StatusChip", label: "Done", status: "done" },
      { id: "c6", component: "StatusChip", label: "Failed", status: "failed" },
    ],
  },

  {
    title: "Actions",
    note: "Pill buttons, 44px targets, one primary per region. `tone: destructive` is the only chromatic affordance in the whole catalog.",
    data: {},
    components: [
      {
        id: "root",
        component: "Column",
        gap: "md",
        children: ["r1", "r2", "r3"],
      },
      { id: "r1", component: "Row", gap: "sm", children: ["b1", "b2", "b3"] },
      {
        id: "b1",
        component: "Button",
        label: "Allow contacts",
        variant: "primary",
        action: { event: { name: "allow" } },
      },
      {
        id: "b2",
        component: "Button",
        label: "Not now",
        variant: "secondary",
        action: { event: { name: "deny" } },
      },
      {
        id: "b3",
        component: "Button",
        label: "Learn more",
        variant: "ghost",
        action: { event: { name: "more" } },
      },
      { id: "r2", component: "Row", gap: "sm", children: ["b4", "b5", "b6"] },
      {
        id: "b4",
        component: "Button",
        label: "Remove access",
        variant: "secondary",
        tone: "destructive",
        icon: "lock",
        action: { event: { name: "revoke" } },
      },
      {
        id: "b5",
        component: "Button",
        label: "Saving…",
        variant: "primary",
        busy: true,
        action: { event: { name: "noop" } },
      },
      {
        id: "b6",
        component: "Button",
        label: "Share file",
        variant: "secondary",
        disabled: true,
        disabledReason: "Connect a workspace before sharing outside Life.",
        action: { event: { name: "share" } },
      },
      {
        id: "r3",
        component: "Row",
        gap: "sm",
        children: ["ib1", "ib2", "ib3"],
      },
      {
        id: "ib1",
        component: "IconButton",
        icon: "plus",
        label: "Add",
        variant: "secondary",
        action: { event: { name: "add" } },
      },
      {
        id: "ib2",
        component: "IconButton",
        icon: "search",
        label: "Search",
        action: { event: { name: "search" } },
      },
      {
        id: "ib3",
        component: "IconButton",
        icon: "send",
        label: "Send",
        variant: "primary",
        action: { event: { name: "send" } },
      },
    ],
  },

  {
    title: "Context switching",
    note: "Level one Life/Work with a locked segment, level two real workspace pills. The indicator slides on ease-out-quint and never bounces.",
    data: { context: "life", workspace: "all", tab: "files" },
    components: [
      {
        id: "root",
        component: "Column",
        gap: "md",
        children: ["seg", "pills", "tabs"],
      },
      {
        id: "seg",
        component: "SegmentedControl",
        value: { path: "/context" },
        segments: [
          { id: "life", label: "Life" },
          { id: "work", label: "Work", locked: true },
        ],
        action: { event: { name: "switch_context" } },
      },
      {
        id: "pills",
        component: "FilterPills",
        value: { path: "/workspace" },
        pills: [
          { id: "all", label: "All", count: 12 },
          { id: "personal", label: "Personal", count: 8 },
          { id: "shared", label: "Shared with me", count: 3 },
          { id: "sharedout", label: "Shared", count: 1 },
        ],
        action: { event: { name: "filter" } },
      },
      {
        id: "tabs",
        component: "Tabs",
        value: { path: "/tab" },
        tabs: [
          { id: "files", label: "Files", child: "tabFiles" },
          { id: "people", label: "People", child: "tabPeople" },
        ],
        action: { event: { name: "tab" } },
      },
      {
        id: "tabFiles",
        component: "Text",
        variant: "body",
        text: "Real filters over real content — never decorative tabs.",
      },
      {
        id: "tabPeople",
        component: "Text",
        variant: "body",
        text: "Contacts, invites, and discovery populate this surface.",
      },
    ],
  },

  {
    title: "Lists + identity",
    note: "The workhorse row. Border-led, full tonal selection, no coloured side stripe. `List` templates over bound data and requires an empty state.",
    data: {
      chats: [
        {
          name: "Founder Ops",
          last: "Drive access memo and launch decisions",
          when: "4:29",
        },
        {
          name: "Image Gallery QA",
          last: "Verify image loading and scroll stability",
          when: "4:12",
        },
        {
          name: "Main Ditto",
          last: "Pinned for onboarding and next steps",
          when: "Mon",
        },
      ],
    },
    components: [
      { id: "root", component: "Column", gap: "md", children: ["sec"] },
      {
        id: "sec",
        component: "Section",
        eyebrow: "Chats",
        title: "Life",
        child: "list",
        action: "secBtn",
      },
      {
        id: "secBtn",
        component: "Button",
        label: "Create",
        variant: "ghost",
        icon: "plus",
        action: { event: { name: "create" } },
      },
      {
        id: "list",
        component: "List",
        items: { path: "/chats" },
        template: "rowTpl",
        emptyState: "empty",
      },
      {
        id: "rowTpl",
        component: "ListRow",
        title: "${name}",
        subtitle: "${last}",
        meta: "${when}",
        leading: "rowAvatar",
        action: { event: { name: "open_chat" } },
      },
      { id: "rowAvatar", component: "Avatar", name: "${name}", size: "md" },
      {
        id: "empty",
        component: "EmptyState",
        icon: "chat",
        title: "No chats yet",
        body: "Start a conversation and it will appear here.",
      },
    ],
  },

  {
    title: "Decision deck",
    conversation: true,
    note: "Swipe right acts, swipe left saves the deck — and both gestures ALWAYS have the visible buttons below, per the accessibility rule.",
    data: {},
    components: [
      { id: "root", component: "Column", gap: "md", children: ["deck"] },
      {
        id: "deck",
        component: "DecisionDeck",
        cards: ["dc1", "dc2", "dc3"],
        onAct: { event: { name: "deck_act" } },
        onSaveDeck: { event: { name: "deck_save" } },
      },
      {
        id: "dc1",
        component: "DecisionCard",
        source: "Founder Ops · 3 cards",
        status: "needs-approval",
        title: "Send the launch brief to the product team?",
        body: "Launch brief.pdf is ready. Sending shares it with 6 people in Product and posts a link in the thread.",
        primaryAction: "dc1a",
        secondaryAction: "dc1b",
      },
      {
        id: "dc1a",
        component: "Button",
        label: "Send it",
        variant: "primary",
        action: { event: { name: "send_brief" } },
      },
      {
        id: "dc1b",
        component: "Button",
        label: "Later",
        variant: "secondary",
        action: { event: { name: "later" } },
      },
      {
        id: "dc2",
        component: "DecisionCard",
        source: "Files · organisation",
        status: "needs-approval",
        title: "Group 14 loose files into Launch?",
        body: "Creates one folder and moves 14 files. Reversible from Files for 30 days.",
        primaryAction: "dc2a",
        secondaryAction: "dc2b",
      },
      {
        id: "dc2a",
        component: "Button",
        label: "Organise",
        variant: "primary",
        action: { event: { name: "organise" } },
      },
      {
        id: "dc2b",
        component: "Button",
        label: "Skip",
        variant: "secondary",
        action: { event: { name: "skip" } },
      },
      {
        id: "dc3",
        component: "DecisionCard",
        source: "Connections",
        status: "waiting",
        title: "Reconnect Google Calendar?",
        body: "The token expired yesterday, so scheduling suggestions are paused until it is renewed.",
        primaryAction: "dc3a",
        secondaryAction: "dc3b",
      },
      {
        id: "dc3a",
        component: "Button",
        label: "Reconnect",
        variant: "primary",
        action: { event: { name: "reconnect" } },
      },
      {
        id: "dc3b",
        component: "Button",
        label: "Not now",
        variant: "secondary",
        action: { event: { name: "skip" } },
      },
    ],
  },

  {
    title: "Generative mini-app",
    conversation: true,
    note: "ChoicePanel: one headline, up to FOUR options (schema-enforced), and an honest selected state carrying a check glyph, not colour alone.",
    data: { setup: { choice: "" } },
    components: [
      { id: "root", component: "Column", gap: "md", children: ["choice"] },
      {
        id: "choice",
        component: "ChoicePanel",
        headline: "What should Ditto set up first?",
        context: "You can change this at any time — nothing is locked in.",
        selectedId: { path: "/setup/choice" },
        options: [
          {
            id: "people",
            label: "People",
            description: "Keep up with conversations and follow-ups.",
            icon: "people",
          },
          {
            id: "files",
            label: "Files",
            description: "Organise personal and shared work.",
            icon: "folder",
          },
          {
            id: "meetings",
            label: "Meetings",
            description: "Capture decisions and next steps.",
            icon: "calendar",
          },
          {
            id: "actions",
            label: "Actions",
            description: "Turn incoming context into work.",
            icon: "check",
          },
        ],
        action: { event: { name: "choose_intent" } },
      },
    ],
  },

  {
    title: "Permission",
    conversation: true,
    note: "Every field is mandatory. `preview` must be product-shaped UI showing the data in use — a decorative mark is explicitly insufficient.",
    data: {},
    components: [
      { id: "root", component: "Column", gap: "md", children: ["perm"] },
      {
        id: "perm",
        component: "PermissionCard",
        title: "Find people you already know",
        benefit:
          "Ditto matches contacts already on your device so you can message them without searching.",
        dataUsed: "Names and phone numbers, matched locally.",
        processing:
          "Matching runs on your device. Matches are stored in your graph.",
        preview: "permPreview",
        allowAction: "permAllow",
        denyAction: "permDeny",
      },
      {
        id: "permPreview",
        component: "Column",
        gap: "none",
        children: ["pp1", "ppd", "pp2"],
      },
      {
        id: "pp1",
        component: "ListRow",
        title: "Seby Rubino",
        subtitle: "On Ditto · @seby",
        leading: "ppa1",
      },
      { id: "ppa1", component: "Avatar", name: "Seby Rubino", size: "sm" },
      { id: "ppd", component: "Divider" },
      {
        id: "pp2",
        component: "ListRow",
        title: "Omar Barazanji",
        subtitle: "Invite to Ditto",
        leading: "ppa2",
      },
      { id: "ppa2", component: "Avatar", name: "Omar Barazanji", size: "sm" },
      {
        id: "permAllow",
        component: "Button",
        label: "Allow contacts",
        variant: "primary",
        action: { event: { name: "allow_contacts" } },
      },
      {
        id: "permDeny",
        component: "Button",
        label: "Not now",
        variant: "secondary",
        action: { event: { name: "deny_contacts" } },
      },
    ],
  },

  {
    title: "What's Next",
    conversation: true,
    note: "One item at a time with source, status, and consequence. Autoplay always draws a visible countdown plus pause and defer.",
    data: {},
    components: [
      { id: "root", component: "Column", gap: "md", children: ["wn1", "wn2"] },
      {
        id: "wn1",
        component: "WhatsNextItem",
        source: "Founder Ops",
        status: "needs-approval",
        title: "Launch brief is ready for review",
        consequence:
          "Opening marks it seen and notifies the two reviewers waiting on it.",
        countdownSeconds: 30,
        openAction: { event: { name: "open_item" } },
        deferAction: { event: { name: "defer_item" } },
      },
      {
        id: "wn2",
        component: "WhatsNextItem",
        source: "Files",
        status: "done",
        title: "Weekly summary generated",
        consequence:
          "Saved to Files › Reports and linked in the source thread.",
        resultUrl: "https://example.com/result",
        openAction: { event: { name: "open_result" } },
      },
    ],
  },

  {
    title: "Composer + forms",
    note: "The one composer grammar: plus-left, text-centre, send-right. Send stays disabled while empty. No property can reorder it.",
    data: {
      draft: "",
      form: { name: "", email: "" },
      notify: true,
      revoke: true,
      agree: false,
    },
    components: [
      {
        id: "root",
        component: "Column",
        gap: "md",
        children: ["comp", "f1", "f2", "sw1", "sw2", "cb"],
      },
      {
        id: "comp",
        component: "Composer",
        value: { path: "/draft" },
        placeholder: "Message Ditto",
        onSend: { event: { name: "send_message" } },
        onPlus: { event: { name: "open_plus" } },
      },
      {
        id: "f1",
        component: "TextField",
        label: "Full name",
        value: { path: "/form/name" },
        placeholder: "Your name",
        hint: "Shown to people you share with.",
      },
      {
        id: "f2",
        component: "TextField",
        label: "Email",
        type: "email",
        value: { path: "/form/email" },
        placeholder: "you@example.com",
        checks: [
          {
            call: "required",
            args: { value: { path: "/form/email" } },
            message: "Email is required.",
          },
          {
            call: "email",
            args: { value: { path: "/form/email" } },
            message: "Enter a valid email address.",
          },
        ],
      },
      {
        id: "sw1",
        component: "Switch",
        label: "Proactive updates",
        value: { path: "/notify" },
        action: { event: { name: "toggle_notify" } },
      },
      {
        id: "sw2",
        component: "Switch",
        label: "Contacts access",
        value: { path: "/revoke" },
        tone: "destructive",
        action: { event: { name: "toggle_contacts" } },
      },
      {
        id: "cb",
        component: "CheckBox",
        label: "Also add to What's Next",
        value: { path: "/agree" },
      },
    ],
  },

  {
    title: "Feedback + honest states",
    note: "Thinking runs only while reasoning happens; the sweep loader is for waits over 2.5s. Empty states explain how the surface populates.",
    data: { progress: 62 },
    components: [
      {
        id: "root",
        component: "Column",
        gap: "lg",
        children: ["row1", "prog", "callout", "calloutD", "empty", "skel"],
      },
      { id: "row1", component: "Row", gap: "xl", children: ["think", "load"] },
      { id: "think", component: "ThinkingIndicator", label: "Remembering…" },
      { id: "load", component: "LoaderSweep", label: "Loading your memories" },
      {
        id: "prog",
        component: "Progress",
        value: { path: "/progress" },
        label: "Indexing files",
      },
      {
        id: "callout",
        component: "Callout",
        icon: "lock",
        title: "Your context stays yours",
        body: "Ditto explains every permission before asking, and connections can be removed at any time.",
      },
      {
        id: "calloutD",
        component: "Callout",
        tone: "destructive",
        icon: "lock",
        title: "Google Calendar disconnected",
        body: "The token expired. Scheduling suggestions are paused until you reconnect.",
      },
      {
        id: "empty",
        component: "EmptyState",
        icon: "people",
        title: "No friends yet",
        body: "Invite someone or allow contacts, and the people you already know will appear here.",
        action: "emptyBtn",
      },
      {
        id: "emptyBtn",
        component: "Button",
        label: "Invite a friend",
        variant: "primary",
        action: { event: { name: "invite" } },
      },
      { id: "skel", component: "Skeleton", shape: "row", count: 2 },
    ],
  },

  {
    title: "Activity island + sheet",
    note: "The island reports real current state without consuming a toolbar row. The sheet floats with Overlay Lift and never creates a second nav shell.",
    data: { islandOpen: true, sheetOpen: false },
    components: [
      {
        id: "root",
        component: "Column",
        gap: "md",
        children: ["island", "openSheet", "sheet"],
      },
      {
        id: "island",
        component: "ActivityIsland",
        activity: "Generating weekly summary",
        status: "working",
        expanded: { path: "/islandOpen" },
        detail: "islandDetail",
        action: "islandBtn",
      },
      {
        id: "islandBtn",
        component: "IconButton",
        icon: "more",
        label: "Details",
        action: { event: { name: "island_more" } },
      },
      {
        id: "islandDetail",
        component: "Column",
        gap: "sm",
        children: ["idText", "idProg"],
      },
      {
        id: "idText",
        component: "Text",
        variant: "body",
        text: "Reading 14 files from Founder Ops. You can keep working — this continues in the background.",
      },
      { id: "idProg", component: "Progress", value: 62, label: "Summarising" },
      {
        id: "openSheet",
        component: "Button",
        label: "Open create sheet",
        variant: "secondary",
        action: { functionCall: { call: "openSheet" } },
      },
      {
        id: "sheet",
        component: "Sheet",
        title: "Create",
        open: { path: "/sheetOpen" },
        child: "sheetBody",
        onClose: { event: { name: "close_sheet" } },
      },
      {
        id: "sheetBody",
        component: "Column",
        gap: "none",
        children: ["sh1", "shd1", "sh2", "shd2", "sh3"],
      },
      {
        id: "sh1",
        component: "ListRow",
        title: "New chat",
        subtitle: "Start a conversation with Ditto",
        leading: "shi1",
        action: { event: { name: "new_chat" } },
      },
      { id: "shi1", component: "Icon", name: "chat" },
      { id: "shd1", component: "Divider" },
      {
        id: "sh2",
        component: "ListRow",
        title: "New file",
        subtitle: "Document, upload, or scan",
        leading: "shi2",
        action: { event: { name: "new_file" } },
      },
      { id: "shi2", component: "Icon", name: "doc" },
      { id: "shd2", component: "Divider" },
      {
        id: "sh3",
        component: "ListRow",
        title: "Invite friend",
        subtitle: "Share a private invite link",
        leading: "shi3",
        action: { event: { name: "invite" } },
      },
      { id: "shi3", component: "Icon", name: "people" },
    ],
  },

  {
    title: "Brand: wordmark + pixel-water grid",
    note: "DESIGN.md's launch surface. The field flows, the wordmark assembles (dots, then strokes left to right, then the O closes), and it FREEZES rather than looping — with the real composer settling over it, not a Begin button.",
    data: { draft: "Hey Ditto, let's get started." },
    components: [
      {
        id: "root",
        component: "Column",
        gap: "lg",
        children: ["wave", "marks"],
      },
      {
        id: "wave",
        component: "BrandWave",
        variant: "banner",
        child: "launchComposer",
      },
      {
        id: "launchComposer",
        component: "Composer",
        value: { path: "/draft" },
        placeholder: "Message Ditto",
        onSend: { event: { name: "send_first_prompt" } },
        onPlus: { event: { name: "open_plus" } },
      },
      {
        id: "marks",
        component: "Row",
        gap: "xl",
        align: "center",
        children: ["wmLg", "wmMd", "wmSm"],
      },
      {
        id: "wmLg",
        component: "Wordmark",
        size: "lg",
        animateIn: true,
        wink: true,
      },
      { id: "wmMd", component: "Wordmark", size: "md" },
      { id: "wmSm", component: "Wordmark", size: "sm" },
    ],
  },

  {
    title: "Basecoat luma: data, disclosure, and form vocabulary",
    note: "The rest of the luma component set exposed to agents: table, accordion, select, radio group, badge, kbd, button group, and breadcrumb — each with a description telling the agent when NOT to reach for it.",
    data: {
      plan: "team",
      scope: "workspace",
      usage: [
        { file: "Launch brief.pdf", owner: "Founder Ops", size: "2.4 MB" },
        { file: "Q3 roadmap.md", owner: "Product", size: "88 KB" },
        { file: "Design review.mov", owner: "Design", size: "412 MB" },
      ],
    },
    components: [
      {
        id: "root",
        component: "Column",
        gap: "lg",
        children: ["crumbs", "badges", "table", "acc", "sel", "radio", "bg"],
      },
      {
        id: "crumbs",
        component: "Breadcrumb",
        items: [
          { id: "org", label: "Omni Aura" },
          { id: "ws", label: "Founder Ops" },
          { id: "folder", label: "Launch" },
        ],
        action: { event: { name: "navigate" } },
      },
      {
        id: "badges",
        component: "Row",
        gap: "sm",
        children: ["bd1", "bd2", "bd3", "kbd"],
      },
      { id: "bd1", component: "Badge", label: "12 files" },
      { id: "bd2", component: "Badge", label: "Shared", variant: "outline" },
      {
        id: "bd3",
        component: "Badge",
        label: "2 failed",
        variant: "destructive",
      },
      { id: "kbd", component: "Kbd", keys: ["Cmd", "K"] },
      {
        id: "table",
        component: "Table",
        caption: "Files in this folder with owner and size",
        columns: [
          { key: "file", label: "File" },
          { key: "owner", label: "Owner" },
          { key: "size", label: "Size", align: "end" },
        ],
        rows: { path: "/usage" },
        emptyState: "tableEmpty",
      },
      {
        id: "tableEmpty",
        component: "EmptyState",
        icon: "folder",
        title: "No files",
        body: "Upload or create a file and it will appear here.",
      },
      {
        id: "acc",
        component: "Accordion",
        items: [
          { id: "steps", label: "How Ditto did this", child: "accBody" },
          { id: "raw", label: "Raw agent output", child: "accRaw" },
        ],
      },
      {
        id: "accBody",
        component: "Text",
        variant: "body",
        text: "Read 14 files, extracted decisions and owners, then grouped them by thread. Technical detail stays collapsed by default.",
      },
      {
        id: "accRaw",
        component: "Text",
        variant: "caption",
        text: "tool=files.search q='launch brief' → 14 results",
      },
      {
        id: "sel",
        component: "Select",
        label: "Default workspace",
        value: { path: "/plan" },
        hint: "More than four options, so a Select beats a ChoicePanel here.",
        options: [
          { value: "personal", label: "Personal" },
          { value: "team", label: "Founder Ops" },
          { value: "design", label: "Design" },
          { value: "eng", label: "Engineering" },
          { value: "ops", label: "Operations" },
        ],
        action: { event: { name: "set_workspace" } },
      },
      {
        id: "radio",
        component: "RadioGroup",
        label: "Who can open this file",
        value: { path: "/scope" },
        options: [
          {
            value: "private",
            label: "Only me",
            description: "Nobody else can open it.",
          },
          {
            value: "workspace",
            label: "Founder Ops",
            description: "Everyone in the workspace.",
          },
          {
            value: "link",
            label: "Anyone with the link",
            description: "No sign-in required.",
          },
        ],
        action: { event: { name: "set_scope" } },
      },
      {
        id: "bg",
        component: "ButtonGroup",
        children: ["bgb1", "bgb2", "bgb3"],
      },
      {
        id: "bgb1",
        component: "Button",
        label: "Open",
        variant: "secondary",
        action: { event: { name: "open" } },
      },
      {
        id: "bgb2",
        component: "Button",
        label: "Share",
        variant: "secondary",
        action: { event: { name: "share" } },
      },
      {
        id: "bgb3",
        component: "Button",
        label: "Remove",
        variant: "secondary",
        tone: "destructive",
        action: { event: { name: "remove" } },
      },
    ],
  },

  {
    title: "Guardrails",
    note: "What the renderer does with malformed agent output: nested cards are rejected, unknown components and dangling ids surface a contained error instead of vanishing.",
    data: {},
    components: [
      {
        id: "root",
        component: "Column",
        gap: "md",
        children: ["okCard", "badCard", "unknown", "dangling"],
      },
      { id: "okCard", component: "Card", child: "okText" },
      {
        id: "okText",
        component: "Text",
        variant: "body",
        text: "A valid card with a non-card child.",
      },
      { id: "badCard", component: "Card", child: "innerCard" },
      { id: "innerCard", component: "Card", child: "innerText" },
      {
        id: "innerText",
        component: "Text",
        variant: "body",
        text: "never rendered",
      },
      { id: "unknown", component: "MarketingHeroGradient", text: "off-brand" },
      { id: "dangling", component: "Card", child: "does-not-exist" },
    ],
  },
]

function ScenePanel(props: { scene: Scene }) {
  const [log, setLog] = createSignal<string[]>([])
  const surface = createSurface({
    onEvent: (event) =>
      setLog((l) => [
        `${event.name}${
          Object.keys(event.context ?? {}).length
            ? ` ${JSON.stringify(event.context)}`
            : ""
        }`,
        ...l.slice(0, 2),
      ]),
    functions: {
      // Local function demonstrating client-side handling with no round-trip.
      openSheet: () => surface.setData("/sheetOpen", true),
      // A view's follow-up fills the chat composer; here it is logged.
      fillComposer: (args) =>
        setLog((l) => [
          `fillComposer ${JSON.stringify(args)}`,
          ...l.slice(0, 2),
        ]),
    },
  })

  // Drive the surface exactly the way an agent would.
  surface.apply({
    version: "v0.9",
    createSurface: {
      surfaceId: `demo-${props.scene.title}`,
      catalogId: DITTO_CATALOG_ID,
      sendDataModel: true,
    },
  })
  for (const [key, value] of Object.entries(props.scene.data)) {
    surface.apply({
      version: "v0.9",
      updateDataModel: { surfaceId: "demo", path: `/${key}`, value },
    })
  }
  surface.apply({
    version: "v0.9",
    updateComponents: { surfaceId: "demo", components: props.scene.components },
  })

  return (
    <div style={{ position: "relative" }}>
      <A2UISurface
        surface={surface}
        conversation={props.scene.conversation}
        class={
          props.scene.view ? `dt-pad-md ${VIEW_SURFACE_CLASS}` : "dt-pad-md"
        }
      />
      <div class="ditto-a2ui portal-scope">
        <div
          class="dt-pad-md dt-col dt-gap-xs"
          style={{ "border-top": "1px solid var(--border)" }}
        >
          <span class="dt-label dt-uppercase dt-muted">Events → agent</span>
          <For
            each={log()}
            fallback={
              <span class="dt-caption">No events yet — interact above.</span>
            }
          >
            {(entry) => <span class="dt-caption">{entry}</span>}
          </For>
        </div>
      </div>
    </div>
  )
}

/**
 * Side-by-side light/dark.
 *
 * Both the V2 tokens (`html:not(.dark)`) and luma's own dark rules
 * (`html.dark .input[role=switch]`) key off the ROOT element, so a per-panel
 * class cannot theme them. Each column is therefore a real iframe of this same
 * page with `?theme=`, giving it its own `html` — the production mechanism,
 * with zero duplicated token values.
 */
function ThemeFrame(props: { theme: "light" | "dark" }) {
  return (
    <iframe
      src={`?theme=${props.theme}&embed=1`}
      title={`${props.theme} shell`}
      style={{
        width: "100%",
        height: "100%",
        border: "0",
        display: "block",
      }}
    />
  )
}

export default function A2UIDemo() {
  const t = useT()
  const translatedScenes = createMemo(() => {
    const current = genUIToA2UI(backendCard, t)
    return [
      { ...scenes[0]!, data: current.data, components: current.components },
      ...scenes.slice(1),
    ]
  })
  const params = new URLSearchParams(window.location.search)
  const embedded = params.get("embed") === "1"
  const forced = params.get("theme")

  // V2 is dark-first; light is `html:not(.dark)`.
  const [dark, setDark] = createSignal(forced ? forced === "dark" : true)
  createEffect(dark, (value) => {
    document.documentElement.classList.toggle("dark", value)
  })

  // The outer page is just a splitter; the panes do the rendering.
  if (!embedded) {
    return (
      <div
        style={{
          display: "grid",
          "grid-template-columns": "repeat(auto-fit, minmax(420px, 1fr))",
          height: "100vh",
        }}
      >
        <ThemeFrame theme="light" />
        <ThemeFrame theme="dark" />
      </div>
    )
  }

  return (
    <div
      class="product-shell"
      style={{
        "min-height": "100vh",
        // The --app-* tokens are scoped to this shell, so the page background
        // must come from here rather than from body.
        background: "var(--app-canvas)",
        color: "var(--app-ink)",
      }}
    >
      <button
        type="button"
        onClick={() => setDark((d) => !d)}
        aria-label="Toggle shell theme"
        style={{
          position: "fixed",
          top: "16px",
          right: "16px",
          "z-index": 50,
          "min-height": "36px",
          padding: "0 14px",
          "border-radius": "999px",
          border: "1px solid var(--app-line)",
          background: "var(--app-surface)",
          color: "var(--app-ink)",
          font: "600 12px -apple-system, BlinkMacSystemFont, sans-serif",
          cursor: "pointer",
        }}
      >
        {dark() ? "Dark" : "Light"} shell
      </button>
      <header
        style={{
          padding: "32px 24px 16px",
          color: "var(--app-ink)",
          "font-family": "-apple-system, BlinkMacSystemFont, sans-serif",
        }}
      >
        <h1 style={{ margin: 0, "font-size": "1.5rem", "font-weight": 700 }}>
          Ditto × A2UI
        </h1>
        <p
          style={{
            margin: "6px 0 0",
            color: "#a4a4a4",
            "font-size": "0.875rem",
          }}
        >
          {scenes.length} scenes rendered from real A2UI v0.9 messages through
          the Ditto catalog, the Basecoat (luma) renderer, and the V2 token
          system. Dark-first like the shell. Toggle to check light. Scenes
          marked as conversation objects take V2's light card material in both
          themes.
        </p>
      </header>

      <For each={translatedScenes()}>
        {(scene) => (
          <section style={{ "margin-bottom": "24px" }}>
            <div
              style={{
                padding: "8px 24px",
                color: "var(--app-ink)",
                "font-family": "-apple-system, BlinkMacSystemFont, sans-serif",
              }}
            >
              <h2
                style={{
                  margin: 0,
                  "font-size": "0.8125rem",
                  "font-weight": 600,
                  "text-transform": "uppercase",
                  "letter-spacing": "0.08em",
                }}
              >
                {scene.title}
              </h2>
              <p
                style={{
                  margin: "4px 0 0",
                  color: "var(--app-muted)",
                  "font-size": "0.8125rem",
                  "max-width": "80ch",
                }}
              >
                {scene.note}
              </p>
            </div>
            <ScenePanel scene={scene} />
          </section>
        )}
      </For>
    </div>
  )
}
