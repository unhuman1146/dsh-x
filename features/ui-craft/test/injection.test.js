import assert from 'node:assert/strict'
import test from 'node:test'
import { guidance } from '../index.js'

const user = text => ({type: 'user/message', data: {source: {kind: 'user'}, content: [{type: 'text', text}]}})

test('UI tasks receive actual source guidance and matched references automatically', () => {
  for (const [task, marker] of [
    ['帮我做个网页', '保留产品内容和功能'],
    ['让页面切换快一点', 'navigation-responsiveness.md'],
    ['按钮按压加点回弹', 'motion-recipes.md'],
    ['弹窗做成毛玻璃', 'glass.md'],
    ['polish the UI', '检查目标页面'],
  ]) {
    const result = guidance([user(task)])
    assert.ok(result.includes(marker), task)
    assert.ok(result.length < 1600, task)
  }
})

test('continuation follows the last user task; technical topic switches clear injection', () => {
  const events = [user('设计网页的暗色排版'), user('继续')]
  assert.ok(guidance(events).includes('明暗主题'))
  for (const plain of ['优化数据库索引','只改后端，不动 UI','修复命令行测试']) {
    assert.equal(guidance([...events, user(plain)]), '')
  }
  assert.equal(guidance([{ type:'user/message', data:{ source:{kind:'skill-catalog'}, content:'界面按钮'} }]), '')
})
