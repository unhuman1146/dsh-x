import { createHash, randomBytes } from 'node:crypto'

export const LOGIN_ORIGIN = 'https://ilinkai.weixin.qq.com'
const VERSION = '0.1.7'
const VERSION_HEADER = '263'

// The login service may move an account to a regional Weixin API host.
export function officialOrigin(value) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !/^(?:[a-z0-9-]+\.)+(?:weixin\.qq\.com|wechat\.com)$/i.test(url.hostname)) {
    throw new Error('微信返回了不受支持的服务地址')
  }
  return url.origin
}

export function inboundText(row, account) {
  if (!row || row.message_type !== 1 || row.group_id || row.from_user_id !== account.owner ||
      (row.to_user_id && row.to_user_id !== account.bot) || (row.message_state != null && row.message_state !== 2) ||
      typeof row.context_token !== 'string' || !row.context_token) return null
  const items = Array.isArray(row.item_list) ? row.item_list : []
  const text = items.map(item => item?.type === 1 ? item.text_item?.text :
    item?.type === 3 ? item.voice_item?.text : '').filter(t => typeof t === 'string' && t.trim()).join('\n').trim()
  let id = row.message_id ?? row.client_id ?? row.seq
  if (!id || (typeof id === 'number' && !Number.isSafeInteger(id))) {
    if (!row.client_id && !row.create_time_ms) return null
    id = row.client_id || createHash('sha256').update(JSON.stringify([row.from_user_id, row.create_time_ms, items])).digest('hex')
  }
  // Retain the original message type even though DSH receives just the text.
  // A WeChat voice transcript counts as text; do not pass the audio itself.
  const mixed=items.some(item=>![1,3].includes(item?.type)||item.ref_msg!=null)
  return {id:String(id), text, context:row.context_token,...mixed&&{mixed:true}}
}

export class WeixinClient {
  constructor(fetchImpl = fetch) { this.fetch = fetchImpl }

  async request(origin, endpoint, { body, token, signal, timeout = 40000 } = {}) {
    const headers = { 'iLink-App-Id': 'bot', 'iLink-App-ClientVersion': VERSION_HEADER }
    if (body) {
      headers['Content-Type'] = 'application/json'
      headers.AuthorizationType = 'ilink_bot_token'
      headers['X-WECHAT-UIN'] = Buffer.from(String(randomBytes(4).readUInt32BE())).toString('base64')
      if (token) headers.Authorization = 'Bearer ' + token
    }
    const timer = AbortSignal.timeout(timeout)
    const response = await this.fetch(new URL('/ilink/bot/' + endpoint, officialOrigin(origin)), {
      method: body ? 'POST' : 'GET', headers, redirect:'error',
      body: body ? JSON.stringify(body) : undefined, signal: signal ? AbortSignal.any([signal, timer]) : timer,
    })
    if (!response.ok) throw new Error('微信服务 HTTP ' + response.status)
    const data = JSON.parse(await response.text(), (key, val, ctx) =>
      (key === 'message_id' || key === 'seq') && typeof val === 'number' && ctx?.source ? ctx.source : val)
    const code = Number(data.errcode) || Number(data.ret)
    if (code) {
      const error = new Error('微信服务错误 ' + code)
      error.code = code
      throw error
    }
    return data
  }

  newCode(signal) {
    return this.request(LOGIN_ORIGIN, 'get_bot_qrcode?bot_type=3', {body:{local_token_list:[]}, signal, timeout:15000})
  }
  codeStatus(origin, qr, pin, signal) {
    const query = new URLSearchParams({qrcode:qr})
    if (pin) query.set('verify_code',pin)
    return this.request(origin, 'get_qrcode_status?' + query, {signal})
  }
  bot(account, endpoint, body, signal, timeout) {
    return this.request(account.base, endpoint, {body:{...body,base_info:{channel_version:VERSION,bot_agent:'DSHX/'+VERSION}}, token:account.token, signal, timeout})
  }
  updates(account, cursor, signal) {
    return this.bot(account, 'getupdates', {get_updates_buf:cursor}, signal, 50000)
  }
  send(account, owner, context, text, id, signal) {
    return this.bot(account, 'sendmessage', {msg:{
      from_user_id:'', to_user_id:owner, client_id:id, message_type:2, message_state:2,
      context_token:context, item_list:[{type:1,text_item:{text}}],
    }},signal,15000)
  }
}
