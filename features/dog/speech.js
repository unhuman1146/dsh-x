import {spawn} from 'node:child_process'
import path from 'node:path'
import {bytes,check,DogError,json,readJson,requestSignal} from './common.js'

// Windows' built-in offline speech engines are available even on installations
// without DSH's optional speech bundle. Only fixed scripts are executed. Text
// and audio travel on stdin/stdout and never become command-line arguments.
const prelude="$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Speech;"
const scripts={
  probe:prelude+
    '$r=[System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers();'+
    '$s=New-Object System.Speech.Synthesis.SpeechSynthesizer;'+
    'try{[Console]::Write((@{recognize=($r.Count -gt 0);speak=($s.GetInstalledVoices().Count -gt 0)} | ConvertTo-Json -Compress))}finally{$s.Dispose()}',
  recognize:prelude+
    '$voice=[System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() | Sort-Object { $_.Culture.Name -ne "zh-CN" } | Select-Object -First 1;'+
    '$r=New-Object System.Speech.Recognition.SpeechRecognitionEngine($voice);'+
    '$audio=[IO.MemoryStream]::new([Convert]::FromBase64String([Console]::In.ReadToEnd()));'+
    'try{$r.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar));'+
    '$r.SetInputToWaveStream($audio);$t=$r.Recognize([TimeSpan]::FromSeconds(4));'+
    'if($t){[Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($t.Text)))}}finally{$r.Dispose();$audio.Dispose()}',
  speak:prelude+
    '$t=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd()));'+
    '$s=New-Object System.Speech.Synthesis.SpeechSynthesizer;$m=[IO.MemoryStream]::new();'+
    'try{$s.SetOutputToWaveStream($m);$s.Speak($t);$s.SetOutputToNull();[Console]::Write([Convert]::ToBase64String($m.ToArray()))}finally{$s.Dispose();$m.Dispose()}',
}
export async function windowsSpeech(action,input,signal){
  check(process.platform==='win32'&&Object.hasOwn(scripts,action),'此设备没有可用的 Windows 语音。',503)
  const timeout=AbortSignal.any([signal,AbortSignal.timeout(25000)])
  const bin=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
  return new Promise((resolve,reject)=>{
    const child=spawn(bin,['-NoProfile','-NonInteractive','-Command',scripts[action]],
      {windowsHide:true,signal:timeout,stdio:['pipe','pipe','ignore']})
    let out=''
    const fail=()=>reject(new DogError('系统语音暂不可用，请检查已安装的语言包。',503))
    child.on('error',fail)
    child.stdin.on('error',fail)
    child.stdout.setEncoding('ascii').on('data',s=>{
      out+=s
      if(out.length>8*1024*1024){child.kill();fail()}
    })
    child.on('close',code=>{
      if(code!==0||timeout.aborted)return fail()
      resolve(action==='probe'?out:Buffer.from(out,'base64'))
    })
    child.stdin.end(Buffer.from(input).toString('base64'))
  })
}

export function validateAudio(wav){
  check(wav.length>=46&&wav.length<=32000*30+44&&wav.length%2===0&&wav.toString('ascii',0,4)==='RIFF'&&
    wav.toString('ascii',8,16)==='WAVEfmt '&&wav.readUInt32LE(4)===wav.length-8&&wav.readUInt32LE(16)===16&&
    wav.readUInt16LE(20)===1&&wav.readUInt16LE(22)===1&&wav.readUInt32LE(24)===16000&&
    wav.readUInt32LE(28)===32000&&wav.readUInt16LE(32)===2&&wav.readUInt16LE(34)===16&&
    wav.toString('ascii',36,40)==='data'&&wav.readUInt32LE(40)===wav.length-44,'录音须为 16 kHz 单声道 PCM16 WAV，最长 30 秒。')
  return wav
}
function recognizer(host){
  const speech=host.get('speechToText')
  const catalog=speech?.snapshot?.()
  const provider=catalog?.providers?.find(p=>p.id===catalog.selection?.providerId)
  return provider&&['ready','standby'].includes(provider.preparation?.phase)?speech:null
}

export class SpeechService {
  constructor(host){
    this.host=host
    this.active=new Set()
    this.lifetime=new AbortController()
  }
  close(){this.lifetime.abort()}
  async handle(route,req,res){
    const signal=AbortSignal.any([requestSignal(res),this.lifetime.signal,AbortSignal.timeout(30000)])
    check(!this.active.has(route),'语音在处理中，请稍后再试。',429)
    this.active.add(route)
    try{
      if(route==='/info'){
        let windows={}
        if(process.platform==='win32'){
          try{windows=JSON.parse(await windowsSpeech('probe','',signal))}catch{}
        }
        return json(res,200,{recognition:recognizer(this.host)?'dsh':windows.recognize?'windows':null,tts:!!windows.speak})
      }
      if(route==='/transcribe'){
        const wav=validateAudio(await bytes(req,32000*30+44))
        const engine=req.headers['x-dog-recognizer']
        let text
        if(engine==='dsh'){
          const speech=recognizer(this.host)
          check(speech,'请在 DSH 设置中准备好语音识别组件。',503)
          const result=await speech.transcribe(speech.resolve({audio:wav}),signal)
          text=result?.text
        }else{
          check(engine==='windows','没有选择转写服务。')
          text=(await windowsSpeech('recognize',wav,signal)).toString()
        }
        return json(res,200,{text:typeof text==='string'?text.trim().slice(0,12000):''})
      }
      if(route==='/speak'){
        const {text}=await readJson(req,4096)
        check(typeof text==='string'&&text.trim()&&text.length<=240,'朗读文本过长。')
        const audio=await windowsSpeech('speak',text,signal)
        res.writeHead(200,{'content-type':'audio/wav','cache-control':'no-store'})
        return res.end(audio)
      }
      throw new DogError('无法识别的语音请求。',404)
    }finally{this.active.delete(route)}
  }
}
