import test from 'node:test'
import assert from 'node:assert/strict'
import { ComputerControl } from '../control.js'

function fixture() {
  let panel, tool, decision = 'allowed-once'
  const requests = [], operations = []
  const agent = {session:{id:'personal'},ctx:{get:()=>({register(def){tool=def;return ()=>{tool=null}}})}}
  const selection = {value:{sessionId:'personal'}}
  const host = {get:name=>name==='approval'?{request:async req=>{requests.push(req);return typeof decision==='function'?decision(req):decision}}:{}}
  host.sessionController = {resolveAgent:async()=>({agent})}
  const native = {available:true,panel(callbacks){panel=callbacks;return {close(){}}},async run(req){
    operations.push(req)
    if(req.op==='windows') return {windows:[{handle:'12',pid:30,born:'2',app:'Notes',title:'Desktop fixture'},{handle:'14',pid:40,born:'8',app:'Calc',title:'Calc fixture'}]}
    if(req.op==='inspect') return {items:[{rid:'1.2',name:'Entry',type:'Edit',auto:'input',actions:['set_text'],value:'hello'}],more:false}
    return {done:true}
  }}
  const ctl=new ComputerControl(host,selection,native)
  const exec=(args,who=agent)=>ctl.execute(args,{agent:who,signal:new AbortController().signal,callId:'testing'})
  const enable=async()=>{await ctl.begin();await panel.allow();assert.ok(tool)}
  return {ctl,agent,selection,exec,enable,requests,operations,get tool(){return tool},get panel(){return panel},decide:v=>{decision=v}}
}

test('whole desktop requires a local grant, only its owning session gets the tool, closing revokes it',async()=>{
  const f=fixture()
  await assert.rejects(f.exec({action:'windows'}))
  await f.ctl.begin()
  assert.equal(f.ctl.state().phase,'pending')
  assert.equal(f.tool,undefined)
  await f.panel.allow()
  assert.equal(f.ctl.state().phase,'active')
  await assert.rejects(f.exec({action:'windows'},{session:{id:'other'}}))
  const out=await f.exec({action:'windows'})
  assert.match(out.text,/Desktop fixture/)
  assert.match(out.text,/Calc fixture/)
  const old=f.panel
  f.ctl.stop()
  assert.equal(f.tool,null)
  await old.allow()
  await assert.rejects(f.exec({action:'windows'}))
})

test('input names its window, control and literal text for one approval; stale controls fail closed',async()=>{
  const f=fixture();await f.enable()
  const windows=await f.exec({action:'windows'})
  const window=windows.text.match(/\b(w[0-9a-f]+)\b/)[1]
  const scan=await f.exec({action:'inspect',window})
  const control=scan.text.match(/\b(c[0-9a-f]+)\b/)[1]
  const args={action:'set_text',window,control,text:'中文示例'}
  f.decide('rejected')
  await assert.rejects(f.exec(args))
  assert.equal(f.operations.filter(x=>x.op==='set_text').length,0)
  f.decide('allowed-once')
  await f.exec(args)
  assert.match(f.requests.at(-1).reason,/Desktop fixture.*Entry.*中文示例/s)
  assert.equal(f.operations.filter(x=>x.op==='set_text').length,1)
  await assert.rejects(f.exec(args))
})

test('revoking during a pending approval prevents a late confirmed action',async()=>{
  const f=fixture();await f.enable()
  let pending
  f.decide(()=>new Promise(resolve=>{pending=resolve}))
  const action=f.exec({action:'open_app',app:'calculator'})
  while(!pending) await new Promise(resolve=>setImmediate(resolve))
  f.ctl.stop();pending('allowed-once')
  await assert.rejects(action)
  assert.equal(f.operations.length,0)
})

test('text-only routes can inspect controls without capturing an image and never accept guessed frames',async()=>{
  const f=fixture();await f.enable()
  const windows=await f.exec({action:'windows'})
  const window=windows.text.match(/\b(w[0-9a-f]+)\b/)[1]
  await assert.rejects(f.exec({action:'screenshot',window}),/inspect/)
  await assert.rejects(f.exec({action:'point',window,frame:'guessed',x:1,y:1}),/截图/)
  assert.deepEqual(f.operations.map(op=>op.op),['windows'])
  assert.equal(f.requests.length,0)
})

test('replacing the selected session while local confirmation is pending cannot arm the new one',async()=>{
  const f=fixture()
  await f.ctl.begin()
  f.selection.value.sessionId='somewhere-else'
  await f.panel.allow()
  assert.equal(f.ctl.state().phase,'off')
  assert.equal(f.tool,undefined)
})
