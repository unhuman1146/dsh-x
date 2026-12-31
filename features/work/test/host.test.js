import assert from 'node:assert/strict'
import {Readable} from 'node:stream'
import test from 'node:test'
import {mountWork,ROUTE} from '../index.js'
import {createLegacyTeams} from '../../persistent/index.js'

test('0.2 Ultra guides only the opted-in lead using the actual legacy tool',()=>{
  const sections=[]
  const team={tryMembership:()=>({role:'lead'})}
  const host={
    effect:()=>{},inject:(deps,fn)=>{if(deps.every(k=>k in host))fn(host)},
    systemPrompt:{section:s=>sections.push(s)},agentTeams:team,
  }
  const mode=createLegacyTeams()
  mountWork(host,null,mode)
  const guide=sections.find(s=>s.name==='dsh-x:ultra-team').text
  const agent={session:{id:'s',header:{}},ctx:{get:key=>key==='agentTeams'?team:{get:()=>({})}}}
  assert.equal(guide({agent}),'')
  mode.set(agent,true)
  assert.match(guide({agent}),/spawn_teammate/)
  assert.equal(guide({agent:{...agent}}),'')
  mode.set(agent,false)
  assert.equal(guide({agent}),'')
})

test('Ultra delegates by preference only for an enabled team lead',()=>{
  const sections=[]
  const host={
    effect:()=>{},inject:(deps,fn)=>{if(deps.every(k=>k in host))fn(host)},
    systemPrompt:{section:s=>sections.push(s)},agentTeams:{isEnabled:agent=>agent.enabled},
  }
  mountWork(host)
  const section=sections.find(s=>s.name==='dsh-x:ultra-team')
  const guide=(enabled,header)=>section.text({agent:{enabled,session:{id:'example',header}}})
  assert.match(guide(true,{}),/2 个子代理/)
  assert.equal(guide(false,{}),'')
  assert.equal(guide(true,{origin:'subagent'}),'')
  assert.equal(guide(true,{delegationDepth:1}),'')
})

test('work route exposes only progress and trusts the DSH 0.3 admitted Peer',async t=>{
  let handler,admitCalls=0,rejectAdmit=true
  const disposers=[],listeners=new Map(),sections=[]
  const host={
    get:()=>undefined,
    effect:fn=>{const f=fn();if(typeof f==='function')disposers.push(f)},
    on:(n,f)=>{listeners.set(n,f);return()=>{if(listeners.get(n)===f)listeners.delete(n)}},
    inject:(deps,fn)=>{if(deps.every(k=>k in host))fn(host)},
    connection:{admit:()=>{admitCalls++;if(rejectAdmit)throw new Error('already admitted');return {peer:{}}}},
    webServer:{register:r=>{handler=r.handler;return()=>{}}},
    systemPrompt:{section:s=>sections.push(s)},
  }
  const work=mountWork(host);t.after(()=>{for(const d of disposers.reverse())d()})
  assert.equal('quotes' in work,false)
  assert.equal('bindPhone' in work,false)
  const request=async(route,options={})=>{
    const {method='GET',headers={},session='s'}=options
    const peer='peer' in options?options.peer:{peer:{}}
    const stream=Readable.from([])
    Object.assign(stream,{method,url:ROUTE+'/'+route+'?session='+encodeURIComponent(session),
      headers:{host:'localhost','x-dsh-x-work':'1',...headers},socket:{remoteAddress:'127.0.0.1'}})
    let code,out
    await handler(stream,{writeHead:c=>{code=c},end:b=>{out=JSON.parse(b)}},peer)
    return {code,out}
  }
  assert.equal((await request('status',{headers:{'sec-fetch-site':'cross-site'}})).code,403)
  assert.equal((await request('status',{headers:{'x-dsh-x-work':'0'}})).code,403)

  const listenersFor=(name)=>listeners.get(name)
  listenersFor('session/event')({id:'s'},{type:'turn/start',data:{turn:1},time:1000})
  listenersFor('session/event')({id:'s'},{type:'step/start',data:{turn:1},time:1100})
  // DSH 0.3 passes the Peer; re-admitting would throw here.
  const page=await request('status',{peer:{peer:{}}})
  assert.equal(page.code,200)
  assert.equal(page.out.progress.text,'正在等待模型回应')
  assert.deepEqual(Object.keys(page.out),['progress'])
  assert.equal(admitCalls,0)

  // Quote operations and workspace creation are removed.
  assert.equal((await request('compare',{method:'POST',peer:{peer:{}}})).code,405)
  assert.equal((await request('create',{method:'POST',peer:{peer:{}}})).code,405)
  assert.equal((await request('status',{session:'',peer:{peer:{}}})).code,400)

  // Older hosts without a Peer still use connection.admit.
  assert.equal((await request('status',{peer:undefined})).code,403)
  assert.equal(admitCalls,1)
  rejectAdmit=false
  assert.equal((await request('status',{peer:undefined})).code,200)
  assert.equal(admitCalls,2)

  assert.ok(sections[0].text({agent:{session:{id:'s'}}}).includes('可见回复'))
  assert.equal(sections[0].text({agent:{session:{id:'sub',header:{delegationDepth:1}}}}),'')
})
