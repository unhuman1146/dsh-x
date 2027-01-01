import {createRequire} from 'node:module'
import {randomBytes,timingSafeEqual} from 'node:crypto'
import path from 'node:path'

// Only operator messages from this class are safe to include in an HTTP reply.
export class DogError extends Error {
  constructor(message,status=400){super(message);this.status=status}
}
export function check(condition,message,status){
  if(!condition)throw new DogError(message,status)
}
export function secret(){return randomBytes(32).toString('base64url')}
export function accepts(value,expected){
  if(typeof value!=='string'||!expected)return false
  const a=Buffer.from(value),b=Buffer.from('Bearer '+expected)
  return a.length===b.length&&timingSafeEqual(a,b)
}

export function dependency(name){
  // A side-loaded package can use the desktop's own copy of ws and qrcode.
  const app=path.join(process.resourcesPath||path.join(path.dirname(process.execPath),'resources'),'app','package.json')
  const roots=[import.meta.url,app]
  if(process.argv[1]&&path.isAbsolute(process.argv[1]))roots.push(process.argv[1])
  for(const root of roots){
    try{return createRequire(root)(name)}catch(e){if(e.code!=='MODULE_NOT_FOUND')throw e}
  }
  throw new DogError('缺少组件 '+name+'，请修复 DSH·X 安装。',503)
}

export async function qrImage(text){
  check(typeof text==='string'&&text.length<=4096,'微信二维码格式无效。')
  return dependency('qrcode').toDataURL(text,{width:260,margin:4,errorCorrectionLevel:'M'})
}

export function json(res,code,data){
  res.writeHead(code,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'})
  res.end(JSON.stringify(data))
}

export function failure(res,e){
  if(res.destroyed||res.writableEnded)return
  if(res.headersSent)return res.end()
  if(e instanceof DogError)return json(res,e.status,{error:e.message})
  return json(res,500,{error:'Dog 暂时无法完成操作，请检查连接后重试。'})
}

export async function bytes(req,max){
  check(!(Number(req.headers['content-length'])>max),'请求过长。',413)
  const parts=[]
  let size=0
  for await(const chunk of req){
    size+=chunk.length
    check(size<=max,'请求过长。',413)
    parts.push(chunk)
  }
  return Buffer.concat(parts)
}

export async function readJson(req,max=65536){
  check(/^application\/json(?:;|$)/i.test(req.headers['content-type']||''),'请使用 JSON。',415)
  const body=await bytes(req,max)
  let data
  try{data=JSON.parse(body.toString())}catch{}
  check(data&&typeof data==='object'&&!Array.isArray(data),'请求格式无效。')
  return data
}

export function requestSignal(res){
  const controller=new AbortController()
  if(res.destroyed)controller.abort()
  else res.once('close',()=>controller.abort())
  return controller.signal
}

export function textInput(value){
  check(typeof value==='string'&&value.trim()&&value.length<=12000,'请输入 1 至 12000 字的消息。')
  return value.trim()
}

export function portNumber(value){
  const port=Number(value)
  check(/^\d{1,5}$/.test(String(value))&&port>0&&port<=65535,'端口范围为 1 到 65535。')
  return port
}
