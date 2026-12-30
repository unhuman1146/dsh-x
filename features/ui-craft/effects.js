import {readFileSync} from 'node:fs'

// Explicit effect names take precedence. For descriptions, require both a subject
// and the distinctive behaviour. The model gets a short menu for open design briefs.
const rules=[
  ['text-scramble',/文字打散|打散重组|乱码解码|text scramble|scrambl(?:e|ing) text/i,/标题|字符|字母|文字|headline|title|letters?|text/i,/解码|乱码|随机字符|依次定格|逐字锁定|scrambl|decod|random glyph/i],
  ['flow-gradient',/流动渐变|流体渐变|aurora background|animated mesh gradient/i,/首屏|背景|渐变|色块|柔光|色团|hero|background|gradient/i,/漂移|漂浮|流动|色光.{0,8}移动|椭圆|光团.{0,8}游走|drift|float|orbit|moving blobs/i],
  ['flip-card',/翻转卡片|卡片.{0,5}(?:3d\s*)?翻转|翻牌|flip[- ]?card|card flip/i,/卡片|作品卡|产品卡|资料卡|封面|cards?/i,/翻面|翻到|正反|翻过|背面|另一面|flip|reverse side|on the back/i],
  ['ink-transition',/墨水扩散|墨水转场|水墨转场|ink (?:reveal|transition|spread)/i,/换页|页面|转场|切换|新页|page|transition/i,/晕开|晕染|墨迹|墨水|从.{0,8}(?:点击|点按|点的|触点).{0,14}(?:扩|铺|揭)|ink|radial reveal|expand.{0,15}click/i],
  ['variable-menu',/可变字重|字重悬停|variable[- ]weight menu/i,/菜单|导航项|导航|menu|nav(?:igation)?/i,/(?:旁边|相邻|邻项|临近|距离|悬停|指向|经过).{0,22}(?:变粗|加粗|粗细|字重)|(?:粗细|字重).{0,12}(?:相邻|距离|悬停)|(?:hover|neighbou?r).{0,28}(?:weight|bold)|weight.{0,14}hover/i],
  ['cursor-trail',/光标粒子|粒子拖尾|鼠标拖尾|指针轨迹|cursor trail|particle trail/i,/鼠标|光标|指针|cursor|pointer|mouse/i,/粒子|拖尾|留.{0,12}(?:小点|圆点|光点|星点)|轨迹.{0,8}消散|particles?|trail of dots/i],
  ['magnetic-text',/磁性文字|磁吸标题|磁性标题|magnetic (?:text|headline|letters)/i,/标题|字符|文字|字母|letters?|headline|title/i,/躲开|避开|排斥|让开|远离鼠标|远离指针|repel|dodge|move away/i],
  ['liquid-glass-nav',/液态玻璃|液体玻璃|玻璃折射|liquid glass|refractive glass/i,/导航|顶栏|顶部栏|nav(?:bar|igation)?|header/i,/折射|透镜|扭曲|refract|distort|lens/i],
]
const root=new URL('./assets/references/effects/',import.meta.url)
const index=readFileSync(new URL('index.md',root),'utf8')
export const effectIndex=index.replace(/\]\(([\w-]+\.md)\)/g,'](references/effects/$1)')
export const menu=[...index.matchAll(/^\| ([^|]+?) \| \[([^\]]+)\]\(([\w-]+)\.md\) \|$/gm)]
  .map(([,goal,title])=>goal+' → '+title).join('。')
const recipes=rules.map(([id,name,subject,behavior])=>{
  const file='references/effects/'+id+'.md'
  const [title,spec]=readFileSync(new URL(id+'.md',root),'utf8').trim().split(/\r?\n\s*\r?\n/)
  return {id,name,subject,behavior,file,title:title.slice(2),spec}
})
const negative=/(?:不要|不想要|不用|不做|别(?:做|用|加)|无需|取消|移除|去掉|禁用|关闭|不需要|避免|\b(?:without|avoid|disable|remove|skip|no|do not|don't)\b)/i
const staticOnly=/(?:只(?:要|需|做|用)?(?:纯)?静态|(?:不要|不做|不加|关闭|禁用|无需|不用|去掉|不需要)\s*(?:任何|所有|装饰性|额外的?)?(?:装饰)?(?:动效|动画)|\b(?:static only|no animations?|without (?:any )?motion)\b)/i
export function interpret(text){
  const positive=[],denied=[]
  for(const clause of text.split(/[。！!；;，,\n]|(?:但是|不过|而是|改为|改用|但(?!凡)|\bbut\b)/i)){
    const neg=negative.exec(clause)
    if(neg){positive.push(clause.slice(0,neg.index));denied.push(clause.slice(neg.index))}
    else positive.push(clause)
  }
  const brief=positive.join(' ').trim()
  const quiet=staticOnly.test(text)
  const rank=(r,t)=>r.name.test(t)?2:r.subject.test(t)&&r.behavior.test(t)?1:0
  const selected=quiet?[]:recipes.map(recipe=>({recipe,score:rank(recipe,brief)}))
    .filter(({recipe,score})=>score&&!denied.some(t=>rank(recipe,t)))
    .sort((a,b)=>b.score-a.score).map(x=>x.recipe)
  return {brief,quiet,selected}
}
