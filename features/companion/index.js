import path from 'node:path'
import os from 'node:os'
import {randomUUID} from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import {createRequire} from 'node:module'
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

async function readBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new Error('请求格式无效。')
  const parts=[]
  let size=0
  for await (const item of req) {
    size += item.length
    if (size>4096) throw new Error('请求过长。')
    parts.push(item)
  }
  const data=JSON.parse(Buffer.concat(parts).toString('utf8'))
  if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error('请求格式无效。')
  return data
}

async function qrImage(text) {
  if (typeof text !== 'string' || text.length>4096) throw new Error('微信二维码格式无效。')
  const app = path.join(process.resourcesPath || path.join(path.dirname(process.execPath),'resources'),'app','package.json')
  const roots = [import.meta.url, app]
  if (process.argv[1] && path.isAbsolute(process.argv[1])) roots.push(process.argv[1])
  let qr
  for (const root of roots) {
    try { qr = createRequire(root)('qrcode'); break } catch (error) { if(error.code!=='MODULE_NOT_FOUND') throw error }
  }
  if (!qr) throw new Error('缺少本地二维码组件 qrcode。')
  return qr.toDataURL(text,{width:260,margin:4,errorCorrectionLevel:'M'})
}

function json(res,code,data) {
  res.writeHead(code,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'})
  res.end(JSON.stringify(data))
}

export function apply(ctx,work) {
  ctx.inject(['credentials','sessionController','workspaceRegistry','webServer'], host => {
    const store = new CompanionStore(host.credentials)
    const dot = new Companion(host,store,new WeixinClient(),work)
    const ready = store.tail.then(()=>dot.start())
    ready.catch(()=>{})
    host.effect(()=>()=>dot.close(),'dsh-x: disconnect personal assistant worker')
    host.on('session/event',(session,event)=>{
      if (session.id === store.value.sessionId && event.type === 'turn/end') void dot.flush()
    })
    host.on('approval/request',(req,next)=>dot.approval(req,next),{prepend:true})
    host.on('user-questions/request',(req,next)=>dot.ask(req,next),{prepend:true})
    host.inject(['systemPrompt'],child=>{
      child.systemPrompt.section({name:'dsh-x:personal-assistant',order:510,text:({agent})=>profileText(store.value,agent?.session?.id)})
    })
    host.inject(['commands'],child=>{
      child.commands.register({name:'dot', definitionId:'dsh-x/personal-assistant',
        description:'把当前会话设为个人助理，管理个人偏好和手机微信连接',
        input:{hint:'[bind | 记忆 | 记住 偏好 | 忘记 编号 | 电脑 | 停止电脑]'},
        handler:async ({agent,rawInput})=>{
          await ready
          const text = (rawInput || '').trim()
          if(text==='bind' || text==='绑定'){
            try { await dot.select(agent.session.id,'所选 DSH 会话') }
            catch(e){return {kind:'error',text:e.message}}
            return {kind:'success',text:'已选定这段助理对话。打开「插件 → 个人助理 · 微信」扫码连接。'}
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
            return {kind:'success',text:'这是你的个人助理会话。可用 /goal 设置长期目标，或用 /dot 记住 加上一条偏好。微信连接可在插件页管理。'}
          }
          return {kind:'success',text:'输入 /dot bind 选用当前会话，或在「插件 → 个人助理 · 微信」新建独立会话。'}
        }})
    })
    let setup = Promise.resolve()
    async function handler(req,res) {
      if (!managementRequest(req)) return json(res,403,{error:'仅限本机 DSH 界面。'})
      const endpoint = new URL(req.url || '/', 'http://localhost').pathname.slice(ROUTE.length)
      try { await ready } catch { return json(res,503,{error:'DSH 凭据服务暂不可用。'}) }
      if (req.method==='GET' && endpoint==='/status') return json(res,200,dot.publicState())
      if (req.method!=='POST') return json(res,405,{error:'不支持此请求。'})
      try {
        const body=await readBody(req)
        const action = setup.then(async ()=>{
          if (endpoint==='/create'){
            if(store.value.sessionId) return
            const {sessionId}=await createPersonalSession(host,personalDirectory())
            await dot.select(sessionId,'个人助理')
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
        // Network errors can contain bind URLs. Return only our own operator-facing messages.
        const safe = /^(请先|请填写|电脑操作|微信已经绑定|缺少本地二维码组件|微信暂未提供|未知操作|DSH 无法|请求格式无效|请求过长|微信二维码格式无效)/u.test(error?.message)
        return json(res,400,{error:safe?error.message:'操作未完成。请重试，并检查本机能否连接微信。'})
      }
    }
    host.effect(()=>host.webServer.register({kind:'prefix',path:ROUTE,handler}),'dsh-x: personal assistant settings')
  })
}
