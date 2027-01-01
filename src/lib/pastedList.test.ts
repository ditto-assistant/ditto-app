import { expect, it } from "vitest"
import { pastedList } from "./pastedList"

it.each([
  ["milk\neggs\nbread", ["milk", "eggs", "bread"]],
  ["milk\r\n\r\n  eggs \r\n", ["milk", "eggs"]],
  ["- milk\n* eggs\n• bread", ["milk", "eggs", "bread"]],
  ["- [ ] milk\n- [x] eggs\n[] bread", ["milk", "eggs", "bread"]],
  ["1. milk\n2) eggs", ["milk", "eggs"]],
  ["1. milk\n2. eggs\n3.", ["milk", "eggs"]],
  ["2. floor lamp\nrug", ["2. floor lamp", "rug"]],
  ["-5 degrees\n**bold**", ["-5 degrees", "**bold**"]],
  ["milk\n---\n-\n🎉", ["milk", "🎉"]],
])("reads %j", (text, items) => {
  expect(pastedList(text)).toEqual(items)
})

it.each(["", "milk", "milk\n", "\n- milk\n\n", "x\n".repeat(101)])(
  "finds no list in %j",
  (text) => {
    expect(pastedList(text)).toBeUndefined()
  }
)
