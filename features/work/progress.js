const labels=[
  [/^(read|file_read|view_image|open_file)/,'正在读取材料'],
  [/^(write|edit|replace|str_replace|apply_patch)/,'正在写入或修改文件'],
  [/^(search|grep|glob|list|find|web)/,'正在查找资料'],
  [/^(bash|pwsh|shell|terminal|run_code|exec_command|execute)/,'正在运行任务工具'],
  [/^(present|deliver)/,'正在准备交付文件'],
  [/^(todo|plan|goal)/,'正在整理任务步骤'],
  [/^desktop_control$/,'正在操作已授权的电脑'],
  [/^(ask|question)/,'正在准备需要你补充的问题'],
]
function toolText(name){return labels.find(([pattern])=>pattern.test(name ?? ''))?.[1] ?? '正在使用任务工具'}

export class ProgressTracker {
  constructor(onChange=()=>{}) {this.states=new Map();this.onChange=onChange}

  get(id) {
    const s=this.states.get(id)
    return s ? {turn:s.turn,phase:s.phase,text:s.text,startedAt:s.startedAt,updatedAt:s.updatedAt,history:[...s.history]} : null
  }
  restore(session){
    if(!session?.id||this.states.has(session.id)||typeof session.eventAt!=='function')return
    const events=[]
    for(let i=session.seq-1;i>=Math.max(0,session.seq-300);i--){
      const e=session.eventAt(i)
      if(!e)continue
      events.push(e)
      if(e.type==='turn/start'){
        const silent=new ProgressTracker()
        for(const event of events.reverse())silent.event(session,event)
        if(silent.states.has(session.id)){
          this.states.set(session.id,silent.states.get(session.id))
          if(this.states.size>150)this.states.delete(this.states.keys().next().value)
        }
        return
      }
    }
  }

  stream(session,frame){
    if(frame?.type!=='chunk')return
    const state=this.states.get(session?.id)
    if(!state||state.approvals.size||state.questions.size||state.tools.size||['done','error','stopped'].includes(state.phase))return
    const type=frame.chunk?.type
    const phase=type==='text-delta'?'reply':type==='reasoning-delta'?'processing':null
    if(!phase||state.phase===phase)return
    this.event(session,{type:'public/stream-status',data:{phase},time:frame.time})
  }

  event(session,event) {
    if(!session?.id || session.header?.delegationDepth>0) return
    const id=session.id,d=event.data ?? {},at=Number(event.time)||Date.now()
    let s=this.states.get(id)
    if(event.type==='turn/start') {
      s={turn:d.turn ?? event.seq ?? at,startedAt:at,updatedAt:at,history:[],tools:new Map(),approvals:new Set(),questions:new Set()}
      this.states.delete(id);this.states.set(id,s)
      if(this.states.size>150) this.states.delete(this.states.keys().next().value)
    }
    if(!s || (event.type!=='turn/start' && (['done','error','stopped'].includes(s.phase)||(d.turn!=null&&s.turn!==d.turn)))) return
    let phase='working',text
    switch(event.type) {
      case 'turn/start': text='已接到任务，正在准备'; break
      case 'step/start': case 'request/header': phase='waiting';text='正在等待模型回应';break
      case 'public/stream-status': phase=d.phase;text=phase==='reply'?'正在撰写回复':'模型已开始处理';break
      case 'tool/call': case 'tool/ptc-dispatch-start': {
        const label=toolText(d.name ?? d.toolName);s.tools.set(d.callId ?? d.id,label);text=label;break
      }
      case 'tool/result': case 'tool/ptc-dispatch': {
        s.tools.delete(d.message?.toolCallId ?? d.callId ?? d.id)
        text=[...s.tools.values()].at(-1) ?? (d.error||d.message?.isError?'工具返回了问题，正在处理':'工具已返回结果');break
      }
      case 'approval/asked': s.approvals.add(d.id);text='需要你确认，任务已暂停等待';break
      case 'approval/decided': s.approvals.delete(d.id);text=[...s.tools.values()].at(-1) ?? '已收到你的决定';break
      case 'public/question':s.questions.add(d.id);text='在等你补充信息';break
      case 'public/answered':s.questions.delete(d.id);text='问答已结束，正在继续处理';break
      case 'llm/retry': case 'llm/retry-started': phase='retry';text='模型连接正在重试';break
      case 'compaction/start': text='正在整理较长的对话';break
      case 'deliverables/presented': text='已生成可打开的文件';break
      case 'turn/end': {
        s.tools.clear();s.approvals.clear();s.questions.clear()
        phase=d.reason?.kind==='completed'?'done':d.reason?.kind==='cancelled'?'stopped':'error'
        text=phase==='done'?'本轮已完成':phase==='stopped'?'本轮已停止':'本轮已中断，可查看错误后重试';break
      }
      default:return
    }
    if(s.questions.size){phase='question';text='在等你补充信息'}
    if(s.approvals.size){phase='approval';text='需要你确认，任务已暂停等待'}
    if(s.text===text && s.phase===phase) return
    Object.assign(s,{phase,text,updatedAt:at})
    s.history=[...s.history.slice(-3),text]
    this.onChange(id,this.get(id))
  }
}
