import test from 'node:test'
import assert from 'node:assert/strict'
import {scheduleCommand,ownReminders} from '../../companion/schedule.js'
import {CloudReminders,nextDelivery} from '../cloud-reminders.js'

test('DSH 0.2 ReminderService takes sessionId first and deletes only its own tasks',async()=>{
  const tasks=[],deletes=[]
  const service={
    async create(sessionId,body,signal){
      const task={...body,id:'schedule-test-'+tasks.length,sessionId}
      assert.ok(signal)
      tasks.push(task)
      return task
    },
    async list({sessionId}){return tasks.filter(task=>task.sessionId===sessionId)},
    async delete(input){deletes.push(input);return {deleted:true}},
  }
  const signal=new AbortController().signal
  await scheduleCommand(service,'own','提醒','每天 09:23 喝水',signal)
  await scheduleCommand(service,'other','提醒','15分钟 检查',signal)
  assert.equal(tasks[0].daily.time,'09:23:00')
  assert.equal(tasks[1].after_seconds,900)
  assert.equal((await ownReminders(service,'own')).length,1)
  assert.match(await scheduleCommand(service,'own','取消提醒',tasks[1].id,signal),/没有/)
  assert.equal(deletes.length,0)
  await scheduleCommand(service,'own','取消提醒',tasks[0].id,signal)
  assert.deepEqual(deletes,[{sessionId:'own',id:'schedule-test-0'}])
})

test('cloud reminders run once per occurrence, catch up after restart and never cross session IDs',async()=>{
  let now=new Date(2025,4,3,8,0,0).getTime()
  const store={value:{},async change(fn){fn(this.value)}}
  const delivered=[]
  const session={id:'dog-cloud',ids:new Set(),async prompt(req){if(!this.ids.has(req.requestId))delivered.push(req);this.ids.add(req.requestId)}}
  const timers=new CloudReminders(store,session,()=>now)
  await scheduleCommand(timers,session.id,'提醒','20分钟 事情一')
  await scheduleCommand(timers,session.id,'提醒','每天 09:00 事情二')
  assert.equal((await ownReminders(timers,'foreign')).length,0)
  assert.equal((await timers.catalog()).length,2)
  await timers.deliver()
  assert.equal(delivered.length,0)
  now+=20*60000
  await timers.deliver()
  assert.equal(delivered.length,1)
  assert.equal(delivered[0].sessionId,session.id)
  assert.equal((await timers.catalog()).length,1)
  now+=4*24*3600000+3600000
  await timers.deliver();await timers.deliver()
  assert.equal(delivered.length,2)
  const [row]=await timers.catalog()
  assert.equal(new Date(row.scheduledAt).getHours(),9)
  assert.ok(Date.parse(row.scheduledAt)>now)
  assert.match(await scheduleCommand(timers,session.id,'取消提醒',row.id),/已取消/)
  assert.equal((await timers.catalog()).length,0)
  assert.throws(()=>nextDelivery({kind:'daily',daily:{time:'28:00:00'}},now),/时间无效/)
})
