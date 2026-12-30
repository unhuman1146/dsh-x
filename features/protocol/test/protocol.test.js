import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { apply } from '../index.js'

test('skill discovery stays compact and the index addresses the exact archived text', () => {
  let skill
  apply({ inject(names, mount) {
    assert.deepEqual(names, ['skills'])
    mount({ skills: { register(definition) { skill = definition } } })
  } })
  const bytes = readFileSync(new URL('../protocol.txt', import.meta.url))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'b2e887b833f6874b357838af738b69c2984249a2d87c71928454293af339d08b')
  const lines = bytes.toString('utf8').trimEnd().split(/\r?\n/)
  assert.ok(skill.description.length < 100)
  assert.ok(skill.content.length < 1600)
  const rows = [...skill.content.matchAll(/^\| ([^|]+?) \| [^|]+ \| (\d+) \| (\d+) \|$/gm)]
  assert.equal(rows.length, 17)
  let end = 0
  for (const [, id, offset, limit] of rows) {
    assert.equal(Number(offset), end + 1)
    end += Number(limit)
    const section = lines.slice(Number(offset) - 1, end)
    if (id !== '导言') assert.ok(section.slice(0, 5).some(line => line.includes(id)), id)
  }
  assert.equal(end, 610)
})
