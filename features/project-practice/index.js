import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export function apply(ctx) {
  ctx.inject(['skills'], host => {
    const directory = new URL('../../skills/production-projects/', import.meta.url)
    const file = readFileSync(new URL('SKILL.md', directory), 'utf8')
    // The bundled entry has two single-line fields. Keep discovery and standalone use in sync.
    const entry = /^---\r?\nname: ([a-z0-9-]+)\r?\ndescription: ([^\r\n]+)\r?\n---\r?\n([\s\S]*)$/.exec(file)
    if (!entry) throw new Error('Invalid bundled project practice SKILL.md')
    const [, name, description, content] = entry
    host.skills.register({
      name, description, content: content.trim(),
      provider: 'dsh-x', source: 'bundled',
      resourceBase: { kind: 'directory', path: fileURLToPath(directory) },
    })
  })
}
