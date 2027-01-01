import test from 'node:test'
import assert from 'node:assert/strict'
import { WeixinClient, inboundText, officialOrigin } from '../ilink.js'

test('a bind QR uses self-binding, never sends a bot grant to QR polling, and checks business errors', async () => {
  const calls = []
  const api = new WeixinClient(async (url, init) => {
    calls.push({ url: new URL(url), ...init })
    return Response.json(calls.length === 3 ? { ret: 0, errcode: -14 } : { ret: 0 })
  })
  const signal = new AbortController().signal
  await api.newCode(signal)
  await api.codeStatus('https://ilinkai.weixin.qq.com', 'sample', '7351', signal)
  await assert.rejects(api.send({ base: 'https://ilinkai.weixin.qq.com', token: 'sample' }, 'owner', 'ctx', 'reply', 'id', signal), /-14/)
  assert.equal(calls[0].method, 'POST')
  assert.deepEqual(JSON.parse(calls[0].body), {local_token_list: []})
  assert.equal(calls[0].url.searchParams.get('bot_type'), '3')
  assert.equal(calls[1].url.searchParams.get('verify_code'), '7351')
  assert.ok(!calls[1].headers.Authorization && !calls[0].headers.Authorization)
  assert.equal(calls[2].headers.Authorization, 'Bearer sample')
  assert.equal(JSON.parse(calls[2].body).msg.context_token, 'ctx')
  assert.equal(calls[2].redirect, 'error')
})

test('only the QR owner and their one-to-one conversation can provide a prompt or reply destination', () => {
  const account = {owner: 'owner', bot: 'bot'}
  const row = {from_user_id: 'owner', to_user_id: 'bot', message_type: 1, message_state: 2, message_id: '9007199254741003', context_token: 'example-context', item_list: [{type: 1, text_item: {text:' hello '}}]}
  assert.deepEqual(inboundText(row, account), {id:'9007199254741003', text:'hello', context:'example-context'})
  const voice={type:3,voice_item:{text:'语音转写',media:'ignore-audio'}}
  assert.deepEqual(inboundText({...row,item_list:[voice]},account),
    {id:'9007199254741003',text:'语音转写',context:'example-context'})
  const mixed=inboundText({...row,item_list:[voice,{type:2,image_item:{url:'ignored'}}]},account)
  assert.deepEqual(mixed,{id:'9007199254741003',text:'语音转写',context:'example-context',mixed:true})
  for (const fields of [{from_user_id:'other'}, {to_user_id:'other'},{message_type:2},{group_id:'room'},{context_token:''},{message_state:1}]) {
    assert.equal(inboundText({...row,...fields},account), null)
  }
  for (const origin of ['http://ilinkai.weixin.qq.com','https://weixin.qq.com.example.org','https://alice@ilinkai.weixin.qq.com','https://ilinkai.weixin.qq.com:9876']) {
    assert.throws(()=>officialOrigin(origin))
  }
})
