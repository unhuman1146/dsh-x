import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as tick} from 'node:timers/promises'
import {SpeechService,validateAudio} from '../speech.js'
import {createDogVoice} from '../voice.js'
import {Readable} from 'node:stream'
import {EventEmitter} from 'node:events'

function fixture(changes={}){
  const states=[],spoken=[],asks=[],errors=[],recordings=[]
  let processor,interrupts=0,cancels=0,stopped=0
  const node=()=>({connect(){},disconnect(){}})
  const track={enabled:true,stop(){stopped++}}
  const stream={getAudioTracks:()=>[track],getTracks:()=>[track]}
  const env={
    AudioContext:class{
      sampleRate=48000
      async resume(){}
      async close(){}
      createGain(){return {...node(),gain:{}}}
      createScriptProcessor(){return processor=node()}
      createMediaStreamSource(){return node()}
    },
    SpeechSynthesisUtterance:class{constructor(text){this.text=text}},
    speechSynthesis:{getVoices:()=>[{lang:'zh-CN',localService:true}],speak:u=>spoken.push(u),cancel:()=>{cancels++}},
    navigator:{mediaDevices:{getUserMedia:async()=>stream}},
    ...changes.env,
  }
  const voice=createDogVoice({
    async request(route,data,signal,engine){
      if(route==='voice/info')return {recognition:'dsh'}
      assert.equal(route,'voice/transcribe')
      assert.equal(engine,'dsh')
      recordings.push(validateAudio(Buffer.from(data)))
      return {text:'新的问题'}
    },
    onChange:s=>states.push(s),onError:e=>errors.push(e),onInterrupt:()=>{interrupts++},onText:text=>asks.push(text),
    ...changes.handlers,
  },env)
  const audio=(amplitude,count)=>{for(let i=0;i<count;i++)processor.onaudioprocess({inputBuffer:{getChannelData:()=>new Float32Array(2048).fill(amplitude)}})}
  return {voice,track,audio,spoken,recordings,asks,states,errors,stream,get counters(){return {interrupts,cancels,stopped}}}
}

test('downmix captures mono PCM16 at exactly 16 kHz and rejects invalid WAV headers',()=>{
  const f=fixture()
  const wav=validateAudio(Buffer.from(f.voice.wave([new Float32Array(48000).fill(.5)],48000)))
  assert.equal(wav.length,32044)
  assert.equal(wav.readInt16LE(44),16384)
  const copy=Buffer.from(wav);copy.writeUInt32LE(96000,24)
  assert.throws(()=>validateAudio(copy),/16 kHz/)
  assert.throws(()=>validateAudio(wav.subarray(0,100)),/16 kHz/)
  assert.throws(()=>validateAudio(Buffer.alloc(1000000)),/30 秒/)
})

test('speech starts sentence playback before turn completion and real barge-in discards remaining audio',async()=>{
  const f=fixture()
  await f.voice.start()
  f.voice.event({kind:'start'})
  f.voice.event({kind:'delta',text:'第一句。后半'})
  assert.equal(f.spoken[0].text,'第一句。')
  assert.equal(f.states.at(-1).status,'speaking')
  f.audio(.001,5)
  f.audio(.15,8)
  assert.equal(f.states.at(-1).status,'listening')
  assert.deepEqual(f.counters,{interrupts:1,cancels:1,stopped:0})
  f.voice.event({kind:'delta',text:'句。'})
  f.audio(0,16)
  await tick()
  assert.deepEqual(f.asks,['新的问题'])
  assert.equal(f.spoken.length,1)
  f.voice.event({kind:'start'})
  f.voice.event({kind:'message',message:{role:'assistant',text:'新的回答。'}})
  f.voice.event({kind:'end',reason:'completed'})
  assert.equal(f.spoken[1].text,'新的回答。')
  f.spoken[1].onend()
  await tick()
  f.voice.stop()
  assert.equal(f.counters.stopped,1)
  assert.equal(f.states.at(-1).status,'off')
  assert.deepEqual(f.errors,[])
})

test('mute drops unsent speech and no audio is accepted until resumed',async()=>{
  const f=fixture()
  await f.voice.start()
  f.audio(.1,5);f.voice.toggle()
  assert.equal(f.track.enabled,false)
  f.audio(.12,18);f.audio(0,18)
  await tick()
  assert.deepEqual(f.asks,[])
  f.voice.toggle()
  assert.equal(f.track.enabled,true)
  f.audio(.12,9);f.audio(0,22)
  await tick()
  assert.equal(f.recordings.length,1)
  f.voice.stop()
})

test('a late transcript is discarded after hangup, including after starting a fresh call',async()=>{
  let finish
  const f=fixture({handlers:{request:async path=>path==='voice/info'?{recognition:'windows'}:new Promise(resolve=>{finish=resolve})}})
  await f.voice.start()
  f.audio(.15,10);f.audio(0,20)
  await tick()
  f.voice.stop()
  await f.voice.start()
  finish({text:'do not send'})
  await tick()
  assert.deepEqual(f.asks,[])
  f.voice.stop()
  assert.equal(f.counters.stopped,2)
})

test('permission denial exits the call without sending text or leaving capture active',async()=>{
  const f=fixture({env:{navigator:{mediaDevices:{async getUserMedia(){throw new DOMException('denied','NotAllowedError')}}}}})
  await f.voice.start()
  assert.match(f.errors[0],/权限/)
  assert.equal(f.states.at(-1).status,'off')
  assert.deepEqual(f.asks,[])
})

test('native DSH speech provider receives the validated WAV, never the browser transcript or raw PCM',async()=>{
  const f=fixture(),wav=Buffer.from(f.voice.wave([new Float32Array(24000)],48000))
  const speech={
    snapshot(){return {selection:{providerId:'local'},providers:[{id:'local',preparation:{phase:'ready'}}]}},
    resolve({audio}){assert.deepEqual(audio,wav);return {audio,provider:'local'}},
    async transcribe(input){assert.equal(input.provider,'local');return {text:' 本地文本 '}},
  }
  const service=new SpeechService({get:()=>speech})
  const req=Object.assign(Readable.from([wav]),{headers:{'x-dog-recognizer':'dsh'}})
  const res=Object.assign(new EventEmitter(),{writeHead(code){this.code=code},end(body){this.data=JSON.parse(body)}})
  await service.handle('/transcribe',req,res)
  assert.deepEqual(res.data,{text:'本地文本'})
  assert.equal(res.code,200)
  service.close()
})
