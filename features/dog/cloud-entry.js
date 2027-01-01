// Entrypoint for the isolated image only. The desktop never imports this file.
import {readFile,writeFile} from 'node:fs/promises'
import {createCloud} from './cloud-runtime.js'

const file='/data/config.json'
if(process.argv[2]==='init'){
  let text=''
  for await(const buf of process.stdin)text+=buf
  const config=JSON.parse(text)
  if(!config.admin||(!config.model?.url&&config.model?.pending!==true)||!config.port)throw new Error('Invalid configuration')
  await writeFile(file,JSON.stringify(config),{flag:'wx',mode:0o600})
}else{
  const config=JSON.parse(await readFile(file,'utf8'))
  if(config.timeZone)process.env.TZ=config.timeZone
  const app=await createCloud('/data',config)
  await app.start()
  for(const signal of ['SIGTERM','SIGINT'])process.once(signal,async()=>{
    await app.close()
    process.exit()
  })
}
