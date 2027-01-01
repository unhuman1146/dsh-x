import test from 'node:test'
import assert from 'node:assert/strict'
import {DogMemory} from '../memory.js'
import {MemoryTurns} from '../memory-turns.js'
import {CoreError} from '../moyuan-process.js'
import {memoryId} from '../memory-input.js'

function setup(t){
  let now=new Date(2026,11,19,1,10).getTime()
  const sets=new Map()
  const store={value:{sessionId:'dog-a'},async change(fn){fn(this.value)}}
  const create=id=>{
    if(!sets.has(id)){
      const calls=[],records=new Map()
      sets.set(id,{
        calls,records,
        async open(){calls.push('open')},
        async write(item){calls.push('write')
          if(records.has(item.id))return 'duplicate'
          records.set(item.id,item.text)
          return 'done'
        },
        async recall(query){calls.push('recall')
          return [...records.values()].filter(text=>text.includes(query)).join('\n')
        },
        async clear(){calls.push('clear');records.clear()},
        async maintain(){calls.push('maintain')},
      })
    }
    return sets.get(id)
  }
  const build=()=>{
    const service=new DogMemory(store,{create,now:()=>now})
    service.start()
    t.after(()=>service.close())
    return service
  }
  const memory=build()
  const turns=new MemoryTurns(store,memory)
  const first=store.value.sessionId
  const body=(data={})=>({sessionId:store.value.sessionId,...data})
  const emit=(type,data)=>turns.event({id:store.value.sessionId},{type,data})
  async function prompt(id,text,source='chat'){
    emit('turn/start',{turn:1})
    emit('user/message',{source:{kind:'user',rpcId:'dog:'+source+':'+id},content:text})
    const reply=await turns.context({id:store.value.sessionId})
    emit('turn/end',{turn:1,reason:{kind:'cancelled'}})
    await memory.tail
    return reply
  }
  return {memory,store,turns,first,body,prompt,core:sets.get(first),sets,build,
    advance:ms=>{now+=ms},view:(q='')=>memory.view(body({query:q})),
    mode:mode=>memory.change('/memory/mode',body({mode}))}
}

test('interrupted text turns are journalled after recall, reused across paired channels, private across sessions',async t=>{
  const {prompt,store,first,memory,core,view}=setup(t)
  assert.equal(await prompt('t1','咖啡不加糖。','voice'),undefined)
  assert.deepEqual(core.calls,['open','recall','write'])
  const result=await prompt('t2','咖啡','qq')
  assert.match(result.text,/咖啡不加糖/)
  assert.ok(!JSON.stringify(store.value).includes('咖啡'))
  store.value.sessionId='dog-b'
  assert.equal(await prompt('t3','咖啡','onebot'),undefined)
  await assert.rejects(memory.view({sessionId:first}),{status:409})
  assert.doesNotMatch(JSON.stringify(await view('咖啡')),/不加糖/)
  store.value.sessionId=first
  assert.match((await prompt('t4','咖啡','api')).text,/不加糖/)
})

test('automatic filing deduplicates 120s content and event replays, including restart',async t=>{
  const {core,prompt,build,memory,advance,first}=setup(t)
  await prompt('one','一条  文字')
  await prompt('two','一条 文字')
  await prompt('one','不同的文字')
  assert.equal(core.records.size,1)
  await memory.close()
  const next=build()
  const item={id:memoryId('human','dog:chat:fresh'),channel:'chat',text:'一条 文字'}
  next.finish(first,[item]);await next.tail
  assert.equal(core.records.size,1)
  advance(121000)
  next.finish(first,[item]);await next.tail
  assert.equal(core.records.size,2)
})

test('manual, paused and resumed modes isolate settings and memory from the public state',async t=>{
  const {core,mode,prompt,memory,body,store,first,view}=setup(t)
  await mode('manual')
  await prompt('n1','我不喝果汁')
  assert.equal(core.records.size,0)
  await memory.change('/memory/write',body({text:'我的笔是蓝色的'}))
  assert.match((await prompt('n2','我的笔')).text,/蓝色/)
  assert.equal(core.records.size,1)
  await mode('off')
  const length=core.calls.length
  assert.equal(await prompt('n3','我的笔'),undefined)
  assert.equal(core.calls.length,length)
  await assert.rejects(memory.change('/memory/write',body({text:'拒绝写入'})),{status:409})
  store.value.sessionId='other'
  assert.equal((await view()).mode,'auto')
  store.value.sessionId=first
  assert.equal((await view()).mode,'off')
  await mode('auto')
  assert.match((await prompt('n4','我的笔')).text,/蓝色/)
  await assert.rejects(memory.change('/memory/mode',body({mode:'fake'})),{status:400})
})

test('only owner management can clear, stale confirmations and unsafe input are rejected',async t=>{
  const {memory,view,body,core,prompt}=setup(t)
  const {confirm}=await view()
  await prompt('n1','我叫小橘')
  await assert.rejects(memory.change('/memory/clear',body({confirm})),{status:409})
  await assert.rejects(memory.change('/memory/write',body({text:'我的密码是 zzzz'})),{status:400})
  await assert.rejects(view('我的密码是 zzzz'),{status:400})
  await assert.rejects(memory.change('/memory/forget',body({id:'all'})),{status:404})
  assert.equal(core.records.size,1)
  const fresh=await view()
  await memory.change('/memory/clear',body({confirm:fresh.confirm}))
  await assert.rejects(memory.change('/memory/clear',body({confirm:fresh.confirm})),{status:409})
  assert.equal(core.records.size,0)
})

test('clear during generation fences both the current turn and pending work',async t=>{
  const {turns,first,memory,view,prompt,core,body}=setup(t)
  await prompt('old','我收藏茶具')
  const {confirm}=await view()
  const {promise,resolve}=Promise.withResolvers()
  const session={id:first}
  turns.event(session,{type:'turn/start',data:{turn:8}})
  const message={source:{kind:'user',rpcId:'old-request'},content:'我收藏茶具'}
  turns.claim(session,message,8)
  assert.match((await turns.context(session)).text,/茶具/)
  core.clear=async()=>{await promise;core.records.clear()}
  const clearing=memory.change('/memory/clear',body({confirm}))
  memory.finish(first,[{id:'second-old-event',channel:'chat',text:'清空前的话'}])
  resolve()
  await clearing
  turns.event(session,{type:'user/message',data:message})
  assert.equal(await turns.context(session),undefined)
  turns.event(session,{type:'turn/end',data:{reason:{kind:'completed'}}})
  await memory.tail
  assert.equal(core.records.size,0)
  await prompt('after','我喜欢山茶花')
  assert.deepEqual([...core.records.values()],['我喜欢山茶花'])
})

test('a timed-out write invalidates earlier clear approvals even if no receipt arrived',async t=>{
  const {memory,view,core,body}=setup(t)
  const {confirm}=await view()
  core.write=async item=>{
    core.records.set(item.id,item.text)
    throw new CoreError('timeout')
  }
  await assert.rejects(memory.change('/memory/write',body({text:'我喜欢桂花。'})),{status:503})
  await assert.rejects(memory.change('/memory/clear',body({confirm})),{status:409})
  assert.equal(core.records.size,1)
})

test('a stalled or absent engine does not stall cancellation or expose child errors',async t=>{
  const {memory,core,first,view}=setup(t)
  core.open=async()=>{throw new CoreError('missing')}
  const a=await view()
  assert.equal(a.available,false)
  assert.match(a.warning,/核心版/)
  core.open=async()=>{}
  assert.equal((await view()).available,true)
  core.recall=async()=>{throw new Error('private data: sent to diagnostics')}
  assert.equal(await memory.recall(first,[{text:'lookup'}]),undefined)
  assert.doesNotMatch(JSON.stringify(await view()),/sent to diagnostics/)
  const latch=Promise.withResolvers()
  core.recall=()=>latch.promise
  const controller=new AbortController()
  const pending=memory.recall(first,[{text:'lookup'}],controller.signal)
  controller.abort()
  assert.equal(await pending,undefined)
  latch.resolve('ignored')
})

test('maintenance runs after 02:00, only once per local day and per selected store',async t=>{
  const {core,memory,store,advance,sets,mode}=setup(t)
  await memory.maintenance()
  assert.deepEqual(core.calls,[])
  advance(3600000)
  await Promise.all([memory.maintenance(),memory.maintenance()])
  await memory.maintenance()
  assert.deepEqual(core.calls,['open','maintain'])
  store.value.sessionId='second'
  await memory.maintenance()
  assert.deepEqual(sets.get('second').calls,['open','maintain'])
  advance(86400000)
  await mode('off')
  await memory.maintenance()
  assert.deepEqual(sets.get('second').calls,['open','maintain'])
  await mode('auto')
  await memory.maintenance()
  assert.deepEqual(sets.get('second').calls,['open','maintain','maintain'])
})

test('the selected mode persists through a missing core, a fresh boot and installation',async t=>{
  const {memory,mode,core,view,build,body,first}=setup(t)
  const open=core.open
  core.open=async()=>{throw new CoreError('missing')}
  assert.equal((await view()).available,false)
  await mode('off')
  assert.equal((await view()).mode,'off')
  await memory.close()
  const restarted=build()
  core.open=open
  restarted.finish(first,[{id:'private',channel:'voice',text:'不应写入'}])
  await restarted.tail
  assert.equal(restarted.paused(),true)
  assert.deepEqual(core.calls,[])
  assert.equal((await restarted.view(body())).available,true)
  assert.equal(core.records.size,0)
})

test('a cloud time zone applied after imports does not schedule another maintenance at UTC midnight',async t=>{
  const previous=process.env.TZ
  try{
    process.env.TZ='Asia/Shanghai'
    const {memory,advance,core,store,first}=setup(t)
    advance(3600000)
    await memory.maintenance()
    assert.equal(store.value.dogMemory[memoryId('dog',first)].lastDay,'2026-12-19')
    advance(7*3600000)
    await memory.maintenance()
    assert.deepEqual(core.calls,['open','maintain'])
  }finally{
    if(previous===undefined)delete process.env.TZ
    else process.env.TZ=previous
  }
})

test('runtime loss is reported on refresh and the next valid core can recover',async t=>{
  const {memory,core,view,first,mode}=setup(t)
  assert.ok((await view()).available)
  const open=core.open,recall=core.recall
  core.open=core.recall=async()=>{throw new CoreError('missing')}
  assert.equal(await memory.recall(first,[{text:'天气'}]),undefined)
  assert.equal((await view()).available,false)
  await mode('manual')
  core.open=open;core.recall=recall
  const state=await view()
  assert.equal(state.available,true)
  assert.equal(state.mode,'manual')
  assert.equal(state.warning,'')
})

test('large memory listing yields to search, and management never accepts unbounded page indexes',async t=>{
  const {memory,body,view,prompt,core}=setup(t)
  await prompt('fact','我家的狗叫花花')
  core.page=async()=>{throw new CoreError('overflow')}
  await assert.rejects(memory.view(body({page:-1})),{status:400})
  await assert.rejects(memory.view(body({page:0.1})),{status:400})
  assert.equal((await view()).lookupOnly,true)
  assert.match((await view('花花')).items[0].text,/花花/)
  assert.equal(core.records.size,1)
})

test('an unreadable database never strands the operator in automatic mode or exposes a stale clear action',async t=>{
  const {memory,core,mode,view,prompt}=setup(t)
  core.page=async()=>{throw new CoreError('failed')}
  const failed=await view()
  assert.equal(failed.available,false)
  assert.equal(failed.mode,'auto')
  assert.equal(failed.confirm,undefined)
  assert.match(failed.warning,/读写权限/)
  await mode('off')
  assert.equal((await view()).mode,'off')
  await prompt('skip','我不想归档')
  assert.equal(core.records.size,0)
  core.page=async()=>({items:[],count:0})
  const recovered=await view()
  assert.equal(recovered.available,true)
  assert.equal(recovered.mode,'off')
  assert.equal(memory.paused(),true)
})
