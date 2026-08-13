import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type { SubprocessOutputReader } from '@deepseek-ai/dsh-subprocess'
import type {} from '@deepseek-ai/dsh-skill'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-tools'

export const name = 'cobsidian-dsh-bundle'
export const inject = ['tools', 'subprocess', 'skills']

const OUTPUT_MAX_BYTES = 2 * 1024 * 1024
const DEFAULT_TIMEOUT_MS = 120_000
const DEFAULT_GRACE_MS = 3_000

const MODES = ['learning', 'project', 'review', 'comparison', 'index', 'capture', 'dissection'] as const
const DEPTHS = ['quick', 'standard', 'deep'] as const
const GRANULARITIES = ['single-note', 'multi-note', 'append', 'report-only'] as const
const EVIDENCE_LEVELS = ['conversation', 'source-grounded', 'verified'] as const

export interface Config {
  cobsidianRoot?: string
  vaultPath?: string
  configPath?: string
  statePath?: string
  pythonCommand?: string
  timeoutMs?: number
  maxOutputBytes?: number
}

export const Config: Schema<Config> = Schema.object({
  cobsidianRoot: Schema.string(),
  vaultPath: Schema.string(),
  configPath: Schema.string(),
  statePath: Schema.string(),
  pythonCommand: Schema.string().default('python3'),
  timeoutMs: Schema.number().default(DEFAULT_TIMEOUT_MS),
  maxOutputBytes: Schema.number().default(OUTPUT_MAX_BYTES),
})

export interface ToolEnvelope {
  status: 'success' | 'warning' | 'error'
  summary: string
  next_actions: string[]
  artifacts: string[]
  data: JsonValue
}

interface ResolvedConfig {
  runtimeRoot: string
  skillRoot: string
  statePath: string
  vaultPath?: string
  configPath?: string
  pythonCommand: string
  timeoutMs: number
  maxOutputBytes: number
}

interface RunnerContext {
  subprocess: Context['subprocess']
}

function assertPositiveFinite(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive finite number`)
}

function requireAbsolutePath(name: string, value: string): string {
  if (!isAbsolute(value)) throw new Error(`${name} must be an absolute path`)
  return resolve(value)
}

function resolveConfig(config: Config): ResolvedConfig {
  const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const sourceRoot = config.cobsidianRoot === undefined
    ? undefined
    : requireAbsolutePath('cobsidianRoot', config.cobsidianRoot)
  const runtimeRoot = sourceRoot ?? packageRoot
  const skillRoot = sourceRoot === undefined
    ? join(packageRoot, 'backend', 'cobsidian')
    : join(sourceRoot, 'skills', 'cobsidian')
  const statePath = config.statePath === undefined
    ? join(homedir(), '.dsh', 'cobsidian')
    : requireAbsolutePath('statePath', config.statePath)
  const pythonCommand = config.pythonCommand ?? 'python3'
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxOutputBytes = config.maxOutputBytes ?? OUTPUT_MAX_BYTES
  assertPositiveFinite('timeoutMs', timeoutMs)
  assertPositiveFinite('maxOutputBytes', maxOutputBytes)
  if (pythonCommand.includes('/') && !isAbsolute(pythonCommand)) {
    throw new Error('pythonCommand must be a bare executable name or an absolute path')
  }
  if (config.vaultPath === undefined && config.configPath === undefined) {
    throw new Error('Configure vaultPath or configPath before loading the Cobsidian bundle')
  }
  return {
    runtimeRoot,
    skillRoot,
    statePath,
    pythonCommand,
    timeoutMs,
    maxOutputBytes,
    ...(config.vaultPath === undefined ? {} : { vaultPath: requireAbsolutePath('vaultPath', config.vaultPath) }),
    ...(config.configPath === undefined ? {} : { configPath: requireAbsolutePath('configPath', config.configPath) }),
  }
}

function scriptPath(config: ResolvedConfig, script: string): string {
  const scriptsRoot = resolve(config.skillRoot, 'scripts')
  const candidate = resolve(scriptsRoot, script)
  const rel = relative(scriptsRoot, candidate)
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`Cobsidian script escapes the configured root: ${script}`)
  }
  return candidate
}

function vaultArguments(config: ResolvedConfig): string[] {
  return config.vaultPath !== undefined
    ? [config.vaultPath]
    : ['--config', config.configPath as string]
}

function finalOutput(reader: SubprocessOutputReader | undefined, stream: string): string {
  if (reader === undefined) throw new Error(`Cobsidian subprocess did not expose collected ${stream}`)
  const output = reader.readFrom(0)
  if (output.lossy) throw new Error(`Cobsidian ${stream} exceeded the configured output limit`)
  return output.text
}

function parseJsonObject(text: string): Record<string, JsonValue> {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    throw new Error(`Cobsidian returned invalid JSON: ${String(error)}`)
  }
  if (value === null || Array.isArray(value) || typeof value !== 'object') {
    throw new Error('Cobsidian returned a non-object JSON result')
  }
  return value as Record<string, JsonValue>
}

async function runJson(
  ctx: RunnerContext,
  config: ResolvedConfig,
  script: string,
  args: readonly string[],
  signal: AbortSignal,
  acceptedNonzeroStatuses: readonly string[] = [],
): Promise<Record<string, JsonValue>> {
  const executable = await ctx.subprocess.resolveExecutable(config.pythonCommand, undefined, signal)
  const handle = ctx.subprocess.spawn({
    argv: [executable, scriptPath(config, script), ...args, '--json'],
    cwd: config.runtimeRoot,
    stdio: {
      stdin: 'ignore',
      stdout: { maxBytes: config.maxOutputBytes },
      stderr: { maxBytes: config.maxOutputBytes },
    },
    graceMs: DEFAULT_GRACE_MS,
    signal,
  })
  const outcome = await handle.done
  const stdout = finalOutput(handle.collected.stdout, 'stdout')
  const stderr = finalOutput(handle.collected.stderr, 'stderr').trim()
  let data: Record<string, JsonValue> | undefined
  if (stdout.trim()) {
    try {
      data = parseJsonObject(stdout)
    } catch (error) {
      if (outcome.exitCode === 0) throw error
    }
  }
  if (outcome.exitCode !== 0) {
    if (data !== undefined) {
      const status = data.status
      if (typeof status === 'string' && acceptedNonzeroStatuses.includes(status)) return data
    }
    const detail = stderr || stdout.trim() || `exit ${String(outcome.exitCode ?? outcome.signal)}`
    throw new Error(`Cobsidian command failed: ${detail}`)
  }
  return data ?? parseJsonObject(stdout)
}

function envelope(
  summary: string,
  data: JsonValue,
  nextActions: string[] = [],
  artifacts: string[] = [],
  status: ToolEnvelope['status'] = 'success',
): ToolEnvelope {
  return { status, summary, next_actions: nextActions, artifacts, data }
}

const envelopeSchema = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['success', 'warning', 'error'], required: true },
    summary: { type: 'string', required: true },
    next_actions: { type: 'array', items: { type: 'string' }, required: true },
    artifacts: { type: 'array', items: { type: 'string' }, required: true },
    data: { type: 'json', required: true },
  },
  additionalProperties: false,
} as const

function renderEnvelope(_args: unknown, value: ToolEnvelope) {
  return [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }]
}

function planPath(config: ResolvedConfig, planId: string): string {
  if (!/^[a-f0-9]{20}$/.test(planId)) throw new Error('plan_id must be the 20-character ID returned by prepare')
  return join(config.statePath, 'plans', `${planId}.json`)
}

function transactionPath(config: ResolvedConfig, transactionId: string): string | undefined {
  if (!/^[a-f0-9]{20}$/.test(transactionId)) {
    throw new Error('transaction_id must be the 20-character ID returned by apply')
  }
  return config.vaultPath === undefined
    ? undefined
    : join(config.vaultPath, '.cobsidian', 'transactions', transactionId)
}

async function withPrivateInput<T>(config: ResolvedConfig, content: string, run: (path: string) => Promise<T>): Promise<T> {
  const directory = join(config.statePath, 'inputs')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  await chmod(directory, 0o700)
  const path = join(directory, `input-${Date.now()}-${process.pid}-${randomUUID()}.md`)
  await writeFile(path, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
  try {
    return await run(path)
  } finally {
    await rm(path, { force: true })
  }
}

export function apply(ctx: Context, inputConfig: Config): void {
  const config = resolveConfig(inputConfig)

  const skillPath = join(config.skillRoot, 'SKILL.md')
  const skillSource = readFileSync(skillPath, 'utf8')
  const skillContent = skillSource.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
  ctx.skills.register({
    name: 'cobsidian',
    description: 'Organize, compare, review, map, or dissect material into a linked Obsidian or Markdown knowledge base with previewed and rollbackable writes.',
    source: 'dsh-plugin-cobsidian',
    resourceBase: { kind: 'directory', path: config.skillRoot },
    path: skillPath,
    content: skillContent,
  })

  ctx.on('tools/pre-execute', async (exec, next) => {
    if (exec.name === 'cobsidian_apply_write') {
      const planId = (exec.arguments as { plan_id?: unknown }).plan_id
      return { kind: 'ask', reason: `Apply the exact Cobsidian plan previewed as ${String(planId)}.` }
    }
    if (exec.name === 'cobsidian_rollback') {
      const transactionId = (exec.arguments as { transaction_id?: unknown }).transaction_id
      return { kind: 'ask', reason: `Roll back the exact Cobsidian transaction ${String(transactionId)}.` }
    }
    return next()
  })

  ctx.tools.register(defineTool({
    name: 'cobsidian_scan',
    description: 'Read the configured Obsidian vault and return its note identities. This never writes.',
    parameters: {},
    output: { schema: envelopeSchema, render: renderEnvelope },
    timeoutMs: config.timeoutMs,
    async execute(_args, exec) {
      const data = await runJson(ctx, config, 'scan_vault.py', vaultArguments(config), exec.signal)
      const noteCount = typeof data.note_count === 'number' ? data.note_count : 0
      return envelope(`Scanned ${noteCount} notes without writing.`, data)
    },
    presentCall: () => ({ card: 'generic', title: 'Scan Cobsidian vault', kind: 'search' }),
  }))

  ctx.tools.register(defineTool({
    name: 'cobsidian_dry_run',
    description: 'Plan a Cobsidian knowledge operation after scanning existing notes. Returns create, append, or blocked and never writes.',
    parameters: {
      topic: { type: 'string', required: true, description: 'Target note topic or title.' },
      text: { type: 'string', description: 'Source material used only for planning.' },
      mode: { type: 'string', enum: MODES, description: 'Optional explicit Cobsidian mode.' },
      depth: { type: 'string', enum: DEPTHS },
      granularity: { type: 'string', enum: GRANULARITIES },
      evidence: { type: 'string', enum: EVIDENCE_LEVELS },
      source_read_completed: { type: 'boolean' },
      verification_completed: { type: 'boolean' },
    },
    output: { schema: envelopeSchema, render: renderEnvelope },
    timeoutMs: config.timeoutMs,
    async execute(args, exec) {
      if (!args.topic.trim()) throw new Error('topic must be non-empty')
      const argv = [...vaultArguments(config), '--topic', args.topic, '--capability-level', 'filesystem-only']
      if (args.text !== undefined) {
        return withPrivateInput(config, args.text, async (path) => {
          const privateArgv = [...argv, '--file', path]
          if (args.mode !== undefined) privateArgv.push('--mode', args.mode, '--mode-explicit')
          if (args.depth !== undefined) privateArgv.push('--depth', args.depth)
          if (args.granularity !== undefined) privateArgv.push('--granularity', args.granularity)
          if (args.evidence !== undefined) privateArgv.push('--evidence', args.evidence)
          if (args.source_read_completed === true) privateArgv.push('--source-read-completed')
          if (args.verification_completed === true) privateArgv.push('--verification-completed')
          const data = await runJson(ctx, config, 'dry_run.py', privateArgv, exec.signal)
          const decision = data.decision as Record<string, JsonValue> | undefined
          const action = typeof decision?.action === 'string' ? decision.action : 'unknown'
          const target = typeof decision?.target_note === 'string' ? decision.target_note : 'unknown target'
          return envelope(
            `Dry run decided ${action} for ${target}; no files were written.`,
            data,
            action === 'blocked' ? ['Resolve every preflight blocked reason before preparing a write.'] : ['Draft the note content, then call cobsidian_prepare_write.'],
          )
        })
      }
      if (args.mode !== undefined) argv.push('--mode', args.mode, '--mode-explicit')
      if (args.depth !== undefined) argv.push('--depth', args.depth)
      if (args.granularity !== undefined) argv.push('--granularity', args.granularity)
      if (args.evidence !== undefined) argv.push('--evidence', args.evidence)
      if (args.source_read_completed === true) argv.push('--source-read-completed')
      if (args.verification_completed === true) argv.push('--verification-completed')
      const data = await runJson(ctx, config, 'dry_run.py', argv, exec.signal)
      const decision = data.decision as Record<string, JsonValue> | undefined
      const action = typeof decision?.action === 'string' ? decision.action : 'unknown'
      const target = typeof decision?.target_note === 'string' ? decision.target_note : 'unknown target'
      return envelope(
        `Dry run decided ${action} for ${target}; no files were written.`,
        data,
        action === 'blocked' ? ['Resolve every preflight blocked reason before preparing a write.'] : ['Draft the note content, then call cobsidian_prepare_write.'],
      )
    },
    presentCall: args => ({ card: 'generic', title: `Plan Cobsidian note: ${args.topic}`, kind: 'search' }),
  }))

  ctx.tools.register(defineTool({
    name: 'cobsidian_prepare_write',
    description: 'Prepare an integrity-hashed Cobsidian patch and diff. This never writes to the vault. Call cobsidian_dry_run first.',
    parameters: {
      action: { type: 'string', enum: ['create', 'append'], required: true },
      target_note: { type: 'string', required: true, description: 'Vault-relative Markdown path selected by the dry run.' },
      content: { type: 'string', required: true, description: 'Complete Markdown fragment to create or append.' },
    },
    output: { schema: envelopeSchema, render: renderEnvelope },
    timeoutMs: config.timeoutMs,
    async execute(args, exec) {
      if (!args.content.trim()) throw new Error('content must be non-empty')
      return withPrivateInput(config, args.content, async (contentPath) => {
        const planDirectory = join(config.statePath, 'plans')
        await mkdir(planDirectory, { recursive: true, mode: 0o700 })
        await chmod(planDirectory, 0o700)
        const temporaryPlan = join(planDirectory, `pending-${Date.now()}-${process.pid}.json`)
        try {
          const data = await runJson(ctx, config, 'write_executor.py', [
            'prepare',
            ...vaultArguments(config),
            '--action', args.action,
            '--target-note', args.target_note,
            '--content-file', contentPath,
            '--plan-out', temporaryPlan,
          ], exec.signal)
          const planId = data.plan_id
          if (typeof planId !== 'string') throw new Error('Cobsidian prepare result omitted plan_id')
          const durablePlan = planPath(config, planId)
          const persisted = await runJson(ctx, config, 'dsh_bridge.py', [
            'store-plan',
            '--source', temporaryPlan,
            '--destination', durablePlan,
          ], exec.signal)
          const { after_text: _privateAfterText, ...publicPlan } = data
          return envelope(
            `Prepared ${args.action} for ${args.target_note}; the vault is unchanged.`,
            { ...publicPlan, persisted },
            [`Review the diff and explicitly approve plan ID ${planId}.`, 'After approval, call cobsidian_apply_write with that exact plan_id.'],
            [durablePlan],
          )
        } finally {
          await rm(temporaryPlan, { force: true })
        }
      })
    },
    presentCall: args => ({ card: 'generic', title: `Prepare ${args.target_note}`, kind: 'edit', rawInput: { action: args.action } }),
  }))

  ctx.tools.register(defineTool({
    name: 'cobsidian_apply_write',
    description: 'Apply one previously prepared Cobsidian plan. The plan_id must exactly match the user-approved preview; the writer verifies hashes, validates, and auto-rolls back on new warnings.',
    parameters: {
      plan_id: { type: 'string', required: true, description: 'Exact 20-character plan ID explicitly approved by the user.' },
    },
    output: { schema: envelopeSchema, render: renderEnvelope },
    timeoutMs: config.timeoutMs,
    async execute(args, exec) {
      const path = planPath(config, args.plan_id)
      const data = await runJson(ctx, config, 'write_executor.py', [
        'apply',
        ...vaultArguments(config),
        '--plan', path,
        '--confirm', args.plan_id,
      ], exec.signal, ['rolled-back-validation'])
      const status = data.status === 'applied' ? 'success' : 'warning'
      return envelope(
        status === 'success' ? `Applied approved Cobsidian plan ${args.plan_id}.` : `Plan ${args.plan_id} did not remain applied; inspect validation warnings.`,
        data,
        status === 'success' ? ['Keep the transaction ID if a later rollback is needed.'] : ['Review new_warnings and prepare a corrected plan.'],
        typeof data.transaction_manifest === 'string' ? [data.transaction_manifest] : [],
        status,
      )
    },
    presentCall: args => ({ card: 'generic', title: `Apply Cobsidian plan ${args.plan_id}`, kind: 'edit' }),
  }))

  ctx.tools.register(defineTool({
    name: 'cobsidian_rollback',
    description: 'Roll back one Cobsidian transaction only when the target still matches the applied hash. Requires the exact transaction ID.',
    parameters: {
      transaction_id: { type: 'string', required: true },
    },
    output: { schema: envelopeSchema, render: renderEnvelope },
    timeoutMs: config.timeoutMs,
    async execute(args, exec) {
      const transaction = transactionPath(config, args.transaction_id)
      const data = await runJson(ctx, config, 'write_executor.py', [
        'rollback',
        ...vaultArguments(config),
        '--transaction', args.transaction_id,
        '--confirm', args.transaction_id,
      ], exec.signal)
      return envelope(
        `Rolled back Cobsidian transaction ${args.transaction_id}.`,
        data,
        [],
        transaction === undefined ? [] : [transaction],
      )
    },
    presentCall: args => ({ card: 'generic', title: `Rollback Cobsidian transaction ${args.transaction_id}`, kind: 'edit' }),
  }))
}

export default { name, inject, Config, apply }
