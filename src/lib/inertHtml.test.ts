import { describe, expect, it } from "vitest"
import { withoutOutsideLoads } from "./inertHtml"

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
