import { cp, rm } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = resolve(packageRoot, '..', '..', 'skills', 'cobsidian')
const destination = resolve(packageRoot, 'backend', 'cobsidian')

await rm(destination, { recursive: true, force: true })
await cp(source, destination, {
  recursive: true,
  filter: path => !path.includes('__pycache__') && !path.endsWith('.pyc'),
})
