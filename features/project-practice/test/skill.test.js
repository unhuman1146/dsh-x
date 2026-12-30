import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../../../index.js'

const name = 'production-projects'

function install() {
  const skills = new Map()
  const sections = []
  const services = {
    skills: { register(definition) {
      assert.ok(!skills.has(definition.name))
      skills.set(definition.name, definition)
    } },
    systemPrompt: { section(definition) { sections.push(definition) } },
  }
  apply({
    effect() {},
    inject(deps, mount) {
      if (deps.every(dep => dep in services)) mount(services)
    },
  })
  return { skills, sections }
}

test('the plugin exposes the practice skill through the P index and keeps its chapters out of ordinary requests', () => {
  const { skills, sections } = install()
  const skill = skills.get(name)
  assert.ok(skill, 'missing from the installed plugin')
  assert.equal(skill.source, 'bundled')
  assert.equal(skill.provider, 'dsh-x')
  assert.ok(skills.get('dsh-x-protocol').content.includes(name))
  assert.ok(skill.content.includes('P 协议'))
  assert.ok(skill.description.length <= 100)
  assert.ok(skill.content.length <= 650)
  const context = { agent: { session: { snapshotEvents: () => [
    { type: 'user/message', data: { source: { kind: 'user' }, content: '把旧任务恢复后交给团队使用' } },
  ] } } }
  for (const section of sections) assert.equal(section.text(context), '')
})

test('each index link resolves to one separately readable chapter in the shipped skill directory', () => {
  const skill = install().skills.get(name)
  assert.ok(skill, 'missing from the installed plugin')
  assert.equal(skill.resourceBase.kind, 'directory')
  const dir = skill.resourceBase.path
  const file = readFileSync(path.join(dir, 'SKILL.md'), 'utf8').replaceAll('\r\n', '\n')
  assert.ok(file.includes('name: ' + skill.name + '\n'))
  assert.ok(file.includes('description: ' + skill.description + '\n'))
  assert.equal(file.slice(file.indexOf('\n---\n', 4) + 5).trim(), skill.content)
  const links = [...skill.content.matchAll(/\]\((references\/[a-z-]+\.md)\)/g)].map(match => match[1])
  const files = readdirSync(path.join(dir, 'references')).map(file => 'references/' + file)
  assert.deepEqual(links.toSorted(), files.toSorted())
  for (const link of links) {
    const chapter = readFileSync(path.join(dir, link), 'utf8').trim()
    assert.ok(chapter.startsWith('# '))
    assert.ok(!skill.content.includes(chapter))
  }
})
