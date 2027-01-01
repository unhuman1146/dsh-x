import path from 'node:path'
import {createHash} from 'node:crypto'
import {lstat,readFile} from 'node:fs/promises'
import {runtimeFor} from './memory.js'
import {corePackages} from './core-release.js'
import {check,DogError} from './common.js'

// Only a locally provisioned Linux static executable can be sent to a new
// container. There is no client-supplied upload path or remote download URL.
export async function linuxCore(arch,root,packages=corePackages){
  if(!['x64','arm64'].includes(arch))return
  root??=runtimeFor('linux-'+arch)
  const directory=path.join(root,'linux-'+arch)
  const file=path.join(directory,'moyuan')
  const invalid='墨渊 Linux 核心版校验失败，请重新安装对应架构的静态程序。'
  let info
  try{info=await lstat(file)}catch(e){
    if(e.code==='ENOENT')return
    throw new DogError(invalid,503)
  }
  try{
    const stamp=await lstat(file+'.sha256')
    check((await lstat(directory)).isDirectory()&&info.isFile()&&info.size>64&&info.size<=64*1024*1024&&
      stamp.isFile()&&stamp.size<=192,invalid)
    const digest=(await readFile(file+'.sha256','utf8')).trim().split(/\s/)[0]
    const release=packages.find(p=>p.platform==='linux-'+arch)
    check(release&&info.size===release.binarySize&&digest===release.binaryHash,invalid)
    const bytes=await readFile(file)
    check(bytes.readUInt32BE(0)===0x7f454c46&&bytes[4]===2&&bytes[5]===1&&
      bytes.readUInt16LE(18)===(arch==='x64'?62:183)&&
      createHash('sha256').update(bytes).digest('hex')===digest,invalid)
    const notice=async name=>{
      const target=path.join(directory,name)
      const info=await lstat(target)
      check(info.isFile()&&info.size>0&&info.size<=131072,invalid)
      return readFile(target)
    }
    return {bytes,license:await notice('LICENSE'),notice:await notice('NOTICE'),thirdParty:await notice('THIRD-PARTY.md')}
  }catch{throw new DogError(invalid,503)}
}
