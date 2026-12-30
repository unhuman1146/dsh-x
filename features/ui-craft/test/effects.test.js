import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {guidance,apply} from '../index.js'

const user=text=>({type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text}]}})
const run=(...tasks)=>guidance(tasks.map(user))
const cases=[
  ['开场标题要像解码，字母一个个锁定','text-scramble','40ms'],
  ['首屏想要几团柔光慢慢漂移','flow-gradient','80px'],
  ['作品卡片正面是封面，翻到背面看简介和按钮','flip-card','1000px'],
  ['换页时从我点的位置向外晕开','ink-transition','700ms'],
  ['指向菜单项时加粗，旁边的字也跟着变粗','variable-menu','250ms'],
  ['移动鼠标时身后留一串逐渐消失的小点','cursor-trail','600ms'],
  ['标题里的字要躲开靠近的鼠标，再弹回去','magnetic-text','120px'],
  ['顶部导航像透镜，滚动时边缘扭曲下面的内容','liquid-glass-nav','feDisplacementMap'],
]
for(const [task,id,param] of cases)test('implicit frontend intent picks '+id,()=>{
  const text=run(task)
  assert.ok(text.includes(id+'.md'),task)
  assert.ok(text.includes(param),task)
  for(const [,other] of cases)if(other!==id)assert.ok(!text.includes(other+'.md'))
})
test('model can invoke UI Craft, discover optional effects and read relative resources',()=>{
  let skill
  apply({inject:([name],fn)=>{if(name==='skills')fn({skills:{register:s=>{skill=s}}})}})
  assert.equal(skill.invocation.modelInvocable,true)
  assert.ok(skill.content.length<1500)
  const index=readFileSync(new URL('../assets/references/effects/index.md',import.meta.url),'utf8')
  for(const [,name,param] of cases){
    assert.ok(index.includes('('+name+'.md)'))
    assert.ok(skill.content.includes('(references/effects/'+name+'.md)'))
    assert.ok(readFileSync(new URL('../assets/references/effects/'+name+'.md',import.meta.url),'utf8').includes(param))
  }
  assert.match(run('为独立音乐人做一个有实验感的首页'),/effects[\\/]index.md/)
  assert.match(run(cases[2][0],'继续'),/flip-card\.md/)
})
test('respects negative scope and context budget across unrelated tasks',()=>{
  assert.equal(run(cases[2][0],'优化数据库索引'),'')
  assert.equal(run('不动前端，只在服务端记录光标粒子轨迹事件'),'')
  assert.ok(!run('表单里的导航菜单只要加粗当前项').includes('variable-menu.md'))
  for(const task of ['实现后台分页接口','给表单加一个必填验证','页面只要静态排版，不要任何动画','不要粒子拖尾，按钮点不中需要修复']){
    const result=run(task)
    for(const [,id] of cases)assert.ok(!result.includes(id+'.md'),task)
  }
  const text=run('不要光标粒子轨迹，但导航要液态玻璃折射')
  assert.ok(text.includes('liquid-glass-nav.md'));assert.ok(!text.includes('cursor-trail.md'))
  const combined=run(cases.map(c=>c[0]).join('。'))
  assert.match(combined,/effects[\\/]index.md/)
  assert.equal(cases.filter(([,id])=>combined.includes(id+'.md')).length,2)
  assert.ok(combined.length<1900)
})

test('routes the claimed user input before the host commits it, with per-session isolation',()=>{
  let section
  const listeners=new Map()
  apply({inject:([dep],fn)=>{if(dep==='systemPrompt')fn({on:(name,cb)=>listeners.set(name,cb),systemPrompt:{section:s=>{section=s}}})}})
  const prior=[user('优化数据库索引')]
  const agent={session:{id:'s',snapshotEvents:()=>prior}}
  const msg={...user('指向菜单项时旁边的字也变粗').data,id:'new'}
  listeners.get('agent/inbox/claimed')({agent,message:msg})
  assert.match(section.text({agent}),/variable-menu\.md/)
  assert.equal(section.text({agent:{session:{id:'other',snapshotEvents:()=>prior}}}),'')
  listeners.get('session/event')(agent.session,{type:'user/message',data:msg})
  prior.push({type:'user/message',data:msg})
  assert.match(section.text({agent}),/variable-menu\.md/)
  listeners.get('agent/inbox/claimed')({agent,message:{...user('只改后端缓存').data,id:'next'}})
  assert.equal(section.text({agent}),'')
})
