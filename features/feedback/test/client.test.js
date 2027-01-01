import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {createFeedback} from '../client.js'

test('the feedback row stays next to the original questionnaire and restores its label on unmount',()=>{
  const states=[]
  let index,layout,closed=false,inserted=false
  const react={
    createElement:(type,props,...children)=>({type,props,children}),
    useState(initial){
      const i=index++
      if(!(i in states))states[i]=initial
      return [states[i],next=>{states[i]=next}]
    },
    useLayoutEffect:effect=>{layout=effect},
  }
  const factory=vm.runInNewContext('('+createFeedback+')')
  const Feedback=factory(name=>name==='react'?react:{createPortal:(element,parent)=>({element,parent})})
  const text={nodeType:3,nodeValue:'意见反馈'}
  const holder={setAttribute(){},remove(){inserted=false}}
  const original=()=>{}
  const native={
    textContent:text.nodeValue,onclick:original,childNodes:[],querySelectorAll:()=>[{childNodes:[]},{childNodes:[text]}],
    closest:()=>({after:el=>{inserted=el===holder}}),
  }
  const doc={createElement:()=>holder,body:{}}
  const mount={ownerDocument:doc,parentElement:{querySelectorAll:()=>[{textContent:'设置'},native]}}
  function render(target){
    index=0
    return Feedback({mount:target,button:{ownerDocument:doc},close:()=>{closed=true}}).children
  }
  render(mount)
  const dispose=layout()
  assert.equal(text.nodeValue,'DSH 官方反馈')
  assert.equal(native.onclick,original)
  assert.ok(inserted)
  const [row,dialog]=render(mount)
  assert.equal(dialog,null)
  assert.equal(row.parent,holder)
  assert.equal(row.element.children[1],'DSH·X 插件反馈')
  row.element.props.onClick({stopPropagation(){}})
  assert.equal(closed,true)
  dispose()
  assert.equal(text.nodeValue,'意见反馈')
  assert.equal(inserted,false)
  assert.equal(render(null)[1].parent,doc.body)
})
