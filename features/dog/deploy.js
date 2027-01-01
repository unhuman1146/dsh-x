import {createHash,randomBytes} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {request} from 'node:http'
import {Duplex} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {check,DogError,json,portNumber,requestSignal,secret} from './common.js'
import {modelConfig} from './cloud-runtime.js'
import {corePackages} from './core-release.js'
import {linuxCore} from './cloud-core.js'

// The only files transferred. No checkout, .env, home directory, transcript,
// SSH private key or local DSH credential is ever used as a Docker context.
export const files=[
  'dog/memory','dog/memory-turns','dog/memory-input','dog/moyuan-process','dog/moyuan-core','dog/core-release',
  'dog/cloud-entry','dog/cloud-runtime','dog/cloud-reminders','dog/common','dog/service','dog/conversation','dog/gateway','dog/qq',
  'draft/transcript','work/progress','companion/bridge','companion/ilink','companion/session',
  'companion/store','companion/schedule','companion/questions',
]
const dockerfile=[
  'ARG DOG_NODE=node:24-alpine',
  'FROM ${DOG_NODE}',
  'WORKDIR /app',
  'RUN mkdir -p /data && chown node:node /data',
  'COPY --chmod=0444 package.json ./',
  'RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force',
  'COPY --chown=node:node features ./features',
  'USER node',
  'CMD ["node","features/dog/cloud-entry.js"]',
].join('\n')+'\n'

export function targetConfig(input){
  const server=typeof input.server==='string'?input.server.trim():''
  const user=typeof input.user==='string'?input.user.trim():''
  check(/^[a-zA-Z0-9][a-zA-Z0-9.-]{0,251}$/.test(server)&&!server.includes('..'),'请填写 SSH 主机名或 IPv4 地址，不带端口和协议。')
  check(/^[a-zA-Z_][a-zA-Z0-9_-]{0,31}$/.test(user),'请填写 SSH 用户名。')
  const target={server,user,sshPort:portNumber(input.sshPort??22),port:portNumber(input.port??18788)}
  check(target.port>=1024,'请使用 1024 或更大的云端管理端口。')
  return target
}

export function sshArgs(target,forward=false){
  const {server,user,sshPort,port}=targetConfig(target)
  return ['-T','-p',String(sshPort),'-o','BatchMode=yes','-o','StrictHostKeyChecking=yes',
    '-o','ConnectTimeout=35','-o','ServerAliveInterval=15','-o','ServerAliveCountMax=6',
    '-o','ForwardAgent=no','-o','ForwardX11=no','-o','ClearAllForwardings=yes',
    ...(forward?['-W','127.0.0.1:'+port]:[]),user+'@'+server]
}

const probe=[
  'set -eu',
  'test "$(uname -s)" = Linux || exit 61',
  'command -v docker >/dev/null && docker info >/dev/null 2>&1 || exit 62',
  'command -v base64 >/dev/null || exit 63',
  'case "$(uname -m)" in x86_64) echo DOG_ARCH_x64;; aarch64|arm64) echo DOG_ARCH_arm64;; esac',
  ...corePackages.filter(p=>p.platform.startsWith('linux-')).map(({binaryHash:h})=>
    'if test -f "$HOME/.cache/dsh-x-dog/'+h+'" && (cd "$HOME/.cache/dsh-x-dog" && echo "'+h+'  '+h+'" | sha256sum -c - >/dev/null); then echo DOG_CORE_'+h+'; fi'),
  'if test -c /dev/kvm && test -w /dev/kvm && test -r /dev/kvm; then echo DOG_KVM_ACCESS; else echo DOG_NO_KVM; fi',
].join('\n')

const failures={
  61:'云主机需要 Linux。',62:'无法运行 Docker，请检查安装和当前账号权限。',
  63:'云主机缺少 base64 工具。',64:'构建镜像失败，请检查云主机的磁盘和容器网络。',
  65:'无法写入独立数据卷，已有数据不会被覆盖。',66:'容器未能启动，请检查 Docker 状态。',
  67:'云端正在使用该端口，请改用其他端口。',
  68:'墨渊传输校验失败，未启动新容器。',
  255:'SSH 连接失败，请先在本机确认服务器指纹、端口及密钥登录。',
}

function shell(script){
  return "sh -c '"+script.replaceAll("'","'\\''")+"'"
}
function instance(profile){
  check(/^[0-9a-f]{16}$/.test(profile.id),'云端实例编号无效。')
  return 'dsh-x-dog-'+profile.id
}
export async function deployment(profile,model,core,cached=[]){
  const name=instance(profile)
  const {port}=targetConfig(profile)
  const context={'Dockerfile':dockerfile,'package.json':JSON.stringify({
    type:'module',private:true,dependencies:{qrcode:'1.5.4',ws:'8.23.4',react:'18.3.1','react-dom':'18.3.1'},
  })}
  for(const file of files)context['features/'+file+'.js']=await readFile(new URL('../'+file+'.js',import.meta.url))
  if(core){
    context['MOYUAN-THIRD-PARTY.md']=core.thirdParty
    context['MOYUAN-LICENSE']=core.license
    context['MOYUAN-NOTICE']=core.notice
    context.Dockerfile=dockerfile.replace('USER node',[
      'COPY MOYUAN-LICENSE MOYUAN-NOTICE MOYUAN-THIRD-PARTY.md /app/',
      'COPY --chmod=0555 moyuan-core /app/moyuan-core',
      'USER node',
      'RUN /app/moyuan-core --version | grep -Eq "^moyuan 0[.]1[.][0-9]+[+]core$" && /app/moyuan-core say --help > /tmp/core-check && grep -q -- --stdin /tmp/core-check && ! grep -q -- --image /tmp/core-check',
    ].join('\n'))
  }
  const data=Object.values(context).map(content=>Buffer.from(content).toString('base64'))
  const transfer=[]
  if(core){
    const hash=createHash('sha256').update(core.bytes).digest('hex')
    if(cached.includes(hash)){
      transfer.push('cp "$HOME/.cache/dsh-x-dog/'+hash+'" moyuan-core || exit 68')
    }else{
      const encoded=core.bytes.toString('base64')
      data.push(encoded)
      // Don't put the entire program in a shell variable or an argument.
      transfer.push('head -c '+encoded.length+' | base64 -d > moyuan-core || exit 68',
        'IFS= read -r tail; test -z "$tail" || exit 68')
    }
    transfer.push('echo "'+hash+'  moyuan-core" | sha256sum -c - >/dev/null || exit 68')
  }
  // Keep config in stdin only. It is sent to the restricted data volume
  // *after* the image build, so no layer, build log or process argument has it.
  const timeZone=Intl.DateTimeFormat().resolvedOptions().timeZone
  data.push(Buffer.from(JSON.stringify({admin:profile.admin,model,port,timeZone})).toString('base64'))
  const command=[
    probe,
    'umask 077',
    'name='+name,
    'mkdir -p "$HOME/.cache/dsh-x-dog"',
    'if command -v flock >/dev/null; then exec 9>"$HOME/.cache/dsh-x-dog/$name.lock" && flock -w 150 9 || exit 66; fi',
    'if docker container inspect "$name" >/dev/null 2>&1; then docker start "$name" >/dev/null; exit 0; fi',
    'if command -v ss >/dev/null && ss -H -ltn "sport = :'+port+'" | grep -q .; then exit 67; fi',
    'work=$(mktemp -d)',
    'trap \'rm -rf -- "$work"\' EXIT',
    'cd "$work"',
    'mkdir -p features/dog features/draft features/work features/companion',
    ...Object.keys(context).map(file=>'IFS= read -r data; printf %s "$data" | base64 -d > '+file),
    ...transfer,
    'IFS= read -r settings',
    'base=node:24-alpine',
    'if ! docker image inspect "$base" >/dev/null 2>&1 && ! docker pull "$base" </dev/null >/dev/null 2>&1; then',
    '  base=public.ecr.aws/docker/library/node@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f',
    '  docker pull "$base" </dev/null >/dev/null || exit 64',
    'fi',
    'docker build --quiet --build-arg "DOG_NODE=$base" --tag "$name" . </dev/null >/dev/null || exit 64',
    'if ! docker volume inspect "$name-data" >/dev/null 2>&1; then',
    '  printf %s "$settings" | base64 -d | docker run --rm -i --network=none --read-only --cap-drop ALL -v "$name-data:/data" "$name" node features/dog/cloud-entry.js init || exit 65',
    'fi',
    'unset settings',
    'docker run --detach --name "$name" --restart unless-stopped --network host --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 100 --memory 384m --tmpfs /tmp:size=16m -v "$name-data:/data" "$name" </dev/null >/dev/null || exit 66',
  ].join('\n')
  return {command:shell(command),data:data.join('\n')+'\n'}
}

function run(target,command,data,signal){
  return new Promise((resolve,reject)=>{
    const proc=spawn('ssh',[...(data?['-C']:[]),...sshArgs(target),command],{windowsHide:true,shell:false,signal,stdio:['pipe','pipe','ignore']})
    let out=''
    proc.stdout.on('data',buf=>{if(out.length<4096)out+=buf.toString()})
    proc.stdin.on('error',()=>{})
    proc.once('error',e=>reject(new DogError(e.code==='ENOENT'?'本机缺少 OpenSSH 客户端。':'SSH 操作已取消或超时，请检查实例状态。',503)))
    proc.once('close',code=>{
      if(code===0)return resolve(out)
      const error=new DogError(failures[code]||'云主机未能完成操作，请检查 SSH 和 Docker。',502)
      error.sshExit=code
      reject(error)
    })
    proc.stdin.end(data)
  })
}

// One encrypted stdio tunnel per request. No persistent local TCP forwarding
// port, public management listener or browser-visible admin token.
export function sshStream(target,signal){
  const proc=spawn('ssh',sshArgs(target,true),{windowsHide:true,shell:false,signal,stdio:['pipe','pipe','ignore']})
  const socket=Duplex.from({readable:proc.stdout,writable:proc.stdin})
  socket.once('close',()=>{if(proc.exitCode==null)proc.kill()})
  proc.on('error',error=>socket.destroy(error))
  proc.on('close',code=>{if(code&&!socket.destroyed)socket.destroy(new Error('ssh'))})
  return socket
}
export async function forward(profile,route,body,signal,connect=sshStream){
  check(/^\/[a-z]+(?:\/[a-z]+)?$/.test(route),'云端请求路径无效。')
  const value=JSON.stringify(body)
  try{
    return await new Promise((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port:profile.port,method:'POST',path:route,
        createConnection:()=>connect(profile,signal),signal,headers:{
          authorization:'Bearer '+profile.admin,'content-type':'application/json','content-length':Buffer.byteLength(value),connection:'close',
        }},resolve)
      req.once('error',reject)
      req.end(value)
    })
  }catch{throw new DogError('无法通过 SSH 连接 Dog，请确认实例已运行且支持 TCP 转发。',503)}
}

export class Deployment {
  constructor(store,execute=run,transport=forward){
    this.store=store
    this.execute=execute
    this.transport=transport
    this.life=new AbortController()
  }
  close(){this.life.abort()}
  status(){
    const cfg=this.store.value.cloudDog
    if(!cfg)return {phase:this.phase||'off'}
    const {server,user,sshPort,port,id,model,phase}=cfg
    return {server,user,sshPort,port,id,model,phase:this.phase||phase}
  }
  async test(input){
    const target=targetConfig(input)
    const out=await this.execute(target,shell(probe),'',AbortSignal.any([this.life.signal,AbortSignal.timeout(55000)]))
    check(/DOG_(NO_KVM|KVM_ACCESS)/.test(out),'未收到云端环境检查结果。',502)
    const arch=/^DOG_ARCH_(x64|arm64)\r?$/m.exec(out)?.[1]
    const cached=Array.from(out.matchAll(/^DOG_CORE_([a-f0-9]{64})\r?$/gm),m=>m[1])
    return {kvm:out.includes('DOG_KVM_ACCESS'),...(arch?{arch}:{}),...(cached.length?{cached}:{})}
  }
  async action(route,body){
    if(route==='/status')return this.status()
    if(route==='/test'){
      const info=await this.test(body)
      return {...info,memoryReady:!!await linuxCore(info.arch)}
    }
    check(!this.phase,'上一项部署操作仍在进行。',409)
    let profile=this.store.value.cloudDog
    let signal=AbortSignal.any([this.life.signal,AbortSignal.timeout(300000)])
    this.phase='working'
    try{
      if(route==='/attach'){
        check(!profile,'请先解除当前实例的管理。',409)
        const target=targetConfig(body)
        const id=body.id
        check(typeof id==='string'&&/^[a-f0-9]{16}$/.test(id),'请填写 16 位云端实例编号。')
        // Return only the management grant over the authenticated SSH channel.
        // Never extract the model key or print the response in the UI.
        const script="const {admin,port,model}=require('/data/config.json');console.log(JSON.stringify({admin,port,model:model.model}))"
        const out=await this.execute(target,shell('docker exec '+instance({id})+' node -e "'+script+'"'),'',signal)
        let row
        try{row=JSON.parse(out)}catch{}
        check(typeof row?.admin==='string'&&/^[A-Za-z0-9_-]{43}$/.test(row.admin)&&row.port===target.port&&typeof row.model==='string','请检查实例编号和管理端口。')
        profile={...target,id,admin:row.admin,model:row.model,phase:'ready'}
        await this.verify(profile,signal)
        await this.store.change(s=>{check(!s.cloudDog,'已有实例。',409);s.cloudDog=profile})
        return {...this.status(),phase:'ready'}
      }
      if(route==='/install'){
        const target=targetConfig(body)
        const model=body.deferModel===true?{pending:true,model:'待配置'}:modelConfig(body)
        check(!profile||profile.phase==='unverified'&&Object.entries(target).every(([key,v])=>profile[key]===v),'已配置其他实例，请先解除管理。',409)
        profile=profile||{...target,id:randomBytes(8).toString('hex'),admin:secret(),model:model.model,phase:'unverified'}
        this.phase='checking'
        const {arch,cached}=await this.test(target)
        const core=await linuxCore(arch)
        const {command,data}=await deployment(profile,model,core,cached)
        await this.store.change(s=>{s.cloudDog=profile})
        this.phase='building'
        // Allow for the verified static program on a slow uplink. Keep
        // control requests and deployments without a binary on their old limit.
        if(core)signal=AbortSignal.any([this.life.signal,AbortSignal.timeout(900000)])
        try{await this.execute(profile,command,data,signal)}
        catch(error){
          if(error.sshExit!==255||signal.aborted)throw error
          // Reuse the original identity and volume after a broken NAT connection.
          await this.execute(profile,command,data,signal)
        }
      }else{
        check(profile&&profile.id===body.id,'请先选择云实例。',409)
        if(route==='/detach'){
          check(body.confirm===profile.server,'请填写主机名，确认解除管理。')
          await this.store.change(s=>{delete s.cloudDog})
          return {phase:'off'}
        }
        if(route==='/configure'){
          check(profile.phase==='ready','请先启动云端 Dog。',409)
          const model=modelConfig(body)
          const response=await this.transport(profile,route,{baseUrl:body.baseUrl,model:model.model,key:model.key},AbortSignal.any([signal,AbortSignal.timeout(48000)]))
          let result=''
          for await(const part of response)result+=part
          check(response.statusCode===200&&JSON.parse(result).ok,'无法修改模型，请检查云端状态并等当前对话结束。',409)
          await this.store.change(s=>{s.cloudDog.model=model.model})
          return {model:model.model}
        }
        check(['/stop','/start','/check'].includes(route),'找不到此部署操作。',404)
        if(route!=='/check'){
          const verb=route==='/stop'?'stop':'start'
          await this.execute(profile,shell('docker '+verb+' '+instance(profile)+' >/dev/null'),'',signal)
        }
      }
      const stopped=route==='/stop'
      if(!stopped){
        this.phase='checking'
        await this.verify(profile,signal)
      }
      await this.store.change(s=>{s.cloudDog.phase=stopped?'stopped':'ready'})
    }finally{this.phase=null}
    return this.status()
  }
  async verify(profile,signal){
    for(let i=0;i<3;i++){
      try{
        const response=await this.transport(profile,'/status',{},AbortSignal.any([signal,AbortSignal.timeout(42000)]))
        let value=''
        for await(const part of response){
          if(value.length>128000)throw new Error()
          value+=part.toString()
        }
        if(response.statusCode===200&&JSON.parse(value).sessionId==='dog-cloud')return
      }catch{}
      if(i<2&&!signal.aborted)await new Promise(r=>setTimeout(r,800))
    }
    throw new DogError('尚未确认云端在线。请检查管理端口、容器状态与 SSH 转发，再点「检查连接」。',503)
  }
  async proxy(route,body,res){
    check(!route.startsWith('/admin'),'DSH 管理仅在本机提供。',403)
    check(route!=='/configure','请通过部署设置更换模型。',403)
    const profile=this.store.value.cloudDog
    check(profile&&profile.phase==='ready','请先部署或重新连接云端 Dog。',409)
    const lifetime=route==='/stream'?[]:[AbortSignal.timeout(48000)]
    const signal=AbortSignal.any([requestSignal(res),this.life.signal,...lifetime])
    const remote=await this.transport(profile,route,body,signal)
    res.writeHead(remote.statusCode,{'content-type':route==='/stream'&&remote.statusCode===200?'application/x-ndjson':'application/json; charset=utf-8',
      'cache-control':'no-store, no-transform','x-content-type-options':'nosniff'})
    await pipeline(remote,res,{signal})
  }
}
