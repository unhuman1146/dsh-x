// Opt-in hardware-independent smoke test. Never point the CLI at normal data.
// DSHX_MOYUAN_TEST_BIN must be the absolute path of a trusted Rust Core binary.
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {execFile} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DogMemory} from '../memory.js'
import {MemoryTurns,installMemoryHooks} from '../memory-turns.js'
import {MoyuanCore} from '../moyuan-core.js'
import {coreEnv} from '../moyuan-process.js'
import {memoryId} from '../memory-input.js'
import {createCloud,modelConfig} from '../cloud-runtime.js'
import {secret} from '../common.js'

const bin=process.env.DSHX_MOYUAN_TEST_BIN
const options={skip:!bin&&'set DSHX_MOYUAN_TEST_BIN to exercise the real Rust Core'}
async function temporary(t){
  const root=await mkdtemp(join(tmpdir(),'dog-moyuan-verify-'))
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:4}))
  return root
}

test('Rust Core on desktop: rejected turn, cold reload, current-question recall, isolation and author erasure',options,async t=>{
  const root=await temporary(t)
  const session={id:'isolated-dog'}
  const store={value:{sessionId:session.id},async change(fn){fn(this.value)}}
  const start=()=>{
    const memory=new DogMemory(store,{bin,root})
    memory.start()
    const turns=new MemoryTurns(store,memory)
    const hooks={},assembly={contexts:[],sections:[]}
    installMemoryHooks({on:(k,v)=>hooks[k]=v,systemPrompt:{
      section:s=>assembly.sections.push(s),context:c=>assembly.contexts.push(c)
    }},turns)
    const turn=async(turn,text,kind)=>{
      const message={id:String(turn),source:{kind:'user',rpcId:'dog:chat:real-core-'+turn},content:[{type:'text',text}]}
      const agent={session}
      turns.event(session,{type:'turn/start',data:{turn}})
      hooks['agent/inbox/claimed']({agent,message,turn})
      const assembled=await hooks['system-prompt/assemble'](assembly,{agent},async()=>assembly)
      turns.event(session,{type:'user/message',data:message})
      if(kind==='completed')turns.event(session,{type:'assistant/message',data:{message:{content:'已收到。'}}})
      turns.event(session,{type:'turn/end',data:{turn,reason:{kind}}})
      await memory.tail
      return assembled.contexts.map(c=>c.text).join('\n')
    }
    t.after(()=>memory.close())
    return {turn,memory}
  }
  const initial=start(),body={sessionId:session.id}
  const view=await initial.memory.view(body)
  assert.ok(view.available,view.warning)
  await initial.turn(1,'我住在杭州。','cancelled')
  await initial.memory.close()
  const next=start()
  const page=await next.memory.view(body)
  assert.equal(page.encrypted,true)
  assert.equal(page.retrieval,'local-lexical')
  assert.equal(page.count,1)
  assert.match(page.items[0].text,/杭州/)
  assert.doesNotMatch(JSON.stringify(page),/owner|inputs|source_ids|ledger|my_receipts/)
  assert.match(await next.turn(2,'我住在哪里？','completed'),/杭州/)
  await next.memory.change('/memory/mode',{...body,mode:'manual'})
  assert.match(await next.turn(3,'我住在哪里？','completed'),/杭州/)
  store.value.sessionId='separate-dog'
  session.id=store.value.sessionId
  assert.doesNotMatch(await next.turn(4,'我住在哪里？','completed'),/杭州/)
  store.value.sessionId=session.id=body.sessionId
  const fresh=await next.memory.view(body)
  await next.memory.change('/memory/clear',{...body,confirm:fresh.confirm})
  assert.equal((await next.memory.view(body)).count,0)
  assert.doesNotMatch(await next.turn(5,'我住在哪里？','completed'),/杭州/)
  await next.memory.close()
})

test('Rust Core on cloud runtime: real storage, authenticated control and prompt passed to the model transport',options,async t=>{
  const root=await temporary(t)
  const config={admin:secret(),port:0,model:modelConfig({model:'test',baseUrl:'http://127.0.0.1:1',key:''})}
  let modelInput
  const send=async(_,opts)=>{
    modelInput=JSON.parse(opts.body).messages
    return Response.json({choices:[{message:{content:'模拟回复'}}]})
  }
  const app=await createCloud(root,config,send,{bin})
  await app.start()
  try{
    const post=async(route,body={})=>{
      const result=await fetch('http://127.0.0.1:'+app.server.address().port+'/memory/'+route,{
        method:'POST',headers:{authorization:'Bearer '+config.admin,'content-type':'application/json'},
        body:JSON.stringify({...body,sessionId:'dog-cloud'})})
      const data=await result.json()
      assert.equal(result.status,200,data.error)
      return data
    }
    await post('mode',{mode:'manual'})
    await post('write',{text:'我住在杭州。'})
    assert.match(JSON.stringify((await post('view',{query:'我住在哪里？'})).items),/杭州/)
    await app.dog.chat.ask('api','我住在哪里？')
    assert.doesNotMatch(modelInput[0].content,/杭州/)
    assert.equal(modelInput.at(-1).role,'user')
    assert.match(modelInput.at(-1).content,/杭州[\s\S]*【本轮用户消息】\n我住在哪里？$/)
    assert.ok(!JSON.stringify(app.session.events).includes('杭州'))
    await post('mode',{mode:'off'})
    await app.dog.chat.ask('onebot','我住在哪里？')
    assert.doesNotMatch(JSON.stringify(modelInput),/杭州|墨渊/)
    assert.ok(!JSON.stringify(app.dog.state()).includes('杭州'))
  }finally{await app.close()}
})

test('Rust Core: two processes share a lock, replay stays idempotent, and daily maintenance retains new facts',options,async t=>{
  const root=await temporary(t)
  const a=new MoyuanCore(bin,root,'isolated-writers')
  const b=new MoyuanCore(bin,root,'isolated-writers')
  await a.open()
  await b.open()
  const items=[
    {id:memoryId('native',1),text:'我住在杭州。'},
    {id:memoryId('native',2),text:'我习惯喝无糖咖啡。'},
  ]
  assert.deepEqual(await Promise.all([a.write(items[0]),b.write(items[1])]),['done','done'])
  assert.equal(await b.write(items[0]),'duplicate')
  const before=await a.page(0)
  assert.equal(before.count,2)
  assert.equal(before.encrypted,true)
  assert.match(JSON.stringify(before.items),/杭州/)
  assert.match(JSON.stringify(before.items),/无糖咖啡/)
  assert.doesNotMatch(JSON.stringify(before.items),/owner|[a-f0-9]{64}/)
  const q=await b.recall('我住在哪里？')
  assert.match(q,/杭州/)
  assert.doesNotMatch(q,/owner|[a-f0-9]{64}/)
  assert.equal((await a.maintain()).ran,true)
  assert.equal((await b.page(0)).count,2)
  assert.equal(await b.clear(),2)
  assert.equal((await a.page(0)).count,0)
  assert.equal(await a.recall('我住在哪里？'),'')
})

test('Rust Core optional audit file handles concurrent appends and re-open without logging user text',options,async t=>{
  const cwd=await temporary(t)
  const db=join(cwd,'memory.db'),log=join(cwd,'audit.jsonl')
  // The Dog process does not opt into auditing. Exercise the Windows lock
  // fix explicitly here against a disposable log and no real configuration.
  const env={...coreEnv(cwd),MOYUAN_AUDIT_LOG:log}
  const run=(args,input='')=>new Promise((resolve,reject)=>{
    const child=execFile(bin,args,{env,cwd,windowsHide:true,timeout:15000},(err,stdout)=>{
      if(err)return reject(err)
      try{resolve(JSON.parse(stdout))}catch(error){reject(error)}
    })
    child.stdin.on('error',()=>{})
    child.stdin.end(input)
  })
  const write=(id,input)=>run(['say','--db',db,'--scope','dog','--author','owner','--stdin','--id',memoryId('audit',id)],input)
  assert.equal((await write(1,'我住在杭州。')).filed,'done')
  const rows=await Promise.all([write(2,'我的小狗叫豆豆。'),write(3,'我偏爱清茶。')])
  assert.ok(rows.every(row=>row.ok))
  const info=await run(['audit','verify',log])
  assert.equal(info.ok,true)
  assert.deepEqual(info.problems,[])
  const raw=await readFile(log,'utf8')
  assert.doesNotMatch(raw,/杭州|豆豆|清茶/)
  const events=raw.trim().split(/\r?\n/).map(line=>JSON.parse(line))
  assert.equal(info.lines,events.length)
  assert.equal(events.filter(event=>event.op==='say').length,3)
  assert.equal(events.filter(event=>event.op==='ingest').length,3)
})
