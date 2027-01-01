function legacy(service){
  return typeof service.edit!=='function'&&typeof service.delete==='function'
}

export async function ownReminders(service,sessionId){
  if(!service||!sessionId)return []
  if(legacy(service)&&typeof service.list==='function')return service.list({sessionId})
  const tasks=await service.catalog()
  return tasks.filter(task=>legacy(service)?task.sessionId===sessionId&&(!task.status||task.status==='active'):
    task.target?.kind==='session'&&task.target.sessionId===sessionId)
}

export async function scheduleCommand(service, sessionId, name, arg, signal) {
  if (!service) return '这个 DSH 宿主尚未启用计划任务。'
  // DSH 0.3 lists every Host task; a task belongs to this conversation only
  // when its delivery target is a session with the same id.
  const ownTasks = () => ownReminders(service,sessionId)
  if (name === '提醒列表') {
    const tasks = await ownTasks()
    return tasks.length ? tasks.map(task => (task.title || task.prompt) + '\n' + task.id).join('\n\n') : '这段对话还没有计划任务。'
  }
  if (name === '取消提醒') {
    if(!/^schedule-[a-z0-9-]+$/i.test(arg)) return '请从 /提醒列表 复制任务编号，再发 /取消提醒 编号。'
    if (!(await ownTasks()).some(task=>task.id===arg)) return '这段助理对话中没有这个任务。'
    const result = legacy(service)?await service.delete({sessionId,id:arg},signal):
      await service.edit({id:arg,action:'delete'},sessionId,signal)
    if (result?.deleted !== true) return '这个计划任务已不存在，请用 /提醒列表 核对。'
    return '已取消这个计划任务。'
  }
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  let timing, prompt
  const daily = /^每天\s+([01]?\d|2[0-3]):([0-5]\d)\s+([\s\S]+)$/u.exec(arg)
  const later = /^([1-9]\d{0,5})\s*(分钟|小时|秒)(?:后)?\s+([\s\S]+)$/u.exec(arg)
  if (daily) {
    prompt = daily[3].trim()
    timing = {kind:'daily',daily:{time:daily[1].padStart(2,'0')+':'+daily[2]+':00',time_zone:timeZone}}
  } else if (later) {
    prompt = later[3].trim()
    timing = {kind:'after',after_seconds:Number(later[1])*({'秒':1,'分钟':60,'小时':3600}[later[2]])}
  }
  if (!timing || !prompt || prompt.length>1500) return '例如 /提醒 20分钟 检查导出结果，或 /提醒 每天 09:00 汇总今天的待办。'
  const request={title:Array.from(prompt).slice(0,60).join(''),prompt,timing,target:{kind:'session',sessionId}}
  const task=legacy(service)?await service.create(sessionId,{title:request.title,prompt,
    ...(daily?{daily:timing.daily}:{after_seconds:timing.after_seconds})},signal):await service.create(request,sessionId,signal)
  return 'DSH 已安排任务（'+timeZone+'）。\n'+task.id
}
