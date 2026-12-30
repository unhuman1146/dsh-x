import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'

const folder=fileURLToPath(new URL('./',import.meta.url))
const messages={
  locked:'电脑已锁定或正在显示系统安全桌面。',
  window:'窗口已关闭或身份已变化。请重新查看窗口列表。',
  protected:'这个窗口或控件由系统、凭据或审批界面保护。',
  stale:'控件或像素位置已经变化。请重新查看窗口。',
  foreground:'请先切换到目标窗口，并保持它在前台且未被遮挡。',
  unsupported:'此控件未提供所选的操作。',
  unavailable:'这台电脑未安装所选应用，或 Windows 未能打开它。',
  capture:'这个窗口未能提供可用画面。可用 inspect 读取文字控件。',
  failed:'Windows 未完成操作。请重新查看窗口后再试。',
}

function launch(script,args=[]) {
  const executable=path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
  return spawn(executable,['-NoLogo','-NoProfile','-NonInteractive','-STA','-File',path.join(folder,script),...args],{
    windowsHide:true,shell:false,cwd:folder,stdio:['pipe','pipe','ignore'],
  })
}

export class WindowsDesktop {
  get available() { return process.platform==='win32' }

  panel({allow,close}) {
    const child=launch('panel.ps1',[String(process.pid)])
    child.stdin.end()
    const lines=createInterface({input:child.stdout})
    let allowed=false,ended=false
    const end=failed=>{
      if(ended) return
      ended=true;clearTimeout(timer);lines.close()
      if(child.exitCode===null && !child.killed) child.kill()
      close(failed)
    }
    const timer=setTimeout(()=>end(false),3*60000)
    timer.unref?.()
    lines.on('line',line=>{
      if(line==='granted' && !allowed && !ended) {allowed=true;clearTimeout(timer);allow()}
      else if(line==='closed') end(false)
    })
    child.on('error',()=>end(true))
    child.on('exit',code=>end(code!==0))
    return {close:()=>end(false)}
  }

  run(request,signal) {
    signal?.throwIfAborted()
    return new Promise((resolve,reject)=>{
      const child=launch('desktop.ps1')
      const chunks=[]
      let bytes=0,settled=false
      const finish=(error,result)=>{
        if(settled) return
        settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort)
        if(child.exitCode===null && !child.killed) child.kill()
        if(error) reject(error);else resolve(result)
      }
      const abort=()=>finish(new Error('电脑操作已取消。'))
      const timer=setTimeout(()=>finish(new Error('Windows 窗口未及时响应。')),20000)
      timer.unref?.()
      signal?.addEventListener('abort',abort,{once:true})
      if(signal?.aborted) return abort()
      child.stdout.on('data',data=>{
        bytes+=data.length
        if(bytes>2*1024*1024) return finish(new Error('窗口返回的数据过大。'))
        chunks.push(data)
      })
      const failed=()=>finish(new Error(messages.failed))
      child.on('error',failed);child.stdin.on('error',failed)
      child.on('close',code=>{
        if(settled) return
        try {
          const data=JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/,'').trim())
          if(code!==0 || !data.ok) return finish(new Error(messages[data.error] ?? messages.failed))
          finish(null,data.result)
        } catch {failed()}
      })
      child.stdin.end(JSON.stringify(request),'utf8')
    })
  }
}
