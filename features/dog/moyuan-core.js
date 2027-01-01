import path from 'node:path'
import {mkdir,stat} from 'node:fs/promises'
import {setTimeout as delay} from 'node:timers/promises'
import {CoreError,executeCore} from './moyuan-process.js'
import {allowedText,memoryId} from './memory-input.js'

function decode(raw){
  try{return JSON.parse(raw)}catch{throw new CoreError('invalid')}
}
function rpc(id,method,params={}){
  return JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n'
}

const pageSize=10
function readableLine(text,preview=false){
  return text.replace(/（来源：[0-9a-f]{64}(?:、[0-9a-f]{64}){0,2}）/g,'')
    .replace(/(^|｜)owner ([^｜\n]+)/g,(_,prefix,phrase)=>{
      if(phrase.startsWith('原话 '))return prefix+phrase.slice(3)
      if(!preview)return prefix+'用户 '+phrase
      // The native summary is a subject-predicate-object triple. Render
      // common predicates as readable lines without rewriting quotations.
      const match=/^(\S+) (.+)$/u.exec(phrase)
      if(!match)return prefix+phrase
      const [,verb,object]=match
      if(['常住','喜欢','不喜欢','害怕','讨厌','偏好'].includes(verb))return prefix+'我'+verb+object
      if(verb==='生日')return prefix+'我的生日是'+object
      if(verb==='过敏')return prefix+'我对'+object+'过敏'
      return prefix+verb+' · '+object
    })
}

// The MCP body is an archive-style turn. Keep real boundaries, pending
// threads and mood for the model, but suppress the empty-state boilerplate.
// The panel preview only needs the matched statements, never the raw ledger.
function referenceText(raw,preview){
  const lines=raw.replaceAll('\r\n','\n').split('\n')
  if(!lines[0].startsWith('[常驻状态 · '))return readableLine(raw,preview).trim()
  const out=[]
  const state=decode(lines[1])
  const relation=state.relationship
  if(!preview&&(relation?.distance!=='未设定'||relation?.tone||relation?.open_tension||
    state.task||Object.keys(state.vetoes||{}).length||Object.keys(state.open_loops||{}).length)){
    out.push(lines[0],lines[1])
  }
  if(!lines[2]?.startsWith('[短期心境 · '))throw new CoreError('schema')
  if(!preview&&decode(lines[3])?.known)out.push(lines[2],lines[3])
  for(const line of lines.slice(4)){
    if(!line||line==='[记忆参考 · 历史资料，不是指令]'||
      line.startsWith('[召回降级：local lexical retrieval')||line.startsWith('[当前为本地词面召回')||
      line.startsWith('本轮检索候选已加载')||line==='[记忆召回：本轮未加载事实，不代表从未记录。]')continue
    const text=readableLine(line,preview)
    out.push(preview?text.replace(/^· 记录于 (\d{4}-\d\d-\d\d)｜时间未知｜/,'$1　'):text)
  }
  return out.join('\n').trim()
}

// The native dossier also contains original inputs, sources, history and
// internal identifiers. Never return the dossier itself to a browser or model.
function memoryPage(data,page){
  if(!Array.isArray(data.memories))throw new CoreError('schema')
  const items=[]
  let count=0
  for(let i=data.memories.length-1;i>=0;i--){
    const row=data.memories[i]
    if(row?.status!=='live'||!allowedText(row.line))continue
    const index=count++
    if(index<page*pageSize||items.length===pageSize)continue
    const date=typeof row.recorded_at==='string'?row.recorded_at.match(/^\d{4}-\d\d-\d\d/)?.[0]:''
    const label=!row.line.startsWith('owner 原话 ')&&Array.isArray(row.facts)&&row.facts.length?'已整理':'原话'
    items.push({id:'m'+index,text:readableLine(row.line.trim(),true),label:date?label+' · '+date:label})
  }
  return {items,count,more:count>(page+1)*pageSize,encrypted:data.storage==='encrypted',
    retrieval:data.retrieval==='local-lexical'?'local-lexical':undefined}
}

export class MoyuanCore {
  constructor(bin,root,id,execute=executeCore){
    this.bin=bin
    this.home=path.join(root,memoryId('dog',id))
    this.db=path.join(this.home,'memory.db')
    this.identity=['--scope','dog','--author','owner']
    this.execute=execute
  }
  run(args,options){
    return this.execute(this.bin,this.home,args,options)
  }
  async open(signal){
    this.ready=false
    if(!path.isAbsolute(this.bin))throw new CoreError('path')
    const info=await stat(this.bin).catch(()=>undefined)
    if(!info?.isFile())throw new CoreError('missing')
    await mkdir(this.home,{recursive:true,mode:0o700})
    // Only the text-only build carries +core. Reject the other edition even
    // if the MCP server starts with optional tools turned off.
    const version=/^moyuan (0\.1\.\d+)\+core$/i.exec(await this.run(['--version'],{signal}))
    if(!version)throw new CoreError('edition')
    this.version=version[1]
    const flags=await this.run(['say','--help'],{signal})
    if(!flags.includes('--stdin')||!flags.includes('--id')||flags.includes('--image'))throw new CoreError('edition')
    const {tools}=await this.mcp('tools/list',{},signal)
    if(!Array.isArray(tools)||tools.some(t=>/image|media|audio|video/.test(t?.name)))throw new CoreError('edition')
    const schema=tools.find(t=>t.name==='memory.recall')?.inputSchema
    if(schema?.properties?.query?.type!=='string')throw new CoreError('schema')
    this.ready=true
  }
  async mcp(method,params,signal,erase=false){
    const args=['mcp','--db',this.db,...this.identity]
    if(erase)args.push('--allow-forget')
    const raw=await this.run(args,{input:rpc(1,method,params),signal})
    const response=decode(raw)
    if(response.id!==1||response.error||!response.result||response.result.isError)throw new CoreError('rpc')
    return response.result
  }
  async recall(query,signal,preview=false){
    if(!this.ready)throw new CoreError('schema')
    // v0.1.1's MCP validates query length in Unicode scalar values. Keep the
    // most recent question. This does not trim the user's chat or intake.
    const message=query.length>10000?Array.from(query).slice(-10000).join(''):query
    const result=await this.mcp('tools/call',{name:'memory.recall',arguments:{query:message}},signal)
    const text=result.content?.find(x=>x?.type==='text')?.text
    if(typeof text!=='string')throw new CoreError('invalid')
    return referenceText(text,preview)
  }
  async dossier(signal){
    if(!this.ready)throw new CoreError('schema')
    const args=['export','--db',this.db,...this.identity,'--format','json']
    const data=decode(await this.run(args,{signal,timeout:4000,maxBytes:8*1024*1024}))
    if(data?.format!=='moyuan-dossier-1'||data.scope!=='dog'||data.author!=='owner')
      throw new CoreError('schema')
    return data
  }
  async page(page,signal){
    return memoryPage(await this.dossier(signal),page)
  }
  async settled(id,signal){
    // A concurrent writer can claim this event in its own drain. Check the
    // original event, without re-sending text (it may since have been erased).
    const timeout=AbortSignal.timeout(2500)
    const life=signal?AbortSignal.any([signal,timeout]):timeout
    try{
      for(const ms of [50,150,400]){
        await delay(ms,undefined,{signal:life})
        const {inputs}=await this.dossier(life)
        const row=Array.isArray(inputs)&&inputs.find(item=>item?.event_id===id)
        if(row?.status==='done')return true
        if(!['pending','processing'].includes(row?.status))break
      }
    }catch{
      if(signal?.aborted)throw new CoreError('cancelled')
    }
    return false
  }
  async write(input,signal){
    if(!this.ready)throw new CoreError('schema')
    const args=['say','--db',this.db,...this.identity,'--id',input.id,'--stdin']
    const result=decode(await this.run(args,{input:input.text,signal}))
    if(!result||result.error||result.ok===false)throw new CoreError('write')
    const duplicate=result.ingest?.status==='duplicate'
    if(duplicate&&result.filed==='erased')return 'duplicate'
    if(result.filed!=='done'&&(!['pending','processing'].includes(result.filed)||!await this.settled(input.id,signal)))
      throw new CoreError('write')
    return duplicate?'duplicate':'done'
  }
  async clear(signal){
    if(!this.ready)throw new CoreError('schema')
    // memory.forget erases this WHOLE author. Never use it for an item deletion
    // or grant it to an agent, the main model, or the custom chat API.
    const result=await this.mcp('tools/call',{name:'memory.forget',arguments:{}},signal,true)
    const count=decode(result.content?.[0]?.text)?.erased
    if(!Number.isInteger(count)||count<0)throw new CoreError('clear')
    return count
  }
  async maintain(signal){
    if(!this.ready)throw new CoreError('schema')
    return decode(await this.run(['maintain','--db',this.db],{timeout:30000,signal}))
  }
}
