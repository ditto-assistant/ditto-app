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
  })
})
