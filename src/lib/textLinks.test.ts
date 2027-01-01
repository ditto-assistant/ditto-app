import { describe, expect, it } from "vitest"
import { splitTextLinks } from "./textLinks"

const links = (text: string) =>
  splitTextLinks(text).flatMap((part) => part.href ?? [])

describe("splitTextLinks", () => {
  it.each([
    ["see https://example.com/page", ["https://example.com/page"]],
    ["http://a.com and\nHTTPS://b.com/x", ["http://a.com", "HTTPS://b.com/x"]],
    [
      "Read https://a.com/x. Then (https://b.com/y)!",
      ["https://a.com/x", "https://b.com/y"],
    ],
    [
      "https://en.wikipedia.org/wiki/Ditto_(bird), ok",
      ["https://en.wikipedia.org/wiki/Ditto_(bird)"],
    ],
    ["https://a.com/?q=1&b=2#it's", ["https://a.com/?q=1&b=2#it's"]],
    [
      "[docs](https://a.com/d) <https://b.com>",
      ["https://a.com/d", "https://b.com"],
    ],
    [
      "**https://a.com/d** '" + "https://b.com'",
      ["https://a.com/d", "https://b.com"],
    ],
    [
      "[docs|https://a.com/d|smart-link] {color}https://b.com{color}",
      ["https://a.com/d", "https://b.com"],
    ],
    ["请看https://a.com/d。谢谢", ["https://a.com/d"]],
    ["www.a.com?q=https://b.com", ["https://www.a.com?q=https://b.com"]],
    [
      "See https://a.com/doc and www.example.org.",
      ["https://a.com/doc", "https://www.example.org"],
    ],
    [
      "(www.a.com/x?y=1#z), WWW.b.co.uk:8080, www.c.com's",
      [
        "https://www.a.com/x?y=1#z",
        "https://WWW.b.co.uk:8080",
        "https://www.c.com",
      ],
    ],
    [
      "请看www.a.com谢谢 www.müller.de/ä",
      ["https://www.a.com", "https://www.müller.de/ä"],
    ],
    [
      "https://www.a.com/?next=www.b.com",
      ["https://www.a.com/?next=www.b.com"],
    ],
  ])("finds the addresses in %j", (text, expected) => {
    expect(links(text)).toEqual(expected)
  })

  it.each([
    "",
    "no address here",
    "javascript:alert(1) data:text/html,x mailto:a@b.com ftp://a.com file:///etc",
    "javascript://https:/x ditto://chat/1 example.com",
    "www. www.example www...com me@www.a.com ftp://www.a.com a.www.b.com",
    "https:// http://... xhttps://a.com http://%",
  ])("leaves %j as text", (text) => {
    expect(links(text)).toEqual([])
  })

  it.each([
    "  a https://a.com/x.\n\n(https://b.com) www.c.com, http://% end ",
    "www.a.com?q=https://b.com/www.c.com end",
  ])("keeps every character of %j", (text) => {
    expect(
      splitTextLinks(text)
        .map((part) => part.text)
        .join("")
    ).toBe(text)
  })
})
