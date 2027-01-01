import { textOfContent } from '../draft/transcript.js'

// Start at a committed boundary, never at an assistant message that predates
// pairing. Only the final user-visible text of a closed turn is mirrored.
export function nextReply(session, from) {
  let inTurn = false
  let text = ''
  const end = session.seq
  for (let i = from; i < end; i++) {
    const event = session.eventAt(i)
    if (event?.type === 'turn/start') { inTurn = true; text = '' }
    if (inTurn && event?.type === 'assistant/message') {
      const message = event.data?.message
      if (!message?.toolCalls?.length) text = textOfContent(message?.content)
    }
    if (event?.type === 'turn/end') {
      if (!inTurn) return {end:i+1,text:''}
      const kind = event.data?.reason?.kind
      if (kind !== 'completed') text = kind === 'cancelled' ? '本轮已停止。' : '这轮任务已中断，详情可在 DSH 会话查看。'
      return {end:i+1,text}
    }
  }
  return null
}

export function chunks(text) {
  const out = []
  let part = '', bytes = 0
  for (const char of text) {
    const size = Buffer.byteLength(char)
    if (bytes + size > 3000) { out.push(part); part = ''; bytes = 0 }
    part += char
    bytes += size
  }
  if (part) out.push(part)
  return out
}

export async function getAgent(controller, id) {
  if (!id) throw new Error('请先在 DSH 中选择助理对话。')
  const result = await controller.resolveAgent(id)
  if (!result?.agent) throw new Error('DSH 无法打开已选择的会话，请在桌面检查。')
  return result.agent
}

export function profileText(state, sessionId) {
  if (!sessionId || state.sessionId !== sessionId) return ''
  const lines = ['这是用户指定的个人助理会话。桌面和已连接的手机共用这段对话。回复中写清工作结果，重要决定请交给用户。']
  if(state.nickname)lines.push('用户为助理设置的名字是 '+JSON.stringify(state.nickname)+'。')
  if (state.preferences.length) lines.push('用户保存的个人偏好：', ...state.preferences.map((item, i) => (i+1)+'. '+item))
  return lines.join('\n')
}

export function editPreferences(list, action, arg) {
  if (action === '记忆') return list.length ? list.map((v,i)=>(i+1)+'. '+v).join('\n') : '尚未保存偏好。可发 /记住 加上一条偏好。'
  if (action === '记住') {
    if (!arg || Array.from(arg).length > 160) return '请填写一条 1 至 160 字的偏好。'
    if (list.includes(arg)) return '这条偏好已经保存。'
    if (list.length >= 16) return '已保存 16 条。可先用 /忘记 编号 腾出位置。'
    list.push(arg)
    return '已记住。'
  }
  if (!/^[1-9]\d*$/.test(arg) || Number(arg) > list.length) return '请用 /记忆 查看编号，再发 /忘记 编号。'
  list.splice(Number(arg)-1, 1)
  return '已移除这条偏好。'
}
