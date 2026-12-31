import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { PersistentController, ROUTE } from '../controller.js'
import { apply, createLegacyTeams } from '../index.js'

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'dx-turn-'))
  const events = []
  const session = { id: 's', header: { cwd }, eventAt: i => events[i], get seq() { return events.length } }
  const inbox = { nextStep: [], nextTurn: [] }
  const tools = new Map(), listeners = new Map(), cleanup = [], sent = [], notices = []
  const agent = {
    id: 's', session, inbox, status: 'idle',
    ctx: {get: name => name === 'tools' ? {register(tool) {
      assert.ok(!tools.has(tool.name)); tools.set(tool.name, tool); return () => tools.delete(tool.name)
    }} : undefined},
    inject(m) {
      assert.equal(m.source.kind, 'dsh-x-persistent')
      assert.equal(m.role, 'user')
      assert.ok(m.id)
      inbox.nextStep.push(m)
      notices.push(m)
      listeners.get('agent/inbox/inserted')?.({agent,message:m})
    },
    followup() { assert.fail('no automatic new turn') },
  }
  let command, route, section
  const agents = new Map([['s', agent]])
  const host = {
    agents, get goals() { throw new Error('goal API accessed') },
    effect(fn) { const dispose = fn(); if (dispose) cleanup.push(dispose) },
    on(name, fn) { listeners.set(name,fn);return ()=>listeners.delete(name) },
    inject(deps, fn) { assert.ok(!deps.includes('goals'));fn(host) },
    commands:{register(c){command=c}}, systemPrompt:{section(s){section=s}},
    webServer:{register(r){route=r}},
    sessionController:{resolveAgent:async id=>({agent:agents.get(id)}),prompt:async p=>sent.push(p)},
    connection:{admit:()=>({rejection:true})},
  }
  const read = apply(host)
  const close = () => { while(cleanup.length)cleanup.pop()() }
  t.after(()=>{close();fs.rmSync(cwd,{recursive:true,force:true})})
  const ctrl = new AbortController()
  const event = (type,data={})=>{events.push({type,data});listeners.get('session/event')(session,{type,data})}
  const cmd = async rawInput=>command.handler({agent,rawInput,signal:ctrl.signal})
  const claim = (kind='user', turn=1)=>listeners.get('agent/inbox/claimed')({agent,turn,message:{source:{kind}}})
  const begin = async () => {
    assert.equal((await cmd('on')).kind,'success')
    agent.status='running'; event('turn/start',{turn:1});claim()
  }
  const stop = (turn=1)=>listeners.get('agent/turn-stopping')({agent,turn,signal:ctrl.signal})
  const execute = async (name,args,overrides={}) => {
    let concluded=false
    const result=await tools.get(name).execute(args,{agent,signal:ctrl.signal,concludeTurn(){concluded=true},...overrides})
    return {concluded,text:result.text}
  }
  const rest = (args={})=>execute('persistent_rest',{reason:'等反馈',wake_on:'user',...args})
  const update = (args={})=>execute('persistent_update',{phase:'working',summary:'已检查文件',next:'运行测试',...args})
  const http = async (body,headers={},peer=true)=>{
    const req=Readable.from(body?[Buffer.from(JSON.stringify({sessionId:'s',...body}))]:[])
    Object.assign(req,{method:body?'POST':'GET',url:ROUTE+(body?'/action':'/status?session=s'),headers:{host:'localhost','x-dsh-x-persistent':'1','content-type':'application/json',...headers},socket:{remoteAddress:'127.0.0.1'}})
    const response={}
    await route.handler(req,{writeHead:code=>response.code=code,end:s=>response.data=JSON.parse(s)},peer)
    return response
  }
  return {ctrl,host,tools,agent,inbox,claim,cmd,begin,stop,execute,rest,update,http,event,close,listeners,notices,sent,read:()=>read('s'),guide:()=>section.text({agent})}
}

test('0.2 Ultra requires the live team lead and a visible spawn tool, without enabling persistence',async t=>{
  const f=fixture(t)
  const nativeGet=f.agent.ctx.get
  const teams={tryMembership:()=>({role:'lead'})}
  const spawn={get:(name,owner)=>name==='spawn_teammate'&&owner===f.agent?{}:undefined}
  assert.equal((await f.http({action:'ultra-on'})).code,400)
  f.agent.ctx.get=name=>name==='agentTeams'?teams:name==='tools'?spawn:nativeGet(name)
  assert.equal((await f.http()).data.legacyTeam.enabled,false)
  assert.equal((await f.http({action:'ultra-on'},{'sec-fetch-site':'cross-site'})).code,403)
  assert.equal((await f.http({action:'ultra-on',sessionId:'missing'})).code,400)
  assert.equal((await f.http({action:'ultra-on'})).data.legacyTeam.enabled,true)
  assert.equal((await f.http()).data.state,null)
  assert.equal((await f.http({action:'ultra-off'})).data.legacyTeam.enabled,false)
  await f.http({action:'ultra-on'})
  f.listeners.get('agent/disposed')({agent:f.agent})
  assert.equal((await f.http()).data.legacyTeam.enabled,false)
  teams.tryMembership=()=>({role:'teammate'})
  assert.equal((await f.http({action:'ultra-on'})).code,400)
  teams.tryMembership=()=>({role:'lead'})
  teams.isEnabled=()=>true
  assert.equal((await f.http()).data.legacyTeam,undefined)
  assert.equal((await f.http({action:'ultra-on'})).code,400)
})

test('legacy Ultra never crosses agent instances sharing a session id',()=>{
  const api=createLegacyTeams()
  const agent={session:{id:'s',header:{}},ctx:{get:key=>key==='agentTeams'?
    {tryMembership:()=>({role:'lead'})}:{get:()=>({})}}}
  api.set(agent,true)
  assert.equal(api.status(agent).enabled,true)
  assert.equal(api.status({...agent}).enabled,false)
  agent.session.header.delegationDepth=1
  assert.equal(api.status(agent),undefined)
})

test('disabled by default, tools scoped to session, no implicit goal or task timer', async t=>{
  const f=fixture(t)
  assert.equal(f.read(),null);assert.equal(f.tools.size,0)
  await f.cmd('')
  assert.equal(f.read().phase,'idle')
  assert.deepEqual([...f.tools.keys()],['persistent_update','persistent_rest'])
  assert.equal(f.guide(),'')
  f.claim('goal')
  assert.equal(f.guide(),'')
  f.claim()
  assert.match(f.guide(),/persistent_rest/)
  assert.ok(!/deadline|goalId|remainingMs|durationMs/.test(JSON.stringify(f.read())))
  await assert.rejects(f.execute('persistent_update',{}, {agent:{session:{id:'s'}}}),/未开启/)
  await f.cmd('')
  assert.equal(f.read(),null);assert.equal(f.tools.size,0)
})

test('normal answers end without a reminder, the mode stays selected for the next user prompt',async t=>{
  const f=fixture(t); await f.begin()
  await f.stop()
  f.event('turn/end',{turn:1,reason:{kind:'completed'}})
  assert.equal(f.read().phase,'idle');assert.equal(f.notices.length,0);assert.equal(f.sent.length,0)
  f.claim('user',2)
  assert.equal(f.read().phase,'working')
  await f.update({phase:'complete'})
  await f.stop(2)
  assert.equal(f.notices.length,0)
})

test('one unfinished checkpoint only continues inside the same turn, duplicate text never loops',async t=>{
  const f=fixture(t);await f.begin()
  await f.update()
  assert.equal(f.read().status,'运行测试')
  await f.stop(2);assert.equal(f.notices.length,0)
  await f.stop();assert.equal(f.notices.length,1);assert.equal(f.sent.length,0)
  f.inbox.nextStep.length=0
  await f.update();await f.stop();assert.equal(f.notices.length,1)
  f.event('tool/call',{name:'read_file'})
  await f.update({phase:'blocked',summary:'缺少文件'});await f.stop()
  assert.equal(f.notices.length,1)
  assert.equal(f.read().phase,'blocked')
})

test('rest holds the stopping hook, explicit wake injects one context and never a new prompt',async t=>{
  const f=fixture(t);await f.begin()
  assert.equal((await f.rest({result_ready:true})).concluded,true)
  let settled=false
  const waiting=f.stop().then(()=>settled=true)
  await new Promise(r=>setImmediate(r))
  assert.equal(settled,false);assert.equal(f.read().resultReady,true)
  assert.equal(f.read().phase,'resting')
  assert.equal(f.sent.length+f.notices.length,0)
  await f.cmd('wake');await waiting
  assert.equal(f.notices.length,1);assert.equal(f.read().phase,'working')
  assert.equal((await f.cmd('wake')).kind,'error')
})

for(const lane of ['nextStep','nextTurn']) test('incoming '+lane+' input retains its lane during sleep',async t=>{
  const f=fixture(t);await f.begin();await f.rest()
  const waiting=f.stop(), message={source:{kind:'user'}}
  f.inbox[lane].push(message)
  f.listeners.get('agent/inbox/inserted')({agent:f.agent,message})
  await waiting
  assert.equal(f.inbox[lane][0],message)
  assert.equal(f.read().phase,'working')
  assert.equal(f.sent.length+f.notices.length,0)
})

test('input just before the wait is not lost, input during tool execution prevents a stale wait',async t=>{
  const f=fixture(t);await f.begin();f.inbox.nextStep.push({})
  assert.equal((await f.rest()).concluded,false)
  f.inbox.nextStep.length=0;await f.rest()
  f.claim('user')
  await f.stop()
  assert.equal(f.read().phase,'working');assert.equal(f.notices.length,0)
})

for (const action of ['abort','off','unload','dispose']) test(action+' releases a blocked turn with no auto-wake',async t=>{
  const f=fixture(t);await f.begin();await f.rest()
  const waiting=f.stop()
  if(action==='abort'){f.ctrl.abort();f.event('turn/end',{turn:1,reason:{kind:'aborted'}})}
  if(action==='off')await f.cmd('off')
  if(action==='unload')f.close()
  if(action==='dispose')f.listeners.get('agent/disposed')({agent:f.agent})
  await waiting
  assert.equal(f.read(),null);assert.equal(f.notices.length,0);assert.equal(f.tools.size,0)
})

test('workspace file creation wakes the same turn and traversal fails', {timeout:4000},async t=>{
  const f=fixture(t);await f.begin()
  await assert.rejects(f.rest({wake_on:'file',path:'../outside.txt'}),/工作区/)
  await f.rest({wake_on:'file',path:'build.out'})
  const waiting=f.stop()
  fs.writeFileSync(path.join(f.agent.session.header.cwd,'build.out'),'ready')
  await waiting
  assert.equal(f.notices.length,1)
  assert.match(f.notices[0].content[0].text,/路径发生变化/)
})

test('timed external check wakes once and never defines the length of the task',async t=>{
  const f=fixture(t);await f.begin()
  await assert.rejects(f.rest({wake_on:'timer',after_seconds:1}),/间隔/)
  t.mock.timers.enable({apis:['setTimeout']})
  await f.rest({wake_on:'timer',after_seconds:60})
  const waiting=f.stop()
  t.mock.timers.tick(59999)
  assert.equal(f.notices.length,0)
  t.mock.timers.tick(1);await waiting
  assert.equal(f.notices.length,1);assert.equal(f.read().phase,'working')
  t.mock.timers.tick(86400000)
  assert.equal(f.notices.length,1);assert.equal(f.read().phase,'working')
})

test('slash task passes the exact request once, steering during an open turn',async t=>{
  const f=fixture(t)
  assert.equal((await f.cmd('2h 任务')).kind,'error')
  assert.equal((await f.cmd('extend 2h')).kind,'error')
  await f.cmd('检查渲染');f.agent.status='running';await f.cmd('先跑单测')
  assert.deepEqual(f.sent.map(s=>[s.mode,s.content[0].text]),[['queue','检查渲染'],['steer','先跑单测']])
  assert.equal((await f.cmd('status')).kind,'success')
  assert.equal(f.sent.length,2)
})

test('explicit enable can attach to running human work without adopting automatic turns',async t=>{
  const f=fixture(t);f.agent.status='running'
  f.event('turn/start',{turn:1});f.event('user/message',{source:{kind:'goal'}})
  await f.cmd('on');assert.equal(f.guide(),'')
  await f.cmd('off');f.event('user/message',{source:{kind:'user'}})
  await f.cmd('on');assert.ok(f.guide())
})

test('local route rejects foreign origins, obsolete actions, mismatched sessions, and detached agent',async t=>{
  const f=fixture(t)
  assert.equal((await f.http(null,{'sec-fetch-site':'cross-site'})).code,403)
  assert.equal((await f.http(null,{'x-dsh-x-persistent':'0'})).code,403)
  assert.equal((await f.http(null,{},false)).code,403)
  assert.equal((await f.http({action:'extend'})).code,400)
  assert.equal((await f.http({action:'enable',sessionId:'missing'})).code,400)
  assert.equal((await f.http({action:'enable'})).data.state.phase,'idle')
  f.claim();await f.rest();const pending=f.stop()
  assert.equal((await f.http()).data.state.phase,'resting')
  f.host.agents.delete('s')
  await f.http({action:'wake'});await pending
  assert.equal(f.notices.length,0)
  assert.equal((await f.http({action:'stop'})).data.state,null)
})

test('partial tool registration rolls back and failed prompt admission leaves no mode behind',async t=>{
  const f=fixture(t)
  f.host.sessionController.prompt=async()=>{throw new Error('session closed')}
  assert.equal((await f.cmd('开始任务')).kind,'error')
  assert.equal(f.read(),null)
  const previous=f.agent.ctx.get('tools').register
  f.agent.ctx.get=()=>({register(tool){if(tool.name==='persistent_rest')throw new Error('registration failed');return previous(tool)}})
  assert.equal((await f.cmd('on')).kind,'error')
  assert.equal(f.tools.size,0)
  assert.equal(f.read(),null)
})

