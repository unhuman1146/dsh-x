import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {effectIndex,interpret,menu} from './effects.js'

const directory = fileURLToPath(new URL('./assets/', import.meta.url))
const body = readFileSync(new URL('./assets/SKILL.md', import.meta.url), 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()
const skillEntry=[
  '# UI Craft 1.6.0',
  '先识别用户要解决的阅读、操作或视觉问题，沿用现有品牌和组件约定。根据当前需求选用一个或多个功能。已注入的配方参数可直接使用，需要实现细节时只读对应文件。',
  '层次、排版、输入法、滚动、分割条、圆角、热区和验收方法见 [完整 UI Craft 守则](SKILL.md)。按钮、操作反馈和等待状态见 [微交互](references/motion-recipes.md)。秒切、后台预载见 [导航响应](references/navigation-responsiveness.md)。普通毛玻璃见 [玻璃材质](references/glass.md)。',
  effectIndex,
].join('\n\n')
const paragraphs = new Map()
for (const match of body.matchAll(/^(#{1,3}) (.+)\r?\n\s*\n([^#][\s\S]*?)(?=\r?\n\s*\n|$)/gm)) {
  paragraphs.set(match[2].trim(), match[3].trim())
}

// Use the shipped text for excerpts, so a rule has only one authoritative copy.
const topics = [
  [/中文输入|输入法|选字|拼音|\bime\b/i, '1. 中文输入', null],
  [/历史消息|自动跟随|往上翻|(?:消息|聊天|流式|列表).{0,10}滚动|滚动.{0,10}(?:消息|跟随|底部)|scroll.{0,12}(?:chat|messages?|history)|auto.?scroll/i, '2. 往上翻', null],
  [/嵌套边框|边框套娃|nested border/i, '3. 边框', null],
  [/圆角|border.radius/i, '4. 圆角', null],
  [/分割条|分隔条|拖拽|splitter/i, '5. 可拖拽', null],
  [/热区|点不中|命中区域|touch target|hit target/i, '6. 视觉尺寸', null],
  [/动效|动画|按钮手感|按压|回弹|骨架屏|加载圈|toast|animation|motion|skeleton/i, '动效', 'references/motion-recipes.md'],
  [/切换页面|页面切换|秒切|预载|navigation|prefetch/i, '8. 先响应', 'references/navigation-responsiveness.md'],
  [/玻璃|glassmorphism/i, '玻璃材质', 'references/glass.md'],
  [/暗色|深色模式|dark mode/i, '暗色排版', null],
  [/图标|超长文件名|换行|icon|truncat/i, '数字、换行', null],
]
const uiIntent = /(?:\b(?:ui|ux|css|frontend|front-end|component styling|landing page|web ?page|website|dashboard|dialog|sidebar|layout|button|typography)\b|界面|网页|页面|前端|按钮|侧栏|弹窗|排版|视觉层次|样式|交互设计|移动端适配|响应式|配色|质感|ui-craft)/i
const exclude = /(?:不(?:用|要|做|改|动|涉及)|无需|别(?:改|动)|不需要)\s*(?:做|改|动|调整|修改)?\s*(?:任何)?(?:ui\b|界面|前端|网页|页面|样式)|\b(?:without|no changes to|do not (?:change|touch)) (?:the )?(?:ui|frontend|interface)\b/i
const continuation = /^(?:继续|接着做|按刚才的来|再试一次|照这个做|continue|go ahead|keep going)[！!。.\s]*$/i
const visualBrief=/首屏|首页|官网|作品集|品牌站|落地页|宣传页|展示页|活动页|英雄区|导航栏|网页|前端|设计.{0,6}界面|ui-craft|\b(?:website|home\s?page|hero|portfolio|landing page|front[- ]?end|design.*interface)\b/i
const openDesign=/动效|视觉|设计感|氛围|视觉风格|交互感|质感|polish|visual design|motion design/i
const utilityBrief=/表单|管理后台|数据录入|无障碍审计|登录验证|\b(?:form validation|admin dashboard|data entry)\b/i

function taskText(events) {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    if (event?.type !== 'user/message' || event.data?.source?.kind !== 'user') continue
    const parts = event.data.content
    const text = (typeof parts === 'string' ? parts : Array.isArray(parts)
      ? parts.filter(p => p?.type === 'text').map(p => p.text).join('\n') : '').trim()
    if (text && !continuation.test(text)) return text
  }
  return ''
}

function excerpt(prefix) {
  for (const [heading, paragraph] of paragraphs) if (heading.startsWith(prefix)) return paragraph
  return ''
}

export function guidance(events) {
  const text = taskText(events)
  if (!text) return ''
  const {brief,quiet,selected:effects}=interpret(text)
  const excluded=exclude.exec(text)
  if(excluded){
    const remainder=text.slice(excluded.index+excluded[0].length)
    if(!effects.length||!/^\s*(?:的)?(?:布局|结构|配色|排版|其他部分)/.test(remainder))return ''
  }
  const matches = topics.filter(([pattern]) => pattern.test(brief))
  const visual=visualBrief.test(brief)
  if (!uiIntent.test(brief) && !matches.length && !effects.length && !visual) return ''
  const chosen=effects.slice(0,2)
  const selected=matches.slice(0,2-chosen.length)
  const excerpts=['UI Craft','先看产物',...selected.map(([,heading])=>heading)].map(excerpt).filter(Boolean)
  const refs=[...new Set([...chosen.map(r=>r.file),...selected.map(([, ,ref])=>ref).filter(Boolean)])]
  if(!quiet&&(effects.length>chosen.length||(!chosen.length&&!utilityBrief.test(brief)&&
    ((visual&&!matches.length)||(openDesign.test(brief)&&(visual||uiIntent.test(brief))))))) {
    excerpts.push('按页面目的选择，可选零项。'+menu)
    refs.push('references/effects/index.md')
  }
  if(chosen.length)excerpts.push(...chosen.map(r=>r.title+'。'+r.spec),'有装饰动效时遵循减少动态偏好，按所选参考检查键盘、触屏和静态效果。')
  return ['UI Craft · 当前任务', ...excerpts, '完整技能与工具：' + directory + 'SKILL.md',
    ...refs.map(ref => '相关参考：' + directory + ref)].join('\n\n')
}

export function apply(ctx) {
  ctx.inject(['skills'], host => {
    host.skills.register({
      name: 'ui-craft', provider: 'dsh-x', source: 'bundled',
      invocation: { modelInvocable: true, userInvocable: true },
      description: '前端视觉与交互打磨。按组件用途选择排版、反馈、导航或展示动效，具体配方可单独读取。',
      content: skillEntry, resourceBase: { kind: 'directory', path: directory },
    })
  })
  ctx.inject(['systemPrompt'], host => {
    // DSH claims a message before assembling the step and appends user/message afterwards.
    // Hold only the derived excerpt until that exact message is committed or the turn ends.
    const claimed=new Map()
    host.on?.('agent/inbox/claimed',({agent,message})=>{
      const id=agent?.session?.id
      if(!id||message?.source?.kind!=='user')return
      const event={type:'user/message',data:message}
      if(!taskText([event]))return
      claimed.set(id,{message:message.id,text:guidance([event])})
    },{global:true})
    host.on?.('session/event',(session,event)=>{
      if(event.type==='turn/end'||(event.type==='user/message'&&event.data?.id===claimed.get(session.id)?.message))claimed.delete(session.id)
    },{global:true})
    host.systemPrompt.section({
      name: 'dsh-x:ui-craft', order: 500,
      text: ({agent}) => claimed.get(agent?.session?.id)?.text ?? guidance(agent?.session?.snapshotEvents?.() ?? []),
    })
  })
}
