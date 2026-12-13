import { describe, expect, it } from "vitest";
import { fullTitle } from "./Findings";
import { sentenceBreak, sharedFolders } from "./ui";

describe("fullTitle (round 21)", () => {
  it("replaces a title the reviewer cut short with the explanation's first sentence", () => {
    const body =
      "The opening block of Ue ends with an unconditional return on every path (a2uiAction, external session, gen-ui/artifact plans), so the code that follows is unreachable. If the intent was…";
    expect(
      fullTitle({
        title:
          "The opening block of Ue ends with an unconditional `return` on every path (a2uiAction, external session,…",
        body,
      }),
    ).toBe(
      "The opening block of Ue ends with an unconditional return on every path (a2uiAction, external session, gen-ui/artifact plans), so the code that follows is unreachable.",
    );
  });
  it("keeps a whole title, and one whose explanation says something else", () => {
    expect(
      fullTitle({ title: "Reject inherited keys", body: "Reject inherited keys. More." }),
    ).toBe("Reject inherited keys");
    expect(fullTitle({ title: "Drops the font…", body: "A different opening." })).toBe(
      "Drops the font…",
    );
  });
  it("keeps the title when the body has no sentence end", () => {
    expect(fullTitle({ title: "Drops the font…", body: "Drops the font\n\n- one\n- two" })).toBe(
      "Drops the font…",
    );
  });
  it("compares against the title without backticks", () => {
    expect(
      fullTitle({
        title: "Avoid `any` in props of the…",
        body: "Avoid `any` in props of the editor. More.",
      }),
    ).toBe("Avoid any in props of the editor.");
  });
  it("does not end the sentence at an abbreviation, or shorten the title", () => {
    expect(
      fullTitle({
        title: "Review fails on e.g. large diffs, binary…",
        body: "Review fails on e.g. large diffs, binary files and renames. Retry later.",
      }),
    ).toBe("Review fails on e.g. large diffs, binary files and renames.");
  });
});

describe("sentenceBreak", () => {
  it("skips abbreviations but keeps a short first sentence", () => {
    expect(sentenceBreak("Use a region, e.g. AWS. Then retry.")?.index).toBe(22);
    expect(sentenceBreak("Mr. Smith owns it. Ask him.")?.index).toBe(17);
    expect(sentenceBreak("No cost. Reviews are free.")?.index).toBe(7);
    expect(sentenceBreak("No. 2 runs first. Then three.")?.index).toBe(16);
  });
});

describe("sharedFolders", () => {
  it("returns two or more whole shared folders", () => {
    expect(sharedFolders("pub/builds/abc/assets/x.js", "pub/builds/abc/chunks/y.js")).toBe(
      "pub/builds/abc/",
    );
    expect(sharedFolders("src/a.ts", "src/b.ts")).toBe("");
    expect(sharedFolders("src/app/a.ts", "src/apple/b.ts")).toBe("");
  });
});
