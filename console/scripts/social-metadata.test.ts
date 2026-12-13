import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe.each([
  ["platform", "developer.heyditto.ai"],
  ["admin", "admin.heyditto.ai"],
])("%s link previews", (app, host) => {
  it("exposes the public PNG in initial HTML without running the app", () => {
    const html = readFileSync(resolve(import.meta.dirname, `../apps/${app}/index.html`), "utf8");
    const doc = new DOMParser().parseFromString(html, "text/html");
    const meta = (key: string) =>
      doc.querySelector(`meta[property="${key}"], meta[name="${key}"]`)?.getAttribute("content");
    expect(meta("og:type")).toBe("website");
    expect(meta("og:title")).toBe(doc.title);
    expect(meta("og:description")).toBe(meta("description"));
    expect(meta("og:image")).toBe(`https://${host}/og.png`);
    expect(meta("og:image:type")).toBe("image/png");
    expect(meta("og:image:width")).toBe("1200");
    expect(meta("og:image:height")).toBe("630");
    expect(meta("og:image:alt")).toContain(doc.title);
    expect(meta("twitter:card")).toBe("summary_large_image");
    for (const field of ["title", "description", "image", "image:alt"]) {
      expect(meta(`twitter:${field}`)).toBe(meta(`og:${field}`));
    }

    const png = readFileSync(resolve(import.meta.dirname, `../apps/${app}/public/og.png`));
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
  });
});
