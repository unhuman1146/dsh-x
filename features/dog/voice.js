// Self-contained browser factory. The mono energy detector keeps pre-roll,
// segments speech on silence and can interrupt playback before ASR completes.
export function createDogVoice({request,onChange,onText,onInterrupt,onError,onLevel},env=globalThis){
  let life,stream,ctx,source,processor,sink,options,playing,utterance,playback
  let status='off',muted=false,recording=false,ignore=false,speaking=false,thinking=false
  let noise=.005,rise=0,quiet=0,length=0,transcribing=0,frames=[],pre=[],preSize=0,words='',queue=[],generation=0
  const active=()=>life&&!life.signal.aborted
  const report=()=>{
    if(status!=='off'&&status!=='starting')status=recording?'listening':transcribing?'recognizing':speaking?'speaking':thinking?'thinking':muted?'muted':'ready'
    onChange({status,muted,engine:options?.recognition})
  }
  function reset(){
    recording=false;rise=quiet=length=preSize=0
    frames=[];pre=[]
  }
  function hush(){
    generation++
    queue=[];words=''
    playback?.abort()
    playback=null
    if(utterance)env.speechSynthesis?.cancel()
    utterance=null
    try{playing?.stop()}catch{}
    playing=null
    speaking=false
  }
  function stop(){
    life?.abort()
    life=null
    hush()
    if(processor){processor.onaudioprocess=null;if(processor.port)processor.port.onmessage=null}
    for(const node of [source,processor,sink])try{node?.disconnect()}catch{}
    for(const track of stream?.getTracks()||[])track.stop()
    if(ctx)void ctx.close().catch(()=>{})
    stream=ctx=processor=source=sink=undefined
    reset()
    muted=ignore=thinking=false
    transcribing=0;status='off';noise=.005
    onLevel?.(0)
    report()
  }
  function fail(text){stop();onError(text)}
  function wave(chunks,rate){
    const total=chunks.reduce((n,c)=>n+c.length,0)
    const samples=new Float32Array(total)
    let offset=0
    for(const frame of chunks){samples.set(frame,offset);offset+=frame.length}
    const count=Math.floor(total*16000/rate),data=new ArrayBuffer(44+count*2),view=new DataView(data)
    const write=(idx,s)=>{for(let i=0;i<s.length;i++)view.setUint8(idx+i,s.charCodeAt(i))}
    write(0,'RIFF');view.setUint32(4,data.byteLength-8,true);write(8,'WAVEfmt ')
    view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true)
    view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true)
    write(36,'data');view.setUint32(40,count*2,true)
    for(let i=0;i<count;i++){
      const a=Math.floor(i*rate/16000),b=Math.max(a+1,Math.floor((i+1)*rate/16000))
      let value=0
      for(let j=a;j<b;j++)value+=samples[j]
      view.setInt16(44+i*2,Math.round(Math.min(1,Math.max(-1,value/(b-a)))*32767),true)
    }
    return data
  }
  let pending=Promise.resolve()
  function transcribe(audio){
    const session=life
    transcribing++
    report()
    pending=pending.then(async()=>{
      if(!active()||session!==life)return
      const result=await request('voice/transcribe',audio,session.signal,options.recognition)
      if(!active()||session!==life)return
      if(result.text){
        thinking=true
        await onText(result.text)
      }else onError('没听清，请再说一次。')
    }).catch(e=>{
      if(active()&&session===life){thinking=false;onError(e.message||'语音识别失败，请重试。')}
    }).finally(()=>{
      if(active()&&session===life){transcribing--;report()}
    })
  }
  function interrupt(){
    if(!active())return
    hush()
    ignore=true
    thinking=false
    onInterrupt()
    report()
  }
  function sample(frame){
    if(!active()||muted||!ctx)return
    const rate=ctx.sampleRate
    let energy=0
    for(const v of frame)energy+=v*v
    const rms=Math.sqrt(energy/frame.length)
    onLevel?.(Math.min(1,rms*9))
    const duration=frame.length/rate
    const loud=rms>Math.max(speaking ? .038 : .013,noise*(speaking?3.8:2.7))
    if(!recording){
      pre.push(frame);preSize+=frame.length
      while(pre.length>1&&preSize-pre[0].length>rate*.26)preSize-=pre.shift().length
      if(!loud)noise=.96*noise+.04*Math.min(.035,rms)
      rise=loud?rise+duration:0
      if(rise<.105)return
      recording=true
      frames=pre;length=preSize;pre=[];preSize=0
      if(speaking||thinking)interrupt()
      report()
      return
    }
    frames.push(frame)
    length+=frame.length
    quiet=loud?0:quiet+duration
    if(quiet<.62&&length<rate*26)return
    const data=wave(frames,rate)
    reset()
    transcribe(data)
  }
  async function capture(session){
    const audio=await env.navigator.mediaDevices.getUserMedia({video:false,audio:{
      echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1,
    }})
    if(life!==session){audio.getTracks().forEach(t=>t.stop());return}
    stream=audio
    stream.getAudioTracks()[0].onended=()=>{if(session===life)fail('麦克风连接已断开。')}
    source=ctx.createMediaStreamSource(stream)
    if(ctx.audioWorklet&&env.AudioWorkletNode){
      const code='class Detector extends AudioWorkletProcessor {constructor(){super();this.buf=new Float32Array(2048);this.n=0} process(inputs){const a=inputs[0]?.[0];if(a)for(const s of a){this.buf[this.n++]=s;if(this.n===2048){this.port.postMessage(this.buf);this.n=0}}return true}}registerProcessor("dog-input",Detector)'
      const url=env.URL.createObjectURL(new env.Blob([code],{type:'text/javascript'}))
      try{
        await ctx.audioWorklet.addModule(url)
        if(session!==life)return
        processor=new env.AudioWorkletNode(ctx,'dog-input')
        processor.port.onmessage=e=>sample(e.data)
      }catch{}finally{env.URL.revokeObjectURL(url)}
    }
    if(session!==life)return
    if(!processor){
      processor=ctx.createScriptProcessor(2048,1,1)
      processor.onaudioprocess=e=>sample(e.inputBuffer.getChannelData(0).slice())
    }
    sink=ctx.createGain()
    sink.gain.value=0
    source.connect(processor);processor.connect(sink);sink.connect(ctx.destination)
  }
  async function start(){
    if(active())return
    const session=life=new AbortController()
    status='starting';report()
    try{
      if(!env.navigator.mediaDevices?.getUserMedia||!env.AudioContext)return fail('请在支持麦克风的本机 DSH 页面使用通话。')
      ctx=new env.AudioContext()
      await ctx.resume()
      if(session!==life)return
      const info=await request('voice/info',{},session.signal)
      if(session!==life)return
      if(!info.recognition)return fail('请先在 DSH 语音设置中启用转写，或安装 Windows 中文语音识别。')
      const voices=env.speechSynthesis?.getVoices?.()||[]
      const local=voices.find(v=>v.localService&&/^zh/i.test(v.lang))
      if(!local&&!info.tts)return fail('未找到本机中文朗读声音，请安装中文语音包。')
      options={...info,local}
      await capture(session)
      if(session!==life)return
      status='ready';report()
    }catch(e){
      if(session===life)fail(e.name==='NotAllowedError'?'麦克风权限未开启，请在系统设置中允许 DSH 使用。':e.message||'无法启动通话，请检查麦克风。')
    }
  }
  async function play(){
    if(!active()||speaking||!queue.length)return
    const version=generation
    speaking=true;report()
    try{
      while(queue.length&&active()&&version===generation){
        const sentence=queue.shift()
        playback=new AbortController()
        const signal=playback.signal
        if(options.local){
          await new Promise((resolve,reject)=>{
            const u=utterance=new env.SpeechSynthesisUtterance(sentence)
            u.voice=options.local;u.lang=options.local.lang
            u.onend=resolve;u.onerror=reject
            signal.addEventListener('abort',resolve,{once:true})
            env.speechSynthesis.speak(u)
          })
          if(version===generation)utterance=null
        }else{
          const buf=await request('voice/speak',{text:sentence},signal)
          if(signal.aborted)return
          const audio=await ctx.decodeAudioData(buf)
          if(signal.aborted)return
          await new Promise(resolve=>{
            playing=ctx.createBufferSource();playing.buffer=audio
            playing.connect(ctx.destination);playing.onended=resolve
            signal.addEventListener('abort',resolve,{once:true})
            playing.start()
          })
        }
      }
    }catch{if(active()&&version===generation)onError('本机朗读暂时不可用，文字对话仍会继续。')}
    finally{
      if(version===generation){playing=playback=null;speaking=false;report()}
    }
  }
  function read(text,flush=false){
    words+=text
    while(words){
      const stop=words.search(/[。！？!?；\n]|[.](?:\s|$)/)
      if(!flush&&stop<0&&words.length<76)return
      const len=Math.min(stop<0?words.length:stop+1,100)
      const sentence=words.slice(0,len).replace(/https?:\/\/\S+|[#*_~>|]|\x60/g,'').trim()
      words=words.slice(len)
      if(sentence&&queue.length<80)queue.push(sentence)
    }
    void play()
  }
  let hadDelta=false
  function event(frame){
    if(!active()||status==='starting')return
    if(frame.kind==='start'){ignore=recording;thinking=true;hadDelta=false;report()}
    if(ignore)return
    if(frame.kind==='delta'){hadDelta=true;read(frame.text);if(queue.length)void play()}
    if(frame.kind==='message'&&frame.message.role==='assistant'){
      read(hadDelta?'':frame.message.text,true)
      hadDelta=false
    }
    if(frame.kind==='end'){
      thinking=false
      if(frame.reason!=='completed')hush()
      else read('',true)
      report()
    }
  }
  function toggle(){
    if(!stream)return
    muted=!muted
    for(const track of stream.getAudioTracks())track.enabled=!muted
    if(muted){reset();onLevel?.(0)}
    report()
  }
  return {start,stop,toggle,event,interrupt,wave}
}
