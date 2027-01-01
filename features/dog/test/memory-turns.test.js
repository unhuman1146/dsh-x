import test from 'node:test'
import assert from 'node:assert/strict'
import {installMemoryHooks,MemoryTurns} from '../memory-turns.js'

function setup(){
  const store={value:{sessionId:'selected'}}
  const session={id:store.value.sessionId}
  const hooks={},calls=[],finished=[]
  const memory={version:0,async recall(id,batch){
    calls.push({id,batch})
    return {text:'原样 {{missing}} {{bad var}}'}
  },finish(...args){finished.push(args)}}
  const turns=new MemoryTurns(store,memory)
  const assembly={contexts:[{name:'existing',text:'keep'}],sections:[{name:'system',text:'unchanged'}],variables:{}}
  installMemoryHooks({
    on(key,fn){hooks[key]=fn},
    systemPrompt:{section:s=>assembly.sections.push(s),context:s=>assembly.contexts.push(s)}
  },turns)
  const assemble=(subject=session,base=assembly,signal)=>hooks['system-prompt/assemble'](base,{agent:{session:subject},signal},async()=>base)
  const claim=(message,subject=session)=>hooks['agent/inbox/claimed']({agent:{session:subject},message,turn:1})
  const event=(type,data)=>turns.event(session,{type,data})
  event('turn/start',{turn:1})
  return {assemble,claim,calls,memory,assembly,store,finished,event,turns}
}

const message=(id='i',text='我喝什么？')=>({id,source:{kind:'user',rpcId:'dog:chat:'+id},content:[{type:'text',text}]})

test('native assembly sees this turn before the host logs the user and only once per batch',async()=>{
  const {claim,assemble,assembly,calls,event,finished}=setup()
  claim(message())
  const before=await assemble()
  assert.equal(calls[0].batch[0].text,'我喝什么？')
  assert.deepEqual(before.sections,[{name:'system',text:'unchanged'}])
  assert.doesNotMatch(before.contexts.at(-1).text,/\{\{/)
  assert.equal(before.contexts[0].text,'keep')
  assert.equal(assembly.contexts.at(-1).text,'')
  event('user/message',message())
  event('user/message',{source:{kind:'runtime-context'},content:'自行编造的事实'})
  assert.deepEqual(await assemble(),before)
  assert.equal(calls.length,1)
  claim(message('new','不要糖'))
  await assemble()
  assert.equal(calls.length,2)
  assert.equal(calls[1].batch.length,2)
  event('assistant/message',{message:{content:'回答'}})
  event('turn/end',{reason:{kind:'completed'}})
  assert.equal(finished.length,1)
  assert.equal(finished[0][1].length,2)
  assert.deepEqual(finished[0][1].map(row=>row.text),['我喝什么？','不要糖'])
  assert.equal(await assemble(),assembly)
})

test('aborted, errored and empty responses file only human input',async()=>{
  for(const kind of ['aborted','cancelled','error','completed']){
    const {event,finished,assemble}=setup()
    event('user/message',message())
    await assemble()
    event('assistant/message',{message:{content:[{type:'reasoning',text:'不能算送达'}]}})
    event('turn/end',{reason:{kind}})
    assert.equal(finished[0][1].length,1)
    assert.equal(finished[0][1][0].text,'我喝什么？')
  }
})

test('other sessions, timers and suppressed slots cannot read or write Dog memory',async()=>{
  const {claim,assemble,assembly,calls,event,finished}=setup()
  const other={id:'not-dog'}
  claim(message(),other)
  claim({...message(),source:{kind:'user',rpcId:'dog:timer:abc'}})
  assert.equal(await assemble(),assembly)
  event('turn/end',{reason:{kind:'completed'}})
  assert.deepEqual(finished,[])
  event('turn/start',{turn:1})
  claim(message())
  assert.equal(await assemble(other),assembly)
  const suppressed={...assembly,contexts:[]}
  assert.equal(await assemble(undefined,suppressed),suppressed)
  assert.deepEqual(calls,[])
})

test('resuming between inbox claim and log append cannot re-admit a paused message',async()=>{
  const {memory,claim,assemble,assembly,event,calls,finished}=setup()
  memory.paused=()=>true
  claim(message('paused'))
  memory.paused=()=>false
  event('user/message',message('paused'))
  assert.equal(await assemble(),assembly)
  event('turn/end',{reason:{kind:'completed'}})
  assert.deepEqual(calls,[])
  assert.deepEqual(finished,[])
})

test('rebind, close, delete, or a failed engine lookup cannot leak a stale result or stop chat',async()=>{
  for(const mode of ['switch','disable','forget','failure']){
    const {claim,assemble,assembly,store,memory,turns}=setup()
    const latch=Promise.withResolvers()
    memory.recall=()=>latch.promise
    claim(message())
    const pending=assemble()
    await Promise.resolve()
    if(mode==='switch')store.value.sessionId='other'
    if(mode==='disable')turns.close()
    if(mode==='forget')memory.version++
    if(mode==='failure')latch.reject(new Error('private detail'))
    else latch.resolve({text:'should not be injected'})
    assert.equal(await pending,assembly)
  }
})
