import { describe, expect, it } from "vitest"
import {
  adjacentLessons,
  buildCourseOutline,
  type CourseFile,
  formatLessonDuration,
  parseLessonName,
  resumeLesson,
  UNGROUPED_MODULE_TITLE,
} from "./courseOutline"

const audio = (id: string, path: string, title = ""): CourseFile => ({
  id,
  agentId: "main",
  path,
  title,
  contentType: "audio/mpeg",
  fileType: "audio",
})

describe("parseLessonName", () => {
  it("splits series and track numbers", () => {
    expect(parseLessonName("Sample CD 7 Track 3")).toEqual({
      module: "Sample CD 7",
      number: 3,
      title: "Track 3",
    })
    expect(parseLessonName("Sample CD 2 Track 02")).toMatchObject({
      module: "Sample CD 2",
      number: 2,
    })
  })

  it("keeps a subtitle after the number as the lesson title", () => {
    expect(
      parseLessonName("Compliance Disc 8 - Questions and Answers")
    ).toEqual({
      module: "Compliance",
      number: 8,
      title: "Questions and Answers",
    })
  })

  it("groups a single numbered series and trims connectors", () => {
    expect(parseLessonName("Wealth Basics CD 6")).toMatchObject({
      module: "Wealth Basics",
      number: 6,
    })
    expect(parseLessonName("Final edit to Disc 3")).toMatchObject({
      module: "Final edit",
      number: 3,
    })
    expect(parseLessonName("Through The Lens Track 5")).toMatchObject({
      module: "Through The Lens",
      number: 5,
    })
  })

  it("returns no module for names without a series", () => {
    expect(parseLessonName("Audio Business Card")).toEqual({
      module: null,
      number: null,
      title: "Audio Business Card",
    })
  })
})

describe("buildCourseOutline", () => {
  it("prefers folders and sorts numerically", () => {
    const outline = buildCourseOutline([
      audio("b", "/Module 2/Lesson 1.mp3"),
      audio("a10", "/Module 1/Lesson 10.mp3"),
      audio("a2", "/Module 1/Lesson 2.mp3"),
      audio("a1", "/Module 1/Lesson 1.mp3"),
      {
        ...audio("pdf", "/Workbook.pdf"),
        contentType: "application/pdf",
        fileType: "pdf",
      },
      {
        ...audio("img", "/cover.png"),
        contentType: "image/png",
        fileType: "image",
      },
    ])
    expect(outline.modules.map((m) => m.title)).toEqual([
      "Module 1",
      "Module 2",
    ])
    expect(outline.modules[0]!.lessons.map((l) => l.file.id)).toEqual([
      "a1",
      "a2",
      "a10",
    ])
    expect(outline.modules[0]!.lessons.map((l) => l.index)).toEqual([1, 2, 3])
    expect(outline.resources.map((r) => r.id)).toEqual(["pdf"])
    expect(outline.total).toBe(4)
  })

  it("falls back to name patterns at the root, with a catch-all last", () => {
    const outline = buildCourseOutline([
      audio("t9", "/Sample CD 7 Track 9.mp3"),
      audio("t10", "/Sample CD 7 Track 10.mp3"),
      audio("t1", "/Sample CD 7 Track 1.mp3"),
      audio("c2", "/Sample CD 2 Track 02.mp3"),
      audio("card", "/Audio Business Card.mp3"),
    ])
    expect(outline.modules.map((m) => m.title)).toEqual([
      "Sample CD 2",
      "Sample CD 7",
      UNGROUPED_MODULE_TITLE,
    ])
    expect(outline.modules[1]!.lessons.map((l) => l.file.id)).toEqual([
      "t1",
      "t9",
      "t10",
    ])
  })

  it("applies durations and progress, and picks the resume lesson", () => {
    const files = [
      audio("l1", "/M/L 1.mp3"),
      audio("l2", "/M/L 2.mp3"),
      audio("l3", "/M/L 3.mp3"),
    ]
    const outline = buildCourseOutline(files, {
      durations: new Map([["l1", 120]]),
      progress: new Map([
        [
          "l1",
          {
            positionSeconds: 0,
            durationSeconds: 120,
            completed: true,
            updatedAt: "2026-12-15T10:00:00Z",
          },
        ],
        [
          "l3",
          {
            positionSeconds: 30,
            durationSeconds: 90,
            completed: false,
            updatedAt: "2026-12-15T11:00:00Z",
          },
        ],
      ]),
    })
    expect(outline.completed).toBe(1)
    expect(outline.durationSeconds).toBe(210)
    expect(resumeLesson(outline)).toMatchObject({
      started: true,
      lesson: { file: { id: "l3" } },
    })
    expect(adjacentLessons(outline, "l2").previous?.file.id).toBe("l1")
    expect(adjacentLessons(outline, "l2").next?.file.id).toBe("l3")
  })

  it("resumes at the first unfinished lesson when nothing is in progress", () => {
    const outline = buildCourseOutline([audio("x", "/M/L 1.mp3")])
    expect(resumeLesson(outline)).toMatchObject({ started: false })
  })

  it("splits large multi-series folders into per-series modules in track order", () => {
    const files: CourseFile[] = []
    for (let cd = 1; cd <= 3; cd++) {
      for (let tr = 1; tr <= 4; tr++) {
        files.push(
          audio(`c${cd}t${tr}`, `/Big Pack/Sample CD ${cd} Track ${tr}.mp3`)
        )
      }
    }
    files.push(audio("b1", "/Big Pack/Bonus Series Track 1.mp3"))
    files.push(audio("b2", "/Big Pack/Bonus Series Track 2.mp3"))
    const outline = buildCourseOutline(files)
    expect(outline.modules.map((m) => m.title)).toEqual([
      "Bonus Series",
      "Sample CD 1",
      "Sample CD 2",
      "Sample CD 3",
    ])
    expect(outline.modules[1]!.lessons.map((l) => l.file.id)).toEqual([
      "c1t1",
      "c1t2",
      "c1t3",
      "c1t4",
    ])
    expect(outline.modules[1]!.lessons.map((l) => l.title)).toEqual([
      "Track 1",
      "Track 2",
      "Track 3",
      "Track 4",
    ])
  })
})

describe("formatLessonDuration", () => {
  it("formats seconds, minutes and hours", () => {
    expect(formatLessonDuration(0)).toBe("")
    expect(formatLessonDuration(45)).toBe("45 s")
    expect(formatLessonDuration(12 * 60)).toBe("12 min")
    expect(formatLessonDuration(65 * 60)).toBe("1 h 5 min")
  })
})
