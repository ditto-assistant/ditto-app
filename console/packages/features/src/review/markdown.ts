/**
 * A deliberately small Markdown reader for review prose (finding bodies, PR
 * overviews). It returns a tree the component renders with JSX, never HTML
 * strings, so engine output cannot inject markup. Links are limited to
 * http(s) and mailto.
 *
 * Supported: paragraphs, `#`–`###` headings, `-`/`*`/`1.` lists, fenced code,
 * inline code, **bold**, *emphasis* / _emphasis_, [links](https://…).
 */

export type Inline =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "strong"; children: Inline[] }
  | { type: "em"; children: Inline[] }
  | { type: "link"; href: string; children: Inline[] };

export type Block =
  | { type: "p"; children: Inline[] }
  | { type: "h"; level: 1 | 2 | 3; children: Inline[] }
  | { type: "ul" | "ol"; items: Inline[][] }
  | { type: "code"; lang: string; text: string }
  | { type: "quote"; children: Inline[] };

const SAFE_HREF = /^(https?:\/\/|mailto:)/i;

const INLINE_PATTERNS: Array<{ re: RegExp; build: (m: RegExpExecArray) => Inline }> = [
  { re: /`([^`\n]+)`/, build: (m) => ({ type: "code", text: m[1]! }) },
  {
    re: /\[([^\]\n]+)\]\(([^)\s]+)\)/,
    build: (m) =>
      SAFE_HREF.test(m[2]!)
        ? { type: "link", href: m[2]!, children: parseInline(m[1]!) }
        : { type: "text", text: m[1]! },
  },
  { re: /\*\*([^*\n]+)\*\*/, build: (m) => ({ type: "strong", children: parseInline(m[1]!) }) },
  {
    re: /(^|[^\w*])\*([^*\s][^*\n]*?)\*(?![\w*])/,
    build: (m) => ({ type: "em", children: parseInline(m[2]!) }),
  },
  {
    re: /(^|[^\w])_([^_\s][^_\n]*?)_(?!\w)/,
    build: (m) => ({ type: "em", children: parseInline(m[2]!) }),
  },
];

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let rest = text;
  while (rest) {
    let best: { index: number; length: number; lead: string; node: Inline } | null = null;
    for (const pattern of INLINE_PATTERNS) {
      const match = pattern.re.exec(rest);
      if (!match) continue;
      // Emphasis patterns capture one leading character so `snake_case` and
      // `a*b` stay literal; it belongs to the text before the node.
      const lead = pattern.re.source.startsWith("(^|") ? (match[1] ?? "") : "";
      const index = match.index + lead.length;
      if (!best || index < best.index)
        best = { index, length: match[0].length - lead.length, lead, node: pattern.build(match) };
    }
    if (!best) {
      out.push({ type: "text", text: rest });
      break;
    }
    if (best.index > 0) out.push({ type: "text", text: rest.slice(0, best.index) });
    out.push(best.node);
    rest = rest.slice(best.index + best.length);
  }
  return out;
}

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ type: "p", children: parseInline(paragraph.join(" ")) });
    paragraph = [];
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const fence = /^\s*(```|~~~)\s*([\w+-]*)\s*$/.exec(line);
    if (fence) {
      flush();
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i]!.trim().startsWith(fence[1]!)) {
        body.push(lines[i]!);
        i += 1;
      }
      blocks.push({ type: "code", lang: fence[2] ?? "", text: body.join("\n") });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      const level = Math.min(3, heading[1]!.length) as 1 | 2 | 3;
      blocks.push({ type: "h", level, children: parseInline(heading[2]!.trim()) });
      continue;
    }
    const bullet = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (bullet) {
      flush();
      const ordered = /\d/.test(bullet[1]!);
      const items: Inline[][] = [];
      let j = i;
      while (j < lines.length) {
        const item = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(lines[j]!);
        if (!item || /\d/.test(item[1]!) !== ordered) break;
        items.push(parseInline(item[2]!));
        j += 1;
      }
      blocks.push({ type: ordered ? "ol" : "ul", items });
      i = j - 1;
      continue;
    }
    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (quote) {
      flush();
      blocks.push({ type: "quote", children: parseInline(quote[1]!) });
      continue;
    }
    paragraph.push(line.trim());
  }
  flush();
  return blocks;
}
