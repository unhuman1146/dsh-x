import test from 'node:test'
import assert from 'node:assert/strict'
import {humanInput,allowedText,memoryId} from '../memory-input.js'

const input=(value,id='dog:chat:hello-world')=>({source:{kind:'user',rpcId:id},content:[{type:'text',text:value}]})
test('Moyuan receives only verified user text and stable opaque identifiers',()=>{
  for(const channel of ['chat','voice','wx','qq','onebot','api']){
    const id='dog:'+channel+':hello-world'
    const message=input(' 我不喝含糖的饮料。 ',id)
    const result=humanInput(message)
    assert.deepEqual(result,{channel,id:memoryId('human',id),text:'我不喝含糖的饮料。'})
    assert.equal(result.id,humanInput({...message,id:'another-host-id'}).id)
    assert.doesNotMatch(result.id,/hello-world/)
  }
  const msg=input('原生 DSH 消息','native-id')
  assert.equal(humanInput(msg).channel,'desktop')
  assert.ok(!humanInput({...msg,source:{kind:'user'}}))
  assert.notEqual(memoryId('ab','c'),memoryId('a','bc'))
  assert.match(memoryId('../../relative'),/^[0-9a-f]{64}$/)
})

test('assistant output, reminders, tools and mixed inputs cannot teach the assistant',()=>{
  const msg=input('正文')
  for(const kind of ['assistant','system','runtime-context','tool','developer',undefined])
    assert.equal(humanInput({...msg,source:{kind,rpcId:'id'}}),undefined)
  for(const type of ['image','audio','file','reasoning','tool-call','video','file-receipt'])
    assert.equal(humanInput({...msg,content:[...msg.content,{type,text:'隐藏文字'}]}),undefined)
  for(const id of ['dog:timer:test','schedule:daily'])assert.equal(humanInput(input('我该喝水了',id)),undefined)
  for(const kind of ['wx','qq','onebot','api'])
    assert.equal(humanInput(input('有附件的消息正文','dog:'+kind+':mixed_'+memoryId('fixture'))),undefined)
  for(const text of ['/绑定 123456','/dog 记住 北京','/同意 2233'])assert.equal(humanInput(input(text)),undefined)
})

test('opt-outs and common credentials are excluded before recall and filing',()=>{
  for(const text of ['不要把这条写入记忆','这件事别记住','不要保存这条消息','/不记 过几天再说',
    'Off the record please','别记这个','别记下来','don’t save this',"don't save this",'sk-abcdefghijklmnopq','ghp_abcdefghijklmn',
    'https://alice:passwd@example.test/','-----BEGIN OPENSSH PRIVATE KEY-----','Authorization: Bearer private',
    '我的密码是 test','配对码：222222','我的 API_KEY=test','data:image/png;base64,aabbcc','\x00',
    '手机验证码１２３４５６','123456 是本次验证码','校验码 01234','密\u200b码abc123','/不\u200b记 这条不存档',
    'token 假数据=ignored token ABCD_123456','TOKEN：test','access_token demo']){
    assert.equal(allowedText(text),false,text)
    assert.equal(humanInput(input(text)),undefined)
  }
  assert.ok(allowedText('我喜欢喝无糖咖啡'))
  assert.ok(allowedText('我不喜欢喝茶'))
  assert.ok(allowedText('我习惯用万和亿查看 token 统计'))
})
