import {randomUUID} from 'node:crypto'
import {check} from './common.js'

// Daily times use the installing desktop's time zone, set by cloud-entry.
export function nextDelivery(timing,now){
  if(timing.kind==='after'){
    check(Number.isSafeInteger(timing.after_seconds)&&timing.after_seconds>0,'提醒时间无效。')
    return now+1000*timing.after_seconds
  }
  check(timing.kind==='daily'&&/^([01]\d|2[0-3]):[0-5]\d:00$/.test(timing.daily?.time),'每日提醒时间无效。')
  const [hour,minute]=timing.daily.time.split(':').map(Number)
  const next=new Date(now)
  next.setHours(hour,minute,0,0)
  if(next.getTime()<=now)next.setDate(next.getDate()+1)
  return next.getTime()
}

export class CloudReminders {
  constructor(store,session,clock=Date.now){
    this.store=store
    this.session=session
    this.clock=clock
  }
  async catalog(){return this.store.value.reminders||[]}
  async create({title,prompt,timing,target},sessionId,signal){
    check(target.kind==='session'&&target.sessionId===this.session.id&&sessionId===this.session.id,'提醒只能在当前会话创建。')
    const row={id:'schedule-'+randomUUID(),title,prompt,timing,target,scheduledAt:new Date(nextDelivery(timing,this.clock())).toISOString()}
    await this.store.change(s=>{
      signal?.throwIfAborted()
      s.reminders??=[]
      check(s.reminders.length<64,'最多可同时保存 64 个云端提醒。')
      s.reminders.push(row)
    })
    this.arm()
    return row
  }
  async edit({id,action},sessionId,signal){
    let deleted=false
    await this.store.change(s=>{
      signal?.throwIfAborted()
      const index=s.reminders?.findIndex(r=>r.id===id&&r.target.sessionId===sessionId)
      if(action==='delete'&&index>=0){
        s.reminders.splice(index,1)
        deleted=true
      }
    })
    this.arm()
    return {deleted}
  }
  start(){this.enabled=true;this.arm()}
  close(){this.enabled=false;clearTimeout(this.timer)}
  arm(){
    clearTimeout(this.timer)
    if(!this.enabled||this.pending||!this.store.value.reminders?.length)return
    const next=Math.min(...this.store.value.reminders.map(r=>Date.parse(r.scheduledAt)))
    this.timer=setTimeout(()=>{
      this.pending=this.deliver().catch(()=>{}).finally(()=>{this.pending=null;this.arm()})
    },Math.max(1000,Math.min(3600000,next-this.clock())))
    this.timer.unref?.()
  }
  async deliver(){
    if(this.session.running||this.session.closed)return
    const row=this.store.value.reminders?.find(r=>Date.parse(r.scheduledAt)<=this.clock())
    if(!row)return
    // A restart retries the same occurrence with its stable ID. Already
    // committed messages are recognized by the cloud session after restore.
    const requestId='dog:timer:'+row.id+'-'+Date.parse(row.scheduledAt)
    await this.session.prompt({sessionId:this.session.id,requestId,content:[{type:'text',text:'定时提醒 · '+row.prompt}]})
    await this.session.running
    if(!this.session.ids.has(requestId))return
    await this.store.change(s=>{
      const index=s.reminders.findIndex(r=>r.id===row.id&&r.scheduledAt===row.scheduledAt)
      if(index<0)return
      if(row.timing.kind==='after')s.reminders.splice(index,1)
      else s.reminders[index].scheduledAt=new Date(nextDelivery(row.timing,this.clock())).toISOString()
    })
  }
}
