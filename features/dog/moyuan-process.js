import {spawn} from 'node:child_process'
import {isAbsolute} from 'node:path'

// Do not pass along DSH's environment (credentials, provider endpoints, CLI
// config, proxy, etc.) or use the operator's normal Moyuan home for Dog.
export function coreEnv(home){
  const env={MOYUAN_HOME:home,HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,
    XDG_DATA_HOME:home,XDG_CONFIG_HOME:home,LANG:'C.UTF-8'}
  for(const key of ['SystemRoot','WINDIR','TZ','TEMP','TMP','TMPDIR']){
    if(process.env[key])env[key]=process.env[key]
  }
  return env
}

export class CoreError extends Error {
  constructor(code){super('Moyuan '+code);this.code=code}
}

// One bounded invocation, no shell. Only fixed flags and generated file
// locations go into argv. Input, including search terms, goes over stdin.
// Do not bubble stderr, paths, user text or non-JSON output up to the browser.
export async function executeCore(bin,home,args,{input='',signal,timeout=8000,maxBytes=4*1024*1024}={}){
  if(!isAbsolute(bin)||!isAbsolute(home))throw new CoreError('path')
  if(signal?.aborted)throw new CoreError('cancelled')
  return new Promise((resolve,reject)=>{
    const env=coreEnv(home)
    const proc=spawn(bin,args,{cwd:home,env,shell:false,windowsHide:true,stdio:['pipe','pipe','ignore']})
    const chunks=[]
    let size=0,failed
    const fail=reason=>{
      if(failed)return
      failed=new CoreError(reason)
      proc.kill()
    }
    const abort=()=>fail('cancelled')
    const timer=setTimeout(()=>fail('timeout'),timeout)
    signal?.addEventListener('abort',abort,{once:true})
    proc.stdout.on('data',buf=>{
      if(failed)return
      size+=buf.length
      if(size>maxBytes)fail('overflow')
      else chunks.push(buf)
    })
    proc.stdin.on('error',()=>{})
    proc.once('error',e=>{failed??=new CoreError(e.code==='ENOENT'?'missing':'start')})
    proc.once('close',code=>{
      clearTimeout(timer)
      signal?.removeEventListener('abort',abort)
      if(failed)return reject(failed)
      if(code!==0)return reject(new CoreError('failed'))
      resolve(Buffer.concat(chunks).toString('utf8').trim())
    })
    proc.stdin.end(input)
  })
}
