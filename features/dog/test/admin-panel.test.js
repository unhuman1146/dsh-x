import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as pause} from 'node:timers/promises'
import {createDogPanels} from '../panels.js'

// Exercise the built-in React component's actions without a running Desktop
// profile, microphone, cloud connection, or browser dependencies.
test('management panel requires explicit grant, supports reducing permissions, opening an original chat and revoke',async()=>{
  const hooks=[],effects=[]
  let cursor=0,granted=false,opened=''
  const requests=[]
  const React={
    createElement:(type,props,...children)=>({type,props:props||{},children:children.flat()}),
    useState(first){const k=cursor++;if(!(k in hooks))hooks[k]=first;return [hooks[k],value=>{hooks[k]=value}]},
    useRef(first){const k=cursor++;return hooks[k]??={current:first}},
    useEffect(fn){effects.push(fn)}
  }
  const Panel=createDogPanels(React,{icon:()=>null})
  const props={view:'admin',go(){},state:{sessionId:'local'},openNative:id=>{opened=id},
    async query(route,signal,body){
      assert.equal(route,'admin')
      requests.push(body)
      if(body.action==='grant')granted=true
      if(body.action==='revoke')granted=false
      return {enabled:granted,active:granted,scopes:granted?['sessions','watch','control','history','dispatch']:[],
        items:[{id:'example',title:'测试会话',status:'空闲'}],tracked:0}
    }}
  function walk(element){
    return element?.children?[element,...element.children.flatMap(walk)]:[]
  }
  const component=walk(Panel(props)).find(e=>typeof e.type==='function')
  let tree
  function render(){
    cursor=0;effects.length=0
    tree=walk(component.type(component.props))
  }
  function click(label){
    const element=tree.find(e=>e.type==='button'&&e.children.includes(label))
    assert.ok(element&&!element.props.disabled,'missing action '+label)
    return element.props.onClick()
  }
  render()
  const close=effects[0]()
  try{
    await pause();render()
    click('查看并设置权限');render()
    assert.equal(requests.length,1)
    const boxes=tree.filter(e=>e.type==='input'&&e.props.type==='checkbox')
    assert.equal(boxes.length,6)
    assert.ok(boxes.every(b=>b.props.checked))
    boxes.at(-1).props.onChange({target:{checked:false}});render()
    await click('确认所选权限');render()
    assert.equal(requests.at(-1).confirm,true)
    assert.ok(!requests.at(-1).scopes.includes('linux'))
    tree.find(e=>e.props['aria-pressed']===false).props.onClick();render()
    click('打开原会话')
    assert.equal(opened,'example')
    await click('全部撤销');render()
    assert.equal(requests.at(-1).action,'revoke')
    assert.ok(tree.some(e=>e.children.includes('查看并设置权限')))
  }finally{close()}
})
