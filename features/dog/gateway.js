import {createServer} from 'node:http'
import {randomUUID} from 'node:crypto'
import {accepts,check,DogError,failure,json,portNumber,readJson,requestSignal,secret,textInput} from './common.js'

const local=/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i
function allowedOrigin(value){
  if(!value)return ''
  let url
  try{url=new URL(value)}catch{}
  check(url&&!url.username&&!url.password&&url.pathname==='/'&&!url.search&&!url.hash&&
    (url.protocol==='https:'||(url.protocol==='http:'&&local.test(url.host))),'请填写前端的 HTTPS 来源或本机地址，不含路径。')
  return url.origin
}

export function gatewayHandler(chat,config,stopped){
  return async(req,res)=>{
    try{
      check(local.test(req.headers.host||''),'仅允许本机访问。',403)
      const origin=req.headers.origin
      if(origin){
        check(config.origin&&origin===config.origin,'此前端来源没有授权。',403)
        res.setHeader('access-control-allow-origin',config.origin)
        res.setHeader('vary','Origin')
        if(req.method==='OPTIONS'){
          res.writeHead(204,{'access-control-allow-methods':'GET, POST','access-control-allow-headers':'Authorization, Content-Type'})
          return res.end()
        }
      }
      check(accepts(req.headers.authorization,config.token),'访问密钥无效或已撤销。',401)
      if(req.method==='GET'&&req.url==='/v1/models')return json(res,200,{object:'list',data:[{object:'model',id:'dog',owned_by:'dsh-x'}]})
      check(req.method==='POST'&&req.url==='/v1/chat/completions','找不到这个接口。',404)
      const body=await readJson(req,128*1024)
      const last=Array.isArray(body.messages)&&body.messages.at(-1)
      check(last?.role==='user'&&(!body.model||body.model==='dog'),'请使用 dog 模型，最后一条消息须来自用户。')
      const text=textInput(last.content)
      const signal=AbortSignal.any([requestSignal(res),stopped])
      const id='chatcmpl-'+randomUUID(),created=Math.floor(Date.now()/1000)
      const meta={id,created,model:'dog'}
      const write=value=>{
        if(res.writableLength>512000)return res.destroy()
        if(!res.writableEnded&&!res.destroyed)res.write('data: '+JSON.stringify(value)+'\n\n')
      }
      const chunk=(delta,finish_reason=null)=>write({...meta,object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason}]})
      let streamed=false
      const delta=text=>{
        if(signal.aborted)return
        if(!streamed){
          res.writeHead(200,{'content-type':'text/event-stream; charset=utf-8','cache-control':'no-store, no-transform','x-accel-buffering':'no'})
          chunk({role:'assistant'})
        }
        streamed=true
        chunk({content:text})
      }
      const mixed=last.attachments?.length||last.files?.length||last.images?.length||last.audio
      const answer=await chat.ask('api',text,{signal,delta:body.stream===true?delta:undefined,
        ...mixed&&{id:'mixed_'+randomUUID()}})
      if(signal.aborted)return res.destroy()
      if(body.stream!==true)return json(res,200,{...meta,object:'chat.completion',choices:[{index:0,message:{role:'assistant',content:answer},finish_reason:'stop'}]})
      if(!streamed)delta(answer)
      chunk({},'stop')
      res.end('data: [DONE]\n\n')
    }catch(e){
      if(res.headersSent&&!res.writableEnded&&!res.destroyed){
        res.write('data: '+JSON.stringify({error:{message:'本轮已中断。'}})+'\n\n')
        return res.end('data: [DONE]\n\n')
      }
      failure(res,e)
    }
  }
}

export class FrontendGateway {
  constructor(store,chat){
    this.store=store
    this.chat=chat
    this.state='off'
  }
  status(){
    const value=this.store.value.frontend
    return {state:this.state,port:value?.port,origin:value?.origin}
  }
  async start(config=this.store.value.frontend){
    if(!config||this.server)return
    const abort=new AbortController()
    const server=createServer(gatewayHandler(this.chat,config,abort.signal))
    server.maxConnections=12
    server.headersTimeout=10000
    server.requestTimeout=20000
    this.server=server
    this.abort=abort
    this.state='connecting'
    await new Promise((resolve,reject)=>{
      server.on('error',()=>{
        if(this.server===server){
          this.close()
          this.state='error'
        }
        reject(new DogError('无法监听本机端口，请检查端口是否被占用。',409))
      })
      server.listen(config.port,'127.0.0.1',()=>{
        if(this.server!==server){server.close();return reject(new DogError('接入已取消。'))}
        this.state='online'
        resolve()
      })
    })
  }
  async enable({port=18789,origin=''}){
    const config={port:portNumber(port),origin:allowedOrigin(String(origin).trim()),token:secret()}
    check(config.port>=1024,'请选择 1024 或更大的端口。')
    check(!this.store.value.frontend,'请先撤销原密钥。',409)
    await this.start(config)
    try{await this.store.change(s=>{s.frontend=config})}catch(e){this.close();throw e}
    return {token:config.token}
  }
  async disable(){
    await this.store.change(s=>{delete s.frontend})
    this.close()
  }
  close(){
    this.abort?.abort()
    this.server?.close()
    this.server?.closeAllConnections()
    this.server=null
    this.state='off'
  }
}
