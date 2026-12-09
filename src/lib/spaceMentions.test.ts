import { describe, expect, it } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import {
  addComposerMention,
  serializeComposerMentions,
  spaceMentionToken,
} from "@/lib/contextMentions"
import {
  decorateContextMentionsForMarkdown,
  resolveContextMentionDisplay,
} from "@/lib/contextMentionPresentation"
import {
  mentionAllowedByPolicy,
  mentionToolPolicy,
} from "@/lib/mentionToolPolicy"
import {
  buildSpaceMentionOptions,
  rehydrateSpaceMentions,
  removeSpaceMentionFromText,
  resolveSpaceScopeChipInfo,
} from "@/lib/spaceMentions"

const labels = {
  currentLabel: "Current",
  readOnlyLabel: "Read-only",
  personalDetail: "Personal space",
  companyDetail: "Company space",
  sharedDetail: "Shared space",
}

const sampleGraphs: AccessibleKnowledgeGraph[] = [
  {
    alias: "main",
    kgID: "user_memories_u1",
    isMain: true,
    isCompanyMain: false,
    appID: "",
    graphSlug: "main",
    mode: "personal",
    role: "owner",
    canRead: true,
    canWrite: true,
    name: "Personal Space",
    owned: true,
  },
  {
    alias: "omniaura/ditto/crm",
    kgID: "app_crm_owner1",
    isMain: false,
    isCompanyMain: false,
    appID: "crm",
    graphSlug: "crm",
    graphPath: "ditto/crm",
    mode: "company",
    role: "editor",
    canRead: true,
    canWrite: true,
    name: "CRM",
    owned: false,
    companyID: "comp-1",
    companySlug: "omniaura",
    companyName: "Omni Aura",
  },
  {
    alias: "shared-readonly",
    kgID: "app_ro_owner2",
    isMain: false,
    isCompanyMain: false,
    appID: "shared-readonly",
    graphSlug: "reports",
    mode: "shared",
    role: "viewer",
    canRead: true,
    canWrite: false,
    name: "Quarterly Reports",
    owned: false,
  },
]

describe("spaceMentions", () => {
  it("offers only readable spaces and marks read-only spaces clearly", () => {
    const unreadable: AccessibleKnowledgeGraph = {
      ...sampleGraphs[1]!,
      kgID: "app_secret_other",
      alias: "secret/crm",
      canRead: false,
    }
    const options = buildSpaceMentionOptions(
      [...sampleGraphs, unreadable],
      { kgID: "", mode: "personal" },
      labels
    )
    expect(options.map((o) => o.contextMention?.id)).toEqual([
      "main",
      "omniaura/ditto/crm",
      "shared-readonly",
    ])
    expect(options[0]?.trailing).toBe("Current")
    expect(options[1]?.token).toBe("@space:omniaura/ditto/crm")
    expect(options[2]?.trailing).toBe("Read-only")
  })

  it("restricts offered spaces to the same company when chatting inside a company space", () => {
    const options = buildSpaceMentionOptions(
      sampleGraphs,
      { kgID: "app_other_owner1", mode: "company", companyID: "comp-1" },
      labels
    )
    expect(options.map((o) => o.contextMention?.id)).toEqual([
      "omniaura/ditto/crm",
    ])
  })

  it("rehydrates unique short handles like @crm and @ditto/crm without guessing ambiguous or unknown handles", () => {
    const shortHit = rehydrateSpaceMentions(
      "Check Leadpoet leads in @crm",
      sampleGraphs,
      { kgID: "", mode: "personal" },
      new Set()
    )
    expect(shortHit).toHaveLength(1)
    expect(shortHit[0]?.mention).toEqual({
      type: "space",
      id: "omniaura/ditto/crm",
      token: "@space:omniaura/ditto/crm",
    })

    const pathHit = rehydrateSpaceMentions(
      "Check @ditto/crm pipeline",
      sampleGraphs,
      { kgID: "", mode: "personal" },
      new Set()
    )
    expect(pathHit).toHaveLength(1)
    expect(pathHit[0]?.mention.id).toBe("omniaura/ditto/crm")

    // Unknown handle is not treated as a space.
    expect(
      rehydrateSpaceMentions(
        "Check @doesnotexist leads",
        sampleGraphs,
        { kgID: "", mode: "personal" },
        new Set()
      )
    ).toEqual([])

    // Ambiguous handle matching two readable spaces falls back cleanly.
    const dupCrm: AccessibleKnowledgeGraph = {
      ...sampleGraphs[1]!,
      kgID: "app_crm_2_owner2",
      alias: "acme/crm",
      appID: "crm-2",
      graphSlug: "crm",
      graphPath: "crm",
      companyID: "comp-2",
      companySlug: "acme",
    }
    expect(
      rehydrateSpaceMentions(
        "Check @crm leads",
        [...sampleGraphs, dupCrm],
        { kgID: "", mode: "personal" },
        new Set()
      )
    ).toEqual([])

    // Agent name collision falls back to agent behavior.
    expect(
      rehydrateSpaceMentions(
        "Ask @crm for updates",
        sampleGraphs,
        { kgID: "", mode: "personal" },
        new Set(["crm"])
      )
    ).toEqual([])
  })

  it("replaces an existing space mention when selecting another space and removes cleanly", () => {
    const first = {
      displayToken: "@omniaura/ditto/crm",
      mention: {
        type: "space" as const,
        id: "omniaura/ditto/crm",
        token: spaceMentionToken("omniaura/ditto/crm"),
      },
    }
    const second = {
      displayToken: "@shared-readonly",
      mention: {
        type: "space" as const,
        id: "shared-readonly",
        token: spaceMentionToken("shared-readonly"),
      },
    }
    const replaced = addComposerMention([first], second)
    expect(replaced).toHaveLength(1)
    expect(replaced[0]?.mention.id).toBe("shared-readonly")

    expect(
      serializeComposerMentions("Check @omniaura/ditto/crm leads", [first])
    ).toBe("Check @space:omniaura/ditto/crm leads")
    expect(
      removeSpaceMentionFromText(
        "Check @omniaura/ditto/crm leads",
        "@omniaura/ditto/crm"
      )
    ).toBe("Check leads")

    const chip = resolveSpaceScopeChipInfo(second, sampleGraphs)
    expect(chip.label).toBe("Quarterly Reports")
    expect(chip.canWrite).toBe(false)
  })

  it("formats and decorates @space tokens in message presentation", () => {
    const display = resolveContextMentionDisplay("space", "omniaura/ditto/crm")
    expect(display.label).toBe("@omniaura/ditto/crm")
    expect(display.accessibleLabel).toBe("Space: @omniaura/ditto/crm")
    expect(
      decorateContextMentionsForMarkdown(
        "Review @space:omniaura/ditto/crm leads"
      )
    ).toBe(
      "Review [omniaura/ditto/crm](ditto-context://space/omniaura/ditto/crm) leads"
    )
    expect(spaceMentionToken("CRM (prod) / Ops & Sales")).toBe(
      "@space:crm-prod/ops-sales"
    )
    expect(spaceMentionToken("CRM. / A..B")).toBe("@space:crm/a-b")
    expect(spaceMentionToken(".")).toBe("")
    expect(spaceMentionToken("//")).toBe("")
  })

  it("fails closed on unresolved or missing-company active spaces and deduplicates duplicate aliases", () => {
    expect(
      buildSpaceMentionOptions(
        sampleGraphs,
        { kgID: "app_unknown_1", unresolved: true },
        labels
      )
    ).toEqual([])
    expect(
      buildSpaceMentionOptions(
        sampleGraphs,
        { kgID: "app_other_1", mode: "company" },
        labels
      )
    ).toEqual([])
    expect(
      rehydrateSpaceMentions(
        "Check @main",
        sampleGraphs,
        { kgID: "app_other_1", mode: "company" },
        new Set()
      )
    ).toEqual([])

    const duplicateAlias: AccessibleKnowledgeGraph = {
      ...sampleGraphs[1]!,
      kgID: "app_crm_dup_owner",
      alias: "omniaura/ditto/crm",
    }
    const deduped = buildSpaceMentionOptions(
      [...sampleGraphs, duplicateAlias],
      { kgID: "", mode: "personal" },
      labels
    )
    expect(
      deduped.filter((o) => o.contextMention?.id === "omniaura/ditto/crm")
    ).toHaveLength(1)
  })

  it("handles punctuation boundaries, whitespace preservation, unresolved chip state, and mixed handles", () => {
    expect(
      removeSpaceMentionFromText("Check @crm, then loop back", "@crm")
    ).toBe("Check, then loop back")
    expect(removeSpaceMentionFromText("Check @crm: pipeline", "@crm")).toBe(
      "Check: pipeline"
    )
    expect(
      removeSpaceMentionFromText("Check @crm:crm-prod/ops-sales", "@crm")
    ).toBe("Check @crm:crm-prod/ops-sales")
    expect(removeSpaceMentionFromText("note @crm.", "@crm")).toBe("note.")
    expect(removeSpaceMentionFromText("note  a  b @crm", "@crm")).toBe(
      "note  a  b"
    )

    // Unresolved graph cache reports null canWrite and null mode instead of false Read-only / shared.
    const unresolvedChip = resolveSpaceScopeChipInfo(
      {
        displayToken: "@omniaura/ditto/crm",
        mention: {
          type: "space",
          id: "omniaura/ditto/crm",
          token: "@space:omniaura/ditto/crm",
        },
      },
      []
    )
    expect(unresolvedChip.canWrite).toBeNull()
    expect(unresolvedChip.mode).toBeNull()

    // Shared non-company space restricts mentions to itself so other spaces cannot leak in.
    expect(
      buildSpaceMentionOptions(
        sampleGraphs,
        { kgID: "app_ro_owner2", mode: "shared" },
        labels
      ).map((o) => o.contextMention?.id)
    ).toEqual(["shared-readonly"])

    // Dotted or hyphenated suffixes do not match a shorter space handle,
    // while a sentence-ending period still resolves @crm cleanly.
    expect(
      rehydrateSpaceMentions(
        "Ask @crm-bot and @crm.ops for status",
        sampleGraphs,
        { kgID: "", mode: "personal" },
        new Set()
      )
    ).toEqual([])
    expect(
      rehydrateSpaceMentions(
        "Check leads in @crm.",
        sampleGraphs,
        { kgID: "", mode: "personal" },
        new Set()
      )
    ).toHaveLength(1)

    // Multi-word and slug-normalized agent name collisions do not mis-resolve as spaces,
    // and email-like @crm@example.com is skipped.
    expect(
      rehydrateSpaceMentions(
        "Ask @CRM Helper to summarize",
        sampleGraphs,
        { kgID: "", mode: "personal" },
        new Set(["crm helper"])
      )
    ).toEqual([])
    expect(
      rehydrateSpaceMentions(
        "Ping @crm@example.com for details",
        sampleGraphs,
        { kgID: "", mode: "personal" },
        new Set()
      )
    ).toEqual([])
    const slugSpace: AccessibleKnowledgeGraph = {
      ...sampleGraphs[1]!,
      kgID: "app_crm_bot",
      alias: "omniaura/crm-bot",
      graphSlug: "crm-bot",
      graphPath: "crm-bot",
    }
    expect(
      rehydrateSpaceMentions(
        "Ask @crm-bot to summarize",
        [...sampleGraphs, slugSpace],
        { kgID: "", mode: "personal" },
        new Set(["crm bot!"])
      )
    ).toEqual([])
    expect(
      buildSpaceMentionOptions(
        [
          ...sampleGraphs,
          { ...sampleGraphs[1]!, kgID: "app_bad_dot", alias: "." },
          { ...sampleGraphs[1]!, kgID: "app_bad_slash", alias: "//" },
        ],
        { kgID: "", mode: "personal" },
        labels
      ).some(
        (o) => o.key === "space:app_bad_dot" || o.key === "space:app_bad_slash"
      )
    ).toBe(false)

    // An unrelated colliding agent handle does not discard a valid space handle.
    const mixed = rehydrateSpaceMentions(
      "Ask @helper to check @crm",
      sampleGraphs,
      { kgID: "", mode: "personal" },
      new Set(["helper"])
    )
    expect(mixed).toHaveLength(1)
    expect(mixed[0]?.mention.id).toBe("omniaura/ditto/crm")

    // Restricted and pending agents enforce tool policy on space mentions (only genuine space tools grant access).
    expect(
      mentionAllowedByPolicy(
        { kind: "space", id: "omniaura/ditto/crm" },
        { kind: "pending" }
      )
    ).toBe(false)
    const restrictedMemoryOnly = mentionToolPolicy(
      ["search_memories"],
      [{ name: "search_memories" } as never]
    )
    expect(
      mentionAllowedByPolicy(
        { kind: "space", id: "omniaura/ditto/crm" },
        restrictedMemoryOnly
      )
    ).toBe(false)
    const restrictedWriteOnly = mentionToolPolicy(
      ["create_space", "update_space", "manage_space_member"],
      [
        { name: "create_space" } as never,
        { name: "update_space" } as never,
        { name: "manage_space_member" } as never,
      ]
    )
    expect(
      mentionAllowedByPolicy(
        { kind: "space", id: "omniaura/ditto/crm" },
        restrictedWriteOnly
      )
    ).toBe(false)
    const restrictedWithSpaces = mentionToolPolicy(
      ["list_spaces"],
      [{ name: "list_spaces" } as never]
    )
    expect(
      mentionAllowedByPolicy(
        { kind: "space", id: "omniaura/ditto/crm" },
        restrictedWithSpaces
      )
    ).toBe(true)
  })
})
