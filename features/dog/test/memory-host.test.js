// The installed DSH runtime is optional in a source checkout. Exercise its
// actual inbox, Cordis scope, projection, context rendering and model boundary
// in memory. No DSH profile, persistent sessions, accounts or network calls.
import test from 'node:test'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {createRequire} from 'node:module'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {setImmediate as tick} from 'node:timers/promises'
import {MemoryTurns,installMemoryHooks} from '../memory-turns.js'
import {DogMemory} from '../memory.js'

const app=process.env.DSHX_TEST_APP
test('DSH Desktop native loop uses this user message before request assembly and excludes other sessions',
  {skip:!app&&'Set DSHX_TEST_APP to DSH Desktop resources/app',timeout:15000},async()=>{
    const req=createRequire(join(app,'package.json'))
    const use=async name=>import(pathToFileURL(req.resolve('@deepseek-ai/'+name)))
    const {Context,Service}=await use('cordis')
    const {SystemPrompt}=await use('dsh-system-prompt')
    const {AgentLoop}=await use('dsh-agent-loop')
    const {SessionStore}=await use('dsh-session')
    const {AgentRegistry}=await use('dsh-agent')
    const {SessionProjectionRegistry}=await use('dsh-session-projection')
    const {createUserMessage}=await use('dsh-llm')
    const ctx=new Context()
    const requests=[],claims=[],db=[]
    const store={value:{sessionId:'dog-native-loop'},async change(fn){fn(this.value)}}
    const core={async open(){},async recall(query){claims.push(query);return db.join('\n')},
      async write(item){db.push(item.text);return 'done'}}
    const bin=process.env.DSHX_MOYUAN_TEST_BIN
    const root=bin?await mkdtemp(join(tmpdir(),'dog-native-loop-')):null
    const memory=new DogMemory(store,bin?{bin,root}:{create:()=>core})
    const turns=new MemoryTurns(store,memory)
    const fibers=[]
    class Model extends Service {
      constructor(ctx){super(ctx,'llm')}
      async prepareCall(config){
        return {config,adapterDefaults:{},stream:async function*(request){
          requests.push(request)
          yield {type:'text-delta',index:0,text:'收到。'}
          yield {type:'finish',reason:{kind:'stop'}}
        }}
      }
    }
    class Tools extends Service {constructor(ctx){super(ctx,'tools')}}
    try{
      for(const C of [AgentRegistry,SessionStore,SessionProjectionRegistry,SystemPrompt,Model,Tools])
        fibers.push(ctx.plugin(C,{}))
      await tick()
      fibers.push(ctx.plugin(AgentLoop,{agents:[],maxParallelToolCalls:1}))
      fibers.push(ctx.inject(['systemPrompt'],child=>{
        installMemoryHooks(child,turns)
        child.on('session/event',(session,event)=>turns.event(session,event),{global:true})
      }))
      await tick()
      const start=id=>ctx.agentLoop.create(id,{provider:'fake',model:'offline'})
      const agent=await start(store.value.sessionId)
      const prompt=async(subject,id,text)=>{
        const end=new Promise(resolve=>{
          const dispose=ctx.on('session/event',(session,event)=>{
            if(session===subject.session&&event.type==='turn/end'){dispose();resolve(event.data.reason)}
          },{global:true})
        })
        subject.followup(createUserMessage({source:{kind:'user',rpcId:'dog:chat:'+id},content:[{type:'text',text}]}))
        const result=await end
        await memory.tail
        await tick()
        assert.equal(result.kind,'completed')
        return requests.at(-1).messages.filter(m=>m.source?.kind==='runtime-context').at(-1)?.content[0].text||''
      }
      const first=bin?'我住在杭州。':'我喜欢喝茶 {{test}}。'
      const question=bin?'我住在哪里？':'我喜欢喝什么？'
      const marker=bin?/杭州/:/喝茶/
      assert.doesNotMatch(await prompt(agent,'first',first),marker)
      const recalled=await prompt(agent,'second',question)
      assert.match(recalled,marker)
      assert.doesNotMatch(recalled,/\{\{test\}\}|[a-f0-9]{64}/)
      assert.doesNotMatch(await prompt(agent,'private','/不记 一次临时提问'),marker)
      assert.equal(await prompt(await start('other-session'),'other',question),'')
      if(bin){
        const state=await memory.view({sessionId:store.value.sessionId})
        const lines=JSON.stringify(state.items)
        assert.equal(state.encrypted,true)
        assert.match(lines,marker)
        assert.doesNotMatch(lines,/临时提问|收到。|历史资料|owner/)
      }else{
        assert.deepEqual(db,[first,question])
        assert.deepEqual(claims,[first,question])
      }
      assert.equal(requests.length,4)
    }finally{
      turns.close()
      await memory.close()
      for(const fiber of fibers.reverse())await fiber.dispose()
      if(root)await rm(root,{recursive:true,force:true,maxRetries:4})
    }
  })
