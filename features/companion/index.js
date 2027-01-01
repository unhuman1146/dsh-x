import path from 'node:path'
import os from 'node:os'
import {randomUUID} from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import {ComputerControl} from '../computer/control.js'
import {DogService} from '../dog/service.js'
import {DogAdmin} from '../dog/admin.js'
import {installMemoryHooks} from '../dog/memory-turns.js'
import {Deployment} from '../dog/deploy.js'
import {SpeechService} from '../dog/speech.js'
import {readJson,json,qrImage,failure,DogError} from '../dog/common.js'
import {Companion} from './bridge.js'
import {CompanionStore} from './store.js'
import {WeixinClient} from './ilink.js'
import {editPreferences, getAgent, profileText} from './session.js'

export const ROUTE = '/plugins/dsh-x/companion'

function personalDirectory() {
  return path.join(process.env.DSH_HOME || path.join(os.homedir(),'.dsh'),'dsh-x','personal-workspace')
}

export async function createPersonalSession(host, cwd) {
  await mkdir(cwd,{recursive:true})
  const workspace=await host.workspaceRegistry.create(cwd,'个人助理')
  return host.sessionController.create({workspaceId:workspace.id, sessionId:'session-'+randomUUID()})
}

export async function prepareOpen(host,id,cwd) {
  const agent=await getAgent(host.sessionController,id)
  const actual=agent.session.header.cwd
  if(typeof actual==='string' && path.relative(cwd,actual)==='') {
    const workspace=await host.workspaceRegistry.create(cwd,'个人助理')
    await workspace.attachSession(id)
  }
}

export function managementRequest(req) {
  const local = ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress)
  const host = req.headers.host ?? ''
  if (!local || !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host)) return false
  if (req.headers['x-dsh-x-companion'] !== '1' || req.headers['sec-fetch-site'] === 'cross-site') return false
  if (!req.headers.origin) return true
  try {
    const origin = new URL(req.headers.origin)
    return ['http:','https:'].includes(origin.protocol) && origin.host === host
  } catch { return false }
}

function admitted(host,req,peer){
  if(!managementRequest(req))return false
  if(req.method==='POST'&&!req.headers.origin)return false
  try{return !!peer||!('rejection' in host.connection.admit(req))}catch{return false}
}

export function apply(ctx,work) {
  ctx.inject(['credentials','sessionController','workspaceRegistry','webServer','connection'], host => {
    const store = new CompanionStore(host.credentials)
    const dot = new Companion(host,store,new WeixinClient(),work,new ComputerControl(host,store))
    const dog = new DogService(host,store,dot,work)
    const deploy = new Deployment(store)
    const speech = new SpeechService(host)
    const admin = new DogAdmin(host,store,work)
    const ready = dog.start()
    ready.then(()=>admin.start(event=>dog.chat.emit(event))).catch(()=>{})
    host.effect(()=>()=>{admin.close();dog.close();deploy.close();speech.close()},'dsh-x: close Dog and channel workers')
    host.on('agent/assistant-stream',({agent,frame})=>dog.chat.frame(agent?.session,frame),{global:true})
    host.on('session/event',(session,event)=>{
      dog.chat.event(session,event)
      if (session.id === store.value.sessionId && event.type === 'turn/end') void dot.flush()
    },{global:true})
    host.on('approval/request',(req,next)=>dot.approval(req,next),{prepend:true})
    host.on('user-questions/request',(req,next)=>dot.ask(req,next),{prepend:true})
    host.inject(['systemPrompt'],child=>{
      if(child.systemPrompt.context&&child.on)installMemoryHooks(child,dog.turns)
      child.systemPrompt.section({name:'dsh-x:personal-assistant',order:510,interpolate:false,text:({agent})=>profileText(store.value,agent?.session?.id)})
    })
    host.inject(['commands'],child=>{
      for(const name of ['dog','dot'])child.commands.register({name, definitionId:name==='dot'?'dsh-x/personal-assistant':'dsh-x/dog',
        description:'将当前会话交给 Dog，管理偏好和消息渠道',
        input:{hint:'[bind | 记忆 | 记住 偏好 | 忘记 编号 | 电脑 | 停止电脑]'},
        handler:async ({agent,rawInput})=>{
          await ready
          const text = (rawInput || '').trim()
          if(text==='bind' || text==='绑定'){
            try { await dot.select(agent.session.id,'所选 DSH 会话');dog.chat.sync();if(!admin.settings)admin.release() }
            catch(e){return {kind:'error',text:e.message}}
            return {kind:'success',text:'已选定这段助理对话。打开侧栏的「Dog 助手」连接微信或 QQ。'}
          }
          if (store.value.sessionId === agent.session.id) {
            if(text==='电脑') return {kind:'success',text:dot.computer.statusText()}
            if(text==='停止电脑') {dot.computer.stop();return {kind:'success',text:'已停止电脑操作。'}}
            const arg=/^(记忆|记住|忘记)(?:\s+([\s\S]+))?$/.exec(text)
            if(arg){
              let result
              await store.change(s=>{if(s.sessionId===agent.session.id)result=editPreferences(s.preferences,arg[1],(arg[2]||'').trim())})
              return {kind:'success',text:result || '当前助理会话已更换。'}
            }
            return {kind:'success',text:'这是你的个人助理会话。可用 /goal 设置长期目标，或用 /dot 记住 加上一条偏好。渠道连接可在「Dog 助手」管理。'}
          }
          return {kind:'success',text:'输入 /dog bind 选用当前会话，或在侧栏的「Dog 助手」新建独立会话。'}
        }})
    })
    let setup = Promise.resolve()
    async function handler(req,res,peer) {
      if (!admitted(host,req,peer)) return json(res,403,{error:'仅限本机 DSH 界面。'})
      const endpoint = new URL(req.url || '/', 'http://localhost').pathname.slice(ROUTE.length)
      try { await ready } catch { return json(res,503,{error:'DSH 凭据服务暂不可用。'}) }
      if (req.method==='GET' && endpoint==='/status') return json(res,200,dot.publicState())
      if (req.method!=='POST') return json(res,405,{error:'不支持此请求。'})
      try {
        if(endpoint.startsWith('/voice/'))return await speech.handle(endpoint.slice(6),req,res)
        const body=await readJson(req)
        if(endpoint==='/dog/admin')return json(res,200,await admin.handle(body))
        if(endpoint.startsWith('/dog/'))return await dog.handle(endpoint.slice(4),body,res)
        if(endpoint.startsWith('/deploy/'))return json(res,200,await deploy.action(endpoint.slice(7),body))
        if(endpoint.startsWith('/cloud/'))return await deploy.proxy(endpoint.slice(6),body,res)
        const action = setup.then(async ()=>{
          if (endpoint==='/create'){
            if(store.value.sessionId) return
            const {sessionId}=await createPersonalSession(host,personalDirectory())
            await dot.select(sessionId,'个人助理')
            dog.chat.sync()
            await host.sessionController.rename({sessionId,title:'个人助理'})
          } else if(endpoint==='/open') {
            await prepareOpen(host,store.value.sessionId,personalDirectory())
          } else if(endpoint==='/connect') await dot.startLogin(qrImage)
          else if(endpoint==='/cancel') dot.stopLogin()
          else if(endpoint==='/pin') dot.setPin(String(body.pin || ''))
          else if(endpoint==='/computer/start') await dot.computer.begin()
          else if(endpoint==='/computer/stop') dot.computer.stop()
          else if(endpoint==='/disconnect') await dot.disconnect()
          else throw new Error('未知操作。')
        })
        setup=action.catch(()=>{})
        await action
        return json(res,200,dot.publicState())
      } catch (error) {
        if(error instanceof DogError||/^\/(dog|cloud|deploy|voice)\//.test(endpoint))return failure(res,error)
        // Network errors can contain bind URLs. Return only our own operator-facing messages.
        const safe = /^(请先|请填写|电脑操作|微信已经绑定|缺少本地二维码组件|微信暂未提供|未知操作|DSH 无法|请求格式无效|请求过长|微信二维码格式无效)/u.test(error?.message)
        return json(res,400,{error:safe?error.message:'操作未完成。请重试，并检查本机能否连接微信。'})
      }
    }
    host.effect(()=>host.webServer.register({kind:'prefix',path:ROUTE,handler}),'dsh-x: personal assistant settings')
  })
}
