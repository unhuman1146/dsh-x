import {randomUUID} from 'node:crypto'
import {ProgressTracker} from './progress.js'

export const ROUTE='/plugins/dsh-x/work'
const publicGuidance='面向用户的工作说明默认用简体中文，用户指定语言时依其要求。多步骤或长任务开始时，用一句话说清要交付什么。取得可核对的阶段结果、遇到阻塞或需要用户决定时，在可见回复中简短说明已完成什么、接着做什么。简单问题直接作答，最终说明结果和仍待确认的事项。只报告实际动作与结果。'

function admitted(host,req,peer){
  const h=req.headers
  if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress)||
    !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(h.host??'')||h['x-dsh-x-work']!=='1'||h['sec-fetch-site']==='cross-site')return false
  if(h.origin&&new URL(h.origin).host!==h.host)return false
  // DSH 0.3 has already admitted the route and passes the Peer. Re-admitting a
  // request there fails, so only consult the old connection API without one.
  if(peer)return true
  try{return !('rejection' in host.connection.admit(req))}catch{return false}
}
function json(res,code,data){res.writeHead(code,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(JSON.stringify(data))}

export function mountWork(ctx, persistentState, legacyTeams){
  const listeners=new Set()
  const emit=(session,lane,step)=>{for(const listener of listeners){try{listener(session,lane,step)}catch{}}}
  const progress=new ProgressTracker((id,step)=>emit(id,'session',step))
  ctx.effect(()=>ctx.on('session/event',(session,event)=>progress.event(session,event),{global:true}),'dsh-x: observe public work events')
  ctx.effect(()=>ctx.on('agent/assistant-stream',({agent,frame})=>progress.stream(agent?.session,frame),{global:true}),'dsh-x: observe response activity')
  ctx.effect(()=>ctx.on('user-questions/request',async(req,next)=>{
    const id=randomUUID(),session=req.agent?.session
    progress.event(session,{type:'public/question',data:{id}})
    try{return await next()}finally{progress.event(session,{type:'public/answered',data:{id}})}
  },{prepend:true,global:true}),'dsh-x: show when a task needs a reply')
  ctx.effect(()=>()=>{listeners.clear()},'dsh-x: close task progress')
  ctx.inject(['systemPrompt'],h=>h.systemPrompt.section({name:'dsh-x:public-work-updates',order:505,
    text:({agent})=>agent?.session?.id&&!(agent.session.header?.delegationDepth>0)?publicGuidance:''}))
  ctx.inject(['systemPrompt','agentTeams'],host=>host.systemPrompt.section({
    name:'dsh-x:ultra-team',order:507,
    retirement:'Ultra is off. The preference for two collaborating subagents no longer applies.',
    text:({agent})=>{
      const header=agent?.session?.header
      if(!agent?.session?.id||header?.origin==='subagent'||header?.delegationDepth>0)return ''
      const legacy=typeof host.agentTeams.isEnabled!=='function'
      try{if(!(legacy?legacyTeams?.status(agent)?.enabled:host.agentTeams.isEnabled(agent)))return ''}catch{return ''}
      const tool=legacy?'spawn_teammate':'subagent'
      return 'Ultra 团队协作已开启。作为主代理，在任务有独立的并行工作且用户允许协作时，默认尽量使用 2 个子代理辅助。优先复用合适的现有成员，否则按需用 '+tool+' 工具创建，分别下达明确任务，避免重复劳动和交叉写入。在共享任务板记录分工，主代理同步推进核心工作，整合并核验结果后交付。简单或必须串行的任务由主代理直接完成。遵守用户对代理、权限和费用的限制，工具不可用时自行完成，不虚报已派人。'
    }
  }))
  ctx.inject(['webServer','connection'],host=>{
    const handler=async(req,res,peer)=>{
      try{
        if(!admitted(host,req,peer))return json(res,403,{error:'请在本机 DSH 界面打开。'})
        const url=new URL(req.url,'http://localhost'),route=url.pathname.slice(ROUTE.length),id=url.searchParams.get('session')
        if(req.method!=='GET'||route!=='/status')return json(res,405,{error:'请求方式无效。'})
        if(!id)return json(res,400,{error:'请重新打开当前对话。'})
        if(!progress.states.has(id))progress.restore(host.get('sessions')?.get(id))
        const persistent=persistentState?.(id)
        return json(res,200,{progress:progress.get(id),...(persistent?{persistent}:{})})
      }catch{return json(res,500,{error:'暂时无法读取工作进度。'})}
    }
    host.effect(()=>host.webServer.register({kind:'prefix',path:ROUTE,handler}),'dsh-x: work progress')
  })
  return {progress,persistent:persistentState,wake:id=>persistentState.wake(id),
    subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn)}}
}
