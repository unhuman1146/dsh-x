import test from 'node:test'
import assert from 'node:assert/strict'
import {Companion} from '../bridge.js'
import {CompanionStore,clearTransport} from '../store.js'
import {chunks,profileText,nextReply} from '../session.js'
import os from 'node:os'
import path from 'node:path'
import {mkdtemp,rmdir} from 'node:fs/promises'
import {managementRequest,createPersonalSession,prepareOpen} from '../index.js'
import {scheduleCommand} from '../schedule.js'

function setup() {
  let record
  const credentials = {
    async readRecord(){ return structuredClone(record) },
    async modifyRecord(_key,fn){ const next=await fn(structuredClone(record)); if(next) record=structuredClone(next) },
  }
  const session = {id:'session-dot',header:{},log:[],get seq(){return this.log.length},eventAt(i){return this.log[i]}}
  const agent={session}
  const prompts=[],sent=[],goals=[]
  const ctx={sessionController:{resolveAgent:async id=>id===session.id?{agent}:{error:true},prompt:async p=>prompts.push(p)},
    get:key=>key==='commands'?{find:()=>true,execute:async (_agent,line)=>{goals.push(line);return {result:{text:'status'}}}}:undefined}
  const account={epoch:'epoch',base:'https://ilinkai.weixin.qq.com',owner:'owner',token:'example',bot:'bot'}
  const store=new CompanionStore(credentials)
  const bridge=new Companion(ctx,store,{send:async (_acct,_owner,context,text,id)=>sent.push({context,text,id})})
  const worker=new AbortController()
  bridge.worker=worker
  const bind=async()=>{await store.tail;await bridge.select(session.id,'example');await store.change(s=>{s.account=account})}
  const input=(id,text,context='ctx')=>bridge.accept(account,{id,text,context},worker.signal)
  const turn=text=>session.log.push({type:'turn/start'},{type:'assistant/message',data:{message:{content:[{type:'text',text}]}}},{type:'turn/end',data:{reason:{kind:'completed'}}})
  return {bridge,store,ctx,account,credentials,bind,input,turn,worker,session,prompts,sent,goals}
}

test('desktop and phone share one selected session and do not send history before first contact',async()=>{
  const f=setup();await f.bind()
  f.turn('old private conversation')
  await f.input('1','hello')
  await f.input('1','hello')
  await f.bridge.flush()
  assert.equal(f.prompts.length,1)
  assert.equal(f.prompts[0].sessionId,f.session.id)
  assert.equal(f.prompts[0].mode,'queue')
  assert.equal(f.sent.length,0)
  f.turn('new result')
  await f.bridge.flush()
  assert.deepEqual(f.sent.map(x=>x.text),['new result'])
  await f.bridge.flush()
  assert.equal(f.sent.length,1)
  assert.deepEqual(nextReply(f.session,1),{end:3,text:''})
  await f.input('2','/记住 使用中文')
  await f.bridge.flush()
  const restarted=new CompanionStore(f.credentials);await restarted.tail
  assert.deepEqual(restarted.value.preferences,['使用中文'])
  assert.match(profileText(restarted.value,f.session.id),/使用中文/u)
  assert.equal(profileText(restarted.value,'other'),'')
  const exposed=JSON.stringify(f.bridge.publicState())
  assert.ok(!exposed.includes('"token"')&&!exposed.includes('"owner"')&&!exposed.includes('"context"'))
  await f.bridge.disconnect()
  assert.equal(f.store.value.account,null)
  assert.deepEqual(f.store.value.preferences,['使用中文'])
})

test('WeChat mixed messages remain readable but cannot be mistaken for unaccompanied text',async()=>{
  const f=setup();await f.bind()
  await f.input('1','plain')
  await f.bridge.accept(f.account,{id:'2',text:'caption',mixed:true,context:'ctx'},f.worker.signal)
  assert.match(f.prompts[0].requestId,/^[0-9a-f]{64}$/)
  assert.match(f.prompts[1].requestId,/^dog:wx:mixed_[0-9a-f]{64}$/)
  assert.deepEqual(f.prompts[1].content,[{type:'text',text:'caption'}])
  await f.bridge.disconnect()
})

test('the paired phone can revoke a local computer grant without a model turn, including with a full outbox',async()=>{
  const f=setup();await f.bind()
  let stopped=0
  f.bridge.computer.stop=()=>{stopped++}
  await f.input('1','/电脑')
  await f.bridge.flush()
  await f.input('2','/停止电脑')
  await f.bridge.flush()
  assert.equal(stopped,1)
  assert.equal(f.prompts.length,0)
  assert.ok(f.sent.some(x=>x.text==='已停止电脑操作。'))
  await f.store.change(s=>{s.replies=Array.from({length:64},(_,i)=>({text:'queued',id:String(i)}))})
  f.bridge.api.send=async()=>{throw Error('offline')}
  await f.input('3','/停止电脑')
  await f.input('3','/停止电脑')
  assert.equal(stopped,2)
  assert.ok(f.store.value.seen.includes('3'))
  assert.equal(f.store.value.replies.filter(r=>r.computerStopped).length,1)
})

test('failed delivery resumes from the first unacknowledged part with its stable id',async()=>{
  const f=setup();await f.bind();await f.input('1','hello');await f.bridge.flush()
  const body='汉😀'.repeat(900)
  f.turn(body)
  const original=f.bridge.api.send
  let fail=true
  const attempted=[]
  f.bridge.api.send=async (...args)=>{
    attempted.push(args[4])
    if(fail && attempted.length===2) throw Error('offline')
    await original(...args)
  }
  await f.bridge.flush()
  assert.equal(f.store.value.part,1)
  fail=false
  await f.bridge.flush()
  assert.equal(attempted[1],attempted[2])
  assert.equal(f.sent.map(s=>s.text).join(''),body)
  assert.ok(chunks(body).every(s=>Buffer.byteLength(s)<=3000))
})

test('owner goal commands retain the native goal driver, while approvals apply once to the selected session',async()=>{
  const f=setup();await f.bind();await f.input('1','/目标 整理样例');await f.bridge.flush()
  assert.deepEqual(f.goals,['/goal 整理样例'])
  await f.input('pause','/暂停');await f.input('resume','/继续')
  assert.deepEqual(f.goals.slice(1),['/goal pause','/goal resume'])
  const unrelated=await f.bridge.approval({agent:{session:{id:'other'}}},async()=>'rejected')
  assert.equal(unrelated,'rejected')
  const pending=f.bridge.approval({agent:{session:f.session},toolName:'demo',reason:'example'},async()=>'unavailable')
  const code=[...f.bridge.decisions.keys()][0]
  assert.ok(code)
  await f.input('2','/同意 '+code);await f.bridge.flush()
  assert.equal(await pending,'allowed-once')
  await f.input('3','/同意 '+code);await f.bridge.flush()
  assert.match(f.sent.at(-1).text,/失效/u)
  await f.bridge.disconnect()
})

test('management requests require DSH on the same local origin, grant removal clears routing state',()=>{
  const req={headers:{host:'127.0.0.1:9010','x-dsh-x-companion':'1',origin:'http://127.0.0.1:9010'},socket:{remoteAddress:'127.0.0.1'}}
  assert.ok(managementRequest(req))
  assert.ok(!managementRequest({...req,headers:{...req.headers,origin:'https://unrelated.example'}}))
  assert.ok(!managementRequest({...req,socket:{remoteAddress:'192.0.2.1'}}))
  assert.ok(!managementRequest({...req,headers:{host:'127.0.0.1:9010'}}))
  const s={sessionId:'session-dot',context:'secret',preferences:['hello']};clearTransport(s)
  assert.equal(s.context,'');assert.equal(s.sessionId,'session-dot')
})

test('scheduled tasks are addressed to their original session and wall clock and cannot cancel another session’s ID',async()=>{
  // The DSH 0.3.0 Host schedule service: Host-wide catalog, create(request, actorSessionId, signal), edit({id, action}, actorSessionId, signal).
  const tasks=new Map(), creates=[], edits=[]
  const svc={async catalog(){return [...tasks.values()]},
    async create(request,actor,signal){creates.push({request,actor,signal});const task={id:'schedule-local-'+(tasks.size+1),title:request.title,prompt:request.prompt,kind:request.timing.kind,target:request.target,status:'active'};tasks.set(task.id,task);return task},
    async edit(request,actor,signal){edits.push({request,actor,signal});if(request.action!=='delete')throw Error('unexpected edit');const existed=tasks.delete(request.id);return existed?{id:request.id,deleted:true}:{id:request.id,deleted:false,code:'schedule_not_found'}}}
  const signal=new AbortController().signal
  assert.match(await scheduleCommand(svc,'one','提醒','每天 9:30 汇总样例',signal),/schedule-local-1/u)
  assert.deepEqual(creates[0].request.timing,{kind:'daily',daily:{time:'09:30:00',time_zone:Intl.DateTimeFormat().resolvedOptions().timeZone}})
  assert.equal(creates[0].request.prompt,'汇总样例')
  assert.equal(creates[0].request.title,'汇总样例')
  assert.deepEqual(creates[0].request.target,{kind:'session',sessionId:'one'})
  assert.equal(creates[0].actor,'one')
  assert.equal(creates[0].signal,signal)
  assert.match(await scheduleCommand(svc,'two','提醒列表','',signal),/没有/u)
  assert.match(await scheduleCommand(svc,'two','取消提醒','schedule-local-1',signal),/没有/u)
  assert.ok(tasks.has('schedule-local-1'))
  assert.equal(edits.length,0)
  assert.match(await scheduleCommand(svc,'one','提醒列表','',signal),/汇总样例/u)
  assert.match(await scheduleCommand(svc,'one','取消提醒','schedule-local-1',signal),/已取消/u)
  assert.deepEqual(edits[0].request,{id:'schedule-local-1',action:'delete'})
  assert.equal(edits[0].actor,'one')
  assert.equal(edits[0].signal,signal)
  assert.ok(!tasks.has('schedule-local-1'))
  await scheduleCommand(svc,'one','提醒','20分钟后 检查样例',signal)
  assert.deepEqual(creates[1].request.timing,{kind:'after',after_seconds:1200})
  assert.deepEqual(creates[1].request.target,{kind:'session',sessionId:'one'})
  assert.match(await scheduleCommand(svc,'one','提醒列表','',signal),/检查样例/u)
  assert.equal(edits.length,1)
})

test('a native question uses a separate single-use code for each answer and preserves detailed desktop review',async()=>{
  const f=setup();await f.bind();await f.input('1','hello');await f.bridge.flush()
  const req={agent:{session:f.session},questions:[{id:'color',question:'选择颜色',options:[{label:'蓝'},{label:'绿'}]},{id:'title',question:'标题？'}]}
  const pending=f.bridge.ask(req,async()=>{throw Error('no desktop attached')})
  const one=[...f.bridge.questions.keys()][0]
  await f.input('2','/回答 '+one+' 2');await f.bridge.flush()
  const two=[...f.bridge.questions.keys()][0]
  assert.notEqual(one,two)
  await f.input('3','/回答 '+one+' 1');await f.bridge.flush()
  assert.match(f.sent.at(-1).text,/已关闭/u)
  await f.input('4','/回答 '+two+' 示例');await f.bridge.flush()
  assert.deepEqual(await pending,{answers:[{id:'color',selected:['绿']},{id:'title',selected:[],custom:'示例'}]})
  const desktop=await f.bridge.ask({...req,questions:[{...req.questions[0],detail:'full review'}]},async()=>'desktop-only')
  assert.equal(desktop,'desktop-only')
})

test('QR confirmation persists only the verified account for the selected conversation and supports PIN and regional status polling',async()=>{
  const f=setup()
  await f.store.tail
  await f.bridge.select(f.session.id,'QR test')
  const calls=[]
  const stages=[
    {status:'scaned_but_redirect',redirect_host:'ilinkai.weixin.qq.com'},
    {status:'need_verifycode_hk'},
    {status:'confirmed', bot_token:'private-grant',ilink_user_id:'owner',ilink_bot_id:'bot',baseurl:'https://ilinkai.weixin.qq.com/'},
  ]
  f.bridge.api.newCode=async()=>({qrcode:'qr-handle',qrcode_img_content:'example image payload'})
  f.bridge.api.codeStatus=async(origin,qr,pin)=>{calls.push({origin,qr,pin});return stages.shift()}
  let started=false
  f.bridge.start=()=>{started=true}
  await f.bridge.startLogin(async()=> 'data:image/png;base64,synthetic')
  for(let i=0;i<40 && f.bridge.login?.stage!=='pin';i++) await new Promise(r=>setTimeout(r,50))
  assert.equal(f.bridge.login.stage,'pin')
  f.bridge.setPin('5136')
  for(let i=0;i<40 && !started;i++) await new Promise(r=>setTimeout(r,50))
  assert.ok(started); assert.equal(calls.at(-1).pin,'5136')
  assert.ok(calls.every(c=>c.qr==='qr-handle'))
  const persisted=new CompanionStore(f.credentials);await persisted.tail
  assert.equal(persisted.value.account.owner,'owner')
  assert.ok(!JSON.stringify(f.bridge.publicState()).includes('private-grant'))
  await f.bridge.disconnect()
})

test('missing owner identity and a late confirmation after cancellation cannot bind any account',async()=>{
  const f=setup();await f.store.tail;await f.bridge.select(f.session.id,'QR test')
  let reply
  f.bridge.api.newCode=async()=>({qrcode:'handle',qrcode_img_content:'payload'})
  f.bridge.api.codeStatus=async()=>new Promise(resolve=>{reply=resolve})
  await f.bridge.startLogin(async()=>'local qr')
  reply({status:'confirmed',ilink_bot_id:'bot',bot_token:'fake'})
  await new Promise(r=>setImmediate(r))
  assert.equal(f.bridge.login.stage,'error');assert.equal(f.store.value.account,null)
  await f.bridge.startLogin(async()=>'local qr')
  f.bridge.stopLogin()
  reply({status:'confirmed',ilink_user_id:'owner',ilink_bot_id:'bot',bot_token:'fake'})
  await new Promise(r=>setImmediate(r))
  assert.equal(f.store.value.account,null)
})

test('the native desktop can find the dedicated session through workspace membership, including an older unattached session',async()=>{
  const cwd=await mkdtemp(path.join(os.tmpdir(),'dsh-x-companion-test-'))
  const attached=[]
  let location=cwd,requested
  const host={workspaceRegistry:{create:async(dir,title)=>{
    assert.equal(dir,cwd);assert.equal(title,'个人助理')
    return {id:'owned-workspace',attachSession:async id=>attached.push(id)}
  }},sessionController:{create:async r=>{requested=r;return {sessionId:r.sessionId}},
    resolveAgent:async()=>({agent:{session:{header:{cwd:location}}}})}}
  try {
    const {sessionId}=await createPersonalSession(host,cwd)
    assert.equal(requested.workspaceId,'owned-workspace')
    assert.equal(requested.cwd,undefined)
    await prepareOpen(host,sessionId,cwd)
    location=path.join(cwd,'unrelated-workspace')
    await prepareOpen(host,'session-from-another-workspace',cwd)
    assert.deepEqual(attached,[sessionId])
  } finally {await rmdir(cwd)}
})
