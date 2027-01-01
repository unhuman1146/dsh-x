import test from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {executeCore,coreEnv} from '../moyuan-process.js'

const run=(script,options)=>executeCore(process.execPath,tmpdir(),['-e',script],options)

test('Moyuan child receives only an isolated home and stdin, never parent credentials or argv text',async()=>{
  const original=process.env.MOYUAN_API_KEY
  process.env.MOYUAN_API_KEY='hidden'
  try{
    assert.equal(coreEnv(tmpdir()).MOYUAN_API_KEY,undefined)
    const input='你好\n一段有空格的内容 && $HOME --help'
    const out=JSON.parse(await run(
      'const body=require("fs").readFileSync(0,"utf8");console.log(JSON.stringify([body,process.argv,process.env.MOYUAN_HOME,process.env.MOYUAN_API_KEY]))',{input}))
    assert.equal(out[0],input)
    assert.ok(!JSON.stringify(out[1]).includes('你好'))
    assert.equal(out[2],tmpdir())
    assert.equal(out[3],null)
  }finally{
    if(original===undefined)delete process.env.MOYUAN_API_KEY
    else process.env.MOYUAN_API_KEY=original
  }
})

test('non-zero exits, missing executables and bounded process failures disclose no output',async()=>{
  await assert.rejects(run('console.error("sensitive");process.exit(1)'),e=>e.code==='failed'&&!e.message.includes('sensitive'))
  await assert.rejects(executeCore(join(tmpdir(),'missing-'+randomUUID()),tmpdir(),[]),{code:'missing'})
  await assert.rejects(run('console.log("x".repeat(256))',{maxBytes:64}),{code:'overflow'})
  await assert.rejects(run('setInterval(()=>{},10000)',{timeout:75}),{code:'timeout'})
  await assert.rejects(run('setInterval(()=>{},10000)',{signal:AbortSignal.timeout(75)}),{code:'cancelled'})
  await assert.rejects(run('process.exit(1)',{signal:AbortSignal.abort()}),{code:'cancelled'})
  await assert.rejects(executeCore('moyuan',tmpdir(),[]),{code:'path'})
})
