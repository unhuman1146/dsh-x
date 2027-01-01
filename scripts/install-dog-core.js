// Offline installer. Accept only the pinned text-only packages.
// The input may also be a pipe, so no archive or entire repository is staged.
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createReadStream,existsSync,realpathSync} from 'node:fs'
import {lstat,mkdir,mkdtemp,readFile,rename,rmdir,unlink,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {inflateRawSync} from 'node:zlib'
import {runtimeRoot} from '../features/dog/memory.js'
import {corePackages,coreRelease,originalWindowsPackage,originalWindowsSize,windowsPatchDigest} from '../features/dog/core-release.js'

const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const limit=Math.max(originalWindowsSize,...corePackages.map(a=>a.size))
export async function readCorePackage(source){
  let count=0
  const chunks=[]
  for await(const buf of source){
    count+=buf.length
    if(count>limit)throw new Error('程序包超出本版大小范围。')
    chunks.push(buf)
  }
  const bytes=Buffer.concat(chunks)
  const hash=digest(bytes)
  if(hash===originalWindowsPackage)
    throw new Error('此版在 Windows 上无法给记忆库加锁，请使用 v0.1.1 的 Dog 文件锁兼容包。')
  const spec=corePackages.find(p=>p.sha256===hash&&p.size===count)
  if(!spec)throw new Error('请提供已核验的墨渊 v'+coreRelease+' 核心版程序包。')
  return {spec,bytes}
}

// Windows bsdtar requires a seekable input for ZIP archives. The pinned ZIP
// fits in memory and has a classic central directory (no split volumes/ZIP64).
// Read exactly the requested members, never extract paths from the archive.
export function zipReader(bytes){
  const end=bytes.lastIndexOf(Buffer.from([0x50,0x4b,5,6]))
  const invalid=()=>{throw new Error('ZIP 目录不完整。')}
  if(end<0||end+22>bytes.length||end+22+bytes.readUInt16LE(end+20)!==bytes.length)invalid()
  const rows=new Map()
  let head=bytes.readUInt32LE(end+16)
  const count=bytes.readUInt16LE(end+10)
  if(count>1024||head+bytes.readUInt32LE(end+12)!==end)invalid()
  for(let i=0;i<count;i++){
    if(head+46>end||bytes.readUInt32LE(head)!==0x02014b50)invalid()
    const length=bytes.readUInt16LE(head+28)
    const name=bytes.toString('utf8',head+46,head+46+length)
    if(rows.has(name))invalid()
    rows.set(name,head)
    head+=46+length+bytes.readUInt16LE(head+30)+bytes.readUInt16LE(head+32)
  }
  if(head!==end)invalid()
  return (name,max)=>{
    if(!name)return [...rows.keys()]
    const entry=rows.get(name)
    if(entry===undefined||bytes.readUInt16LE(entry+8)&1)invalid()
    const offset=bytes.readUInt32LE(entry+42)
    if(offset+30>end||bytes.readUInt32LE(offset)!==0x04034b50)invalid()
    const start=offset+30+bytes.readUInt16LE(offset+26)+bytes.readUInt16LE(offset+28)
    const stop=start+bytes.readUInt32LE(entry+20)
    const method=bytes.readUInt16LE(entry+10)
    const size=bytes.readUInt32LE(entry+24)
    if(stop>end||size>max||![0,8].includes(method))invalid()
    const data=bytes.subarray(start,stop)
    const output=method===8?inflateRawSync(data,{maxOutputLength:max}):data
    if(output.length!==size)invalid()
    return output
  }
}

function tarReader(spec,bytes){
  const windows=process.platform==='win32'
  const tar=windows?path.join(process.env.SystemRoot,'System32','tar.exe'):'/usr/bin/tar'
  return name=>{
    const args=name?['-xOzf','-',name]:['-tzf','-']
    const result=spawnSync(tar,args,{input:bytes,windowsHide:true,shell:false,timeout:30000,
      maxBuffer:name?spec.binarySize+65536:131072,env:{...process.env,TAR_OPTIONS:''}})
    if(result.status!==0)throw new Error('无法读取核心程序包，请检查系统 tar 工具。')
    return name?result.stdout:result.stdout.toString('utf8').split(/\r?\n/)
  }
}

function unpack(spec,bytes){
  const read=spec.file.endsWith('.zip')?zipReader(bytes):tarReader(spec,bytes)
  const entries=read()
  function file(name,max){
    const matching=entries.filter(item=>item.split('/').at(-1)===name)
    if(matching.length!==1||!/^(?:\.\/)?[a-zA-Z0-9_+./-]+$/.test(matching[0])||matching[0].includes('..')||/^[/-]/.test(matching[0]))
      throw new Error('核心程序包清单异常。')
    const data=read(matching[0],max)
    if(!data.length||data.length>max)throw new Error('核心程序包文件大小异常。')
    return data
  }
  const name=spec.platform.startsWith('win32-')?'moyuan.exe':'moyuan'
  const program=file(name,spec.binarySize)
  if(program.length!==spec.binarySize||digest(program)!==spec.binaryHash)throw new Error('核心程序校验失败。')
  const patch=spec.platform==='win32-x64'?file('windows-lock.patch',16384):null
  if(patch&&digest(patch)!==windowsPatchDigest)throw new Error('Windows 兼容补丁校验失败。')
  return {LICENSE:file('LICENSE',131072),NOTICE:file('NOTICE',131072),'THIRD-PARTY.md':file('THIRD-PARTY.md',131072),
    ...patch&&{'windows-lock.patch':patch},[name+'.sha256']:Buffer.from(spec.binaryHash+'\n'),[name]:program}
}

export async function installCore(source,root=runtimeRoot()){
  const {spec,bytes}=await readCorePackage(source)
  const contents=unpack(spec,bytes)
  const base=path.resolve(root)
  const dest=path.join(base,spec.platform)
  if(path.dirname(dest)!==base)throw new Error('无效的平台目录。')
  await mkdir(base,{recursive:true,mode:0o700})
  const installed=await lstat(dest).catch(error=>{
    if(error.code!=='ENOENT')throw error
  })
  if(installed){
    if(!installed.isDirectory())throw new Error('目标目录不可用。')
    for(const [name,data] of Object.entries(contents)){
      const target=path.join(dest,name)
      const info=await lstat(target).catch(()=>undefined)
      if(!info?.isFile()||info.size!==data.length||!(await readFile(target)).equals(data))
        throw new Error('已有不同的运行时，未覆盖任何文件。')
    }
    return {platform:spec.platform,installed:false}
  }
  const tmp=await mkdtemp(path.join(base,'.install-'))
  if(path.dirname(tmp)!==base)throw new Error('临时目录无效。')
  try{
    for(const [name,data] of Object.entries(contents)){
      await writeFile(path.join(tmp,name),data,{flag:'wx',mode:name==='moyuan'||name==='moyuan.exe'?0o700:0o600})
    }
    await rename(tmp,dest)
  }catch(error){
    for(const name of Object.keys(contents))await unlink(path.join(tmp,name)).catch(()=>{})
    await rmdir(tmp).catch(()=>{})
    throw error
  }
  return {platform:spec.platform,installed:true}
}

if(process.argv[1]&&existsSync(process.argv[1])&&pathToFileURL(realpathSync(process.argv[1])).href===import.meta.url){
  try{
    const input=process.argv[2]
    if(!input||process.argv.length!==3)throw new Error('用法  node scripts/install-dog-core.js <核心版程序包或 ->')
    const result=await installCore(input==='-'?process.stdin:createReadStream(input))
    console.log('Moyuan '+coreRelease+'+core '+result.platform+(result.installed?' 已安装':' 已验证'))
  }catch(e){
    console.error(e.code?'无法读取程序包或写入运行时目录。':e.message)
    process.exitCode=1
  }
}
