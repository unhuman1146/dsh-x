// Desktop-free client. Run with Node 22+ and OpenSSH on the operator's PC.
// All management traffic and the initial pairing use the pinned SSH identity.
import {createServer} from 'node:http'
import {execFile,spawn} from 'node:child_process'
import {promisify} from 'node:util'
import {readFile} from 'node:fs/promises'
import {realpathSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {Deployment,sshArgs} from './deploy.js'
import {accepts,check,DogError,failure,json,readJson,secret} from './common.js'

const prefix='/plugins/dsh-x/companion/'
const page=`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Dog · 独立连接</title>
<style>:root{color-scheme:light dark}body{margin:0;font-family:system-ui,"Microsoft YaHei",sans-serif}#root{height:100dvh}button,input,textarea{font:inherit}</style>
<div id="root">正在连接云端 Dog…</div>
<script src="/react.js"></script><script type="module" src="/start.js"></script></html>`
const start=`import {createDog} from '/client.js'
import {createDogArt} from '/art.js'
import {createDogPanels} from '/panels.js'
import {createDogVoice} from '/voice.js'
import {dogCSS} from '/style.js'
const grant=location.hash.slice(1)||sessionStorage.getItem('dog')
history.replaceState(null,'','/')
if(!grant)document.querySelector('#root').textContent='请从独立连接启动器打开 Dog。'
else{
  sessionStorage.setItem('dog',grant)
  const Page=createDog(()=>React,createDogVoice,createDogArt,createDogPanels,dogCSS,grant)
  ReactDOM.createRoot(document.querySelector('#root')).render(React.createElement(Page,{}))
}`

async function assets(target){
  const map=new Map([['/',page],['/start.js',start]])
  for(const file of ['art','panels','client','voice','style']){
    map.set('/'+file+'.js',await readFile(new URL('./'+file+'.js',import.meta.url)))
  }
  // Fetch the pinned browser dependencies from the installed image. No CDN.
  const command='docker exec dsh-x-dog-'+target.id+' cat /app/node_modules/react/umd/react.production.min.js /app/node_modules/react-dom/umd/react-dom.production.min.js'
  const {stdout}=await promisify(execFile)('ssh',['-C',...sshArgs(target),command],{timeout:90000,windowsHide:true})
  check(stdout.includes('react.production.min.js')&&stdout.includes('react-dom.production.min.js'),'云端镜像缺少独立页面组件。')
  map.set('/react.js',stdout)
  return map
}

export async function serve(deploy,map){
  const grant=secret()
  const server=createServer(async(req,res)=>{
    try{
      const host='127.0.0.1:'+server.address().port
      check(req.headers.host===host,'请求地址不匹配。',403)
      res.setHeader('cache-control','no-store')
      res.setHeader('referrer-policy','no-referrer')
      res.setHeader('x-content-type-options','nosniff')
      res.setHeader('content-security-policy',"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
      if(req.method==='GET'&&map.has(req.url)){
        res.setHeader('content-type',req.url==='/'?'text/html; charset=utf-8':'text/javascript; charset=utf-8')
        return res.end(map.get(req.url))
      }
      check(req.method==='POST'&&req.headers.origin==='http://'+host&&req.headers['x-dsh-x-companion']==='1'&&
        accepts(req.headers.authorization,grant),'请从独立连接启动器打开 Dog。',403)
      check(req.url.startsWith(prefix),'未知路径。',404)
      const route=req.url.slice(prefix.length)
      const body=await readJson(req)
      if(['deploy/status','deploy/check','deploy/configure'].includes(route)){
        const result=await deploy.action(route.slice(6),body)
        return json(res,200,result)
      }
      check(route.startsWith('cloud/'),'仅支持当前云端实例。',403)
      await deploy.proxy(route.slice(5),body,res)
    }catch(error){failure(res,error)}
  })
  await new Promise((resolve,reject)=>{
    server.once('error',reject)
    server.listen(0,'127.0.0.1',resolve)
  })
  return {url:'http://127.0.0.1:'+server.address().port+'/#'+grant,close(){
    deploy.close()
    server.close()
    server.closeAllConnections()
  }}
}
export async function connect(target){
  const deploy=new Deployment({value:{},async change(fn){fn(this.value)}})
  try{
    await deploy.action('/attach',target)
    return await serve(deploy,await assets(target))
  }catch(error){deploy.close();throw error}
}

if(process.argv[1]&&process.argv[1]!=='-'&&import.meta.url===pathToFileURL(realpathSync(process.argv[1])).href){
  const [address,sshPort,id,port='18788']=process.argv.slice(2)
  const [user,server]=String(address).split('@')
  try{
    const {url,close}=await connect({server,user,sshPort,id,port})
    console.log('Dog 已连接。关闭此窗口只会断开本地页面，服务器继续运行。')
    process.once('SIGINT',close)
    process.once('SIGTERM',close)
    const command=process.platform==='win32'?'rundll32.exe':process.platform==='darwin'?'open':'xdg-open'
    const browser=spawn(command,process.platform==='win32'?['url.dll,FileProtocolHandler',url]:[url],{windowsHide:true,stdio:'ignore'})
    browser.on('error',()=>{console.error('无法启动默认浏览器。');close()})
  }catch(error){
    console.error(error instanceof DogError?error.message:'无法打开独立连接，请检查 SSH 登录和云端镜像。')
    process.exitCode=1
  }
}
