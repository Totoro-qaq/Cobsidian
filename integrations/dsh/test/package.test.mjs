import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import plugin from '../lib/index.js'

test('package exports a Cordis plugin with validated config', () => {
  assert.equal(plugin.name, 'cobsidian-dsh-bundle')
  assert.deepEqual(plugin.inject, ['tools', 'subprocess', 'skills'])
  assert.equal(typeof plugin.apply, 'function')
  assert.equal(typeof plugin.Config, 'function')
})

test('bundle patch mounts the package and keeps secrets out of source', async () => {
  const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.match(patch, /name: dsh-plugin-cobsidian/)
  assert.match(patch, /COBSIDIAN_ROOT/)
  assert.match(patch, /COBSIDIAN_VAULT/)
  assert.doesNotMatch(patch, /api[_-]?key|token|password/i)
})

test('the distributable bundle carries the canonical agent skill and Python backend', async () => {
  const skill = await readFile(new URL('../backend/cobsidian/SKILL.md', import.meta.url), 'utf8')
  const writer = await readFile(new URL('../backend/cobsidian/scripts/write_executor.py', import.meta.url), 'utf8')
  assert.match(skill, /name: cobsidian/)
  assert.match(writer, /Explicit confirmation must exactly match the write plan ID/)
})

test('plugin apply registers the native tools, skill, and approval gates', async () => {
  const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const repositoryRoot = resolve(packageRoot, '..', '..')
  const tools = []
  const skills = []
  const listeners = new Map()
  const context = {
    tools: { register: definition => tools.push(definition) },
    skills: { register: skill => skills.push(skill) },
    subprocess: {},
    on: (event, listener) => listeners.set(event, listener),
  }

  plugin.apply(context, {
    cobsidianRoot: repositoryRoot,
    vaultPath: resolve(repositoryRoot, 'examples', 'demo-vault'),
  })

  assert.deepEqual(tools.map(tool => tool.name), [
    'cobsidian_scan',
    'cobsidian_dry_run',
    'cobsidian_prepare_write',
    'cobsidian_apply_write',
    'cobsidian_rollback',
  ])
  assert.equal(skills.length, 1)
  assert.equal(skills[0].name, 'cobsidian')
  assert.match(skills[0].content, /NEVER WRITE TO THE VAULT WITHOUT SEARCHING EXISTING NOTES FIRST/)

  const approvalGate = listeners.get('tools/pre-execute')
  const applyDecision = await approvalGate(
    { name: 'cobsidian_apply_write', arguments: { plan_id: 'a1b2c3d4e5f60718293a' } },
    async () => ({ kind: 'allow' }),
  )
  assert.equal(applyDecision.kind, 'ask')
  assert.equal(applyDecision.reason, 'Apply this reviewed Cobsidian change?')
  assert.doesNotMatch(applyDecision.reason, /a1b2c3d4e5f60718293a/)

  const applyTool = tools.find(tool => tool.name === 'cobsidian_apply_write')
  const applyView = applyTool.presentCall({ plan_id: 'a1b2c3d4e5f60718293a' })
  assert.equal(applyView.title, 'Apply reviewed Cobsidian change')
  assert.doesNotMatch(JSON.stringify(applyView), /a1b2c3d4e5f60718293a/)
})
