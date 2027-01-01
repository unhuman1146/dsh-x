import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Readable} from 'node:stream'
import {createFeedbackService, feedbackHandler, apply} from '../index.js'

const issue=(fields={})=>({action:'submit',id:randomUUID(),confirm:true,login:'demo',title:'视图问题',body:'详情',...fields})
const device='https://github.com/login/device'
const token='https://github.com/login/oauth/access_token'
const user='https://api.github.com/user'
const issues='https://api.github.com/repos/unhuman1146/dsh-x/issues'
const response=(data,status=200)=>({status,json:async()=>data})
function setup(overrides={}){
  let now=0
  const calls=[]
  const id=randomUUID()
  const service=createFeedbackService(async(url,init)=>{
    calls.push({url,...init})
    assert.equal(init.redirect,'error')
    if(overrides[url])return overrides[url](init)
    if(url===device+'/code')return response({device_code:'private-device',user_code:'TEST-1234',verification_uri:device,interval:5,expires_in:900})
    if(url===token)return response({access_token:'private-access',refresh_token:'private-refresh',expires_in:28800})
    if(url===user)return response({login:'demo',email:'private@example.com'})
    if(url===issues)return response({number:101,body:'private'},201)
    throw new Error('Unexpected URL')
  },()=>now)
  const handle=async(data)=>{
    const result=await service.handle(data)
    assert.doesNotMatch(JSON.stringify(result),/private|access_token|device_code|refresh_token|@example\.com/)
    return result
  }
  const action=(action,ms=0)=>{now+=ms;return handle({action,id})}
  async function authorize(){
    assert.equal((await action('login')).state,'pending')
    assert.deepEqual(await action('poll',5000),{ok:true,state:'ready',login:'demo'})
  }
  return {service,id,calls,action,handle,authorize}
}

test('device flow needs only a public client ID, observes polling delays and keeps grants in the host',async()=>{
  let polls=0
  const {action,handle,calls}=setup({[token]:()=>response([
    {error:'authorization_pending'},{error:'slow_down'},{access_token:'private-access',expires_in:60},
  ][polls++])})
  assert.equal((await action('status')).state,'signedOut')
  assert.equal(calls.length,0)
  assert.deepEqual(await action('login'),{ok:true,state:'pending',code:'TEST-1234',retryAfter:5})
  assert.deepEqual([...calls[0].body.keys()],['client_id'])
  assert.equal(calls[0].body.get('client_id'),'Iv23liTN7Wfxt8xb20YL')
  assert.equal((await handle({action:'poll',id:randomUUID()})).ok,false)
  assert.equal((await action('poll',4999)).retryAfter,1)
  assert.equal(polls,0)
  assert.equal((await action('poll',1)).retryAfter,5)
  assert.equal((await action('poll',5000)).retryAfter,10)
  assert.equal((await action('poll',9999)).retryAfter,1)
  assert.equal(polls,2)
  assert.equal((await action('poll',1)).login,'demo')
  assert.equal(calls[1].body.get('grant_type'),'urn:ietf:params:oauth:grant-type:device_code')
  assert.equal(calls[1].body.get('device_code'),'private-device')
  assert.equal(calls[1].body.has('client_secret'),false)
  assert.equal(calls.at(-1).headers.Authorization,'Bearer private-access')
  assert.equal((await action('status',60001)).state,'signedOut')
})

test('the signed-in user posts only a confirmed title and body to the fixed public repository',async()=>{
  const {authorize,handle,calls,action}=setup()
  assert.equal((await handle(issue())).ok,false)
  await authorize()
  const payload=issue({body:'  详情\n第二行  ',repo:'other/other',labels:['test'],logs:'private'})
  assert.deepEqual(await handle(payload),{ok:true,number:101})
  assert.deepEqual(await handle(payload),{ok:true,number:101})
  const post=calls.at(-1)
  assert.equal(calls.length,4)
  assert.equal(post.method,'POST')
  assert.equal(post.url,issues)
  assert.equal(post.headers.Authorization,'Bearer private-access')
  assert.deepEqual(JSON.parse(post.body),{title:payload.title,body:'详情\n第二行'})
  assert.equal((await action('logout')).state,'signedOut')
  assert.equal((await handle(issue())).ok,false)
})

test('bad drafts, stale identity, concurrent clicks and ambiguous responses never cause a second POST',async()=>{
  const {authorize,handle,calls}=setup({[issues]:()=>{throw new Error('network')}})
  await authorize()
  for(const values of [{confirm:false},{title:''},{body:' '},{title:'a\nb'},{body:'x'.repeat(10001)},{title:'x'.repeat(161)},{id:'ab'},{login:'previous'}]){
    assert.equal((await handle(issue(values))).ok,false)
  }
  assert.equal(calls.length,3)
  const data=issue()
  const [first,second]=await Promise.all([handle(data),handle(issue())])
  assert.equal(first.uncertain,true)
  assert.equal(second.ok,false)
  assert.equal((await handle(data)).uncertain,true)
  assert.equal(calls.filter(c=>c.url===issues).length,1)
})

test('cancel, denial, expiry and late replies leave no authorized session',async()=>{
  const {action,service}=setup({[token]:()=>response({error:'access_denied'})})
  await action('login')
  assert.match((await action('poll',5000)).error,/取消/)
  await action('login')
  assert.match((await action('poll',900001)).error,/过期/)
  await action('login')
  service.close()
  assert.equal((await action('status')).state,'signedOut')
  let resolve
  const pending=setup({[token]:()=>new Promise(done=>{resolve=done})})
  await pending.action('login')
  const reply=pending.action('poll',5000)
  await pending.action('cancel')
  resolve(response({access_token:'private-token'}))
  assert.equal((await reply).state,'signedOut')
  assert.equal((await pending.action('status')).state,'signedOut')
})

test('login retries a transient interruption, 401 clears the grant and 403 offers web submission',async()=>{
  let fail=true
  const {action,handle}=setup({[token]:()=>{
    if(fail){fail=false;throw new Error('temporary')}
    return response({access_token:'private-access'})
  },[issues]:()=>response({},401)})
  await action('login')
  assert.match((await action('poll',5000)).notice,/重试/)
  assert.equal((await action('poll',5000)).state,'ready')
  assert.equal((await handle(issue())).state,'signedOut')
  assert.equal((await action('status')).state,'signedOut')
  const rejected=setup({[issues]:()=>response({},403)})
  await rejected.authorize()
  assert.equal((await rejected.handle(issue())).web,true)
})

test('feedback is an exact, local, authenticated JSON POST and rejects cross-origin requests',async()=>{
  let route,admit=true,calls=0
  const host={effect:fn=>fn(),connection:{admit:()=>admit?{}:{rejection:'denied'}},webServer:{register:r=>{route=r}}}
  apply({inject:(_,mount)=>mount(host)})
  assert.equal(route.kind,'exact')
  assert.equal(route.path,'/plugins/dsh-x/feedback')
  const handler=feedbackHandler(host,{handle:()=>{calls++;return {ok:true}}})
  const request=async({headers={},method='POST',ip='127.0.0.1',body='{}'}={})=>{
    const req=Object.assign(Readable.from([Buffer.from(body)]),{
      method,socket:{remoteAddress:ip},headers:{host:'localhost:7030',origin:'http://localhost:7030',
        'sec-fetch-site':'same-origin','content-type':'application/json','x-dsh-x-feedback':'1',...headers}})
    let status
    await handler(req,{writeHead:(code,h)=>{status=code;assert.equal(h['cache-control'],'no-store')},end(){}})
    return status
  }
  for(const headers of [{host:'other.example'},{origin:'https://outside.example'},{'sec-fetch-site':'cross-site'},
    {'x-dsh-x-feedback':undefined},{'content-type':'text/plain'}])assert.equal(await request({headers}),403)
  assert.equal(await request({method:'GET'}),403)
  assert.equal(await request({ip:'192.168.0.2'}),403)
  assert.equal(await request({body:'??'}),400)
  assert.equal(await request({body:'x'.repeat(65537)}),413)
  admit=false
  assert.equal(await request(),403)
  assert.equal(calls,0)
  admit=true
  assert.equal(await request(),200)
  assert.equal(calls,1)
})
