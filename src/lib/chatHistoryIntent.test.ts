import { strToU8, zipSync } from "fflate"
import { describe, expect, it, vi } from "vitest"
import {
  detectHistoryFile,
  historyImportIntent,
  isHistoryFileCandidate,
  isHistoryPaste,
  isSkillFile,
  mentionsSkillImport,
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

describe("history file routing", () => {
  it.each([
    [["conversations.json"], "chatgpt"],
    [["data/CONVERSATIONS-000.json", "data/conversations-001.json"], "chatgpt"],
    [["data/conversations.json", "users.json"], "claude"],
    [[".claude/projects/example/session.jsonl"], "claude"],
    [["Takeout/My Activity/Gemini Apps/MyActivity.json"], "gemini"],
    [["nested/prod-grok-backend.json"], "grok"],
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
    ["report.txt", "Import my Claude history", null],
    ["report.csv", "name,history\n", null],
  ] as const)(
    "inspects only strong history markers in %s",
    async (name, data, vendor) => {
      expect(await detectHistoryFile(new File([data], name))).toBe(vendor)
    }
  )
})
