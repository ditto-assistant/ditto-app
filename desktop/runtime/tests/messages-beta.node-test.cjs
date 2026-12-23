const { test } = require("node:test")
const assert = require("node:assert/strict")
const { DatabaseSync } = require("node:sqlite")
const { session } = require("../../../scripts/desktop/messages-beta.cjs")

function fixture(t) {
  const db = new DatabaseSync(":memory:")
  t.after(() => db.close())
  db.exec(`
    CREATE TABLE chat(style,service_name);
    INSERT INTO chat VALUES(45,'iMessage');
    CREATE TABLE handle(id);
    INSERT INTO handle VALUES('+15555550100'),('other');
    CREATE TABLE chat_handle_join(chat_id,handle_id);
    INSERT INTO chat_handle_join VALUES(1,1);
    CREATE TABLE message(text,attributedBody,handle_id,service,is_from_me,item_type,associated_message_type,date);
    CREATE TABLE chat_message_join(chat_id,message_id);
  `)
  let clock = Date.now()
  function add(text, sender = 1, self = 0, service = "iMessage") {
    const { lastInsertRowid } = db.prepare("INSERT INTO message VALUES(?,NULL,?,?,?,0,0,?)")
      .run(text,sender,service,self,(clock - 978307200000) * 1e6)
    db.prepare("INSERT INTO chat_message_join VALUES(1,?)").run(lastInsertRowid)
  }
  add("pair")
  add("/ditto history")
  const sent = []
  const asked = []
  const tick = session(db, "+15555550100", "pair", async prompt => {
    asked.push(prompt)
    return "answer"
  }, async (...args) => sent.push(args), () => clock)
  return { add, tick, sent, asked, advance: ms => { clock += ms }, db }
}

test("beta only relays fresh paired direct iMessages, once", async t => {
  const { add, tick, sent, asked } = fixture(t)
  add("pair",2)
  add("pair",1,1)
  add("pair",1,0,"SMS")
  add("/ditto before")
  await tick()
  assert.equal(sent.length,0)
  add("pair")
  await tick()
  assert.equal(sent.length,1)
  add("ordinary text")
  add("/ditto question")
  await tick()
  await tick()
  await tick()
  assert.deepEqual(asked,["question"])
  assert.deepEqual(sent[1],["1","answer","+15555550100"])
  add("STOP")
  assert.equal(await tick(),false)
})
test("beta expires unused pairing codes", async t => {
  const { add, tick, advance, sent } = fixture(t)
  advance(300000)
  add("pair")
  assert.equal(await tick(),false)
  assert.equal(sent.length,0)
})
test("beta stops on changed membership", async t => {
  const { add, tick, db, asked } = fixture(t)
  add("pair")
  await tick()
  db.exec("INSERT INTO chat_handle_join VALUES(1,2)")
  add("/ditto after change")
  assert.equal(await tick(),false)
  assert.deepEqual(asked,[])
})
