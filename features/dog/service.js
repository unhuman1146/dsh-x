import {Conversation,activities} from './conversation.js'
import {FrontendGateway} from './gateway.js'
import {QQLink} from './qq.js'
import {DogMemory} from './memory.js'
import {MemoryTurns} from './memory-turns.js'
import {check,DogError,json,qrImage,requestSignal} from './common.js'
import {editPreferences} from '../companion/session.js'
import {ownReminders,scheduleCommand} from '../companion/schedule.js'

// Shared by the DSH plugin and the independent, chat-only Linux process.
// Each instance owns its own store, transcript, channel pairings and listeners.
export class DogService {
  constructor(host,store,companion,work,model,memoryConfig){
    this.host=host
    this.store=store
    this.companion=companion
    this.model=model
    this.memory=new DogMemory(store,memoryConfig,id=>{
      if(id===this.chat.id)this.chat.emit({kind:'memory-updated'})
    })
    this.turns=new MemoryTurns(store,this.memory)
    this.chat=new Conversation(host,store,work,this.turns)
    this.qq=new QQLink('qq',store,this.chat)
    this.onebot=new QQLink('onebot',store,this.chat)
    this.frontend=new FrontendGateway(store,this.chat)
    this.queue=Promise.resolve()
  }
  async start(){
    await this.store.tail
    if(this.closed)return
    this.chat.sync()
    this.memory.start()
    this.companion.start()
    if(!this.store.value.sessionId)return
    this.qq.start()
    this.onebot.start()
    await this.frontend.start().catch(()=>{})
  }
  close(){
    this.closed=true
    this.companion.close()
    this.qq.close()
    this.onebot.close()
    this.frontend.close()
    this.chat.close()
    this.turns.close()
    return this.memory.close()
  }
  state(){
    const {nickname='Dog',avatar='honey'}=this.store.value
    return {...this.companion.publicState(),nickname,avatar,model:this.model,
      qq:this.qq.status(),onebot:this.onebot.status(),frontend:this.frontend.status()}
  }
  async reminders(){
    const rows=await ownReminders(this.host.get('schedule'),this.store.value.sessionId)
    return {timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,
      reminders:rows.map(t=>({id:t.id,title:t.title||t.prompt?.slice(0,80),scheduledAt:t.scheduledAt,kind:t.kind||t.timing?.kind}))}
  }
  async setting(route,body){
    check(!this.closed,'Dog 已关闭。',503)
    check(this.store.value.sessionId&&body.sessionId===this.store.value.sessionId,'请先打开当前 Dog 会话。',409)
    const link=/^\/(onebot|qq)\/(connect|disconnect|pair)$/.exec(route)
    if(link){
      await this[link[1]][link[2]](body)
    }else if(route==='/frontend/enable')return this.frontend.enable(body)
    else if(route==='/frontend/disable')await this.frontend.disable()
    else if(route==='/profile'){
      const nickname=typeof body.nickname==='string'?body.nickname.trim():''
      check(nickname&&Array.from(nickname).length<=20&&!/[\u0000-\u001f\u007f]/.test(nickname),'请填写 1 至 20 字的名字。')
      check(['honey','snow','ink'].includes(body.avatar),'请选择头像。')
      await this.store.change(s=>{s.nickname=nickname;s.avatar=body.avatar})
    }else if(route.startsWith('/memory/')){
      await this.memory.change(route,body)
    }else if(route==='/remember'||route==='/forget'){
      await this.store.change(s=>{
        const add=route==='/remember'
        const item=typeof body.text==='string'?body.text.trim():''
        if(!add)check(Number.isInteger(body.index)&&s.preferences[body.index]===item,'偏好已更新，请重新选择。',409)
        const result=editPreferences(s.preferences,add?'记住':'忘记',add?item:String(body.index+1))
        check(['已记住。','已移除这条偏好。'].includes(result),result)
      })
    }else if(route==='/reminder/create'||route==='/reminder/delete'){
      const service=this.host.get('schedule')
      check(service,'该实例未启用计划任务。')
      const add=route==='/reminder/create'
      const result=await scheduleCommand(service,body.sessionId,add?'提醒':'取消提醒',
        String(add?body.value||'':body.id||''),AbortSignal.timeout(15000))
      check(add?result.startsWith('DSH 已安排'):result.startsWith('已取消'),result)
      return this.reminders()
    }else if(route==='/wechat/connect'){
      try{await this.companion.startLogin(qrImage)}
      catch(e){throw e instanceof DogError?e:new DogError('暂时无法获取微信二维码，请检查网络后重试。',502)}
    }else if(route==='/wechat/cancel')this.companion.stopLogin()
    else if(route==='/wechat/pin'){
      check(/^\d{4,8}$/.test(String(body.pin||''))&&this.companion.login?.stage==='pin','请输入手机显示的验证码。')
      this.companion.setPin(String(body.pin))
    }else if(route==='/wechat/disconnect')await this.companion.disconnect()
    else if(route==='/computer/start'&&this.companion.computer.state().available)await this.companion.computer.begin()
    else if(route==='/computer/stop')this.companion.computer.stop()
    else throw new DogError('不支持此操作。',404)
  }
  async handle(route,body,res){
    if(route==='/status')return json(res,200,this.state())
    if(route==='/memory/view')return json(res,200,await this.memory.view(body))
    if(route==='/stream')return this.chat.stream(res,body.sessionId)
    if(route==='/history')return json(res,200,await this.chat.history(body.sessionId,body.before))
    if(route==='/activity')return json(res,200,{rows:activities(await this.chat.session(body.sessionId))})
    if(route==='/reminders'){
      check(body.sessionId===this.store.value.sessionId,'请先打开当前 Dog 会话。',409)
      return json(res,200,await this.reminders())
    }
    if(route==='/send'){
      const {text,id,sessionId}=body
      const result=await this.chat.send({text,id,sessionId,source:body.voice===true?'voice':'chat',steer:body.steer===true},requestSignal(res))
      return json(res,200,result)
    }
    if(route==='/stop')return json(res,200,await this.chat.stop(body.sessionId,body.turn))
    const task=this.queue.then(()=>this.setting(route,body))
    this.queue=task.catch(()=>{})
    const value=await task
    return json(res,200,{...this.state(),...value})
  }
}
