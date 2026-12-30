// The native credential provider serializes changes and keeps the grant out of
// settings, archives and browser responses. Session text stays in the DSH log.
const KEY = 'dsh-x/weixin-dot'
function empty() {
  return {sessionId:'', name:'', preferences:[], account:null, cursor:'', context:'',
    nextSeq:0, part:0, seen:[], replies:[], inFlight:null}
}

export class CompanionStore {
  constructor(credentials) {
    this.credentials = credentials
    this.value = empty()
    this.tail = credentials.readRecord(KEY).then(row => {
      if (row) this.value = {...empty(), ...row.payload}
    })
  }
  change(edit) {
    const write = this.tail.then(async () => {
      let committed
      await this.credentials.modifyRecord(KEY, row => {
        const previous = {...empty(), ...row?.payload}
        const next = structuredClone(previous)
        edit(next)
        committed = next
        if (JSON.stringify(next) === JSON.stringify(previous)) return undefined
        return {kind:'grant', payload:next}
      })
      this.value = committed
    })
    this.tail = write.catch(() => {})
    return write
  }
}

export function clearTransport(state) {
  Object.assign(state, {account:null,cursor:'',context:'',nextSeq:0,part:0,seen:[],replies:[],inFlight:null})
}
