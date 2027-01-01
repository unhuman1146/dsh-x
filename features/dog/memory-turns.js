import {humanInput} from './memory-input.js'

const CONTEXT='dsh-x:dog-recall'

// DSH parses double braces even in a runtime context. A remembered template
// must neither read a host variable nor make the prompt fail to assemble.
function literal(text){
  return text.replaceAll('{','﹛').replaceAll('}','﹜')
}

export function installMemoryHooks(host,turns){
  host.on('agent/inbox/claimed',({agent,message,turn})=>turns.claim(agent?.session,message,turn),{global:true})
  // Keep recalled evidence out of system instructions. If the host suppresses
  // the context (e.g. a subagent with an exclusive prompt), never put it back.
  host.systemPrompt.context({name:CONTEXT,order:140,text:''})
  host.on('system-prompt/assemble',async(_,context,next)=>{
    const assembly=await next()
    const session=context?.agent?.session
    if(!turns.matches(session)||!assembly.contexts?.some(x=>x.name===CONTEXT))return assembly
    const snapshot=await turns.context(session,context.signal)
    if(!snapshot)return assembly
    return {...assembly,
      contexts:assembly.contexts.map(s=>s.name===CONTEXT?{...s,text:literal(snapshot.text||'')}:s)}
  },{global:true})
}

// The host claims user input BEFORE prompt assembly, then appends user/message.
// Both notifications point at one human event. Cloud has only the second.
// No scanning old events on startup and no waiting for a completed assistant
// response before admitting real user evidence.
export class MemoryTurns {
  constructor(store,memory){
    this.store=store
    this.memory=memory
  }
  matches(session){
    return !this.closed&&!!session?.id&&this.store.value.sessionId===session.id
  }
  claim(session,message,turn){
    const current=this.current
    if(!this.matches(session)||current?.id!==session.id||turn!==current.turn)return
    const input=humanInput(message)
    if(!input||current.seen.has(input.id))return
    // Paused at inbox claim must remain private if the operator resumes
    // before DSH commits the same user/message notification.
    current.seen.add(input.id)
    if(this.memory.paused?.())return
    current.inputs.set(input.id,{input,generation:this.memory.generation,manual:this.memory.manual?.()})
    current.request=null
  }
  async context(session,signal){
    const current=this.current
    if(!this.matches(session)||current?.id!==session.id||!current.inputs.size||signal?.aborted)return
    const version=this.memory.version
    if(!current.request||current.version!==version){
      current.version=version
      const batch=[...current.inputs.values()].filter(row=>row.generation===this.memory.generation).map(row=>row.input)
      if(!batch.length)return
      current.request=this.memory.recall(session.id,batch,signal).catch(()=>undefined)
    }
    const request=current.request
    const snapshot=await request
    if(signal?.aborted||current!==this.current||request!==current.request||!this.matches(session)||version!==this.memory.version)return
    return snapshot
  }
  event(session,event){
    if(!this.matches(session))return
    const {type,data={}}=event
    if(type==='turn/start'){
      this.memory.sync?.()
      this.current={id:session.id,turn:data.turn,seen:new Set(),inputs:new Map()}
      return
    }
    const current=this.current
    if(current?.id!==session.id)return
    if(type==='user/message')this.claim(session,data,current.turn)
    if(type!=='turn/end')return
    this.current=null
    if(!current.inputs.size)return
    const inputs=[...current.inputs.values()].filter(row=>!row.manual&&row.generation===this.memory.generation)
    this.memory.finish(session.id,inputs.map(row=>row.input))
  }
  reset(){this.current=null}
  close(){this.closed=true;this.reset()}
}
