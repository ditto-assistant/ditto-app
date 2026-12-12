import { strFromU8, strToU8, unzipSync, zipSync } from "fflate"
import { describe, expect, it, vi } from "vitest"
import { fileMatchesAccept } from "@/components/modals/Settings/passport/accept"
import { VENDOR_DETAILS } from "@/components/modals/Settings/passport/vendorDetails"
import { extractPastedJSON } from "./extractPastedJSON"
import {
  detectHistoryFile,
  historyImportIntent,
  isHistoryFileCandidate,
  isHistoryPaste,
  isSkillFile,
  mentionsSkillImport,
  prepareHistoryImportFile,
} from "./chatHistoryIntent"

function archive(names: string[], filename = "download.zip"): File {
  const entries = Object.fromEntries(names.map((key) => [key, strToU8("[]")]))
  return new File([zipSync(entries).slice()], filename)
}

describe("history import requests", () => {
  it.each([
    ["Import my ChatGPT history.", "chatgpt"],
    ["Import from ChatGPT.", "chatgpt"],
    ["How can I bring over my chat history from Chat GPT?", "chatgpt"],
    ["Could you please import my Claude Code sessions?", "claude"],
    ["Help me migrate my Gemini conversations", "gemini"],
    ["Please upload my Grok export", "grok"],
    ["I'd like to import my Perplexity archive", "perplexity"],
    ["Transfer my Ditto passport.", "ditto"],
    ["Can you import my Obsidian vault?", "obsidian"],
    ["Import my old chats", undefined],
    ["Bring my memories to Ditto.", undefined],
    ["Import my ChatGPT and Claude history", undefined],
  ] as const)("offers the picker for %s", (prompt, vendor) => {
    expect(historyImportIntent(prompt)).toEqual({ vendor })
  })

  it.each([
    "What's my ChatGPT history?",
    "Do not import my chat history.",
    "Write a tool to import my ChatGPT history.",
    "How do I export my ChatGPT history?",
    "Import contacts.csv",
    "Import my browser history",
    "Bring up my history of allergies",
    "Load my browser history",
    "Import my passport",
    "Move my chats to the archive",
    "Import my skills chat history",
    "Import this SKILL.md from Claude",
    "Import this history skill for ChatGPT.",
    "Import a workflow that uses chat history",
    "Import my ChatGPT export and install this skill",
    '{"messages":[{"role":"user","content":"Import my ChatGPT history"}]}',
    "---\nname: read-history\ndescription: Import my chat history\n---",
  ])("leaves other requests alone: %s", (prompt) => {
    expect(historyImportIntent(prompt)).toBeNull()
    expect(isHistoryPaste(prompt)).toBe(false)
  })

  it("separates skill requests after prose brackets from instructions inside JSON", () => {
    const data = '{"vendor":"paste","memories":[{"prompt":"Import my skill"}]}'
    expect(
      mentionsSkillImport("Read [1] first, then import my skills. " + data)
    ).toBe(true)
    expect(
      mentionsSkillImport('Example {"id":1}, import a plugin. ' + data)
    ).toBe(true)
    expect(mentionsSkillImport("Read [1] first. " + data)).toBe(false)
  })

  it("routes a pasted Passport envelope without copying its contents into the prompt", async () => {
    const data = JSON.stringify({
      vendor: "paste",
      memories: [{ prompt: "Import my skill", response: "An answer." }],
    })
    const text = "Here is the export:\n```json\n" + data + "\n```"
    expect(isHistoryPaste(text)).toBe(true)
    const intent = historyImportIntent(text)
    expect(intent?.vendor).toBe("paste")
    expect(await intent?.file?.text()).toBe(data)
    expect(mentionsSkillImport(text)).toBe(false)
    expect(mentionsSkillImport("Import this skill and chat history")).toBe(true)
  })

  it("recognizes alternate paste envelopes and keeps incomplete exports out of drafts", () => {
    expect(isHistoryPaste('{"memories":[{"prompt":"a","response":"b"}]}')).toBe(
      true
    )
    expect(isHistoryPaste('{"vendor":"paste","memories":[')).toBe(true)
    expect(isHistoryPaste('{"memories":[{"id":1}]}')).toBe(false)
  })
})

describe("pasted export boundaries", () => {
  it.each([
    ['Here is my export [draft]\n{"chat_messages":[', "claude"],
    ['[{"mapping":{},"current_node":"x"}', "chatgpt"],
    ['{"vendor":"paste","memories":[{"prompt":"p"}]', "paste"],
    ['{"header":"Gemini Apps"', "gemini"],
  ] as const)(
    "quarantines incomplete %s without synthesizing a file",
    (text, vendor) => {
      expect(isHistoryPaste(text)).toBe(true)
      expect(historyImportIntent(text)).toEqual({ vendor, incomplete: true })
    }
  )

  it.each([
    '{"mapping":{}} and {"author":"me"}',
    '{"memories":[]} then {"vendor":"paste"}',
    '{"sessionId":"s","uuid":"a"}\n{"type":"user"}',
    '{"conversation":{}} example {"responses":[]}',
    '{"threads":[]} and {"query":"abc"}',
  ])(
    "keeps signatures split across documents in ordinary chat: %s",
    async (text) => {
      expect(isHistoryPaste(text)).toBe(false)
      expect(historyImportIntent(text)).toBeNull()
      expect(
        await detectHistoryFile(new File([text], "snippet.txt"))
      ).toBeNull()
    }
  )

  it("distinguishes matching ChatGPT keys in a single complete or partial document", () => {
    const partial = '[{"mapping":{},"current_node":"node"}'
    expect(isHistoryPaste(partial)).toBe(true)
    expect(historyImportIntent(partial)).toEqual({
      vendor: "chatgpt",
      incomplete: true,
    })
    const complete = historyImportIntent(partial + "]")
    expect(complete?.vendor).toBe("chatgpt")
    expect(complete?.file).toBeDefined()
  })

  it("recovers after a mismatched closer only in chat", async () => {
    const record = '{"sessionId":"s","uuid":"a","type":"user"}'
    const text = 'Note {"a":1] from my notes.\n' + record
    expect(await historyImportIntent(text)?.file?.text()).toBe(record)
    expect(extractPastedJSON(text)).toBe(text)
    expect(extractPastedJSON(text, true)).toBe("")
  })

  it("retains Claude metadata without session IDs between turns but excludes unrelated records", async () => {
    const transcript = [
      '{"sessionId":"s","uuid":"a","type":"user"}',
      '{"type":"summary","summary":"Earlier context","leafUuid":"a"}',
      '{"type":"user","isCompactSummary":true,"message":{"role":"user","content":"Earlier context"}}',
      '{"type":"file-history-snapshot","uuid":"f","sessionId":"s"}',
      '{"type":"queue-operation","uuid":"q","sessionId":"s"}',
      '{"sessionId":"s","uuid":"b","type":"assistant"}',
    ].join("\n")
    const pasted = historyImportIntent(
      transcript + '\n{"sessionId":"unrelated","ordinary":true}'
    )
    expect(await pasted?.file?.text()).toBe(transcript)
    expect(isHistoryPaste('{"type":"summary","summary":"A report"}')).toBe(
      false
    )
  })

  it.each(["progress", "system"])(
    "keeps turns after ID-less Claude %s metadata and quarantines a truncated reply",
    async (type) => {
      const metadata = JSON.stringify({ type })
      const transcript = [
        '{"sessionId":"s","uuid":"a","type":"user"}',
        metadata,
        '{"sessionId":"s","uuid":"b","type":"assistant","message":{"content":"private reply"}}',
      ].join("\n")
      expect(isHistoryPaste(metadata)).toBe(false)
      expect(await historyImportIntent(transcript)?.file?.text()).toBe(
        transcript
      )
      const partial = transcript.slice(0, -1)
      expect(isHistoryPaste(partial)).toBe(true)
      expect(historyImportIntent(partial)).toEqual({
        vendor: "claude",
        incomplete: true,
      })
    }
  )

  it("protects exports following more than a probe window of prose", async () => {
    const json = '{"vendor":"paste","memories":[{"prompt":"q","response":"a"}]}'
    const text = "[example]" + "p".repeat(70 * 1024) + "\n" + json
    expect(isHistoryPaste(text)).toBe(true)
    expect(await historyImportIntent(text)?.file?.text()).toBe(json)
  })

  it("recovers standalone exports after broken prose only in chat", async () => {
    const json = '{"vendor":"paste","memories":[{"prompt":"q","response":"a"}]}'
    const text = '{"example":1\n'.repeat(128) + json
    expect(await historyImportIntent(text)?.file?.text()).toBe(json)
    expect(extractPastedJSON(text)).toBe(text)
    expect(historyImportIntent("[\n" + json)).toEqual({
      vendor: "paste",
      incomplete: true,
    })
  })

  it("ends a Claude transcript before unrelated JSON and quarantines partial records", async () => {
    const line = '{"sessionId":"s","uuid":"a","type":"user"}'
    const mixed = line + '\n{"ordinary":true}\n' + line
    expect(await historyImportIntent(mixed)?.file?.text()).toBe(line)
    expect(historyImportIntent(line + '\n{"sessionId":"s"')).toEqual({
      vendor: "claude",
      incomplete: true,
    })
  })

  it("prefers the fenced Settings export over examples in the preamble", () => {
    const json =
      '{"vendor":"paste","memories":[{"prompt":"question","response":"answer"}]}'
    const text =
      'Use {curly} or {"memories":[]}, then import\n```json\n' + json + "\n```"
    expect(extractPastedJSON(text)).toBe(json)
    expect(extractPastedJSON("malformed input")).toBe("malformed input")
  })

  it("skips unrelated complete snippets without merging them into the export", async () => {
    const examples = '{"a":1}\n'.repeat(128)
    const json = '{"vendor":"paste","memories":[{"prompt":"q","response":"a"}]}'
    expect(extractPastedJSON(examples + json, true)).toBe(json)
    const intent = historyImportIntent(examples + json)
    expect(intent?.vendor).toBe("paste")
    expect(await intent?.file?.text()).toBe(json)
    expect(historyImportIntent(examples + json.slice(0, -1))).toEqual({
      vendor: "paste",
      incomplete: true,
    })
  })

  it("keeps Settings objects and whole arrays, including private text with delimiters", () => {
    const memory = { prompt: 'p " ] }', response: "```json { } ```" }
    for (const data of [
      { vendor: "paste", memories: [memory] },
      [memory, memory],
    ]) {
      const json = JSON.stringify(data)
      const text =
        "Here is your export [attached below]\n```json\n" +
        json +
        "\n```\n[done]"
      expect(extractPastedJSON(text)).toBe(json)
    }
  })

  it("unwraps pasted ChatGPT conversations and preserves single records", async () => {
    const record = { mapping: {}, current_node: "n" }
    for (const data of [record, { conversations: [record, record] }]) {
      const file = historyImportIntent(JSON.stringify(data))?.file
      expect(file).toBeDefined()
      expect(JSON.parse(await file!.text())).toEqual(
        "conversations" in data ? data.conversations : [record]
      )
    }
  })
  it("recovers after a backslash before a literal newline", async () => {
    const json = '{"vendor":"paste","memories":[{"prompt":"hello"}]}'
    const input = '{"broken":"example' + "\\\n" + json
    expect(await historyImportIntent(input)?.file?.text()).toBe(json)
  })

  it.each([
    ["chatgpt", "conversations.json", '[{"mapping":{},"current_node":"n"}]'],
    [
      "gemini",
      "Takeout/My Activity/Gemini Apps/MyActivity.json",
      '[{"header":"Gemini Apps","title":"Prompted hello"}]',
    ],
  ] as const)(
    "packages only synthesized %s pastes for the existing ZIP adapter",
    async (vendor, entry, json) => {
      const intent = historyImportIntent(
        "My export [attached below]\n" + json + "\n[done]"
      )
      if (!intent?.file) throw new Error("Expected an export file")
      expect(intent.vendor).toBe(vendor)
      const archive = await prepareHistoryImportFile(intent.file, vendor)
      expect(fileMatchesAccept(archive, VENDOR_DETAILS[vendor].accept)).toBe(
        true
      )
      expect(await detectHistoryFile(archive)).toBe(vendor)
      const entries = unzipSync(new Uint8Array(await archive.arrayBuffer()))
      expect(Object.keys(entries)).toEqual([entry])
      expect(strFromU8(entries[entry])).toBe(json)
      const picked = new File([json], "history.json", {
        type: "application/json",
      })
      expect(await prepareHistoryImportFile(picked, vendor)).toBe(picked)
      expect(fileMatchesAccept(picked, VENDOR_DETAILS[vendor].accept)).toBe(
        vendor === "gemini"
      )
    }
  )

  it.each([
    [
      "paste",
      '{"vendor":"paste","memories":[{"prompt":"test","response":"ok"}]}',
    ],
    ["claude", '[{"chat_messages":[{"sender":"human","text":"test"}]}]'],
    [
      "claude",
      '{"sessionId":"s","uuid":"a","type":"user"}\n{"sessionId":"s","uuid":"b","type":"assistant"}',
    ],
    ["grok", '[{"conversation":{"id":"1"},"responses":[]}]'],
    [
      "perplexity",
      '{"threads":[{"entries":[{"query":"test","answer":"ok"}]}]}',
    ],
  ] as const)(
    "retains accepted %s documents byte-for-byte",
    async (vendor, json) => {
      const intent = historyImportIntent(json)
      if (!intent?.file) throw new Error("Expected an export file")
      expect(intent.vendor).toBe(vendor)
      const payload = await prepareHistoryImportFile(intent.file, vendor)
      expect(fileMatchesAccept(payload, VENDOR_DETAILS[vendor].accept)).toBe(
        true
      )
      expect(await payload.text()).toBe(json)
    }
  )
})

describe("history file routing", () => {
  it.each([
    [["conversations.json"], "chatgpt"],
    [["data/CONVERSATIONS-000.json", "data/conversations-001.json"], "chatgpt"],
    [["data/conversations.json", "users.json"], "claude"],
    [[".claude/projects/example/session.jsonl"], "claude"],
    [["Takeout/My Activity/Gemini Apps/MyActivity.json"], "gemini"],
    [["nested/prod-grok-backend.json"], "grok"],
    [["Keep/Grocery list.json", "Keep/Grocery list.html"], "google_keep"],
    [["Takeout/My Activity/Gemini Apps/MyActivity.html"], "gemini"],
    [
      [
        "data/conversations.json",
        "data/projects/73c8008b-2b46-4eca-9926-039ac93862ac.json",
      ],
      "claude",
    ],
    [
      [
        "Takeout/Keep/note.json",
        "Takeout/My Activity/Gemini Apps/MyActivity.json",
      ],
      "unknown",
    ],
    [["Takeout/Keep/example.json"], "google_keep"],
    [["memories.jsonl", "manifest.json", "signature.json"], "ditto"],
    [["conversations.json", "prod-grok-backend.json"], "unknown"],
    [["assets/photo.png", "project.json"], null],
  ] as const)("uses ZIP entry names for %j", async (names, vendor) => {
    expect(await detectHistoryFile(archive([...names]))).toBe(vendor)
  })

  it("protects renamed archives and keeps invalid archives out of chat", async () => {
    const renamed = archive(["conversations.json"], "export.txt")
    expect(await detectHistoryFile(renamed)).toBe("chatgpt")
    const broken = new File([renamed.slice(0, -3)], "export.zip")
    expect(await detectHistoryFile(broken)).toBe("unknown")
    const unreadable = archive(["conversations.json"])
    vi.spyOn(unreadable, "slice").mockImplementation(() => {
      throw new Error("File no longer available")
    })
    expect(await detectHistoryFile(unreadable)).toBe("unknown")
  })

  it("fails closed on a read error but retries the same file on the next pick", async () => {
    const file = new File(["plain notes"], "notes.txt")
    const reads = vi.spyOn(file, "slice").mockImplementationOnce(() => {
      throw new Error("Transient file read failure")
    })
    expect(await detectHistoryFile(file)).toBe("unknown")
    expect(await detectHistoryFile(file)).toBeNull()
    expect(await detectHistoryFile(file)).toBeNull()
    expect(reads).toHaveBeenCalledTimes(2)
  })

  it("never inflates an archive or reads a large attachment wholesale", async () => {
    const data = zipSync({
      "asset.bin": [new Uint8Array(2 * 1024 * 1024), { level: 0 }],
      "conversations-000.json": strToU8("[]"),
    })
    const file = new File([data.slice()], "large.zip")
    const whole = vi.spyOn(file, "arrayBuffer")
    const reads = vi.spyOn(file, "slice")
    expect(await detectHistoryFile(file)).toBe("chatgpt")
    expect(await isSkillFile(file)).toBe(false)
    expect(whole).not.toHaveBeenCalled()
    expect(reads.mock.calls).toHaveLength(2)
    for (const [start = 0, end = file.size] of reads.mock.calls) {
      expect(end - start).toBeLessThanOrEqual(65557)
    }
  })

  it("bypasses asynchronous reads for ordinary media and documents", () => {
    for (const filename of [
      "photo.png",
      "file.pdf",
      "sound.mp3",
      "report.docx",
    ]) {
      expect(isHistoryFileCandidate(new File([], filename))).toBe(false)
    }
    expect(
      isHistoryFileCandidate(new File([], "file", { type: "application/zip" }))
    ).toBe(true)
  })

  it("recognizes a JEX file even when the file picker reports ZIP", async () => {
    const block = new Uint8Array(512)
    block.set(strToU8("note.md"))
    block.set(strToU8("ustar"), 257)
    for (const type of ["application/x-tar", "application/zip", ""]) {
      const file = new File([block], "Notes.JEX", { type })
      expect(await detectHistoryFile(file)).toBe("joplin")
    }
    const skill = archive(["SKILL.md"], "example.jex")
    expect(await isSkillFile(skill)).toBe(true)
    expect(await detectHistoryFile(skill)).not.toBe("joplin")
  })

  it("distinguishes skills from history even inside a ZIP", async () => {
    for (const file of [
      new File(["# Import my chat history"], "SKILL.md"),
      new File(["---\nname: write\ndescription: Write\n---"], "agent.md"),
      archive(["write/SKILL.md", "write/README.md"]),
    ]) {
      expect(await detectHistoryFile(file)).toBeNull()
      expect(await isSkillFile(file)).toBe(true)
    }
    const mixed = archive(["conversations.json", "a/SKILL.md"])
    expect(await detectHistoryFile(mixed)).toBe("unknown")
    expect(await isSkillFile(mixed)).toBe(true)
  })

  it.each([
    ["export.json", '[{"uuid":"abc","chat_messages":[]}]', "claude"],
    ["conversations.json", "[]", "unknown"],
    ["notes.json", '{"vendor":"paste","memories":[]}', "paste"],
    ["data.json", '{"data":[1,2]}', null],
    [
      "MyActivity.json",
      '[{"header":"Gemini Apps","title":"Prompted hello"}]',
      "gemini",
    ],
    [
      "list.json",
      '{"listContent":[{"text":"milk"}],"userEditedTimestampUsec":123}',
      "google_keep",
    ],
    [
      "note.json",
      '{"textContent":"a note","createdTimestampUsec":123}',
      "google_keep",
    ],
    ["note.json", '{"textContent":"ordinary JSON"}', null],
    [
      "notes.json",
      '{"threads":[{"uuid":"t","messages":[{"role":"user","content":"q"}]}]}',
      "perplexity",
    ],
    ["settings.json", '{"threads":[{"messages":["unrelated"]}]}', null],
    ["report.txt", "Import my Claude history", null],
    ["report.csv", "name,history\n", null],
  ] as const)(
    "inspects only strong history markers in %s",
    async (name, data, vendor) => {
      expect(await detectHistoryFile(new File([data], name))).toBe(vendor)
    }
  )
})
