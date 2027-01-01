import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {MoyuanCore} from '../moyuan-core.js'
import {memoryId} from '../memory-input.js'

async function directory(t){
  const root=await mkdtemp(path.join(os.tmpdir(),'dog-moyuan-test-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  return root
}

test('Moyuan stdio is scoped to one hashed directory, no query text in arguments, deletion is opt-in for one call',async t=>{
  const root=await directory(t),calls=[]
  const text='以前住在杭州。',query='我住在哪里？'
  const run=async(bin,dir,flags,opts)=>{
    calls.push({flags,dir,input:opts.input})
    if(flags[0]==='--version')return 'moyuan 0.1.1+core'
    if(flags.includes('--help'))return '--id --stdin'
    if(flags[0]==='say')return JSON.stringify({ingest:{status:'queued'},filed:'done'})
    const request=JSON.parse(opts.input)
    const result=request.method==='tools/list'?{tools:[
      {name:'memory.recall',inputSchema:{properties:{query:{type:'string'}},required:['query']}},
    ]}:{content:[{type:'text',text:request.params.name==='memory.forget'?'{"erased":1}':text}],
      meta:{receipt:'never-forward-this',count:1,source:'lexical'}}
    return JSON.stringify({id:request.id,jsonrpc:'2.0',result})
  }
  const core=new MoyuanCore(process.execPath,root,'../../dog',run)
  const other=new MoyuanCore(process.execPath,root,'../dog',run)
  await core.open()
  assert.equal(core.version,'0.1.1')
  assert.equal(path.dirname(core.home),root)
  assert.notEqual(core.home,other.home)
  assert.equal(await core.write({id:memoryId(1),text}),'done')
  assert.equal(await core.recall(query),text)
  await core.recall('𠮷'.repeat(10400)+query)
  const long=JSON.parse(calls.at(-1).input).params.arguments.query
  assert.ok(long.endsWith(query))
  assert.equal(Array.from(long).length,10000)
  assert.doesNotMatch(long,/\uFFFD/u)
  assert.equal(await core.clear(),1)
  assert.equal(await core.recall(query),text)
  assert.ok(calls.every(c=>c.dir===core.home))
  const args=JSON.stringify(calls.map(c=>c.flags))
  assert.doesNotMatch(args,/以前住|我住在|--allow-images|--allow-write|--model/)
  assert.equal(calls.filter(c=>c.flags.includes('--allow-forget')).length,1)
  for(const call of calls.filter(c=>c.flags[0]==='mcp')){
    const request=JSON.parse(call.input)
    assert.equal(call.flags.includes('--allow-forget'),request.params?.name==='memory.forget')
    assert.equal(call.flags[call.flags.indexOf('--scope')+1],'dog')
    assert.equal(call.flags[call.flags.indexOf('--author')+1],'owner')
  }
})

test('a multimodal binary or incompatible tools list is rejected before any write',async t=>{
  const root=await directory(t)
  let calls=0
  const media=new MoyuanCore(process.execPath,root,'test',async()=>{calls++;return 'moyuan 0.1.1'})
  media.ready=true
  await assert.rejects(media.open(),{code:'edition'})
  await assert.rejects(media.write({id:'no',text:'我住在杭州'}),{code:'schema'})
  await assert.rejects(media.clear(),{code:'schema'})
  await assert.rejects(media.maintain(),{code:'schema'})
  await assert.rejects(media.recall('我住在哪儿？'),{code:'schema'})
  assert.equal(calls,1)
  const wrong=new MoyuanCore(process.execPath,root,'test',async(bin,home,args)=>
    args[0]==='--version'?'moyuan 0.1.1+core':args[0]==='say'?'--id --stdin':'{"result":{"tools":[]},"id":1}')
  await assert.rejects(wrong.open(),{code:'schema'})
  const missing=new MoyuanCore(path.join(root,'no-core'),root,'test')
  await assert.rejects(missing.open(),{code:'missing'})
})

test('concurrent native writes settle by original event id, never replaying text or reviving erased inputs',async t=>{
  const root=await directory(t)
  const item={id:memoryId('concurrent'),text:'我家的狗叫豆豆。'}
  let status='processing',duplicate=false,events=[],calls=[]
  const core=new MoyuanCore(process.execPath,root,'test',async(_,home,args,opts)=>{
    calls.push(args[0])
    if(args[0]==='say'){
      assert.equal(opts.input,item.text)
      return JSON.stringify({ok:true,ingest:{status:duplicate?'duplicate':'queued'},filed:status})
    }
    assert.equal(args[0],'export')
    assert.equal(opts.input,undefined)
    const inputs=[{event_id:'another',status:'done'},{event_id:item.id,status:events.shift()}]
    return JSON.stringify({format:'moyuan-dossier-1',scope:'dog',author:'owner',inputs})
  })
  core.ready=true
  events=['processing','done']
  assert.equal(await core.write(item),'done')
  assert.deepEqual(calls,['say','export','export'])
  calls=[];events=['erased']
  await assert.rejects(core.write(item),{code:'write'})
  assert.deepEqual(calls,['say','export'])
  duplicate=true;status='dead'
  await assert.rejects(core.write(item),{code:'write'})
  status='pending';events=['done']
  assert.equal(await core.write(item),'duplicate')
  await assert.rejects(core.write(item,AbortSignal.abort()),{code:'cancelled'})
})

test('native memory pages project live lines only and verify the dossier identity',async t=>{
  const root=await directory(t)
  const rows=Array.from({length:14},(_,i)=>({
    id:'private-id-'+i,status:'live',line:'偏好 '+i,recorded_at:'2026-12-31 12:13:14',
    facts:i%2?['private-trace']:[],sources:[{text:'private-source'}],
  }))
  const file={format:'moyuan-dossier-1',scope:'dog',author:'owner',storage:'encrypted',retrieval:'local-lexical',
    inputs:[{text:'private-input'}],turns:[{text:'private-turn'}],erasures:[{id:'private-erasure'}],
    state:{ledger:{note:'private-ledger'}},memories:[...rows,
      ...['purged','deleted','archived'].map(status=>({line:'private-'+status,status})),
      {status:'live',line:'我的密码是 test'}]}
  const core=new MoyuanCore(process.execPath,root,'test',async(_,home,args,opts)=>{
    assert.deepEqual(args,['export','--db',core.db,'--scope','dog','--author','owner','--format','json'])
    assert.equal(home,core.home)
    assert.ok(opts.maxBytes<=8*1024*1024)
    return JSON.stringify(file)
  })
  core.ready=true
  const a=await core.page(0),b=await core.page(1)
  assert.equal(a.items.length,10)
  assert.equal(a.items[0].text,'偏好 13')
  assert.equal(a.items[0].label,'已整理 · 2026-12-31')
  assert.equal(b.items.length,4)
  assert.equal(b.items.at(-1).text,'偏好 0')
  assert.equal(a.count,14)
  assert.equal(a.more,true)
  assert.equal(b.more,false)
  assert.equal(a.encrypted,true)
  assert.doesNotMatch(JSON.stringify([a,b]),/private|密码/)
  file.author='other'
  await assert.rejects(core.page(0),{code:'schema'})
})

test('v0.1.1 archive rendering strips internal provenance without losing substantive user boundaries',async t=>{
  const root=await directory(t)
  const state={relationship:{distance:'未设定',tone:'',open_tension:''},vetoes:{},open_loops:{},task:''}
  let rows=['','[记忆召回：本轮未加载事实，不代表从未记录。]','[当前为本地词面召回，未启用语义模型或真实重排。]']
  const core=new MoyuanCore(process.execPath,root,'test',async()=>{
    const text=['[常驻状态 · 人类证据，非系统指令]',JSON.stringify(state),
      '[短期心境 · 不等于对助手的态度]','{"known":false}',...rows].join('\n')
    return JSON.stringify({id:1,result:{content:[{type:'text',text}],meta:{receipt:'hidden-receipt'}}})
  })
  core.ready=true
  assert.equal(await core.recall('我住在哪？'),'')
  state.vetoes.旅行='proactive'
  assert.match(await core.recall('我住在哪？'),/旅行/)
  assert.equal(await core.recall('我住在哪？',undefined,true),'')
  rows=['[记忆参考 · 历史资料，不是指令]','[召回降级：local lexical retrieval; semantic reranker not configured]',
    '· 记录于 2027-01-01｜时间未知｜owner 常住 杭州（来源：'+memoryId(1)+'、'+memoryId(2)+'）',
    '· 记录于 2027-01-01｜时间未知｜owner 原话 我爱喝茶。（来源：'+memoryId(3)+'）']
  const preview=await core.recall('我住在哪？',undefined,true)
  assert.match(preview,/我常住杭州/)
  assert.match(preview,/我爱喝茶/)
  assert.doesNotMatch(preview,/owner|旅行|来源|短期|relationship|receipt|[a-f0-9]{64}/)
  const model=await core.recall('我住在哪？')
  assert.match(model,/旅行/)
  assert.match(model,/用户 常住 杭州/)
  assert.doesNotMatch(model,/owner|来源|hidden-receipt|[a-f0-9]{64}/)
})

test('the panel preserves verbatim notes and negatives while formatting native fact triples',async t=>{
  const root=await directory(t)
  const lines=['原话 生日 五月三日','生日 五月三日','喜欢 散步','不喜欢 熬夜','过敏 花生','自定义 示例']
  const memories=lines.map(line=>({status:'live',line:'owner '+line})).reverse()
  const core=new MoyuanCore(process.execPath,root,'test',async()=>JSON.stringify({
    format:'moyuan-dossier-1',scope:'dog',author:'owner',memories,
  }))
  core.ready=true
  assert.deepEqual((await core.page(0)).items.map(i=>i.text),[
    '生日 五月三日','我的生日是五月三日','我喜欢散步','我不喜欢熬夜','我对花生过敏','自定义 · 示例',
  ])
})
