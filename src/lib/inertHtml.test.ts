import { describe, expect, it } from "vitest"
import { keepPlainStyles, withoutOutsideLoads } from "./inertHtml"

describe("withoutOutsideLoads", () => {
  it("leaves nothing that loads by itself", () => {
    for (const html of [
      '<div style="background-image:url(https://img.example/a.png)">a</div>',
      '<div style="background:u\\72l(https://img.example/a.png)">a</div>',
      '<div style="background-image:\\75&#13;&#10;rl(https://img.example/a.png)">a</div>',
      `<div style='--a:"/*";background-image:url(https://img.example/a.png);--b:"*/"'>a</div>`,
      '<div style="--a:url(https://img.example/a.png);background:var(--a)">a</div>',
      '<table background="https://img.example/a.png"><tr><td>a</td></tr></table>',
      '<video poster="https://img.example/a.png">a</video>',
      '<img src="https://img.example/a.png">',
      '<img src="//img.example/a.png" data-markdown-src="ditto://artifact/abc">',
      '<img srcset="https://img.example/a.png 1x">',
      '<input type="image" src="https://img.example/a.png">',
      "<style>p{background:url(https://img.example/a.png)}</style>",
      '<svg><image href="https://img.example/a.png"></image></svg>',
      '<svg><rect fill="url(https://img.example/a.svg#b)"></rect></svg>',
      '<template><img src="https://img.example/a.png"></template>',
      `<span data-pm-slice='0 0 ["heading",{"textAlign":"x;background:url(//img.example/a)"}]'>a</span>`,
      '<noscript><p title="</noscript><img src=https://img.example/a.png>"></noscript>',
      "<style></style><noscript><!--</noscript><img src=https://img.example/a.png>--></noscript>",
      '<div style="background:var(--a, url(https://img.example/a.png))">a</div>',
      '<div style="background:var(--a) u\\72l(https://img.example/a.png)">a</div>',
    ])
      expect(withoutOutsideLoads(html), html).not.toContain("img.example")
  })

  it("keeps everything else as it was", () => {
    for (const html of [
      '<p style="color: rgb(1, 2, 3); font-size: 12px">a <b>b</b></p>',
      '<span style="color: var(--primary)">a</span>',
      '<div style="background: linear-gradient(var(--primary), var(--muted))">a</div>',
      '<img src="https://cdn.heyditto.ai/a.png" alt="a">',
      '<img data-markdown-src="https://img.example/a.png" class="hidden">',
      '<a href="https://example.com/?a=b">a</a>',
      '<svg viewBox="0 0 4 4"><path d="M1 1" transform="rotate(45)"></path></svg>',
    ])
      expect(withoutOutsideLoads(html)).toBe(html)
    const image =
      '<img src="https://files.example/x?sig=1" data-markdown-src="ditto://artifact/abc">'
    expect(
      withoutOutsideLoads(image, () => "https://files.example/x?sig=1")
    ).toBe(image)
  })
})

describe("keepPlainStyles", () => {
  const clean = (style: string) => {
    const root = document.createElement("div")
    const span = document.createElement("span")
    span.setAttribute("style", style)
    root.append(span)
    const all = keepPlainStyles(root)
    return [span.getAttribute("style"), all]
  }

  it("keeps plain styles as they were written", () => {
    for (const style of [
      "color: #FF0000",
      "color:rgb(1, 2, 3);background-color: hsl(120deg 10% 20% / 0.5)",
      `font-family: "Courier New", Arial, 'X'; font-size: 12.5px;`,
      "color: var(--primary); text-align:center",
    ])
      expect(clean(style)).toEqual([style, true])
  })

  it("lets no quoted text or hidden declaration through", () => {
    for (const style of [
      `/*x*/color: var(--x, '); background-image: u\\72l(https://a.test/x); --y: (')`,
      `/*x*/background-color: var(--x, "); background-image: url(//a.test/x); --y: (")`,
      `color: '; background-image: url(//a.test/x)'`,
      `font-family: "a; background: url(//a.test/x)"`,
      `color: red; --a: '; background: url(//a.test/x)'`,
      "background: url(//a.test/x)",
      "--a.test: red",
    ]) {
      const [text] = clean(style)
      // What the editor makes of it: any part of it, without quotes.
      expect(String(text ?? "").replace(/['"]/g, "")).not.toMatch(
        /a\.test|url|\(\W*\)/
      )
    }
    for (const style of [
      `font-family: "a; color: red"`,
      "color: 'x; position: fixed'",
    ])
      expect(clean(style)[0]).toBeNull()
    expect(clean("/* note */ color: red")).toEqual(["color: red;", true])
  })
})
