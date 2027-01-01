import {randomBytes,randomUUID,createHash} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {check,dependency,DogError} from './common.js'
import {chunks} from '../companion/session.js'

export function qqConfig(kind,input){
  const value=(str,max=256)=>typeof str==='string'&&str.trim().length<=max?str.trim():''
  const token=value(input.secret,1024)
  check(token&&!/[\x00-\x20\x7f]/.test(token),'请填写有效的 QQ 接入密钥。')
  if(kind==='onebot'){
    let url
    try{url=new URL(value(input.url,1024))}catch{}
    check(url&&!url.password&&!url.username&&!url.search&&!url.hash&&
      (url.protocol==='wss:'||(url.protocol==='ws:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname))),
    '请使用本机 ws:// 或加密的 wss:// 正向 WebSocket 地址，密钥单独填写。')
    return {kind,url:url.href,secret:token}
  }
  const appId=value(input.appId)
  check(kind==='qq'&&/^\d{4,24}$/.test(appId),'请填写机器人的 AppID。')
  return {kind,appId,secret:token}
}

export function privateMessage(kind,packet){
  if(!packet||typeof packet!=='object')return
  if(kind==='onebot'){
    if(packet.post_type!=='message'||packet.message_type!=='private'||packet.group_id||
        packet.sub_type&&packet.sub_type!=='friend'||packet.user_id==packet.self_id)return
    const from=String(packet.user_id),id=String(packet.message_id)
    if(!/^\d{5,14}$/.test(from)||!/^-?\d{1,22}$/.test(id))return
    const segments=packet.message
    const text=typeof segments==='string'?segments.replace(/\[CQ:[^\]]*\]/g,''):
      Array.isArray(segments)?segments.filter(s=>s?.type==='text'&&typeof s.data?.text==='string').map(s=>s.data.text).join(''):''
    const mixed=Array.isArray(segments)?segments.some(s=>s?.type!=='text'):text!==segments
    if(text.trim())return {from,id,text:text.trim(),...mixed&&{mixed:true}}
  }else if(packet.op===0&&packet.t==='C2C_MESSAGE_CREATE'){
    const {author,id,content}=packet.d||{},from=author?.user_openid
    if(typeof from!=='string'||!/^[\w-]{3,160}$/.test(from)||typeof id!=='string'||!id||id.length>512||typeof content!=='string'||!content.trim())return
    const mixed=packet.d.attachments?.length>0||!!packet.d.message_reference
    return {from,id,text:content.trim(),...mixed&&{mixed:true}}
  }
}

const base='https://api.bot.qq.com'
async function qqRequest(send,signal,endpoint,body,token){
  const response=await send(base+endpoint,{
    method:body?'POST':'GET',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),
    headers:{'content-type':'application/json',...(token?{authorization:'QQBot '+token}:{})},
    body:body?JSON.stringify(body):undefined,
  })
  check(response.ok,'QQ 平台暂时无法连接，请检查机器人凭据及 IP 白名单。',502)
  const data=await response.json()
  check(!data.code,'QQ 平台拒绝了请求。',502)
  return data
}

// Both transports initiate an outbound connection. Only the official C2C
// event or a OneBot friend DM can complete the short-lived owner challenge.
export class QQLink {
  constructor(kind,store,chat,{send=fetch,open=(url,options)=>new (dependency('ws'))(url,options)}={}){
    this.kind=kind
    this.store=store
    this.chat=chat
    this.send=send
    this.open=open
    this.state='off'
  }
  get config(){return this.store.value[this.kind]}
  status(){
    return {state:this.state,configured:!!this.config,paired:!!this.config?.owner,
      ...(this.code&&this.expires>Date.now()?{code:this.code,expires:this.expires}:{})}
  }
  pair(){
    check(this.config&&!this.config.owner,'请先连接尚未配对的 QQ。',409)
    this.code=randomBytes(5).toString('hex').toUpperCase()
    this.expires=Date.now()+300000
  }
  async connect(input){
    check(!this.config,'请先断开之前的 QQ。',409)
    const config=qqConfig(this.kind,input)
    config.epoch=randomUUID()
    await this.store.change(s=>{s[this.kind]=config})
    this.pair()
    this.start()
  }
  async disconnect(){
    await this.store.change(s=>{delete s[this.kind]})
    this.close()
  }
  close(){
    this.lifetime?.abort()
    this.lifetime=null
    this.code=''
    this.state='off'
  }
  start(){
    if(!this.config||this.lifetime)return
    this.lifetime=new AbortController()
    const {signal}=this.lifetime
    void this.run(signal).catch(()=>{if(!signal.aborted)this.state='error'})
  }
  async run(signal){
    let wait=1000
    while(!signal.aborted&&this.config){
      this.state='connecting'
      const start=Date.now()
      try{await this.socket(this.config,signal)}catch{}
      if(signal.aborted)break
      this.state='reconnecting'
      if(Date.now()-start>60000)wait=1000
      await delay(wait,undefined,{signal,ref:false})
      wait=Math.min(wait*2,60000)
    }
  }
  async socket(config,signal){
    const official=this.kind==='qq'
    let url=config.url,token,ttl
    if(official){
      const auth=await qqRequest(this.send,signal,'/app/getAppAccessToken',{appId:config.appId,clientSecret:config.secret})
      check(auth.access_token,'QQ 授权失败。')
      token=auth.access_token
      ttl=Math.max(30,Math.min(86400,Number(auth.expires_in)||7200)-120)
      url=new URL((await qqRequest(this.send,signal,'/gateway',null,token)).url)
      check(url.protocol==='wss:'&&url.hostname.endsWith('.qq.com')&&!url.username&&!url.password,'QQ 网关地址无效。')
      url=url.href
    }
    signal.throwIfAborted()
    const ws=this.open(url,{headers:official?{}:{Authorization:'Bearer '+config.secret},
      followRedirects:false,perMessageDeflate:false,handshakeTimeout:12000,maxPayload:512*1024})
    return new Promise(resolve=>{
      let seq=null,beat,acked=true,closed=false
      const pending=new Map()
      const finish=()=>{
        if(closed)return
        closed=true
        clearInterval(beat);clearTimeout(expiry);clearTimeout(handshake)
        signal.removeEventListener('abort',finish)
        for(const done of pending.values())done(false)
        ws.terminate()
        resolve()
      }
      const expiry=official?setTimeout(finish,ttl*1000):null
      const handshake=setTimeout(finish,20000)
      const ready=()=>{clearTimeout(handshake);this.state='online'}
      const push=payload=>{
        if(closed||ws.readyState!==1)return false
        try{ws.send(JSON.stringify(payload));return true}catch{finish();return false}
      }
      const post=async(item,text,index)=>{
        signal.throwIfAborted()
        if(official){
          await qqRequest(this.send,signal,'/v2/users/'+encodeURIComponent(item.from)+'/messages',
            {msg_type:0,content:text,msg_id:item.id,msg_seq:index+1},token)
        }else{
          const echo=randomUUID()
          const success=await new Promise(done=>{
            const timeout=setTimeout(()=>pending.get(echo)?.(false),12000)
            pending.set(echo,ok=>{clearTimeout(timeout);pending.delete(echo);done(ok)})
            if(!push({action:'send_private_msg',params:{user_id:Number(item.from),message:[{type:'text',data:{text}}]},echo}))pending.get(echo)?.(false)
          })
          check(success,'个人 QQ 发送失败。')
        }
      }
      signal.addEventListener('abort',finish,{once:true})
      ws.on('error',finish)
      ws.on('close',finish)
      ws.on('open',()=>{
        if(official||closed)return
        // Verify the universal API endpoint as well as the socket handshake.
        const echo=randomUUID()
        pending.set(echo,ok=>{pending.delete(echo);if(ok)ready();else finish()})
        push({action:'get_login_info',params:{},echo})
        ws.on('pong',()=>{acked=true})
        beat=setInterval(()=>{if(!acked)return finish();acked=false;try{ws.ping()}catch{finish()}},25000)
      })
      ws.on('message',raw=>{
        if(closed||signal.aborted)return
        let packet
        try{packet=JSON.parse(String(raw))}catch{return}
        if(!packet||typeof packet!=='object')return
        if(official){
          if(packet.s!=null)seq=packet.s
          if(packet.op===10){
            const interval=Number(packet.d?.heartbeat_interval)
            if(beat||!(interval>=1000&&interval<=180000))return finish()
            push({op:2,d:{token:'QQBot '+token,intents:1<<25,shard:[0,1]}})
            beat=setInterval(()=>{if(!acked)return finish();acked=false;push({op:1,d:seq})},interval)
          }else if(packet.op===11)acked=true
          else if(packet.op===7||packet.op===9)return finish()
          else if(packet.op===0&&packet.t==='READY')ready()
        }else if(packet.echo)pending.get(packet.echo)?.(packet.status==='ok'&&packet.retcode===0)
        if(!['online','delivery-delayed'].includes(this.state))return
        const item=privateMessage(this.kind,packet)
        if(item)void this.accept(item,config.epoch,post,signal).catch(()=>{
          if(!closed&&!signal.aborted)this.state='delivery-delayed'
        })
      })
    })
  }
  async accept(item,epoch,post,signal){
    const config=this.config
    if(!config||config.epoch!==epoch||signal.aborted)return
    if(!config.owner){
      const code=this.code
      if(!code||this.expires<=Date.now()||item.text.toUpperCase()!=='/绑定 '+code)return
      let paired=false
      await this.store.change(s=>{
        const row=s[this.kind]
        if(!row||row.epoch!==epoch||row.owner||code!==this.code||signal.aborted)return
        row.owner=item.from
        paired=true
      })
      if(paired&&!signal.aborted){
        this.code=''
        await post(item,'已连接 Dog。现在可以在这个私聊里发消息。',0)
      }
      return
    }
    if(item.from!==config.owner||/^\/绑定\s/.test(item.text))return
    const id=createHash('sha256').update(JSON.stringify([epoch,item.id])).digest('hex')
    if(config.seen?.includes(id))return
    let accepted=false
    await this.store.change(s=>{
      const row=s[this.kind]
      if(row?.epoch!==epoch||row.seen?.includes(id)||signal.aborted)return
      row.seen=[...(row.seen||[]).slice(-127),id]
      accepted=true
    })
    if(!accepted||signal.aborted)return
    let answer
    try{answer=await this.chat.ask(this.kind,item.text,{id:item.mixed?'mixed_'+id:id,signal})}
    catch(e){answer=e instanceof DogError?e.message:'暂时无法处理这条消息。'}
    const parts=chunks(answer)
    if(parts.length>5)parts.splice(4,parts.length-4,'回复较长，请在 Dog 页面查看完整内容。')
    for(const [index,text] of parts.entries()){
      if(signal.aborted||this.config?.epoch!==epoch)return
      await post(item,text,index)
    }
    if(!signal.aborted&&this.state==='delivery-delayed')this.state='online'
  }
}
