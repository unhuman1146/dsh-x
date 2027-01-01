import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {setImmediate as pause} from 'node:timers/promises'
import {EventEmitter} from 'node:events'
import {PassThrough} from 'node:stream'
import {DogAdmin} from '../admin.js'
import {linuxRun} from '../linux.js'

const full=['sessions','history','dispatch','watch','control','linux']
const target='normal'
const machine={server:'test.invalid',user:'deploy',sshPort:2222}
function fixture(){
  const calls=[],scripts=[],tool={current:null}
  const state={sessionId:'dog'}
  const store={value:state,async change(edit){const next=structuredClone(this.value);edit(next);this.value=next}}
  const agent={session:{id:'dog',header:{}},ctx:{get(){return {
    register(def){tool.current=def;return ()=>{tool.current=null}}
  }}}}
  const events=[{type:'tool/result',data:{text:'private'}},{type:'assistant/message',data:{message:{content:[{type:'text',text:'已完成'}]}}}]
  const other={session:{id:target,header:{cwd:'/work'},eventAt:i=>events[i],seq:2}}
  const row={sessionId:target,projections:{values:{title:'示例项目'}}}
  const approval={request:async()=> 'denied'}
  const controller={
    async resolveAgent(id){return {agent:id==='dog'?agent:other}},
    async list(){return {items:[row,{sessionId:'dog'},{sessionId:'child',parentSessionId:target},{sessionId:'sub',origin:'subagent'},{sessionId:'old',archived:true}]}},
    async prompt(body){calls.push(body);return {accepted:true}},
    async create(body){calls.push(body);return {sessionId:'new'}},
    async rename(body){calls.push(body);return body},
    async cancel(body){calls.push(body);return {accepted:true}},
  }
  const host={get:k=>k==='approval'?approval:undefined,sessionController:controller,workspaceRegistry:{list:()=>[{id:'ws',path:'/work'}]}}
  const work={progress:{get:()=>work.step},persistent:()=>work.mode,wake:id=>calls.push({wake:id})}
  const admin=new DogAdmin(host,store,work,async(...a)=>{scripts.push(a);return {code:0}})
  const action=(action,params={})=>admin.handle({action,sessionId:'dog',target,...params})
  const grant=(scopes=full)=>action('grant',{confirm:true,scopes,machine})
  const execute=(args,who=agent)=>tool.current.execute(args,{agent:who,callId:'test'})
  return {admin,store,agent,action,grant,execute,calls,tool,work,row,controller,approval,scripts}
}

test('explicit desktop grant, ordinary sessions only, no privilege transfer to other agents',async()=>{
  const f=fixture()
  assert.equal((await f.action('view')).enabled,false)
  await assert.rejects(f.action('list'))
  await assert.rejects(f.action('grant',{scopes:full}))
  await assert.rejects(f.action('grant',{scopes:full,sessionId:'other',confirm:true}))
  const view=await f.grant()
  assert.deepEqual(view.items.map(x=>x.title),['示例项目'])
  assert.equal(f.tool.current.name,'dog_manage')
  for(const id of ['dog','old','child','sub','unknown'])await assert.rejects(f.action('send',{target:id,text:'go'}))
  assert.match((await f.execute({action:'list'},{})).text,/授权/)
  assert.match((await f.execute({action:'grant'})).text,/没有这个操作/)
  assert.deepEqual((await f.action('read')).result.messages,[{role:'assistant',text:'已完成'}])
  const previous=f.tool.current
  await f.grant(['sessions'])
  assert.match((await previous.execute({action:'list'},{agent:f.agent})).text,/权限/)
  await assert.rejects(f.action('read'))
  await assert.rejects(f.action('send',{text:'go'}))
  f.store.value.sessionId='different'
  assert.match((await f.execute({action:'list'})).text,/权限/)
  f.admin.close()
})
test('dispatch, steer, native control, task progress and denial during approval',async()=>{
  const f=fixture()
  await f.grant()
  await f.action('send',{text:'处理任务'})
  assert.equal(f.calls[0].sessionId,target)
  assert.equal(f.calls[0].mode,'queue')
  assert.equal((await f.action('view')).tracked,1)
  f.row.running=true
  await assert.rejects(f.action('send',{text:'重复'}))
  await f.action('steer',{text:'补充'})
  assert.equal(f.calls.at(-1).mode,'steer')
  f.work.step={phase:'approval',text:'正在等待审批'}
  assert.equal((await f.action('view')).items[0].status,'正在等待审批')
  await assert.rejects(f.action('steer',{text:'跳过'}))
  await f.action('stop')
  assert.deepEqual(f.calls.at(-1),{sessionId:target})
  await f.action('create')
  assert.deepEqual(f.calls.at(-1),{workspaceId:'ws'})
  await f.action('rename',{text:'测试'})
  assert.equal(f.calls.at(-1).title,'测试')
  await f.action('revoke')
  assert.equal(f.tool.current,null)
  assert.equal(f.store.value.dogAdmin,undefined)
})
test('timed checks survive restart, coalesce missed intervals, defer busy sessions, release persistent rest',async()=>{
  const f=fixture()
  await f.grant()
  await f.action('schedule',{minutes:2,text:'复查',repeat:true})
  f.admin.release()
  f.row.running=true
  const now=Date.now()+9999999
  await f.admin.tick(now)
  assert.equal(f.calls.length,0)
  f.row.running=false
  f.work.step={phase:'question'}
  await f.admin.tick(now)
  assert.equal(f.calls.length,0)
  f.work.step=null
  await Promise.all([f.admin.tick(now),f.admin.tick(now)])
  assert.equal(f.calls.length,1)
  assert.equal(f.calls[0].content[0].text,'复查')
  assert.equal((await f.action('view')).items[0].next,now+120000)
  f.work.mode={phase:'resting'}
  f.row.running=true
  await f.admin.tick(now+120000)
  assert.deepEqual(f.calls[1],{wake:target})
  await f.action('unschedule')
  await f.admin.tick(now+500000)
  assert.equal(f.calls.length,2)
  await f.action('schedule',{text:'再查',minutes:1})
  await f.grant(['sessions','watch'])
  assert.equal((await f.action('view')).items[0].next,undefined)
  await f.action('untrack')
  assert.equal((await f.action('view')).tracked,0)
  f.admin.close()
})
test('one-shot wake is consumed once, unsuccessful repeat pauses, failed inventory still permits revoke',async()=>{
  const f=fixture()
  await f.grant()
  const now=Date.now()+100000
  await f.action('schedule',{minutes:1,text:'一次'})
  await f.admin.tick(now)
  await f.admin.tick(now+60000)
  assert.equal(f.calls.length,1)
  f.controller.prompt=async()=>{throw new Error('offline')}
  await f.action('schedule',{minutes:1,text:'重复',repeat:true})
  await f.admin.tick(now)
  const item=(await f.action('view')).items[0]
  assert.equal(item.next,undefined)
  assert.match(item.notice,/暂停/)
  f.controller.list=async()=>{throw new Error('offline')}
  assert.equal((await f.action('view')).unavailable,true)
  await f.action('revoke')
  assert.equal(f.tool.current,null)
})
test('Linux target pinned in desktop, command requires host approval and revocation stops pending operations',async()=>{
  const f=fixture()
  await assert.rejects(f.action('grant',{scopes:full,confirm:true,machine:{...machine,server:'-oProxyCommand=invalid'}}))
  await f.grant(['linux'])
  await assert.rejects(f.action('list'))
  await f.action('linux_status',{machine:{server:'other'}})
  assert.equal(f.scripts[0][0].server,'test.invalid')
  const args={action:'linux_run',text:'uptime'}
  assert.match((await f.execute(args)).text,/未批准/)
  f.approval.request=async()=> 'allowed-once'
  assert.match((await f.execute(args)).text,/"code":0/)
  assert.equal(f.scripts.length,2)
  assert.equal(f.scripts[1][1],'uptime')
  f.approval.request=async()=>{await f.action('revoke');return 'allowed-once'}
  assert.match((await f.execute(args)).text,/权限/)
  assert.equal(f.scripts.length,2)
  assert.equal(f.scripts[1][2].aborted,true)
})
test('SSH transport uses strict verification, stdin, no local shell, bounded output',async()=>{
  const result=await linuxRun(machine,'echo sample',new AbortController().signal,(bin,args,opts)=>{
    assert.equal(bin,'ssh')
    assert.equal(opts.shell,false)
    assert.ok(args.includes('StrictHostKeyChecking=yes'))
    assert.ok(!args.join(' ').includes('sample'))
    const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()})
    child.stdin.on('data',buf=>assert.equal(buf.toString(),'echo sample\n'))
    queueMicrotask(()=>{child.stdout.write(Buffer.alloc(20000));child.emit('close',0)})
    return child
  })
  assert.equal(result.output.length,16384)
  assert.equal(result.truncated,true)
})
test('tracked sessions notify only on actionable changes, goal commands use the target agent',async()=>{
  const f=fixture(),events=[],commands=[]
  let notify
  f.work.subscribe=fn=>{notify=fn;return ()=>{notify=null}}
  f.admin.host.get=k=>k==='commands'?{find:()=>true,execute:async(a,line)=>{
    commands.push([a.session.id,line]);return {result:{kind:'success',text:'整理中'}}
  }}:undefined
  await f.admin.start(event=>events.push(event))
  try{
    await f.grant()
    notify(target,'session',{phase:'done'})
    await f.action('track')
    notify(target,'session',{phase:'working'})
    notify(target,'session',{phase:'approval',text:'private'})
    notify('other','session',{phase:'done'})
    assert.deepEqual(events,[{kind:'managed-task',phase:'approval'}])
    assert.equal((await f.action('goal_status')).result.status,'整理中')
    await f.action('goal_pause')
    await f.action('goal_resume')
    assert.deepEqual(commands,[[target,'/goal'],[target,'/goal pause'],[target,'/goal resume']])
    await f.action('revoke')
    notify(target,'session',{phase:'done'})
    assert.equal(events.length,1)
  }finally{f.admin.close()}
  assert.equal(notify,null)
})
const app=process.env.DSHX_TEST_APP
test('installed DSH native tool registry accepts Dog management and unregisters it',{skip:!app},async()=>{
  const req=createRequire(join(app,'package.json'))
  const use=async name=>import(pathToFileURL(req.resolve('@deepseek-ai/'+name)))
  const {Context}=await use('cordis')
  const {SystemPrompt}=await use('dsh-system-prompt')
  const {ToolRuntime}=await use('dsh-tools')
  const ctx=new Context(),f=fixture()
  const fibers=[ctx.plugin(SystemPrompt,{}),ctx.plugin(ToolRuntime,{mode:'native'})]
  try{
    await pause()
    f.agent.ctx=ctx
    await f.grant()
    assert.equal(ctx.tools.get('dog_manage')?.name,'dog_manage')
    await f.action('revoke')
    assert.ok(!ctx.tools.get('dog_manage'))
  }finally{f.admin.close();for(const fiber of fibers.reverse())await fiber.dispose()}
})
