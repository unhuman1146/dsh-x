const route='/plugins/dsh-x/feedback'
// Public identifier for github.com/apps/dsh-x-feedback. No client secret or
// repository owner's credentials are distributed with the desktop plugin.
const clientId='Iv23liTN7Wfxt8xb20YL'
const deviceURL='https://github.com/login/device'
const tokenURL='https://github.com/login/oauth/access_token'
const api='https://api.github.com'
const issues=api+'/repos/unhuman1146/dsh-x/issues'
const idPattern=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
const failure=error=>({ok:false,error})
const signedOut=error=>({ok:!error,state:'signedOut',...(error?{error}:{})})
const expired='验证码已过期，请重新登录。'

// Only the short user code and the verified account name reach the UI.
// Access tokens live in this host process until logout, shutdown or expiry.
export function createFeedbackService(send=fetch,now=Date.now){
  let login,session,posting=false
  const receipts=new Map()
  async function github(url,{form,token,json,signal}={}){
    const headers={Accept:'application/json','User-Agent':'DSH-X-Feedback'}
    if(token)headers.Authorization='Bearer '+token
    if(json)headers['Content-Type']='application/json'
    const body=form?new URLSearchParams({client_id:clientId,...form}):JSON.stringify(json)
    const timeout=AbortSignal.timeout(14000)
    const res=await send(url,{headers,method:body?'POST':'GET',body,redirect:'error',
      signal:signal?AbortSignal.any([signal,timeout]):timeout})
    const data=await res.json().catch(()=>null)
    return {status:res.status,data}
  }
  function status(){
    if(session&&session.expires<=now())session=undefined
    return session?{ok:true,state:'ready',login:session.login}:signedOut()
  }
  function cancel(){
    login?.controller.abort()
    login=undefined
  }
  function pending(task){
    return {ok:true,state:'pending',code:task.code,retryAfter:Math.max(1,Math.ceil((task.next-now())/1000))}
  }
  function finish(task,error){
    if(login===task)cancel()
    return signedOut(error)
  }
  async function start(id){
    if(status().login)return status()
    if(login&&login.expires>now())return failure('另一个窗口正在登录，请先完成或取消。')
    cancel()
    const task={id,controller:new AbortController(),expires:now()+15000}
    login=task
    try{
      const {status:code,data}=await github(deviceURL+'/code',{form:{},signal:task.controller.signal})
      if(login!==task)return signedOut()
      if(code!==200||data?.verification_uri!==deviceURL||!data.device_code||
        !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(data.user_code||'')||!(data.expires_in>0))
        return finish(task,'暂时无法获取 GitHub 验证码，请稍后重试。')
      task.device=data.device_code
      task.code=data.user_code
      task.expires=now()+Math.min(data.expires_in,900)*1000
      task.interval=Math.max(5,Number(data.interval)||5)*1000
      task.next=now()+task.interval
      return pending(task)
    }catch{return finish(task,'连接 GitHub 失败，请检查网络后重试。')}
  }
  async function poll(task){
    if(now()>=task.expires)return finish(task,expired)
    if(!task.device||task.busy||now()<task.next)return pending(task)
    task.busy=true
    const signal=task.controller.signal
    try{
      if(!task.token){
        const {status:code,data}=await github(tokenURL,{signal,form:{
          device_code:task.device,grant_type:'urn:ietf:params:oauth:grant-type:device_code',
        }})
        if(login!==task)return signedOut()
        if(data?.error==='access_denied')return finish(task,'已取消 GitHub 授权，草稿已保留。')
        if(data?.error==='expired_token')return finish(task,expired)
        if(data?.error==='slow_down')task.interval=Math.max(task.interval+5000,(Number(data.interval)||0)*1000)
        if(['authorization_pending','slow_down'].includes(data?.error)){
          task.next=now()+task.interval
          return pending(task)
        }
        if(code!==200||!data?.access_token)return finish(task,'GitHub 授权未完成，请重新登录。')
        task.token=data.access_token
        task.until=now()+Math.min(Number(data.expires_in)||28800,28800)*1000
      }
      const user=await github(api+'/user',{token:task.token,signal})
      if(login!==task)return signedOut()
      if(user.status!==200||!user.data?.login)return finish(task,'无法确认 GitHub 账号，请重新登录。')
      session={token:task.token,login:user.data.login,expires:task.until}
      cancel()
      return status()
    }catch{
      if(login!==task)return signedOut()
      task.next=now()+task.interval
      return {...pending(task),notice:'连接暂时中断，正在重试…'}
    }finally{task.busy=false}
  }
  async function submit(data){
    const title=typeof data.title==='string'?data.title.trim():''
    const body=typeof data.body==='string'?data.body.trim():''
    if(data.confirm!==true||!title||!body||title.length>160||body.length>10000||/[\r\n\0]/.test(title)||body.includes('\0'))
      return failure('请填写有效的标题和反馈内容，并确认公开提交。')
    if(receipts.has(data.id))return receipts.get(data.id)
    if(posting)return failure('有一条反馈正在提交，请稍后再试。')
    const current=status()
    if(!current.login||current.login!==data.login)
      return {...current,ok:false,error:'GitHub 登录状态已变化，请核对账号后再提交。'}
    posting=true
    const grant=session
    try{
      // A single POST with the token bound to the displayed account.
      const result=await github(issues,{token:grant.token,json:{title,body}}).catch(()=>({}))
      if(result.status===401){
        if(session===grant)session=undefined
        return signedOut('登录已失效，请重新登录 GitHub。')
      }
      if([403,404,410,422,429].includes(result.status))
        return {...failure('GitHub 未接受提交，请稍后重试或在网页提交。'),web:true}
      const number=result.data?.number
      const receipt=result.status===201&&Number.isSafeInteger(number)&&number>0?{ok:true,number}:
        {...failure('无法确认提交结果，请先查看 Issues，避免重复提交。'),uncertain:true}
      receipts.set(data.id,receipt)
      if(receipts.size>50)receipts.delete(receipts.keys().next().value)
      return receipt
    }finally{posting=false}
  }
  function clear(){cancel();session=undefined;receipts.clear()}
  return {
    close:clear,
    async handle(data){
      if(data.action==='status')return status()
      if(data.action==='logout'){clear();return signedOut()}
      if(typeof data.id!=='string'||!idPattern.test(data.id))return failure('请求编号无效。')
      if(data.action==='submit')return submit(data)
      if(data.action==='login')return start(data.id)
      if(!login||login.id!==data.id)return signedOut('登录已结束，请重试。')
      if(data.action==='cancel'){cancel();return signedOut()}
      if(data.action==='poll')return poll(login)
      return failure('未知操作。')
    },
  }
}

function admitted(host,req,peer){
  const h=req.headers
  if(req.method!=='POST'||h['x-dsh-x-feedback']!=='1'||!/^application\/json(?:;|$)/i.test(h['content-type']||''))return false
  if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress)
    ||!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(h.host||''))return false
  if(h['sec-fetch-site']&&h['sec-fetch-site']!=='same-origin')return false
  if(h.origin!=='http://'+h.host&&h.origin!=='https://'+h.host)return false
  try{return !!peer||!('rejection' in host.connection.admit(req))}catch{return false}
}

export function feedbackHandler(host,service){
  return async(req,res,peer)=>{
    function send(status,body){
      res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'})
      res.end(JSON.stringify(body))
    }
    if(!admitted(host,req,peer))return send(403,failure('请在本机 DSH 中操作。'))
    let data
    try{
      const parts=[]
      let size=0
      for await(const part of req){
        size+=part.length
        if(size>64*1024)return send(413,failure('反馈内容过长。'))
        parts.push(part)
      }
      data=JSON.parse(Buffer.concat(parts).toString('utf8'))
      if(!data||typeof data!=='object'||Array.isArray(data))throw new Error()
    }catch{return send(400,failure('请求格式无效。'))}
    try{return send(200,await service.handle(data))}
    catch{return send(500,failure('反馈服务暂时不可用，请稍后重试。'))}
  }
}

export function apply(ctx){
  ctx.inject(['webServer','connection'],host=>{
    const service=createFeedbackService()
    host.effect(()=>()=>service.close(),'dsh-x: cancel GitHub sign-in')
    host.effect(()=>host.webServer.register({kind:'exact',path:route,handler:feedbackHandler(host,service)}),'dsh-x: GitHub issue feedback')
  })
}
