import test from 'node:test'
import assert from 'node:assert/strict'
import { ProgressTracker } from '../progress.js'

test('progress matches actual session events and never exposes model reasoning, arguments or tool values',()=>{
  const p=new ProgressTracker()
  const feed=(type,data={},time=1200)=>p.event({id:'s'},{type,data,time})
  feed('turn/start',{turn:1},1000)
  feed('step/start',{turn:1,step:1})
  feed('assistant/attempt',{reasoning:'SECRET_ENGLISH_REASONING'})
  assert.match(p.get('s').text,/模型/)
  p.stream({id:'s'},{type:'chunk',chunk:{type:'reasoning-delta',get text(){throw new Error('reasoning content must never be read')}}})
  assert.equal(p.get('s').text,'模型已开始处理')
  p.stream({id:'s'},{type:'chunk',chunk:{type:'text-delta'}})
  assert.equal(p.get('s').text,'正在撰写回复')
  feed('tool/call',{callId:'a',name:'read_file',arguments:{path:'private'}})
  assert.match(p.get('s').text,/读/)
  feed('approval/asked',{id:'b',reason:'private'})
  assert.match(p.get('s').text,/确认/)
  feed('approval/decided',{id:'b',outcome:'allowed-once'})
  assert.match(p.get('s').text,/读/)
  feed('tool/result',{message:{toolCallId:'a',content:'private'}})
  feed('turn/end',{reason:{kind:'completed'}})
  assert.equal(p.get('s').phase,'done')
  assert.doesNotMatch(JSON.stringify(p.get('s')),/private|SECRET/)
  assert.equal(p.get('another'),null)
})

test('reopening replays only public action metadata and ignores a previous turn’s delayed close',()=>{
  const events=[{type:'turn/start',data:{turn:2},time:10},{type:'tool/call',data:{turn:2,callId:'a',name:'read'},time:11}]
  let published=0
  const tracker=new ProgressTracker(()=>published++)
  tracker.restore({id:'restored',seq:events.length,eventAt:i=>events[i]})
  assert.equal(tracker.get('restored').text,'正在读取材料')
  assert.equal(published,0)
  tracker.event({id:'restored'},{type:'turn/end',data:{turn:1,reason:{kind:'cancelled'}}})
  assert.equal(tracker.get('restored').text,'正在读取材料')
})
