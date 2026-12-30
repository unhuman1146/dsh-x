// Profile metrics share the host's cached read. Only numeric aggregates and
// known display IDs go to the page, never skill arguments or conversation text.
import {totalOf} from './usage-fold.js'

const toolGroups = [
  ['computer', /^(?:cua(?:_|$)|computer_use$)/],
  ['video', /^lec_video_/],
  ['image', /^relay_image_/],
  ['document', /^document_(?:render|convert|inspect|extract)/],
  ['web', /^web_(?:search|fetch)$/],
  ['timeline', /^timeline_/],
  ['plugins', /^plugin_manager$/],
  ['team', /^(?:subagent|list_agents|wait_agent|send_message|list_subagent_models)$/],
  ['schedule', /^schedule_/],
]
const effortIds = new Set(['off','minimal','low','medium','high','xhigh','max','default','fast'])
function increment(map, key) { map.set(key, (map.get(key) || 0) + 1) }

export function profileCollector() {
  const plugins = new Map(), skills = new Set(), efforts = new Map()
  let skillUses = 0, runs = 0, fastRuns = 0, longest = null
  function add(events) {
    if (!Array.isArray(events)) return
    let active, selection
    const calls = new Set()
    function finish() {
      if (active?.ran) {
        runs++
        const effort = active.effort || 'default'
        if (effort === 'fast') fastRuns++
        else increment(efforts, effort)
      }
      active = null
    }
    for (const event of events) {
      if (!event?.data) continue
      const {type, data, time} = event
      if (type === 'model/selection') {
        selection = data.reasoningEffort
      } else if (type === 'turn/start') {
        finish()
        active = {id:data.turn, start:time}
      } else if (type === 'request/header' && active && !active.ran) {
        const raw = data.header?.config?.reasoningEffort ?? selection
        const id = typeof raw === 'string' ? raw.toLowerCase() : ''
        active.effort = /^fast[-_ ]?mode$/.test(id) ? 'fast' : effortIds.has(id) ? id : 'default'
        active.ran = true
      } else if (type === 'turn/end' && active?.id === data.turn && active) {
        if (Number.isFinite(time) && Number.isFinite(active.start) && time >= active.start) {
          longest = Math.max(longest ?? 0, time - active.start)
        }
        finish()
      } else if (type === 'tool/call' || type === 'tool/ptc-dispatch-start') {
        const id = data.subCallId ?? data.callId
        if (id != null && calls.has(id)) continue
        if (id != null) calls.add(id)
        const name = data.name ?? data.toolName
        if (typeof name !== 'string') continue
        if (name === 'skill') {
          let args = data.arguments ?? data.args
          if (typeof args === 'string') {
            try { args = JSON.parse(args) } catch { continue }
          }
          if (typeof args?.name === 'string' && args.name.trim()) {
            skills.add(args.name.trim())
            skillUses++
          }
        } else {
          const group = toolGroups.find(([,pattern]) => pattern.test(name))
          if (group) increment(plugins, group[0])
        }
      }
    }
    finish()
  }
  function snapshot(days, today) {
    const activity = Array.from(days, ([date, buckets]) => ({date, tokens:totalOf(buckets)}))
      .filter(row => row.tokens > 0 && row.date <= today)
      .sort((a,b) => a.date.localeCompare(b.date))
    // Convert calendar dates, not local timestamps, to day ordinals (DST).
    const ordinal = date => Date.parse(date+'T00:00:00Z')/86400000
    let previous, streak = 0, best = 0, peak = 0
    for (const row of activity) {
      peak = Math.max(peak, row.tokens)
      const day = ordinal(row.date)
      streak = day === previous + 1 ? streak + 1 : 1
      previous = day
      best = Math.max(best, streak)
    }
    const top = [...efforts].sort((a,b)=>b[1]-a[1])[0]
    return {
      today, activity, peak, longestMs:longest, bestStreak:best,
      streak:previous >= ordinal(today)-1 ? streak : 0,
      plugins:[...plugins].sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0])).slice(0,6)
        .map(([id, count])=>({id,count})),
      runs, fastRuns, effort:top ? {id:top[0],count:top[1]} : null,
      skillCount:skills.size, skillUses,
    }
  }
  return {add,snapshot}
}

