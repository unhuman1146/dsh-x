import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter,once} from 'node:events'
import {setImmediate as tick} from 'node:timers/promises'
import {QQLink,qqConfig,privateMessage} from '../qq.js'
import {CompanionStore} from '../../companion/store.js'

const one={post_type:'message',message_type:'private',sub_type:'friend',user_id:123456,self_id:456789,message_id:-8,
  message:[{type:'text',data:{text:'你好'}},{type:'image',data:{text:'private'}}]}
const c2c={op:0,t:'C2C_MESSAGE_CREATE',d:{id:'qq-event-id',author:{user_openid:'qq-user-000'},content:'你好'}}
async function setup(kind,send){
  let record
  const store=new CompanionStore({async readRecord(){return record},async modifyRecord(k,f){record=f(record)||record}})
  await store.tail
  const calls=[],packets=[],socket=new EventEmitter()
  Object.assign(socket,{readyState:1,terminate:()=>{socket.closed=true},send:text=>{
    const packet=JSON.parse(text)
    packets.push(packet)
    socket.emit('sent',packet)
  }})
  const chat={ask:async(name,text,{id})=>{calls.push([name,text,id]);return '[CQ:at,qq=all] 正常文字'}}
  const link=new QQLink(kind,store,chat,{send,open:(url,opts)=>{socket.url=url;socket.opts=opts;return socket}})
  const config=kind==='qq'?{appId:'123456',secret:'secret'}:{url:'ws://127.0.0.1:6700/',secret:'secret'}
  const receive=event=>socket.emit('message',Buffer.from(JSON.stringify(event)))
  return {link,store,socket,calls,packets,config,receive}
}

test('only owner-candidate private text from the two supported transports is accepted',()=>{
  assert.deepEqual(privateMessage('onebot',one),{from:'123456',id:'-8',text:'你好',mixed:true})
  assert.deepEqual(privateMessage('onebot',{...one,message:'你好'}),{from:'123456',id:'-8',text:'你好'})
  assert.equal(privateMessage('onebot',{...one,message:'你好[CQ:image,file=x]'}).mixed,true)
  for(const change of [{message_type:'group'},{sub_type:'group'},{post_type:'message_sent'},{user_id:456789},{group_id:42},{message:'[CQ:image,file=xx]'}]){
    assert.equal(privateMessage('onebot',{...one,...change}),undefined)
  }
  assert.deepEqual(privateMessage('qq',c2c),{from:'qq-user-000',id:'qq-event-id',text:'你好'})
  assert.equal(privateMessage('qq',{...c2c,d:{...c2c.d,attachments:[{url:'ignored'}]}}).mixed,true)
  assert.equal(privateMessage('qq',{...c2c,t:'GROUP_AT_MESSAGE_CREATE'}),undefined)
  assert.equal(privateMessage('qq',{...c2c,d:{...c2c.d,author:{}}}),undefined)
})

test('OneBot token stays in the handshake, never in a URL, and plain ws is loopback only',()=>{
  const ok=url=>qqConfig('onebot',{url,secret:'TOKEN'})
  assert.equal(ok('wss://example.test/onebot').url,'wss://example.test/onebot')
  for(const url of ['ws://remote.test/','ws://127.0.0.1/?access_token=xxx','wss://token@example.test','http://localhost']){
    assert.throws(()=>ok(url),/WebSocket/)
  }
  assert.throws(()=>qqConfig('qq',{appId:'x',secret:'my-token'}),/AppID/)
  assert.throws(()=>qqConfig('qq',{appId:'12345',secret:'a\r\nb'}),/密钥/)
})

test('OneBot universal socket verifies API access, pairs by code and safely sends text segments with ack',async t=>{
  const f=await setup('onebot')
  t.after(()=>f.link.close())
  await f.link.connect(f.config)
  assert.equal(f.socket.opts.headers.Authorization,'Bearer secret')
  assert.equal(f.socket.url,f.config.url)
  assert.doesNotMatch(JSON.stringify(f.link.status()),/secret/)
  f.socket.emit('open')
  assert.equal(f.packets[0].action,'get_login_info')
  f.receive({status:'ok',retcode:0,echo:f.packets[0].echo})
  assert.equal(f.link.state,'online')
  f.receive(one)
  await tick()
  assert.equal(f.calls.length,0)
  const post=async message=>{
    const received=once(f.socket,'sent')
    f.receive(message)
    const [result]=await received
    f.receive({status:'ok',retcode:0,echo:result.echo})
    return result
  }
  const pair=await post({...one,message:'/绑定 '+f.link.code})
  assert.equal(pair.action,'send_private_msg')
  assert.equal(f.link.status().paired,true)
  assert.equal(f.link.status().code,undefined)
  const reply=await post({...one,message_id:99})
  assert.equal(reply.params.user_id,123456)
  assert.deepEqual(reply.params.message,[{type:'text',data:{text:'[CQ:at,qq=all] 正常文字'}}])
  f.receive({...one,message_id:99})
  f.receive({...one,user_id:999999,message_id:100})
  await tick()
  assert.deepEqual(f.calls.map(call=>call.slice(0,2)),[['onebot','你好']])
  assert.match(f.calls[0][2],/^mixed_[0-9a-f]{64}$/)
  await f.link.disconnect()
  assert.equal(f.socket.closed,true)
  assert.equal(f.store.value.onebot,undefined)
})

test('official C2C uses app token, gateway IDENTIFY and a matched reply, without any public callback',async t=>{
  const rest=[]
  const f=await setup('qq',async(url,opts)=>{
    const body=opts.body?JSON.parse(opts.body):null
    rest.push({url,headers:opts.headers,body})
    if(url.endsWith('/getAppAccessToken'))return Response.json({access_token:'ACCESS',expires_in:7200})
    if(url.endsWith('/gateway'))return Response.json({url:'wss://gateway.bot.qq.com/'})
    return Response.json({id:'sent'})
  })
  t.after(()=>f.link.close())
  await f.link.connect(f.config)
  await tick()
  assert.deepEqual(rest[0].body,{appId:'123456',clientSecret:'secret'})
  assert.equal(rest[1].headers.authorization,'QQBot ACCESS')
  assert.equal(f.socket.url,'wss://gateway.bot.qq.com/')
  f.receive({op:10,d:{heartbeat_interval:40000}})
  assert.deepEqual(f.packets[0],{op:2,d:{token:'QQBot ACCESS',intents:1<<25,shard:[0,1]}})
  f.receive({op:0,t:'READY',s:1,d:{}})
  f.receive({...c2c,d:{...c2c.d,content:'/绑定 '+f.link.code}})
  await tick()
  assert.equal(f.link.status().paired,true)
  f.receive({...c2c,d:{...c2c.d,id:'msg-two'}})
  await tick()
  assert.equal(rest.at(-1).url,'https://api.bot.qq.com/v2/users/qq-user-000/messages')
  assert.equal(rest.at(-1).body.msg_id,'msg-two')
  assert.equal(rest.at(-1).body.msg_seq,1)
  assert.equal(rest.at(-1).body.msg_type,0)
  assert.deepEqual(f.calls.map(call=>call.slice(0,2)),[['qq','你好']])
  assert.match(f.calls[0][2],/^[0-9a-f]{64}$/)
  assert.doesNotMatch(JSON.stringify(f.link.status()),/ACCESS|secret/)
  await f.link.disconnect()
})

test('expired, rotated and simultaneous challenges cannot replace an existing binding',async()=>{
  const f=await setup('qq')
  await f.store.change(s=>{s.qq={kind:'qq',epoch:'test'}})
  const signal=new AbortController().signal
  const accept=(from,code)=>f.link.accept({id:from,from,text:'/绑定 '+code},'test',async()=>{},signal)
  f.link.pair()
  const old=f.link.code
  f.link.expires=0
  await accept('e',old)
  f.link.pair()
  await accept('r',old)
  assert.equal(f.link.status().paired,false)
  const current=f.link.code
  await Promise.all([accept('a',current),accept('b',current)])
  assert.equal(f.store.value.qq.owner,'a')
  assert.deepEqual(f.calls,[])
})
