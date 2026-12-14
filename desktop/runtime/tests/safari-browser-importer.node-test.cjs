"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const {
  APPLE_EPOCH_TO_UNIX_SECONDS,
  SAFARI_PROFILE_ID,
  discoverSafariProfile,
  parseBinaryPlist,
  parsePlistBuffer,
  parseXmlPlist,
  readSafariBookmarksPlist,
  readSafariHistorySnapshot,
  safariBookmarksPlistToChromiumDoc,
} = require("../src/safari-browser-importer.cjs");
const {
  BrowserProfileImporter,
  MANIFEST_FILENAME,
  discoverImportProfiles,
} = require("../src/browser-importer.cjs");
const { ComputerLocalPolicy } = require("../src/computer-local-policy.cjs");

/**
 * Minimal pure-JS Apple `bplist00` encoder for deterministic cross-platform
 * fixture generation (works identically on Linux CI and macOS).
 */
function encodeBinaryPlist(root) {
  const objects = [];
  const stringPool = new Map();

  function addObject(value) {
    if (typeof value === "string" && stringPool.has(value)) {
      return stringPool.get(value);
    }
    const idx = objects.length;
    objects.push(null);

    if (value === null || value === undefined) {
      objects[idx] = Buffer.from([0x00]);
    } else if (typeof value === "boolean") {
      objects[idx] = Buffer.from([value ? 0x09 : 0x08]);
    } else if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0xffffffff) {
      if (value <= 0xff) {
        objects[idx] = Buffer.from([0x10, value]);
      } else if (value <= 0xffff) {
        const b = Buffer.alloc(3);
        b[0] = 0x11;
        b.writeUInt16BE(value, 1);
        objects[idx] = b;
      } else {
        const b = Buffer.alloc(5);
        b[0] = 0x12;
        b.writeUInt32BE(value, 1);
        objects[idx] = b;
      }
    } else if (typeof value === "number") {
      const b = Buffer.alloc(9);
      b[0] = 0x23;
      b.writeDoubleBE(value, 1);
      objects[idx] = b;
    } else if (value instanceof Date) {
      const b = Buffer.alloc(9);
      b[0] = 0x33;
      b.writeDoubleBE(value.getTime() / 1000 - APPLE_EPOCH_TO_UNIX_SECONDS, 1);
      objects[idx] = b;
    } else if (Buffer.isBuffer(value)) {
      objects[idx] = Buffer.concat([encodeLengthHeader(0x40, value.length), value]);
    } else if (typeof value === "string") {
      // oxlint-disable-next-line no-control-regex -- check full 7-bit ASCII range for bplist encoding
      const isAscii = /^[\x00-\x7f]*$/.test(value);
      if (isAscii) {
        const payload = Buffer.from(value, "latin1");
        objects[idx] = Buffer.concat([encodeLengthHeader(0x50, payload.length), payload]);
      } else {
        const payload = Buffer.from(value, "utf16le");
        payload.swap16();
        objects[idx] = Buffer.concat([encodeLengthHeader(0x60, value.length), payload]);
      }
      stringPool.set(value, idx);
    } else if (Array.isArray(value)) {
      const refs = value.map((item) => addObject(item));
      objects[idx] = { kind: "array", refs };
    } else if (typeof value === "object") {
      const keys = Object.keys(value);
      const keyRefs = keys.map((k) => addObject(k));
      const valRefs = keys.map((k) => addObject(value[k]));
      objects[idx] = { kind: "dict", keyRefs, valRefs };
    } else {
      throw new Error(`Unsupported plist fixture value type: ${typeof value}`);
    }
    return idx;
  }

  function encodeLengthHeader(typeByte, length) {
    if (length < 15) {
      return Buffer.from([typeByte | length]);
    }
    if (length <= 0xff) {
      return Buffer.from([typeByte | 0x0f, 0x10, length]);
    }
    if (length <= 0xffff) {
      const b = Buffer.alloc(4);
      b[0] = typeByte | 0x0f;
      b[1] = 0x11;
      b.writeUInt16BE(length, 2);
      return b;
    }
    const b = Buffer.alloc(6);
    b[0] = typeByte | 0x0f;
    b[1] = 0x12;
    b.writeUInt32BE(length, 2);
    return b;
  }

  const topIdx = addObject(root);
  const objectRefSize = objects.length < 256 ? 1 : 2;
  const encodeRef = (ref) => {
    if (objectRefSize === 1) return Buffer.from([ref]);
    const b = Buffer.alloc(2);
    b.writeUInt16BE(ref, 0);
    return b;
  };

  const serializedObjects = objects.map((entry) => {
    if (Buffer.isBuffer(entry)) return entry;
    if (entry.kind === "array") {
      return Buffer.concat([
        encodeLengthHeader(0xa0, entry.refs.length),
        ...entry.refs.map(encodeRef),
      ]);
    }
    if (entry.kind === "dict") {
      return Buffer.concat([
        encodeLengthHeader(0xd0, entry.keyRefs.length),
        ...entry.keyRefs.map(encodeRef),
        ...entry.valRefs.map(encodeRef),
      ]);
    }
    throw new Error("Invalid internal plist object entry.");
  });

  const header = Buffer.from("bplist00", "ascii");
  const offsets = [];
  let cursor = header.length;
  for (const buf of serializedObjects) {
    offsets.push(cursor);
    cursor += buf.length;
  }
  const offsetTableOffset = cursor;
  const offsetIntSize = offsetTableOffset <= 0xff ? 1 : offsetTableOffset <= 0xffff ? 2 : 4;
  const offsetTable = Buffer.alloc(offsets.length * offsetIntSize);
  for (let i = 0; i < offsets.length; i += 1) {
    if (offsetIntSize === 1) offsetTable[i] = offsets[i];
    else if (offsetIntSize === 2) offsetTable.writeUInt16BE(offsets[i], i * 2);
    else offsetTable.writeUInt32BE(offsets[i], i * 4);
  }

  const trailer = Buffer.alloc(32);
  trailer[6] = offsetIntSize;
  trailer[7] = objectRefSize;
  trailer.writeBigUInt64BE(BigInt(objects.length), 8);
  trailer.writeBigUInt64BE(BigInt(topIdx), 16);
  trailer.writeBigUInt64BE(BigInt(offsetTableOffset), 24);

  return Buffer.concat([header, ...serializedObjects, offsetTable, trailer]);
}

function buildSampleSafariBookmarksTree() {
  const readingListDate = new Date("2026-11-15T12:30:00.000Z");
  return {
    WebBookmarkFileVersion: 1,
    WebBookmarkType: "WebBookmarkTypeList",
    Title: "",
    Children: [
      {
        Title: "History",
        WebBookmarkIdentifier: "History",
        WebBookmarkType: "WebBookmarkTypeProxy",
      },
      {
        Title: "BookmarksBar",
        WebBookmarkType: "WebBookmarkTypeList",
        Children: [
          {
            WebBookmarkType: "WebBookmarkTypeLeaf",
            URLString: "https://github.com/",
            URIDictionary: { title: "GitHub" },
          },
          {
            WebBookmarkType: "WebBookmarkTypeList",
            Title: "Dev Tools — 日本語",
            Children: [
              {
                WebBookmarkType: "WebBookmarkTypeLeaf",
                URLString: "https://docs.heyditto.ai/getting-started",
                URIDictionary: { title: "Ditto Docs 🚀" },
              },
            ],
          },
        ],
      },
      {
        Title: "BookmarksMenu",
        WebBookmarkType: "WebBookmarkTypeList",
        Children: [
          {
            WebBookmarkType: "WebBookmarkTypeLeaf",
            URLString: "https://news.ycombinator.com/",
            URIDictionary: { title: "Hacker News" },
          },
        ],
      },
      {
        Title: "com.apple.ReadingList",
        WebBookmarkType: "WebBookmarkTypeList",
        Children: [
          {
            WebBookmarkType: "WebBookmarkTypeLeaf",
            URLString: "https://webkit.org/blog/",
            URIDictionary: { title: "WebKit Blog" },
            ReadingList: {
              DateAdded: readingListDate,
            },
          },
        ],
      },
    ],
  };
}

function createSafariHistoryFixture(dbPath, { useWalMode = false } = {}) {
  const db = new DatabaseSync(dbPath);
  if (useWalMode) {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  db.exec(`
    CREATE TABLE history_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      domain_expansion TEXT,
      visit_count INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE history_visits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      history_item INTEGER NOT NULL,
      visit_time REAL NOT NULL,
      title TEXT
    );
  `);

  const item1 = db
    .prepare("INSERT INTO history_items (url, visit_count) VALUES (?, ?)")
    .run("https://heyditto.ai/", 7);
  const item2 = db
    .prepare("INSERT INTO history_items (url, visit_count) VALUES (?, ?)")
    .run("https://webkit.org/", 3);

  // 2026-11-20T18:00:00.500Z in Apple Core Data epoch seconds (since 2001-01-01).
  const appleSec1 = Date.UTC(2026, 10, 20, 18, 0, 0, 500) / 1000 - APPLE_EPOCH_TO_UNIX_SECONDS;
  const appleSec2 = Date.UTC(2026, 10, 21, 9, 15, 0, 0) / 1000 - APPLE_EPOCH_TO_UNIX_SECONDS;

  const insVisit = db.prepare(
    "INSERT INTO history_visits (history_item, visit_time, title) VALUES (?, ?, ?)",
  );
  // Older visit has a title, newer visit has NULL title -> latest non-empty title must win.
  insVisit.run(item1.lastInsertRowid, appleSec1 - 60, "Ditto AI");
  insVisit.run(item1.lastInsertRowid, appleSec1, null);
  insVisit.run(item2.lastInsertRowid, appleSec2, "WebKit Engine");

  if (!useWalMode) {
    db.close();
    return null;
  }
  return db;
}

function createFakeRuntime(profileDir) {
  let running = false;
  return {
    getProfileDir: () => profileDir,
    isRunning: () => running,
    status: () => ({
      running,
      binaryPath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      profileDir,
    }),
    discoverBrowsers: () => ({
      recommended: {
        id: "chrome",
        name: "Google Chrome",
        binaryPath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      },
      all: [
        {
          id: "chrome",
          name: "Google Chrome",
          binaryPath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        },
      ],
    }),
    ensureRunning: async () => {
      running = true;
      return { running: true };
    },
    close: async () => {
      running = false;
      return { running: false };
    },
    sendCdp: async () => ({}),
  };
}

test("parseBinaryPlist parses bplist00 fixtures including UTF-16BE, Dates, extended lengths, and matches macOS plutil when present", (t) => {
  const tree = buildSampleSafariBookmarksTree();
  // Add an array with >15 entries to exercise bplist00 extended length encoding.
  tree.ExtraLongList = Array.from({ length: 18 }, (_, i) => `item-${i}`);
  const binBuf = encodeBinaryPlist(tree);
  const parsed = parseBinaryPlist(binBuf);

  assert.equal(parsed.WebBookmarkFileVersion, 1);
  assert.equal(parsed.ExtraLongList.length, 18);
  assert.equal(parsed.ExtraLongList[17], "item-17");

  const doc = safariBookmarksPlistToChromiumDoc(parsed);
  assert.equal(doc.roots.bookmark_bar.children.length, 2);
  assert.equal(doc.roots.bookmark_bar.children[0].url, "https://github.com/");
  assert.equal(doc.roots.bookmark_bar.children[1].type, "folder");
  assert.equal(doc.roots.bookmark_bar.children[1].name, "Dev Tools — 日本語");
  assert.equal(doc.roots.bookmark_bar.children[1].children[0].name, "Ditto Docs 🚀");
  assert.equal(doc.roots.other.children.length, 2);
  assert.equal(doc.roots.other.children[0].url, "https://news.ycombinator.com/");
  assert.equal(doc.roots.other.children[1].name, "Reading List");
  assert.equal(doc.roots.other.children[1].children[0].url, "https://webkit.org/blog/");
  assert.notEqual(doc.roots.other.children[1].children[0].date_added, "0");

  // On macOS, cross-check against Apple's own `plutil -convert binary1`.
  if (process.platform === "darwin" && fs.existsSync("/usr/bin/plutil")) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-safari-plutil-"));
    t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
    const xmlPath = path.join(tmpDir, "Bookmarks.xml.plist");
    const binPath = path.join(tmpDir, "Bookmarks.bplist");
    fs.writeFileSync(
      xmlPath,
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>WebBookmarkType</key><string>WebBookmarkTypeList</string>
  <key>Children</key>
  <array>
    <dict>
      <key>Title</key><string>BookmarksBar</string>
      <key>WebBookmarkType</key><string>WebBookmarkTypeList</string>
      <key>Children</key>
      <array>
        <dict>
          <key>WebBookmarkType</key><string>WebBookmarkTypeLeaf</string>
          <key>URLString</key><string>https://example.com/?a=1&amp;b=2</string>
          <key>URIDictionary</key>
          <dict><key>title</key><string>Café &amp; Code</string></dict>
        </dict>
      </array>
    </dict>
  </array>
</dict>
</plist>`,
    );
    execFileSync("/usr/bin/plutil", ["-convert", "binary1", "-o", binPath, xmlPath]);
    const fromPlutil = readSafariBookmarksPlist(binPath);
    assert.equal(fromPlutil.roots.bookmark_bar.children.length, 1);
    assert.equal(fromPlutil.roots.bookmark_bar.children[0].url, "https://example.com/?a=1&b=2");
    assert.equal(fromPlutil.roots.bookmark_bar.children[0].name, "Café & Code");
  }
});

test("parseXmlPlist handles XML plists and entities, and parsePlistBuffer rejects corrupt/circular binary plists", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>WebBookmarkType</key><string>WebBookmarkTypeList</string>
  <key>Children</key>
  <array>
    <dict>
      <key>Title</key><string>BookmarksBar</string>
      <key>WebBookmarkType</key><string>WebBookmarkTypeList</string>
      <key>Children</key>
      <array>
        <dict>
          <key>WebBookmarkType</key><string>WebBookmarkTypeLeaf</string>
          <key>URLString</key><string>https://example.org/?x=1&amp;y=2</string>
          <key>URIDictionary</key><dict><key>title</key><string>Docs &lt;v2&gt;</string></dict>
        </dict>
      </array>
    </dict>
  </array>
</dict>
</plist>`;
  const parsedXml = parseXmlPlist(xml);
  const doc = safariBookmarksPlistToChromiumDoc(parsedXml);
  assert.equal(doc.roots.bookmark_bar.children[0].url, "https://example.org/?x=1&y=2");
  assert.equal(doc.roots.bookmark_bar.children[0].name, "Docs <v2>");

  // Invalid / truncated buffers fail with invalid_safari_bookmarks.
  assert.throws(
    () => parsePlistBuffer(Buffer.from("not a plist at all")),
    (err) => err.code === "invalid_safari_bookmarks",
  );
  assert.throws(
    () => parsePlistBuffer(Buffer.from("bplist00short")),
    (err) => err.code === "invalid_safari_bookmarks",
  );

  // Hand-crafted circular array bplist00: object 0 is an array referencing object 0.
  const circular = Buffer.alloc(8 + 2 + 1 + 32);
  circular.write("bplist00", 0, "ascii");
  circular[8] = 0xa1; // array of length 1
  circular[9] = 0x00; // self-reference to object 0
  circular[10] = 0x08; // offset table: object 0 at offset 8
  const trailer = 11;
  circular[trailer + 6] = 1; // offsetIntSize
  circular[trailer + 7] = 1; // objectRefSize
  circular.writeBigUInt64BE(1n, trailer + 8); // numObjects = 1
  circular.writeBigUInt64BE(0n, trailer + 16); // topObject = 0
  circular.writeBigUInt64BE(10n, trailer + 24); // offsetTableOffset = 10
  assert.throws(
    () => parseBinaryPlist(circular),
    (err) => err.code === "invalid_safari_bookmarks" && /circular/i.test(err.message),
  );

  // Hand-crafted DAG bomb: 24-level binary DAG of arrays where each level holds
  // 2 references to the next level (2^24 = 16.7M paths if container caching were absent).
  const levels = 24;
  const objBuffers = [];
  for (let i = 0; i < levels; i += 1) {
    objBuffers.push(Buffer.from([0xa2, i + 1, i + 1]));
  }
  objBuffers.push(Buffer.from([0x51, 0x78])); // leaf ASCII string "x" at index `levels`
  const dagHeader = Buffer.from("bplist00", "ascii");
  const dagOffsets = [];
  let dagCursor = dagHeader.length;
  for (const b of objBuffers) {
    dagOffsets.push(dagCursor);
    dagCursor += b.length;
  }
  const dagOffsetTable = Buffer.from(dagOffsets);
  const dagTrailer = Buffer.alloc(32);
  dagTrailer[6] = 1;
  dagTrailer[7] = 1;
  dagTrailer.writeBigUInt64BE(BigInt(objBuffers.length), 8);
  dagTrailer.writeBigUInt64BE(0n, 16);
  dagTrailer.writeBigUInt64BE(BigInt(dagCursor), 24);
  const dagBuf = Buffer.concat([dagHeader, ...objBuffers, dagOffsetTable, dagTrailer]);
  const parsedDag = parseBinaryPlist(dagBuf);
  assert.equal(Array.isArray(parsedDag), true);
  assert.equal(parsedDag[0], parsedDag[1], "shared containers should reuse cached references");

  // Out-of-range or non-finite binary plist date values must throw invalid_safari_bookmarks
  // instead of caching/returning an Invalid Date.
  const makeSingleDateBplist = (rawDoubleBuf) => {
    const header = Buffer.from("bplist00", "ascii");
    const dateObj = Buffer.concat([Buffer.from([0x33]), rawDoubleBuf]);
    const offsetTable = Buffer.from([header.length]);
    const bplistTrailer = Buffer.alloc(32);
    bplistTrailer[6] = 1; // offsetIntSize
    bplistTrailer[7] = 1; // objectRefSize
    bplistTrailer.writeBigUInt64BE(1n, 8); // numObjects
    bplistTrailer.writeBigUInt64BE(0n, 16); // topObject
    bplistTrailer.writeBigUInt64BE(BigInt(header.length + dateObj.length), 24);
    return Buffer.concat([header, dateObj, offsetTable, bplistTrailer]);
  };

  const doubleBuf = (val) => {
    const b = Buffer.alloc(8);
    b.writeDoubleBE(val, 0);
    return b;
  };

  for (const [label, payload] of [
    ["MAX_VALUE overflow (0x7fefffffffffffff)", Buffer.from("7fefffffffffffff", "hex")],
    ["above JS Date max (+1e13 s)", doubleBuf(1e13)],
    ["below JS Date min (-1e13 s)", doubleBuf(-1e13)],
    ["NaN", Buffer.from("7ff8000000000000", "hex")],
    ["-Infinity", Buffer.from("fff0000000000000", "hex")],
  ]) {
    assert.throws(
      () => parseBinaryPlist(makeSingleDateBplist(payload)),
      (err) => err.code === "invalid_safari_bookmarks" && /out of range/i.test(err.message),
      `expected invalid_safari_bookmarks for out-of-range binary plist date (${label})`,
    );
  }

  const validEpochDate = parseBinaryPlist(makeSingleDateBplist(doubleBuf(0)));
  assert.ok(validEpochDate instanceof Date);
  assert.equal(validEpochDate.toISOString(), "2001-01-01T00:00:00.000Z");
});

test("Safari bookmarks + WAL History.db import end-to-end into Ditto Chrome profile, idempotent re-import, and undo", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-safari-full-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const safariDir = path.join(tmpDir, "Safari");
  fs.mkdirSync(safariDir, { recursive: true });
  fs.writeFileSync(
    path.join(safariDir, "Bookmarks.plist"),
    encodeBinaryPlist(buildSampleSafariBookmarksTree()),
  );
  const openHistDb = createSafariHistoryFixture(path.join(safariDir, "History.db"), {
    useWalMode: true,
  });
  t.after(() => {
    try {
      openHistDb?.close();
    } catch {
      // Ignore.
    }
  });

  const targetProfileDir = path.join(tmpDir, "ditto-browser-profile");
  const tempBaseDir = path.join(tmpDir, "temp-stage");
  fs.mkdirSync(tempBaseDir, { recursive: true });
  const policyDir = path.join(tmpDir, "policy");
  const policy = new ComputerLocalPolicy({ userDataDir: policyDir });
  const runtime = createFakeRuntime(targetProfileDir);

  // Seed organic Ditto Browser bookmark so undo must preserve it.
  const targetDefaultDir = path.join(targetProfileDir, "Default");
  fs.mkdirSync(targetDefaultDir, { recursive: true });
  fs.writeFileSync(
    path.join(targetDefaultDir, "Bookmarks"),
    JSON.stringify({
      version: 1,
      roots: {
        bookmark_bar: {
          type: "folder",
          id: "1",
          name: "Bookmarks bar",
          children: [
            {
              type: "url",
              id: "10",
              guid: "organic-bm-guid-1",
              name: "Organic Ditto Bookmark",
              url: "https://organic.ditto.test/",
              date_added: "0",
              date_last_used: "0",
            },
          ],
        },
        other: { type: "folder", id: "2", name: "Other bookmarks", children: [] },
        synced: { type: "folder", id: "3", name: "Mobile bookmarks", children: [] },
      },
    }),
  );

  const importer = new BrowserProfileImporter({
    runtime,
    localPolicy: policy,
    platform: "darwin",
    homeDir: tmpDir,
    tempBaseDir,
    safariDir,
  });

  // Discovery finds Safari with bookmarks + history available and requiresFullDiskAccess = false.
  const disc = importer.discoverProfiles();
  assert.equal(disc.supported, true);
  assert.equal(disc.safariNote, "");
  assert.equal(disc.profiles.length, 1);
  const safariProf = disc.profiles[0];
  assert.equal(safariProf.id, SAFARI_PROFILE_ID);
  assert.equal(safariProf.browserId, "safari");
  assert.equal(safariProf.requiresFullDiskAccess, false);
  assert.deepEqual(safariProf.available, {
    cookies: false,
    bookmarks: true,
    history: true,
    passwords: false,
    extensions: false,
  });

  // Unsupported categories (cookies/passwords/extensions) fail explicitly.
  await assert.rejects(
    () =>
      importer.importProfile({
        profileId: SAFARI_PROFILE_ID,
        consentConfirmed: true,
        categories: { cookies: true, bookmarks: true },
      }),
    (err) => err.code === "unsupported_category",
  );

  // Run Safari bookmarks + history import.
  const res1 = await importer.importProfile({
    profileId: SAFARI_PROFILE_ID,
    consentConfirmed: true,
    categories: { bookmarks: true, history: true },
  });

  assert.equal(res1.source.browserId, "safari");
  assert.equal(res1.counts.bookmarks.imported, 4);
  assert.equal(res1.counts.bookmarks.skippedDuplicates, 0);
  assert.equal(res1.counts.history.imported, 2);
  assert.equal(res1.counts.history.importedVisits, 3);
  assert.equal(res1.counts.cookies.imported, 0);
  assert.deepEqual(fs.readdirSync(tempBaseDir), [], "temp dir must be cleaned up after Safari import");

  // Verify Ditto Chrome Bookmarks file contents.
  const mergedBookmarks = JSON.parse(
    fs.readFileSync(path.join(targetDefaultDir, "Bookmarks"), "utf8"),
  );
  assert.equal(mergedBookmarks.roots.bookmark_bar.children.length, 3); // organic + GitHub + Dev Tools folder
  assert.equal(mergedBookmarks.roots.bookmark_bar.children[1].url, "https://github.com/");
  assert.equal(mergedBookmarks.roots.bookmark_bar.children[2].name, "Dev Tools — 日本語");
  assert.equal(mergedBookmarks.roots.other.children[0].url, "https://news.ycombinator.com/");
  assert.equal(mergedBookmarks.roots.other.children[1].name, "Reading List");

  // Verify Ditto Chrome History SQLite rows and Apple -> WebKit microsecond timestamps.
  const dstHistDb = new DatabaseSync(path.join(targetDefaultDir, "History"), {
    readOnly: true,
    readBigInts: true,
  });
  const histRows = dstHistDb.prepare("SELECT url, title, visit_count, last_visit_time FROM urls ORDER BY url").all();
  const visitCountRow = dstHistDb.prepare("SELECT COUNT(1) AS c FROM visits").get();
  dstHistDb.close();

  assert.equal(histRows.length, 2);
  assert.equal(histRows[0].url, "https://heyditto.ai/");
  assert.equal(histRows[0].title, "Ditto AI");
  assert.equal(histRows[0].visit_count, 7n);
  // Independent oracle: 2026-11-20T18:00:00.500Z = 1795197600500ms since 1970-01-01;
  // plus 11644473600s between 1601-01-01 and 1970-01-01 = 13439671200500000 WebKit micros.
  const unixMs1 = BigInt(Date.UTC(2026, 10, 20, 18, 0, 0, 500));
  const expectedWebkit1 = (unixMs1 + 11644473600000n) * 1000n;
  assert.equal(histRows[0].last_visit_time, expectedWebkit1);
  assert.equal(histRows[0].last_visit_time, 13439671200500000n);
  assert.equal(histRows[1].url, "https://webkit.org/");
  assert.equal(histRows[1].title, "WebKit Engine");
  assert.equal(visitCountRow.c, 3n);

  // Verify audit log recorded counts only (never URLs or titles).
  const auditEntries = policy.readLog(20);
  const importAudit = auditEntries.find((e) => e.toolName === "local_browser_import");
  assert.ok(importAudit);
  assert.equal(importAudit.args.sourceBrowser, "safari");
  assert.equal(importAudit.args.counts.bookmarksImported, 4);
  assert.equal(importAudit.args.counts.historyUrlsImported, 2);
  assert.equal(JSON.stringify(auditEntries).includes("heyditto.ai"), false);

  // Re-import is idempotent (zero duplicates).
  const res2 = await importer.importProfile({
    profileId: SAFARI_PROFILE_ID,
    consentConfirmed: true,
    categories: { bookmarks: true, history: true },
  });
  assert.equal(res2.counts.bookmarks.imported, 0);
  assert.equal(res2.counts.bookmarks.skippedDuplicates, 4);
  assert.equal(res2.counts.history.imported, 0);
  assert.equal(res2.counts.history.skippedDuplicates, 2);

  // Undo ("Clear imported data") removes Safari-imported bookmarks/history while preserving organic bookmark.
  const cleared = await importer.clearImportedData();
  assert.equal(cleared.cleared.bookmarks, 4);
  assert.equal(cleared.cleared.historyUrls, 2);
  assert.equal(fs.existsSync(path.join(targetProfileDir, MANIFEST_FILENAME)), false);

  const afterClearBookmarks = JSON.parse(
    fs.readFileSync(path.join(targetDefaultDir, "Bookmarks"), "utf8"),
  );
  assert.equal(afterClearBookmarks.roots.bookmark_bar.children.length, 1);
  assert.equal(afterClearBookmarks.roots.bookmark_bar.children[0].guid, "organic-bm-guid-1");
});

test("macOS Full Disk Access / TCC EPERM detection on discovery and import with zero silent partial failures", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-safari-tcc-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const safariDir = path.join(tmpDir, "Safari");
  fs.mkdirSync(safariDir, { recursive: true });
  const bookmarksPath = path.join(safariDir, "Bookmarks.plist");
  const historyPath = path.join(safariDir, "History.db");
  fs.writeFileSync(bookmarksPath, encodeBinaryPlist(buildSampleSafariBookmarksTree()));
  createSafariHistoryFixture(historyPath, { useWalMode: false });

  const makeEperm = (filePath) => {
    const err = new Error(`EPERM: operation not permitted, open '${filePath}'`);
    err.code = "EPERM";
    return err;
  };

  // Case 1: ~/Library/Safari itself throws EPERM on lstatSync -> discovery surfaces Safari with requiresFullDiskAccess = true.
  const dirDeniedFs = {
    ...fs,
    lstatSync: (p) => {
      if (p === safariDir) throw makeEperm(p);
      return fs.lstatSync(p);
    },
  };
  const dirDeniedProfile = discoverSafariProfile({
    platform: "darwin",
    safariDir,
    fsImpl: dirDeniedFs,
  });
  assert.ok(dirDeniedProfile);
  assert.equal(dirDeniedProfile.browserId, "safari");
  assert.equal(dirDeniedProfile.requiresFullDiskAccess, true);

  // Case 2: macOS TCC signature where lstatSync succeeds on Bookmarks.plist & History.db,
  // but openSync throws EPERM -> discovery MUST detect requiresFullDiskAccess = true.
  const openDeniedFs = {
    ...fs,
    openSync: (p, flags) => {
      if (p === fs.realpathSync(bookmarksPath) || p === fs.realpathSync(historyPath)) {
        throw makeEperm(p);
      }
      return fs.openSync(p, flags);
    },
  };
  const discoveredViaImporter = discoverImportProfiles({
    platform: "darwin",
    homeDir: tmpDir,
    safariDir,
    fsImpl: openDeniedFs,
  });
  assert.equal(discoveredViaImporter.length, 1);
  assert.equal(discoveredViaImporter[0].id, SAFARI_PROFILE_ID);
  assert.equal(discoveredViaImporter[0].requiresFullDiskAccess, true);

  // Case 3: Partial TCC denial — Bookmarks.plist is readable, History.db throws EPERM on open/copy.
  // Importing { bookmarks: true, history: true } MUST reject with full_disk_access_required
  // and write ZERO bookmarks into Ditto's Chrome profile (no silent partial failure!).
  const realHistoryPath = fs.realpathSync(historyPath);
  const partialDeniedFs = {
    ...fs,
    openSync: (p, flags) => {
      if (p === realHistoryPath) throw makeEperm(p);
      return fs.openSync(p, flags);
    },
    copyFileSync: (src, dst) => {
      if (src === realHistoryPath) throw makeEperm(src);
      return fs.copyFileSync(src, dst);
    },
  };

  const targetProfileDir = path.join(tmpDir, "ditto-tcc-profile");
  const tempBaseDir = path.join(tmpDir, "temp-tcc");
  fs.mkdirSync(tempBaseDir, { recursive: true });
  const runtime = createFakeRuntime(targetProfileDir);
  const tccImporter = new BrowserProfileImporter({
    runtime,
    platform: "darwin",
    homeDir: tmpDir,
    tempBaseDir,
    safariDir,
    fsImpl: partialDeniedFs,
  });

  await assert.rejects(
    () =>
      tccImporter.importProfile({
        profileId: SAFARI_PROFILE_ID,
        consentConfirmed: true,
        categories: { bookmarks: true, history: true },
      }),
    (err) => err.code === "full_disk_access_required",
  );

  // Verify zero partial writes occurred in Ditto's profile and temp dir was cleaned up.
  assert.equal(
    fs.existsSync(path.join(targetProfileDir, "Default", "Bookmarks")),
    false,
    "Bookmarks must NOT be written when History.db fails with EPERM",
  );
  assert.equal(
    fs.existsSync(path.join(targetProfileDir, "Default", "History")),
    false,
    "History must NOT be written when History.db fails with EPERM",
  );
  assert.equal(
    fs.existsSync(path.join(targetProfileDir, MANIFEST_FILENAME)),
    false,
    "Manifest must NOT be created on pre-merge EPERM failure",
  );
  assert.deepEqual(fs.readdirSync(tempBaseDir), [], "temp dir must be cleaned up on EPERM failure");

  // Case 4: WAL sidecar EPERM must NOT be silently swallowed.
  const walPath = `${realHistoryPath}-wal`;
  fs.writeFileSync(walPath, Buffer.from("wal"));
  const walDeniedFs = {
    ...fs,
    copyFileSync: (src, dst) => {
      if (src === walPath) throw makeEperm(src);
      return fs.copyFileSync(src, dst);
    },
  };
  const walDeniedImporter = new BrowserProfileImporter({
    runtime: createFakeRuntime(path.join(tmpDir, "ditto-wal-eperm-profile")),
    platform: "darwin",
    homeDir: tmpDir,
    tempBaseDir,
    safariDir,
    fsImpl: walDeniedFs,
  });
  await assert.rejects(
    () =>
      walDeniedImporter.importProfile({
        profileId: SAFARI_PROFILE_ID,
        consentConfirmed: true,
        categories: { history: true },
      }),
    (err) => err.code === "full_disk_access_required",
  );
});

test("Safari import fails cleanly when Bookmarks.plist is corrupt or History.db schema is invalid with zero partial writes", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-safari-corrupt-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const safariDir = path.join(tmpDir, "Safari");
  fs.mkdirSync(safariDir, { recursive: true });
  fs.writeFileSync(
    path.join(safariDir, "Bookmarks.plist"),
    encodeBinaryPlist(buildSampleSafariBookmarksTree()),
  );
  // Write a SQLite DB missing history_items table.
  const badHistPath = path.join(safariDir, "History.db");
  const badDb = new DatabaseSync(badHistPath);
  badDb.exec("CREATE TABLE unrelated (id INTEGER PRIMARY KEY);");
  badDb.close();

  assert.throws(
    () => readSafariHistorySnapshot(badHistPath),
    (err) => err.code === "invalid_safari_history",
  );

  const targetProfileDir = path.join(tmpDir, "ditto-corrupt-profile");
  const importer = new BrowserProfileImporter({
    runtime: createFakeRuntime(targetProfileDir),
    platform: "darwin",
    homeDir: tmpDir,
    safariDir,
  });

  await assert.rejects(
    () =>
      importer.importProfile({
        profileId: SAFARI_PROFILE_ID,
        consentConfirmed: true,
        categories: { bookmarks: true, history: true },
      }),
    (err) => err.code === "invalid_safari_history",
  );

  assert.equal(
    fs.existsSync(path.join(targetProfileDir, "Default", "Bookmarks")),
    false,
    "Bookmarks must not be partially written when History.db fails validation",
  );
});
