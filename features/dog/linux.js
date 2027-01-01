import {spawn} from 'node:child_process'
import {sshArgs,targetConfig} from './deploy.js'
import {check,DogError} from './common.js'

// Only the desktop can choose the endpoint. Never interpolate user input in
// the SSH command line, use the operator's existing known_hosts and identity.
export function machine(input){
  if(!input?.server&&!input?.user)return null
  const {server,user,sshPort}=targetConfig({server:input.server,user:input.user,sshPort:input.sshPort})
  return {server,user,sshPort}
}

export const health='set -e\nuname -srmo\nuptime\ndf -h /\nfree -h\n'
export function linuxRun(target,script,signal,launch=spawn){
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const proc=launch('ssh',[...sshArgs(target),'test "$(uname -s)" = Linux && exec sh -s'],{
      signal,windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']})
    let size=0,cut=false
    const output=[]
    for(const stream of [proc.stdout,proc.stderr])stream.on('data',buf=>{
      const remaining=16384-size
      if(remaining>0)output.push(buf.subarray(0,remaining))
      size+=buf.length
      if(size>16384)cut=true
    })
    proc.stdin.on('error',()=>{})
    proc.on('error',()=>reject(new DogError('SSH 不可用、已停止或超时。请核实远程状态。')))
    proc.on('close',code=>{
      if(code===255||code===null||signal.aborted)return reject(new DogError('SSH 连接结束，请核对主机指纹、密钥和执行状态。'))
      resolve({code,output:Buffer.concat(output).toString('utf8'),truncated:cut})
    })
    proc.stdin.end(script+'\n')
  })
}
