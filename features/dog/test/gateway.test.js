import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {FrontendGateway,gatewayHandler} from '../gateway.js'
import {CompanionStore} from '../../companion/store.js'
import {apply,ROUTE} from '../../companion/index.js'

async function port(t,handler){
  const server=createServer(handler)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  return 'http://127.0.0.1:'+server.address().port
}
function credentials(payload={}){
  let state={kind:'grant',payload}
  return {readRecord:async()=>structuredClone(state),async modifyRecord(_,fn){state=fn(structuredClone(state))??state}}
}
const headers={authorization:'Bearer test-secret','content-type':'application/json',origin:'http://localhost:5173'}
const completion={model:'dog',messages:[{role:'system',content:'not injected'},{role:'user',content:'hello'}]}

test('custom frontend accepts only exact allowed origin plus bearer and supports preflight, JSON and SSE',async t=>{
  const calls=[]
  const handler=gatewayHandler({async ask(source,text,{delta}){
    calls.push({source,text})
    delta?.('first ');delta?.('second')
    return 'first second'
  }},{origin:headers.origin,token:'test-secret'},new AbortController().signal)
  const base=await port(t,handler)
  const endpoint=base+'/v1/chat/completions'
  const post=(data,params={})=>fetch(endpoint,{method:'POST',headers:{...headers,...params},body:JSON.stringify(data)})
  assert.equal((await fetch(base+'/v1/models')).status,401)
  assert.equal((await fetch(base+'/v1/models',{headers})).status,200)
  assert.equal((await fetch(endpoint,{headers,method:'OPTIONS'})).status,204)
  assert.equal((await post(completion,{origin:'https://unrelated.example'})).status,403)
  assert.equal((await post(completion,{authorization:'Bearer not-the-secret'})).status,401)
  assert.equal((await post({model:'other',messages:[]})).status,400)
  assert.equal((await post({...completion,messages:[{role:'assistant',content:'test'}]})).status,400)
  assert.equal((await post({...completion,messages:[{role:'user',content:'a'.repeat(140000)}]})).status,413)
  const ordinary=await post(completion)
  assert.equal(ordinary.headers.get('access-control-allow-origin'),headers.origin)
  assert.equal((await ordinary.json()).choices[0].message.content,'first second')
  const streamed=await post({...completion,stream:true})
  const events=(await streamed.text()).trim().split('\n\n')
  assert.match(streamed.headers.get('content-type'),/event-stream/)
  assert.equal(events.pop(),'data: [DONE]')
  const parts=events.map(e=>JSON.parse(e.slice(6)).choices[0])
  assert.equal(parts.map(p=>p.delta.content||'').join(''),'first second')
  assert.equal(parts.at(-1).finish_reason,'stop')
  assert.deepEqual(calls,[{source:'api',text:'hello'},{source:'api',text:'hello'}])
})

test('an attachment alongside frontend text is never forwarded and excludes its caption from memory',async t=>{
  let request
  const handler=gatewayHandler({async ask(source,text,{id}){
    request={source,text,id}
    return 'ok'
  }},{origin:headers.origin,token:'test-secret'},new AbortController().signal)
  const endpoint=await port(t,handler)+'/v1/chat/completions'
  const body=JSON.stringify({messages:[{role:'user',content:'说明文字',attachments:[{data:'ignored'}]}]})
  const result=await fetch(endpoint,{method:'POST',headers,body})
  assert.equal(result.status,200)
  assert.equal(request.text,'说明文字')
  assert.match(request.id,/^mixed_/)
  assert.doesNotMatch(JSON.stringify(request),/ignored/)
})

test('revoke closes the loopback listener and removes credentials, including on restoration',async t=>{
  const store=new CompanionStore(credentials())
  await store.tail
  const gateway=new FrontendGateway(store,{})
  t.after(()=>gateway.close())
  const spare=createServer()
  spare.listen(0,'127.0.0.1')
  await once(spare,'listening')
  const number=spare.address().port
  await assert.rejects(gateway.enable({port:number}),/端口/)
  assert.equal(store.value.frontend,undefined)
  spare.close()
  await once(spare,'close')
  await assert.rejects(gateway.enable({origin:'https://test.com/path'}),/来源/)
  const {token}=await gateway.enable({port:number})
  const url='http://127.0.0.1:'+number+'/v1/models'
  assert.ok(token.length>=40)
  assert.ok(!JSON.stringify(gateway.status()).includes(token))
  await assert.rejects(gateway.enable({port:number}),/撤销/)
  assert.equal((await fetch(url,{headers:{authorization:'Bearer '+token}})).status,200)
  assert.equal((await fetch(url,{headers:{authorization:'Bearer '+token,origin:'http://localhost:5173'}})).status,403)
  await gateway.disable()
  assert.equal(store.value.frontend,undefined)
  await gateway.start()
  assert.equal(gateway.state,'off')
  await assert.rejects(fetch(url))
})

test('DSH protects local control and deployment by loopback, native admission, origin and header',async t=>{
  const records=credentials({sessionId:'my-dog',name:'selected',cloudDog:{admin:'hidden-key',id:'1234567890abcdef',phase:'stopped'}})
  let handler,deny=false
  const commands=[],services=[]
  const host={credentials:records,sessionController:{},get(){},on(){},connection:{admit(){return deny?{rejection:true}:{peer:{}}}},
    webServer:{register(opts){handler=opts.handler}},
    effect(fn){const off=fn();if(off)services.push(off)},
    inject(keys,fn){if(keys.includes('commands'))fn({commands:{register(cmd){commands.push(cmd)}}})}}
  apply({inject:(keys,fn)=>fn(host)})
  t.after(()=>{for(const off of services)off()})
  assert.deepEqual(commands.map(c=>c.name).sort(),['dog','dot'])
  const root=await port(t,handler)
  const headers={'content-type':'application/json','x-dsh-x-companion':'1',origin:root}
  const post=(where,body={},other={})=>fetch(root+ROUTE+'/'+where,{method:'POST',headers:{...headers,...other},body:JSON.stringify(body)})
  for(const change of [{origin:'https://test.invalid'},{origin:''},{'x-dsh-x-companion':'0'}])assert.equal((await post('dog/status',{},change)).status,403)
  deny=true
  assert.equal((await post('deploy/status')).status,403)
  deny=false
  assert.doesNotMatch(await (await post('deploy/status')).text(),/hidden-key/)
  const status=await (await post('dog/status')).json()
  assert.equal(status.sessionId,'my-dog')
  const requestAdmin={sessionId:'my-dog',action:'view'}
  assert.equal((await post('dog/admin',requestAdmin,{origin:'https://test.invalid'})).status,403)
  assert.equal((await post('dog/admin',{...requestAdmin,action:'list'})).status,403)
  assert.equal((await (await post('dog/admin',requestAdmin)).json()).enabled,false)
  assert.equal((await post('cloud/admin',requestAdmin)).status,403)
  assert.doesNotMatch(JSON.stringify(status),/hidden-key/)
  assert.equal((await post('dog/remember',{sessionId:'not-selected',text:'bad'})).status,409)
  assert.equal((await post('dog/remember',{sessionId:'my-dog',text:'先讲结论'})).status,200)
  assert.equal((await post('dog/forget',{sessionId:'my-dog',index:0,text:'stale'})).status,409)
  assert.deepEqual((await records.readRecord()).payload.preferences,['先讲结论'])
  assert.equal((await post('dog/forget',{sessionId:'my-dog',index:0,text:'先讲结论'})).status,200)
  assert.equal((await post('dog/qq/connect',{sessionId:'my-dog',appId:'abc',secret:'test'})).status,400)
  assert.equal((await post('cloud/configure',{})).status,403)
})
