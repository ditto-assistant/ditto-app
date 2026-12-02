import { Extension } from "@tiptap/core"
import type { Node as ProseMirrorNode } from "@tiptap/pm/model"
import { Plugin, PluginKey } from "@tiptap/pm/state"
import { Decoration, DecorationSet } from "@tiptap/pm/view"

import type { ComposerContextMention } from "@/lib/contextMentions"

export const composerMentionsKey = new PluginKey<{
  mentions: readonly ComposerContextMention[]
  decorations: DecorationSet
}>("composerMentions")

function buildMentionDecorations(
  doc: ProseMirrorNode,
  mentions: readonly ComposerContextMention[]
): DecorationSet {
  if (mentions.length === 0) return DecorationSet.empty
  const byToken = new Map<string, ComposerContextMention>()
  for (const mention of mentions) {
    if (mention.displayToken && !byToken.has(mention.displayToken)) {
      byToken.set(mention.displayToken, mention)
    }
  }
  if (byToken.size === 0) return DecorationSet.empty

  const matcher = new RegExp(
    [...byToken.keys()]
      .sort((a, b) => b.length - a.length)
      .map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|"),
    "g"
  )

  const decorations: Decoration[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock || node.type.spec.code) return node.isBlock
    const text = node.textBetween(0, node.content.size, "\n", "\uFFFC")
    if (!text.includes("@")) return false
    for (const match of text.matchAll(matcher)) {
      const idx = match.index ?? 0
      const token = match[0]
      const mention = byToken.get(token)
      if (!mention) continue
      const from = pos + 1 + idx
      const to = from + token.length
      decorations.push(
        Decoration.inline(from, to, {
          class: "composer-tiptap-mention-chip",
          "data-composer-mention": "",
          "data-mention-kind": mention.mention.type,
          "data-mention-token": token,
        })
      )
    }
    return false
  })
  return DecorationSet.create(doc, decorations)
}

export const ComposerMentionsDecorationExtension = Extension.create({
  name: "composerMentionsDecoration",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: composerMentionsKey,
        state: {
          init: (_, state) => ({
            mentions: [] as readonly ComposerContextMention[],
            decorations: DecorationSet.empty,
          }),
          apply: (tr, prev, _, state) => {
            const nextMentions = tr.getMeta(composerMentionsKey) as
              | readonly ComposerContextMention[]
              | undefined
            const mentions = nextMentions ?? prev.mentions
            if (!tr.docChanged && nextMentions === undefined) return prev
            return {
              mentions,
              decorations: buildMentionDecorations(state.doc, mentions),
            }
          },
        },
        props: {
          decorations: (state) =>
            composerMentionsKey.getState(state)?.decorations ??
            DecorationSet.empty,
        },
      }),
    ]
  },
})
