import {createHash} from 'node:crypto'
import {textOfContent} from '../draft/transcript.js'

// Never use a session ID, upstream account, message or a query as a file name.
// These identifiers are internal to the selected Dog and stay off the wire.
export function memoryId(...parts){
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

const skip=/(?:不要|不用|不许|无需|禁止|别)(?:把.{0,16}?)?(?:记|保存|存入|写入记忆|留档)|(?:不要|别|不进|不存)(?:长期)?记忆|临时对话|(?:^|\s)\/(?:不记|私密)(?:\s|$)|do(?:n['’]t| not) (?:remember|save|store|record)|off the record/iu
const credentials=/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:^|\s)bearer\s+\S+|(?:sk-(?:proj-)?|gh[pousr]_|github_pat_|AKIA)[a-z0-9_.-]{12,}|(?:password|passwd|api[-_ ]?key|access[-_ ]?token|authorization|secret|cookie|验证码|配对码|密钥|口令|密码|令牌|身份证号)\s*(?:是|为|[:：=]|\s)\s*\S+|token(?:\s*(?:是|为|[:=])\s*\S+|\s+[\w+./-]{6,})|[a-z]+:\/\/[^/\s]+:[^/\s]+@|data:[^\s,]{1,120};base64,|[A-Za-z0-9+/]{300,}={0,2})/iu
const codes=/(?:验证码|校验码|动态码|配对码|口令|密码|身份证号|安全码|\botp\b)[^\r\n]{0,10}?[0-9a-z]{4,}|(?:^|\D)\d{4,8}\s*(?:是|为)?(?:本次|我的|您的)?(?:验证码|配对码|动态码)|\beyJ[\w-]{12,}\.[\w-]{8,}\.[\w-]{8,}/iu

export function allowedText(text){
  if(typeof text!=='string'||!text.trim()||text.length>12000||text.includes('\0'))return false
  const normalized=text.normalize('NFKC').replace(/[\u200B-\u200D\u2060\uFEFF]/gu,'')
  return !skip.test(normalized)&&!credentials.test(normalized)&&!codes.test(normalized)
}

// Only original human text enters the Rust core. Drop mixed turns wholesale:
// even a text part can describe a file receipt or contain a synthetic caption.
export function humanInput(message){
  if(message?.source?.kind!=='user')return
  const {content,source}=message
  if(Array.isArray(content)&&content.some(part=>part?.type!=='text'))return
  const text=textOfContent(content)
  if(!allowedText(text)||/^\/(?:dog|dot|绑定|同意|拒绝|回答|记忆|记住|忘记)(?:\s|$)/iu.test(text))return
  const id=source.rpcId||message.id
  // Transport adapters send just the readable part of mixed messages to the
  // chat. An opaque marker survives queueing/restart without persisting media.
  if(typeof id!=='string'||!id||/^(?:dog:timer:|schedule:|dog:(?:wx|onebot|qq|api):mixed_)/.test(id))return
  // WeChat keeps its existing SHA-256 transport ID for replay compatibility.
  const channel=/^dog:(chat|voice|wx|qq|onebot|api):/.exec(id)?.[1]||(/^[0-9a-f]{64}$/.test(id)?'wx':'desktop')
  return {id:memoryId('human',id),channel,text}
}
