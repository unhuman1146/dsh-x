import assert from 'node:assert/strict'
import {test} from 'node:test'
import {deflateRawSync} from 'node:zlib'
import {readFile,mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {checkPackagedBinary,runtimeFor} from '../memory.js'
import {createHash} from 'node:crypto'
import {readCorePackage,zipReader} from '../../../scripts/install-dog-core.js'
import {corePackages,originalWindowsPackage,originalWindowsSize,windowsPatchDigest} from '../core-release.js'

// Minimal central-directory fixture. No dependency on a Windows shell,
// Python, administrator rights, local release artifacts or a temporary file.
function sample(entries){
  const content=[],directory=[]
  let offset=0
  for(const [key,plain,method] of entries){
    const name=Buffer.from(key),body=method?deflateRawSync(plain):plain
    const local=Buffer.alloc(30),central=Buffer.alloc(46)
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(method,8)
    local.writeUInt32LE(body.length,18)
    local.writeUInt32LE(plain.length,22)
    local.writeUInt16LE(name.length,26)
    central.writeUInt32LE(0x02014b50)
    central.writeUInt16LE(method,10)
    central.writeUInt32LE(body.length,20)
    central.writeUInt32LE(plain.length,24)
    central.writeUInt16LE(name.length,28)
    central.writeUInt32LE(offset,42)
    content.push(local,name,body)
    directory.push(central,name)
    offset+=local.length+name.length+body.length
  }
  const end=Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(entries.length,8)
  end.writeUInt16LE(entries.length,10)
  end.writeUInt32LE(Buffer.concat(directory).length,12)
  end.writeUInt32LE(offset,16)
  return Buffer.concat([...content,...directory,end])
}

test('release binaries take priority by platform and must match the pinned digest before launch',async t=>{
  const root=await mkdtemp(join(tmpdir(),'dog-packaged-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const platform='win32-x64',bin=join(root,platform,'moyuan.exe')
  assert.equal(runtimeFor(platform,root,'external'),'external')
  await mkdir(join(root,platform))
  assert.equal(runtimeFor(platform,root,'external'),root)
  assert.equal(runtimeFor('linux-x64',root,'external'),'external')
  const spec={binarySize:4,binaryHash:createHash('sha256').update('good').digest('hex')}
  await writeFile(bin,'good')
  await checkPackagedBinary(bin,spec)
  await writeFile(bin,'fake')
  await assert.rejects(checkPackagedBinary(bin,spec),/校验失败/)
})

test('in-memory ZIP handles binary, stored and deflated members and rejects inconsistent sizes',()=>{
  const program=Buffer.from(Array.from({length:131072},(_,i)=>i%256))
  const entries=[['core/moyuan.exe',program,8],['core/LICENSE',Buffer.from('example'),0]]
  const archive=sample(entries)
  const read=zipReader(archive)
  assert.deepEqual(read(),entries.map(e=>e[0]))
  assert.deepEqual(read(entries[0][0],program.length),program)
  assert.equal(read(entries[1][0],7).toString(),'example')
  assert.throws(()=>read(entries[0][0],program.length-1),/ZIP/)
  assert.throws(()=>read('missing',30),/ZIP/)
  assert.throws(()=>zipReader(archive.subarray(0,-1)),/ZIP/)
  assert.throws(()=>zipReader(sample([entries[0],entries[0]])),/ZIP/)
})

test('only a verified text-only core package may pass to the unpacker',async()=>{
  const archive=sample([['moyuan.exe',Buffer.from('not a program'),8]])
  await assert.rejects(readCorePackage([archive.subarray(0,1),archive.subarray(1)]),/已核验/)
  let advanced=false
  async function* oversized(){
    const chunk=Buffer.alloc(65536)
    for(let bytes=0;bytes<=Math.max(originalWindowsSize,...corePackages.map(p=>p.size));bytes+=chunk.length)yield chunk
    advanced=true
  }
  await assert.rejects(readCorePackage(oversized()),/超出/)
  assert.equal(advanced,false)
  assert.equal(new Set(corePackages.map(p=>p.platform)).size,corePackages.length)
  for(const p of corePackages){
    assert.match(p.file,/^moyuan-core-/)
    assert.match(p.binaryHash,/^[a-f0-9]{64}$/)
    assert.match(p.sha256,/^[a-f0-9]{64}$/)
  }
})

test('Windows compatibility archive is distinct from the original and pins the source patch',async()=>{
  const file=new URL('../../../scripts/patches/moyuan-core-0.1.1-windows-lock.patch',import.meta.url)
  const patch=await readFile(file)
  assert.equal(createHash('sha256').update(patch).digest('hex'),windowsPatchDigest)
  const win=corePackages.find(p=>p.platform==='win32-x64')
  assert.notEqual(win.sha256,originalWindowsPackage)
  assert.match(win.file,/dog-lock1\.zip$/)
  assert.deepEqual(patch.toString().split('\n').filter(line=>line.startsWith('+++ ')),[
    '+++ b/crates/moyuan-store/src/lock.rs','+++ b/crates/moyuan/src/audit.rs',
  ])
})
