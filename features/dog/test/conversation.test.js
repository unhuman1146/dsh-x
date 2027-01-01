import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {Conversation,recent,activities} from '../conversation.js'
import {ProgressTracker} from '../../work/progress.js'
import {createDog} from '../client.js'
import {createDogArt} from '../art.js'
import {createDogPanels} from '../panels.js'
import {createDogVoice} from '../voice.js'
import {dogCSS} from '../style.js'

function setup(){
  const session={id:'my-dog',events:[],get seq(){return this.events.length},eventAt(i){return this.events[i]}}
  const store={value:{sessionId:session.id}},frames=[],prompts=[],cancelled=[]
  const host={sessionController:{resolveAgent:async()=>({agent:{session}}),
    prompt:async req=>prompts.push(req),cancel:async req=>cancelled.push(req)}}
  const listeners=new Set()
  const progress=new ProgressTracker((id,step)=>{for(const sub of listeners)sub(id,'session',step)})
  const chat=new Conversation(host,store,{progress,subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn)}})
  chat.subscribers.add(frame=>frames.push(frame))
  function emit(type,data={}){
    const e={type,data,seq:session.seq}
    session.events.push(e);progress.event(session,e);chat.event(session,e)
  }
  const begin=(turn=1)=>emit('turn/start',{turn})
  const user=(id,text='hello')=>emit('user/message',{source:{kind:'user',rpcId:id},content:[{type:'text',text}]})
  const reply=(text='reply')=>emit('assistant/message',{message:{content:[{type:'reasoning',text:'private'},{type:'text',text}]}})
  const end=(kind='completed')=>emit('turn/end',{reason:{kind}})
  const live=(type,data={})=>chat.frame(session,{type,attemptId:'attempt',...data})
  return {chat,session,store,frames,prompts,cancelled,emit,begin,user,reply,end,live}
}

test('a native Dog panel, sidebar glyph, and no replacement of the original chat slot',()=>{
  const slots=[]
  const react={memo:fn=>fn}
  const dog=createDog(()=>react,createDogVoice,createDogArt,createDogPanels,dogCSS)
  dog.apply({slots:{inject:(id,fn)=>fn(),register:(o,component)=>slots.push({...o,component})}})
  assert.deepEqual(slots.map(o=>o.name),['sidebar.panellist','main'])
  assert.equal(slots[0].id,slots[1].key)
  assert.equal(slots[0].label(),'Dog 助手')
  assert.notEqual(slots[1].key,'conversation')
})

test('stream has only committed user-visible text, public work labels and deduplicated text deltas',async()=>{
  const f=setup()
  f.begin();f.user('dog:chat:web-request-000')
  f.emit('system/message',{text:'private'})
  f.emit('user/message',{source:{kind:'job'},content:'private'})
  f.emit('tool/call',{name:'read_file',callId:'c',arguments:'private'})
  f.emit('tool/result',{message:{toolCallId:'c',content:'private'}})
  f.live('start')
  f.live('chunk',{index:0,chunk:{type:'reasoning-delta',text:'private'}})
  f.live('chunk',{index:1,chunk:{type:'text-delta',text:'visible'}})
  f.live('chunk',{index:1,chunk:{type:'text-delta',text:'private'}})
  f.chat.frame({id:'another'},{type:'chunk',attemptId:'attempt',chunk:{type:'text-delta',text:'private'}})
  assert.deepEqual(f.frames.filter(e=>e.kind==='delta'),[{kind:'delta',text:'visible'}])
  const res=Object.assign(new EventEmitter(),{lines:[],writeHead(){},write(s){this.lines.push(JSON.parse(s))},end(){this.emit('close')}})
  await f.chat.stream(res,f.session.id)
  assert.equal(res.lines[0].live,'visible')
  f.reply('visible')
  f.live('end');f.end()
  assert.equal(f.chat.live,null)
  assert.doesNotMatch(JSON.stringify([recent(f.session),f.frames,res.lines]),/private/)
  assert.deepEqual(recent(f.session).messages.map(m=>m.text),['hello','visible'])
  assert.ok(f.frames.some(f=>f.step?.text?.includes('读取材料')))
  res.end()
  assert.equal(f.chat.subscribers.size,1)
})

test('history pages join without gaps, tool content and attachments stay private',async()=>{
  const f=setup()
  for(let i=0;i<67;i++)f.user('id'+i,String(i))
  const tail=recent(f.session)
  assert.equal(tail.messages.length,64)
  const head=await f.chat.history(f.session.id,tail.before)
  assert.deepEqual(head.messages.map(m=>m.text),['0','1','2'])
  assert.equal(head.before,null)
  await assert.rejects(f.chat.history('foreign',1),/重新打开/)
})

test('each recent task has its own public timeline with no raw tool output',()=>{
  const f=setup()
  f.begin(1);f.user('dog:qq:123','check status')
  f.emit('tool/call',{name:'read_file',callId:'test',arguments:'SECRET'})
  f.emit('tool/result',{message:{toolCallId:'test',content:'SECRET'}})
  f.reply('ok');f.end()
  f.begin(2);f.user('dog:voice:123','new request');f.end('cancelled')
  const tasks=activities(f.session)
  assert.equal(tasks[0].source,'语音')
  assert.equal(tasks[0].phase,'stopped')
  assert.equal(tasks[1].source,'QQ 机器人')
  assert.equal(tasks[1].title,'check status')
  assert.ok(tasks[1].steps.some(s=>s.text.includes('读取材料')))
  assert.doesNotMatch(JSON.stringify(tasks),/SECRET|read_file/)
})

test('idempotent prompt IDs, steer mode and stale cancellation are scoped to the selected turn',async()=>{
  const f=setup(),input={id:'request-001',sessionId:f.session.id,text:' first ',steer:true}
  const ack=await f.chat.send(input)
  assert.equal(ack.id,'dog:chat:request-001')
  assert.equal(f.prompts[0].mode,'steer')
  assert.equal(f.prompts[0].content[0].text,'first')
  await assert.rejects(f.chat.send({...input,sessionId:'other'}),/切换/)
  await assert.rejects(f.chat.send({...input,text:' '}),/请输入/)
  f.begin(12)
  assert.equal((await f.chat.stop(f.session.id,11)).stopped,false)
  assert.equal((await f.chat.stop(f.session.id,12)).stopped,true)
  assert.deepEqual(f.cancelled,[{sessionId:f.session.id}])
  f.end('cancelled')
  assert.equal((await f.chat.stop(f.session.id,12)).stopped,false)
})

test('QQ and API do not receive a concurrent desktop reply, private reasoning or prior history',async()=>{
  const f=setup(),out=[]
  const answer=f.chat.ask('api','问',{delta:t=>out.push(t)})
  f.begin();f.user('other');f.reply('private');f.end()
  await assert.rejects(f.chat.ask('qq','overlap'),/稍后/)
  f.begin(2);f.user(f.prompts[0].requestId)
  f.live('start');f.live('chunk',{chunk:{type:'text-delta',text:'ok'}})
  f.reply('ok');f.end()
  assert.deepEqual(out,['ok'])
  assert.equal(await answer,'ok')
  assert.equal(f.chat.pending.size,0)
  const both=f.chat.ask('qq','coalesced')
  f.begin(3);f.user(f.prompts[1].requestId);f.user('desktop');f.reply('private');f.end()
  await assert.rejects(both,/同时/)
})

test('revoking a caller or switching sessions stops delivery, without cancelling other work',async()=>{
  const f=setup(),signal=new AbortController()
  const a=f.chat.ask('api','hello',{signal:signal.signal})
  signal.abort()
  await assert.rejects(a,/等待/)
  assert.equal(f.chat.pending.size,0)
  const b=f.chat.ask('onebot','hello')
  f.store.value.sessionId='new'
  f.chat.sync()
  await assert.rejects(b,/切换/)
  assert.equal(f.cancelled.length,0)
})
