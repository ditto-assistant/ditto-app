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

const at = {pid:12,window_id:21,coordinate_space:{width:800,height:600}}

test("touch input reaches the visible window in its own points, never as real pointer input", async () => {
  const {source,session,calls} = fixture()
  for (const [name,button,count] of [["click","left",1],["double_click","left",2],["right_click","right",1]]) {
    calls.length = 0
    await dispatchLivePointer(source,session,"computer_"+name,{liveFrame,x:300,y:150,pid:999,window_id:42})
    assert.deepEqual(calls.at(-1),{name:"computer_click",args:{...at,x:400,y:200,button,count}})
    // The engine maps points only onto a window it has just seen.
    assert.deepEqual(calls.at(-2),{name:"computer_get_window_state",args:{pid:12,window_id:21,include_accessibility_tree:false}})
  }
  await dispatchLivePointer(source,session,"computer_scroll",{liveFrame,x:300,y:150,direction:"down",amount:2})
  assert.deepEqual(calls.at(-1).args,{...at,x:400,y:200,delivery_mode:"foreground",direction:"down",amount:2})
  await dispatchLivePointer(source,session,"computer_drag",{liveFrame,from_x:300,from_y:150,to_x:325,to_y:175})
  assert.deepEqual(calls.at(-1),{name:"computer_drag",args:{...at,from_x:400,from_y:200,to_x:450,to_y:250}})
  assert.ok(calls.every(call => call.name !== "computer_bring_to_front"), "the front window stays put")
})

test("a covered window comes forward before it is touched, and a refusal stops there", async () => {
  const front = {pid:9,window_id:90,z_index:5,is_on_screen:true,bounds:{x:0,y:0,width:100,height:100}}
  const calls = []
  let refuse = null
  const session = {call: async (name) => {
    calls.push(name)
    if (name === refuse) return {isError:true,content:[{type:"text",text:"no"}]}
    return {structuredContent:{windows:[front,{...windowInfo,z_index:1}]}}
  }}
  const {source} = fixture()
  const click = () => dispatchLivePointer(source,session,"computer_click",{liveFrame,x:300,y:150})
  await click()
  assert.deepEqual(calls.slice(-3),["computer_bring_to_front","computer_get_window_state","computer_click"])
  refuse = "computer_bring_to_front"
  calls.length = 0
  assert.equal((await click()).isError,true)
  assert.equal(calls.includes("computer_click"),false)
})

test("a tap on an open menu presses the item under it", async () => {
  const calls = []
  const item = {role:"AXMenuItem",element_token:"s00000001:4",frame:{x:560,y:290,w:120,h:22}}
  let elements = [item]
  const session = {call: async (name,args) => {
    calls.push([name,args])
    if (name === "computer_get_window_state") return {structuredContent:{elements}}
    if (name !== "computer_list_windows") return {}
    const menu = {pid:12,window_id:77,layer:101,z_index:9,is_on_screen:true,bounds:{x:550,y:280,width:200,height:200}}
    return {structuredContent:{windows:args.pid ? [windowInfo,menu] : [windowInfo]}}
  }}
  const {source} = fixture()
  // Frame pixel 300,150 is screen point 600,300.
  await dispatchLivePointer(source,session,"computer_click",{liveFrame,x:300,y:150})
  assert.deepEqual(calls.at(-1),["computer_click",{pid:12,window_id:21,element_token:"s00000001:4"}])
  elements = []
  calls.length = 0
  assert.equal((await dispatchLivePointer(source,session,"computer_click",{liveFrame,x:300,y:150})).isError,true)
  assert.equal(calls.some(([name]) => name === "computer_click"),false)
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
  assert.deepEqual([click.pid,click.window_id,click.x,click.y],[12,21,400,200])
})

test("highest z_index wins even if a lower overlapping window is returned first", async () => {
  const {source} = fixture()
  const session = {call: async (name, args) => name === "computer_list_windows"
    ? {structuredContent:{windows:[{...windowInfo,z_index:2},{...windowInfo,pid:203,window_id:44,z_index:9}]}}
    : args}
  const args = await dispatchLivePointer(source,session,"computer_click",{liveFrame,x:300,y:150})
  assert.deepEqual([args.pid,args.window_id],[203,44])
})
