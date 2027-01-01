import test from 'node:test'
import assert from 'node:assert/strict'
import {createConnection} from 'node:net'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {linuxCore} from '../cloud-core.js'
import {Duplex,Readable} from 'node:stream'
import {createCloud,modelConfig,modelText} from '../cloud-runtime.js'
import {deployment,Deployment,files,forward,sshArgs,targetConfig} from '../deploy.js'
import {secret} from '../common.js'
import {recent} from '../conversation.js'

const target={server:'server.example.test',sshPort:41222,user:'dog-admin',port:18788}
const input={baseUrl:'https://model.example.test/v1/',model:'custom-model',key:'my-cloud-test-key'}
const profile={...target,admin:'private-admin-token',id:'1234567890abcdef'}
function localResponse(data,status=200){return Object.assign(Readable.from([JSON.stringify(data)]),{statusCode:status})}
const stream=text=>new Response('data: '+JSON.stringify({choices:[{delta:{reasoning_content:'hidden',content:text}}]})+'\r\n\r\ndata: [DONE]\r\n')
async function localCloud(t,send,model=modelConfig(input)){
  const dir=await mkdtemp(join(tmpdir(),'dsh-x-dog-test-'))
  const config={admin:secret(),port:0,model}
  const app=await createCloud(dir,config,send)
  await app.start()
  t.after(async()=>{await app.close();await rm(dir,{recursive:true,force:true})})
  const port=app.server.address().port
  const url='http://127.0.0.1:'+port
  const post=(route,body={},admin=config.admin)=>fetch(url+'/'+route,{
    method:'POST',headers:{authorization:'Bearer '+admin,'content-type':'application/json'},body:JSON.stringify(body)})
  return {app,dir,config,port,post}
}

test('deferred deployment blocks unconfigured turns and accepts a model later',async t=>{
  let calls=0
  const {app,post}=await localCloud(t,async()=>{calls++;return stream('configured')},{pending:true,model:'待配置'})
  const message={sessionId:'dog-cloud',text:'hello',id:'12345678'}
  assert.equal((await post('send',message)).status,409)
  assert.equal(calls,0)
  assert.equal(app.session.seq,0)
  assert.equal((await post('configure',input)).status,200)
  assert.equal(await app.dog.chat.ask('api','hello'),'configured')
  assert.equal(calls,1)
})

test('strict SSH arguments keep NAT ports separate and no command or outside forward can be injected',()=>{
  assert.deepEqual(targetConfig(target),target)
  const args=sshArgs(target,true)
  assert.ok(args.includes('StrictHostKeyChecking=yes')&&args.includes('BatchMode=yes'))
  assert.equal(args[args.indexOf('-p')+1],'41222')
  assert.equal(args[args.indexOf('-W')+1],'127.0.0.1:18788')
  assert.equal(args.at(-1),'dog-admin@server.example.test')
  for(const invalid of [{server:'-oProxyCommand=evil'},{user:'root;bad'},{sshPort:'22x'},{port:80},{server:'bad/host'},{port:123.2}]){
    assert.throws(()=>sshArgs({...target,...invalid}))
  }
  assert.throws(()=>modelConfig({...input,baseUrl:'http://other.test/v1'}))
  assert.throws(()=>modelConfig({...input,baseUrl:'https://secret@other.test/v1'}))
  assert.equal(modelConfig(input).url,'https://model.example.test/v1/chat/completions')
  assert.equal(modelConfig({...input,baseUrl:'http://127.0.0.1:11434/v1/chat/completions',key:''}).url,'http://127.0.0.1:11434/v1/chat/completions')
})

test('deployment context is an explicit portable dependency set, credentials never reach a command or image',async()=>{
  const {command,data}=await deployment(profile,modelConfig(input))
  const context=data.trim().split('\n').map(line=>Buffer.from(line,'base64').toString())
  const config=JSON.parse(context.pop())
  assert.equal(config.admin,profile.admin)
  assert.equal(config.model.key,input.key)
  assert.equal(context.length,files.length+2)
  assert.doesNotMatch(command+context.join('\n'),/private-admin-token|my-cloud-test-key|\\.credentials\\.yaml|node_modules.*dsh-x/)
  assert.match(command,/--read-only --cap-drop ALL/)
  assert.match(command,/--restart unless-stopped/)
  assert.ok(!command.includes('0.0.0.0'))
  assert.ok(!files.some(file=>file.includes('computer')||file.includes('feedback')))
  assert.match(context[0],/USER node/)
  const allowed=new Set(files.map(file=>'/features/'+file+'.js'))
  for(const [index,file] of files.entries()){
    const module=context[index+2]
    for(const match of module.matchAll(/from ['"](\.[^'"]+)['"]/g)){
      const dep=new URL(match[1],'file:///features/'+file+'.js').pathname
      assert.ok(allowed.has(dep),file+' imports '+dep)
    }
  }
})

test('Linux deployment reads only a matching checked artifact and leaves memory and configuration behind',async t=>{
  const root=await mkdtemp(join(tmpdir(),'dog-artifacts-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  assert.equal(await linuxCore('x64',root),undefined)
  assert.equal(await linuxCore('../',root),undefined)
  const directory=join(root,'linux-x64')
  const file=join(directory,'moyuan')
  await mkdir(directory)
  const bytes=Buffer.alloc(129,0x81)
  bytes.writeUInt32BE(0x7f454c46,0)
  bytes[4]=2;bytes[5]=1;bytes.writeUInt16LE(62,18)
  await writeFile(file,bytes)
  await writeFile(join(directory,'memory.db'),'private-fact')
  await writeFile(join(directory,'LICENSE'),'Core license')
  await writeFile(join(directory,'NOTICE'),'Core notice')
  await writeFile(join(directory,'THIRD-PARTY.md'),'Core third-party notices')
  await writeFile(file+'.sha256','0'.repeat(64))
  await assert.rejects(linuxCore('x64',root),/校验失败/)
  const hash=createHash('sha256').update(bytes).digest('hex')
  await writeFile(file+'.sha256',hash)
  await assert.rejects(linuxCore('x64',root),/校验失败/)
  const specs=[{platform:'linux-x64',binarySize:bytes.length,binaryHash:hash}]
  await assert.rejects(linuxCore('x64',root,[]),/校验失败/)
  const core=await linuxCore('x64',root,specs)
  assert.deepEqual(core.bytes,bytes)
  const {command,data}=await deployment(profile,modelConfig(input),core)
  const chunks=data.trim().split('\n').map(line=>Buffer.from(line,'base64'))
  assert.match(chunks[0].toString(),/COPY --chmod=0555 moyuan-core/)
  assert.equal(JSON.parse(chunks.at(-1)).admin,profile.admin)
  assert.deepEqual(chunks.at(-2),bytes)
  const cached=await deployment(profile,modelConfig(input),core,[hash])
  assert.match(cached.command,/cp .*moyuan-core/)
  assert.match(cached.command,/sha256sum -c/)
  assert.ok(!cached.data.includes(bytes.toString('base64')))
  assert.equal(chunks.at(-3).toString(),'Core notice')
  assert.equal(chunks.at(-4).toString(),'Core license')
  assert.equal(chunks.at(-5).toString(),'Core third-party notices')
  assert.match(command,new RegExp(hash))
  assert.doesNotMatch(command+Buffer.concat(chunks.slice(0,-1)).toString(),/private-fact|private-admin-token|my-cloud-test-key/)
  bytes.writeUInt16LE(183,18)
  await writeFile(file,bytes)
  await writeFile(file+'.sha256',createHash('sha256').update(bytes).digest('hex'))
  await assert.rejects(linuxCore('x64',root),/校验失败/)
})

test('deployment probe explains when it can only provision chat without a matching memory runtime',async()=>{
  const deploy=new Deployment({value:{}},async()=>'DOG_NO_KVM')
  try{
    assert.deepEqual(await deploy.action('/test',target),{kvm:false,memoryReady:false})
  }finally{deploy.close()}
})

test('provision, verify, reconfigure, stop and start never report success without the required receipts',async()=>{
  const calls=[]
  const store={value:{},async change(fn){fn(this.value)}}
  const deploy=new Deployment(store,async(t,cmd,data)=>{calls.push({t,cmd,data});return 'DOG_NO_KVM'},
    async(cfg,route)=>localResponse(route==='/configure'?{ok:true}:{sessionId:'dog-cloud'}))
  assert.deepEqual(await deploy.test(target),{kvm:false})
  const ready=await deploy.action('/install',{...target,...input})
  assert.equal(ready.phase,'ready')
  assert.equal(calls.length,3)
  assert.doesNotMatch(JSON.stringify(ready),/admin":|private-admin-token|my-cloud-test-key/)
  assert.ok(!JSON.stringify(store.value).includes(input.key))
  assert.equal((await deploy.action('/configure',{...input,id:ready.id,model:'model-new'})).model,'model-new')
  assert.equal(deploy.status().model,'model-new')
  assert.equal((await deploy.action('/stop',ready)).phase,'stopped')
  assert.equal((await deploy.action('/start',ready)).phase,'ready')
  assert.match(calls.at(-1).cmd,/docker start dsh-x-dog-/)
  await assert.rejects(deploy.action('/detach',{...ready,confirm:'bad'}),/主机名/)
  await deploy.action('/detach',{...ready,confirm:target.server})
  assert.deepEqual(deploy.status(),{phase:'off'})
  deploy.close()
})

test('failed builds can retry the same isolated instance, without a second admin or data volume',async()=>{
  const store={value:{},async change(fn){fn(this.value)}}
  let fail=true
  const deploy=new Deployment(store,async(_,cmd,data)=>{
    if(data&&fail)throw new Error('fake build error')
    return 'DOG_KVM_ACCESS'
  },async()=>localResponse({sessionId:'dog-cloud'}))
  const body={...target,...input}
  await assert.rejects(deploy.action('/install',body),/fake build error/)
  const previous=store.value.cloudDog
  assert.equal(deploy.status().phase,'unverified')
  await assert.rejects(deploy.action('/install',{...body,server:'other.example.test'}),/其他实例/)
  fail=false
  const ready=await deploy.action('/install',body)
  assert.equal(ready.id,previous.id)
  assert.equal(store.value.cloudDog.admin,previous.admin)
  assert.equal(ready.phase,'ready')
  deploy.close()
})

test('SSE parser handles fragmented Unicode, optional JSON responses and disconnects before a finish marker',async()=>{
  const payload=Buffer.from('data: {"choices":[{"delta":{"content":"中文"}}]}\n\ndata: [DONE]\n')
  const split=payload.indexOf('中')+1
  const collect=async res=>{
    let out=''
    for await(const value of modelText(modelConfig(input),[],undefined,async()=>res))out+=value
    return out
  }
  assert.equal(await collect(new Response(Readable.from([payload.subarray(0,split),payload.subarray(split)]))),'中文')
  assert.equal(await collect(Response.json({choices:[{message:{content:'hello'}}]})),'hello')
  await assert.rejects(collect(new Response('data: {"choices":[]}\n')),/连接中断/)
  await assert.rejects(collect(Response.json({error:'PRIVATE'}, {status:403})),e=>!e.message.includes('PRIVATE'))
})

test('cloud runtime authenticates management, streams selected answers and persists conversation after desktop disconnect',async t=>{
  const calls=[]
  const {app,config,dir,port,post}=await localCloud(t,async(url,opts)=>{
    calls.push({url,body:JSON.parse(opts.body)})
    return stream('这是结果。')
  })
  assert.equal((await post('status',{},'wrong')).status,403)
  const viaPipe=await forward({port,admin:config.admin},'/status',{},AbortSignal.timeout(3000),()=>{
    const socket=createConnection(port,'127.0.0.1')
    return Duplex.from({readable:socket,writable:socket})
  })
  let text=''
  for await(const b of viaPipe)text+=b.toString()
  const status=JSON.parse(text)
  assert.equal(status.sessionId,'dog-cloud')
  assert.equal(status.computer.available,false)
  assert.ok(!text.includes(config.admin)&&!text.includes(input.key))
  const streamResult=await post('stream',{sessionId:status.sessionId})
  const reader=streamResult.body.getReader()
  assert.match(new TextDecoder().decode((await reader.read()).value),/snapshot/)
  const chunks=[]
  assert.equal(await app.dog.chat.ask('api','开始',{delta:v=>chunks.push(v)}),'这是结果。')
  assert.deepEqual(chunks,['这是结果。'])
  const next=new TextDecoder().decode((await reader.read()).value)
  assert.match(next,/progress/)
  assert.doesNotMatch(next,/hidden/)
  await reader.cancel()
  assert.equal(calls[0].body.messages.at(-1).content,'开始')
  const configResult=await post('configure',{...input,model:'alternative',key:'other-key'})
  assert.equal(configResult.status,200)
  assert.equal(JSON.parse(await readFile(join(dir,'config.json'),'utf8')).model.model,'alternative')
  assert.doesNotMatch(await (await post('status')).text(),/other-key/)
  const restarted=await createCloud(dir,config,async()=>stream('ok'))
  assert.deepEqual(recent(restarted.session).messages.map(m=>m.text),['开始','这是结果。'])
  await restarted.close()
})

test('cancelling a cloud request does not commit a partial answer or prevent the following turn',async t=>{
  let started
  const ready=new Promise(r=>{started=r})
  let count=0
  const {app}=await localCloud(t,async(_,opts)=>{
    if(++count>1)return stream('second')
    started()
    return new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(opts.signal.reason),{once:true}))
  })
  const first=app.dog.chat.ask('api','first')
  await ready
  await app.dog.chat.stop('dog-cloud',1)
  await assert.rejects(first,/停止/)
  assert.equal(await app.dog.chat.ask('api','another'),'second')
  assert.deepEqual(recent(app.session).messages.map(m=>m.text),['first','another','second'])
})

test('cloud memory stays behind management auth, reaches the model on this turn and never becomes a transcript message',async t=>{
  const calls=[],facts=[]
  const {app,post}=await localCloud(t,async(_,opts)=>{
    calls.push(JSON.parse(opts.body).messages)
    return stream('收到')
  })
  const sessionId='dog-cloud'
  const manager=app.dog.memory
  const saved=[]
  app.dog.chat.subscribers.add(event=>{if(event.kind==='memory-updated')saved.push(event)})
  manager.owner.core={
    async open(){},
    async recall(q){return facts.filter(item=>item.includes(q)).join('\n')},
    async write(item){facts.push(item.text);return 'done'},
    async clear(){facts.length=0;return 1},
  }
  assert.equal((await post('memory/view',{sessionId},'incorrect')).status,403)
  assert.equal((await post('memory/view',{sessionId:'someone-else'})).status,409)
  assert.equal((await post('memory/write',{sessionId:'other',text:'unauthorized'})).status,409)
  assert.equal((await post('memory/write',{sessionId,text:'收藏的咖啡豆来自云南。'})).status,200)
  const state=await (await post('status')).text()
  assert.doesNotMatch(state,/云南|confirm|moyuan\.exe/)
  assert.equal(await app.dog.chat.ask('api','咖啡豆'),'收到')
  await manager.tail
  assert.doesNotMatch(calls[0][0].content,/云南/)
  assert.equal(calls[0].at(-1).role,'user')
  assert.match(calls[0].at(-1).content,/云南。"[\s\S]*【本轮用户消息】\n咖啡豆$/)
  assert.deepEqual(facts,['收藏的咖啡豆来自云南。','咖啡豆'])
  assert.deepEqual(saved,[{kind:'memory-updated'}])
  assert.doesNotMatch(JSON.stringify(recent(app.session)),/云南|墨渊/)
  const view=await (await post('memory/view',{sessionId,query:'咖啡豆'})).json()
  assert.match(JSON.stringify(view.items),/云南/)
  assert.equal((await post('memory/clear',{sessionId,confirm:'incorrect'})).status,409)
  assert.equal((await post('memory/clear',{sessionId,confirm:view.confirm})).status,200)
  assert.equal((await post('memory/mode',{sessionId,mode:'off'})).status,200)
  assert.equal(await app.dog.chat.ask('api','咖啡豆'),'收到')
  await manager.tail
  assert.doesNotMatch(JSON.stringify(calls[1]),/云南|墨渊/)
  assert.equal(calls[1].at(-1).content,'咖啡豆')
  assert.deepEqual(facts,[])
  assert.equal(saved.length,1)
})
