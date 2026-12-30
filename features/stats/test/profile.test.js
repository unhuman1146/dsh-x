import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import {profileCollector} from '../profile.js'
import {createProfile} from '../profile-client.js'

function days(rows) {
  return new Map(rows.map(([k,v]) => [k,{outputTokens:v}]))
}
test('activity omits zero settlements and counts through leap day or yesterday', () => {
  const collector=profileCollector()
  const series=days([['2024-03-01',32],['2024-02-28',3],['2024-02-29',54],['2024-03-02',0],['2024-01-01',100]])
  const report=collector.snapshot(series,'2024-03-02')
  assert.equal(report.bestStreak,3)
  assert.equal(report.streak,3)
  assert.equal(report.peak,100)
  assert.equal(report.activity.length,4)
  assert.equal(report.activity.at(-1).date,'2024-03-01')
  assert.equal(collector.snapshot(series,'2024-03-03').streak,0)
  assert.equal(collector.snapshot(new Map(),'2024-03-03').bestStreak,0)
})
test('longest task excludes open turns and retries do not inflate effort counts', () => {
  const collector=profileCollector()
  const start=(turn,time)=>({type:'turn/start',time,data:{turn}})
  const end=(turn,time)=>({type:'turn/end',time,data:{turn}})
  const req=reasoningEffort=>({type:'request/header',data:{header:{config:{reasoningEffort}}}})
  collector.add([start(1,0),req('high'),req('fast'),end(1,1200),start(2,2000),req('high'),end(2,2300)])
  collector.add([start(1,0),req('fast-mode'),end(1,400),start(2,300000),req('max')])
  const p=collector.snapshot(new Map(),'2026-01-01')
  assert.deepEqual(p.effort,{id:'high',count:2})
  assert.equal(p.longestMs,1200)
  assert.equal(p.runs,4)
  assert.equal(p.fastRuns,1)
})
test('counts known plugin groups and distinct skills without exposing tool arguments', () => {
  const collector=profileCollector()
  const tool=(callId,name,args)=>({type:'tool/call',data:{callId,name,arguments:args}})
  collector.add([
    tool('1','skill','{"name":"secret-a"}'),tool('2','skill',{name:'secret-a'}),tool('3','skill',{name:'secret-b'}),
    tool('4','skill','{'),tool('5','cua','secret-c'),tool('5','cua'),tool('6','relay_image_generate'),
    {type:'tool/ptc-dispatch-start',data:{name:'cua_run_code',rootCallId:'5',subCallId:'7'}},
    tool('8','unrecognized-secret-tool'),
  ])
  const p=collector.snapshot(new Map(),'2026-12-01')
  assert.equal(p.skillCount,2)
  assert.equal(p.skillUses,3)
  assert.deepEqual(p.plugins,[{id:'computer',count:2},{id:'image',count:1}])
  assert.doesNotMatch(JSON.stringify(p),/secret/)
})
test('profile uses a keyed main page with the shared stats reader and a return action',()=>{
  const factory=vm.runInNewContext('('+createProfile+')')
  const react={createElement:(type,props,...children)=>({type,props,children}),useState:init=>[typeof init==='function'?init():init,()=>{}],useRef:()=>({current:null}),useEffect(){},useMemo:fn=>fn()}
  let active,entry,component
  const data={totals:{totalTokens:512},profile:{today:'2026-12-31',plugins:[],activity:[{date:'2026-12-30',tokens:512}],peak:512,streak:1,bestStreak:1,runs:0,skillCount:0,skillUses:0}}
  const page=factory(()=>react,{useStats:()=>({data})})
  page.apply({get:()=>({selectPanel:id=>{active=id}}),slots:{inject:(_,fn)=>fn(),register:(meta,fn)=>{entry=meta;component=fn}}})
  const dispose=page.identify({local:true,user:{name:'甲',handle:'local'}})
  assert.ok(page.open())
  assert.equal(entry.name,'main')
  assert.equal(active,entry.key)
  const tree=component()
  const [hero,metrics,,heat]=tree.children[2].children[0].children
  assert.equal(hero.children[1].children[0],'甲')
  assert.equal(metrics.children[0].length,5)
  const cells=heat.type(heat.props).children[1].children[0].children[0]
  assert.equal(cells.length,368)
  assert.match(cells.at(-2).props['aria-label'],/512 Token/)
  const toolbar=tree.children[1]
  toolbar.type(toolbar.props).children[0].props.onClick()
  assert.equal(active,null)
  dispose()
})

