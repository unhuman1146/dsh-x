import {randomUUID} from 'node:crypto'
import {textOfContent} from '../draft/transcript.js'
import {getAgent} from '../companion/session.js'
import {ProgressTracker} from '../work/progress.js'
import {check,DogError,textInput} from './common.js'

const terminal=new Set(['done','error','stopped'])
const labels={onebot:'个人 QQ',qq:'QQ 机器人',api:'自写前端',voice:'语音',chat:'Dog',wx:'微信',timer:'提醒'}
function visibleMessage(event,seq){
  const d=event.data||{}
  const user=event.type==='user/message'&&d.source?.kind==='user'
  if(!user&&event.type!=='assistant/message')return
  const text=textOfContent(user?d.content:d.message?.content)
  if(!text)return
  const requestId=user&&typeof d.source.rpcId==='string'?d.source.rpcId:''
  const source=labels[/^dog:([a-z]+):/.exec(requestId)?.[1]]
  return {id:String(seq),role:user?'user':'assistant',text:text.slice(0,64000),time:event.time,
    ...(user?{source,requestId:requestId.startsWith('dog:')?requestId:undefined}:{})}
}

// Replay committed, user-visible content only. Do not serialize native events,
// reasoning, raw tool calls, files, authorizations or model credentials.
export function recent(session,before=session.seq){
  let pos=Math.min(before,session.seq),chars=0
  const messages=[]
  const floor=Math.max(0,pos-4000)
  for(;pos>floor&&messages.length<64&&chars<140000;){
    const event=session.eventAt(--pos)
    const message=event&&visibleMessage(event,pos)
    if(message){messages.push(message);chars+=message.text.length}
  }
  return {messages:messages.reverse(),before:pos||null}
}

// Rebuild a short timeline when the activity drawer opens. Reuse the work
// tracker's public labels so raw tool input and output never reach the client.
export function activities(session){
  const rows=[],events=[]
  let count=0
  for(let i=session.seq-1;i>=Math.max(0,session.seq-4000);i--){
    const event=session.eventAt(i)
    if(!event)continue
    events.push(event)
    if(event.type==='turn/start'&&++count===16)break
  }
  let task
  const tracker=new ProgressTracker((_,step)=>{
    if(!task)return
    task.phase=step.phase
    if(task.steps.at(-1)?.text!==step.text)task.steps.push({text:step.text,time:step.updatedAt})
    if(task.steps.length>18)task.steps.splice(1,1)
  })
  for(const event of events.reverse()){
    if(event.type==='turn/start'){
      task={turn:event.data?.turn??event.seq,title:'助理任务',steps:[],time:event.time}
      rows.unshift(task)
    }
    if(!task)continue
    if(event.type==='user/message'&&event.data?.source?.kind==='user'){
      const message=visibleMessage(event,event.seq)
      if(message){task.title=message.text.slice(0,180);task.source=message.source}
    }
    tracker.event(session,event)
    if(event.type==='turn/end')task=null
  }
  return rows
}

export class Conversation {
  constructor(host,store,work,memoryTurns){
    this.host=host
    this.store=store
    this.work=work
    this.memoryTurns=memoryTurns
    this.subscribers=new Set()
    this.pending=new Map()
    this.id=store.value.sessionId
    this.active=null
    this.live=null
    this.unsubscribe=work?.subscribe((id,lane,step)=>{
      if(id===this.id&&lane==='session')this.emit({kind:'progress',step})
    })
  }
  sync(){
    const id=this.store.value.sessionId
    if(id===this.id)return
    this.reset()
    this.id=id
  }
  reset(){
    this.memoryTurns?.reset()
    this.emit({kind:'switch'})
    for(const entry of this.pending.values())entry.finish(new DogError('会话已切换。',409))
    this.live=null
    this.active=null
  }
  close(){
    this.reset()
    this.unsubscribe?.()
    this.subscribers.clear()
  }
  emit(data){
    for(const listener of this.subscribers)listener(data)
  }
  async session(id){
    this.sync()
    check(id&&id===this.id,'请重新打开 Dog 助手会话。',409)
    try{
      const {session}=await getAgent(this.host.sessionController,id)
      if(this.store.value.sessionId===id&&session.id===id)return session
    }catch{}
    throw new DogError('请在 DSH 检查助理会话是否可用。',409)
  }
  async stream(res,id){
    const session=await this.session(id)
    if(res.destroyed)return
    check(this.subscribers.size<12,'打开的 Dog 窗口过多。',429)
    this.work?.progress?.restore(session)
    res.writeHead(200,{'content-type':'application/x-ndjson; charset=utf-8','cache-control':'no-store, no-transform','x-accel-buffering':'no','x-content-type-options':'nosniff'})
    const write=data=>{
      if(res.destroyed||res.writableEnded)return
      if(res.writableLength>1024*1024)return res.destroy()
      res.write(JSON.stringify(data)+'\n')
      if(data.kind==='switch')res.end()
    }
    this.subscribers.add(write)
    const timer=setInterval(()=>write({kind:'ping'}),15000)
    timer.unref?.()
    res.once('close',()=>{clearInterval(timer);this.subscribers.delete(write)})
    write({kind:'snapshot',...recent(session),live:this.live?.text||'',step:this.work?.progress?.get(id)||null})
  }
  async history(id,before){
    check(Number.isSafeInteger(before)&&before>0,'历史游标无效。')
    return recent(await this.session(id),before)
  }
  frame(session,frame){
    this.sync()
    if(!this.id||session?.id!==this.id||!frame)return
    if(frame.type==='start'){
      if(this.live?.text)this.emit({kind:'clear'})
      this.live={key:frame.attemptId,text:'',index:-1}
    }else if(this.live?.key===frame.attemptId&&this.live){
      if(frame.type==='end'){
        if(this.live.text)this.emit({kind:'clear'})
        this.live=null
        return
      }
      if(frame.type!=='chunk'||frame.chunk?.type!=='text-delta'||typeof frame.chunk.text!=='string')return
      if(frame.index!=null&&frame.index<=this.live.index)return
      this.live.index=frame.index??this.live.index+1
      const text=frame.chunk.text.slice(0,Math.max(0,64000-this.live.text.length))
      if(!text)return
      this.live.text+=text
      this.emit({kind:'delta',text})
      this.active?.request?.delta?.(text)
    }
  }
  event(session,event){
    this.sync()
    if(!this.id||session?.id!==this.id)return
    this.memoryTurns?.event(session,event)
    const {type,data={}}=event
    if(type==='turn/start'){
      this.live=null
      this.active={turn:data.turn,users:0,answer:''}
      this.emit({kind:'start',turn:data.turn})
    }
    if(type==='user/message'&&data.source?.kind==='user'){
      const entry=this.pending.get(data.source.rpcId)
      // Never route an unrelated desktop/phone reply to an external caller.
      // If DSH coalesces user prompts, no caller owns the combined answer.
      if(this.active&&++this.active.users===1)this.active.request=entry
      else {
        const error=new DogError('有其他消息同时进入会话，请在 Dog 页面查看。',409)
        entry?.finish(error)
        if(this.active){
          this.active.request?.finish(error)
          this.active.request=null
        }
      }
    }
    const message=visibleMessage(event,event.seq??session.seq-1)
    if(type==='assistant/message'){
      this.live=null
      if(this.active&&!data.message?.toolCalls?.length)this.active.answer=message?.text||''
      if(!message)this.emit({kind:'clear'})
    }
    if(message)this.emit({kind:'message',message})
    if(type==='turn/end'){
      const current=this.active
      this.active=null
      this.live=null
      const reason=data.reason?.kind
      this.emit({kind:'end',reason})
      if(current?.request){
        if(reason==='completed'&&current.answer)current.request.finish(null,current.answer)
        else current.request.finish(new DogError(reason==='cancelled'?'本轮已停止。':'本轮未完成，请在 Dog 页面检查。',502))
      }
    }
  }
  async send({sessionId,text,id,source='chat',steer=false},signal){
    this.sync()
    check(sessionId&&sessionId===this.id,'会话已切换，请重新发送。',409)
    check(typeof id==='string'&&/^[a-zA-Z0-9_-]{10,96}$/.test(id),'无效的消息编号。')
    signal?.throwIfAborted()
    const request={sessionId,requestId:'dog:'+source+':'+id,mode:steer?'steer':'queue',
      content:[{type:'text',text:textInput(text)}],clientTimeZone:Intl.DateTimeFormat().resolvedOptions().timeZone}
    try{
      const result=await this.host.sessionController.prompt(request,signal||AbortSignal.timeout(20000))
      if(result?.accepted===false)throw new Error()
    }catch{throw new DogError('未能发送，请检查当前模型和助理会话。',503)}
    return {accepted:true,id:request.requestId}
  }
  async stop(id,turn){
    this.sync()
    check(id&&id===this.id,'会话已切换。',409)
    const progress=this.work?.progress?.get(id)
    const current=this.active?.turn??progress?.turn
    if((turn!=null&&turn!==current)||(!this.active&&terminal.has(progress?.phase)))return {stopped:false}
    try{
      await this.host.sessionController.cancel({sessionId:id})
      return {stopped:true}
    }catch{throw new DogError('未能停止，请在原会话检查。',409)}
  }
  async ask(source,text,{id=randomUUID(),delta,signal}={}){
    this.sync()
    check(this.id,'请先启用 Dog。',409)
    check(this.pending.size===0,'Dog 正在处理其他接入消息，请稍后再发。',429)
    const requestId='dog:'+source+':'+id
    const lifetime=AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(300000)])
    lifetime.throwIfAborted()
    return new Promise((resolve,reject)=>{
      const abort=()=>entry.finish(new DogError('本次等待已结束，请在 Dog 中查看结果。',504))
      const entry={delta,finish:(error,reply)=>{
        if(this.pending.get(requestId)!==entry)return
        lifetime.removeEventListener('abort',abort)
        this.pending.delete(requestId)
        entry.delta=null
        if(error)reject(error)
        else resolve(reply)
      }}
      this.pending.set(requestId,entry)
      lifetime.addEventListener('abort',abort,{once:true})
      this.send({sessionId:this.id,id,source,text},lifetime).catch(entry.finish)
    })
  }
}
