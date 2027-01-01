import test from 'node:test'
import assert from 'node:assert/strict'
import {Readable} from 'node:stream'
import {Deployment} from '../deploy.js'
import {serve} from '../remote.js'
import {secret} from '../common.js'

const target={server:'host.example',user:'operator',sshPort:41222,port:18788,id:'abc1234567890abc'}
const store=()=>({value:{},async change(fn){fn(this.value)}})
const status=async()=>Object.assign(Readable.from(['{"sessionId":"dog-cloud"}']),{statusCode:200})

test('attach reads only a verified instance and exposes no grant',async t=>{
  const state=store(),admin=secret()
  let calls=0
  const service=new Deployment(state,async(_,command)=>{
    calls++
    assert.match(command,/docker exec dsh-x-dog-abc1234567890abc node/)
    assert.ok(!command.includes(admin))
    return JSON.stringify({admin,model:'test',port:18788})
  },status)
  t.after(()=>service.close())
  await assert.rejects(service.action('/attach',{...target,id:';echo'}))
  assert.equal(calls,0)
  await assert.rejects(service.action('/attach',{...target,port:18790}))
  assert.equal(state.value.cloudDog,undefined)
  const result=await service.action('/attach',target)
  assert.equal(result.phase,'ready')
  assert.equal(result.model,'test')
  assert.ok(!JSON.stringify(result).includes(admin))
  assert.equal(state.value.cloudDog.admin,admin)
  await assert.rejects(service.action('/attach',target))
})

test('deferred model and one retry reuse a single deployment without forwarding supplied keys',async t=>{
  let first
  const service=new Deployment(store(),async(_,command,payload)=>{
    if(!payload)return 'DOG_NO_KVM'
    if(!first){first={command,payload};throw Object.assign(new Error('disconnect'),{sshExit:255})}
    assert.deepEqual(first,{command,payload})
    const config=JSON.parse(Buffer.from(payload.trim().split('\n').at(-1),'base64'))
    assert.deepEqual(config.model,{pending:true,model:'待配置'})
  },status)
  t.after(()=>service.close())
  const result=await service.action('/install',{...target,deferModel:true,key:'private'})
  assert.equal(result.phase,'ready')
  assert.equal(result.model,'待配置')
})

test('standalone accepts only the bound origin and per-launch grant, never desktop or shell actions',async t=>{
  const instance=await serve({close(){},action(route){assert.equal(route,'/status');return {phase:'ready'}}},new Map([['/','ok']]))
  t.after(()=>instance.close())
  const {origin,hash}=new URL(instance.url)
  const request=(route,extra)=>fetch(origin+'/plugins/dsh-x/companion/'+route,{method:'POST',headers:{
    'content-type':'application/json','x-dsh-x-companion':'1',origin,authorization:'Bearer '+hash.slice(1),...extra
  },body:'{}'})
  assert.equal(await (await fetch(origin)).text(),'ok')
  assert.equal((await request('deploy/status',{authorization:'Bearer wrong'})).status,403)
  assert.equal((await request('deploy/status',{origin:'https://other.example'})).status,403)
  assert.equal((await request('deploy/stop')).status,403)
  assert.equal((await request('dog/admin')).status,403)
  assert.equal((await request('deploy/status')).status,200)
})
