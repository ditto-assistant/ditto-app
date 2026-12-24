const test = require("node:test")
const assert = require("node:assert/strict")
const { dispatchLivePointer } = require("../src/live-pointer.cjs")
const { createHelperScreenSource } = require("../src/helper-screen-source.cjs")

const liveFrame = {width: 800, height: 500}
const bounds = {x: 200, y: 100, width: 800, height: 600}
const windowInfo = {pid: 12, window_id: 21, bounds, is_on_screen: true}
function fixture() {
  const calls = []
  const display = {width: 1600, height: 1000, scale: 2}
  const source = { display: () => display }
  const session = {call: async (name, args) => {
    calls.push({name, args})
    return {structuredContent: {windows: [{...windowInfo, pid: 52, is_on_screen: false}, windowInfo]}}
  }}
  return {source, session, calls}
}

test("touch input uses the visible window's Retina pixels after downsampling", async () => {
  const {source,session,calls} = fixture()
  for (const [name,button,count] of [["click","left",1],["double_click","left",2],["right_click","right",1]]) {
    await dispatchLivePointer(source,session,"computer_"+name,{liveFrame,x:300,y:150,pid:999,window_id:42})
    assert.deepEqual(calls.at(-1),{name:"computer_click",args:{pid:12,window_id:21,x:800,y:400,button,count,delivery_mode:"foreground"}})
  }
  await dispatchLivePointer(source,session,"computer_scroll",{liveFrame,x:300,y:150,direction:"down",amount:2})
  assert.deepEqual(calls.at(-1).args,{pid:12,window_id:21,x:800,y:400,delivery_mode:"foreground",direction:"down",amount:2})
  await dispatchLivePointer(source,session,"computer_drag",{liveFrame,from_x:300,from_y:150,to_x:325,to_y:175})
  assert.deepEqual(calls.at(-1).args,{pid:12,window_id:21,from_x:800,from_y:400,to_x:900,to_y:500,delivery_mode:"foreground"})
})

test("rejects blank space, invalid frames, cross-window drags and late window results", async () => {
  const {source,session,calls} = fixture()
  for (const args of [{liveFrame,x:10,y:10},{liveFrame,x:810,y:90},{liveFrame:{width:0,height:80},x:0,y:0}]) {
    assert.equal((await dispatchLivePointer(source,session,"computer_click",args)).isError,true)
  }
  assert.equal((await dispatchLivePointer(source,session,"computer_drag",{liveFrame,from_x:300,from_y:150,to_x:10,to_y:10})).isError,true)
  const pending = dispatchLivePointer(source,session,"computer_click",{liveFrame,x:300,y:150})
  source.display = () => null
  assert.equal((await pending).isError,true)
  assert.ok(calls.every(c => c.name === "computer_list_windows"))
})

test("display geometry comes from helper capture and clears on stop", async () => {
  const image = {getSize:()=>({width:3200,height:2000}),isEmpty:()=>false,toJPEG:()=>Buffer.from("jpg")}
  const source = createHelperScreenSource({enabled:true,createSession:async()=>({close(){},call:async()=>({
    structuredContent:{screen_width:1600,screen_height:1000},
    content:[{type:"image",mimeType:"image/png",data:"cG5n"}],
  })})}, {createFromBuffer:()=>image})
  await source.capture({maxWidth:3200,maxHeight:2000,quality:70})
  assert.deepEqual(source.display(),{width:1600,height:1000,scale:2})
  image.toJPEG = () => Buffer.alloc(0)
  await source.capture({maxWidth:3200,maxHeight:2000,quality:70})
  assert.equal(source.display(),null)
  source.stop()
  assert.equal(source.display(),null)
})

test("supports the same window identity and geometry aliases as ComputerService", async () => {
  const {source} = fixture()
  const session = {call: async (name, args) => name === "computer_list_windows"
    ? {structuredContent:{windows:[{pid:"12",windowId:"21",frame:{left:200,top:100,w:800,h:600}}]}}
    : args}
  const click = await dispatchLivePointer(source,session,"computer_click",{liveFrame,x:300,y:150})
  assert.deepEqual([click.pid,click.window_id,click.x,click.y],[12,21,800,400])
})

test("highest z_index wins even if a lower overlapping window is returned first", async () => {
  const {source} = fixture()
  const session = {call: async (name, args) => name === "computer_list_windows"
    ? {structuredContent:{windows:[{...windowInfo,z_index:2},{...windowInfo,pid:203,window_id:44,z_index:9}]}}
    : args}
  const args = await dispatchLivePointer(source,session,"computer_click",{liveFrame,x:300,y:150})
  assert.deepEqual([args.pid,args.window_id],[203,44])
})
