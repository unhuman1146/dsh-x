import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const description = 'P 协议工作守则。写代码、执行命令、部署、改配置或提示词、回测、技术汇报时，先按索引读取适用条款。'

export function apply(ctx) {
  ctx.inject(['skills'], (host) => {
    host.skills.register({
      name: 'dsh-x-protocol',
      provider: 'dsh-x',
      source: 'bundled',
      description,
      content: readFileSync(new URL('./INDEX.md', import.meta.url), 'utf8'),
      resourceBase: { kind: 'directory', path: fileURLToPath(new URL('./', import.meta.url)) },
    })
  })
}
