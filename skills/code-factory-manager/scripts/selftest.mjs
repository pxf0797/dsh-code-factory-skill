#!/usr/bin/env node
/**
 * code-factory-manager · 自检（含并发与乐观锁）
 * 用法：node selftest.mjs
 * 退出码：0 全过；1 有失败
 */
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(new URL('..', import.meta.url).pathname)
const ISSUES = join(root, 'scripts/issues.mjs')
const NODE = process.execPath
const base = mkdtempSync(join(tmpdir(), 'cfm-selftest-'))
const ledger = join(base, 'issues.jsonl')
const env = { ...process.env, DSH_FAMILY_LEDGER: ledger }

const results = []
function run(args) {
  const r = spawnSync(NODE, [ISSUES, ...args], { encoding: 'utf8', env, timeout: 60000 })
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }
}
async function runAsync(args) {
  return new Promise((res) => {
    const p = spawn(NODE, [ISSUES, ...args], { env })
    let out = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (out += d))
    p.on('close', (code) => res({ code, out }))
  })
}
function check(name, fn) {
  try {
    results.push({ name, ok: true, detail: fn() ?? '' })
  } catch (e) {
    results.push({ name, ok: false, detail: e.message })
  }
}
async function checkAsync(name, fn) {
  try {
    results.push({ name, ok: true, detail: (await fn()) ?? '' })
  } catch (e) {
    results.push({ name, ok: false, detail: e.message })
  }
}
function expect(r, want, label) {
  if (r.code !== want) throw new Error(`${label}：期望退出码 ${want}，实际 ${r.code}\n${r.out.slice(0, 600)}`)
}
function ids() {
  if (!existsSync(ledger)) return []
  return readFileSync(ledger, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
}

try {
  check('add 建一条 open 问题', () => {
    const r = run(['add', '--class', 'no-todo', '--title', 'src 出现 TODO', '--where', 'src/a.ts:1', '--evidence', 'grep → 1 处'])
    expect(r, 0, 'add')
    if (!/iss-\d{8}-001/.test(r.out)) throw new Error(`id 异常：${r.out}`)
    return r.out.trim().split(/\s+/)[0]
  })

  check('同 class 再次 add → duplicate，不新建', () => {
    const r = run(['add', '--class', 'no-todo', '--title', '另一处 TODO'])
    expect(r, 0, 'dup')
    if (!r.out.includes('"duplicate":true')) throw new Error(`未识别重复：${r.out}`)
    if (ids().length !== 1) throw new Error(`台账应只有 1 行，实际 ${ids().length}`)
    return 'duplicate ok'
  })

  await checkAsync('并发 6 个同 class add：只有 1 条落地', async () => {
    const outs = await Promise.all(
      Array.from({ length: 6 }, () => runAsync(['add', '--class', 'race-class', '--title', '并发测试'])),
    )
    const landed = outs.filter((o) => o.code === 0 && !o.out.includes('duplicate'))
    const dups = outs.filter((o) => o.out.includes('"duplicate":true'))
    const raceRows = ids().filter((r) => r.kind === 'add' && r.class === 'race-class')
    if (raceRows.length !== 1) throw new Error(`应只有 1 条 race-class，实际 ${raceRows.length}`)
    if (landed.length !== 1) throw new Error(`应只有 1 个非 duplicate 输出，实际 ${landed.length}`)
    if (dups.length !== 5) throw new Error(`应有 5 个 duplicate，实际 ${dups.length}`)
    return '1 win / 5 duplicate'
  })

  await checkAsync('并发 6 个不同 class：id 不冲突', async () => {
    const outs = await Promise.all(
      Array.from({ length: 6 }, (_, i) => runAsync(['add', '--class', `race-multi-${i}`, '--title', `multi ${i}`])),
    )
    if (outs.some((o) => o.code !== 0)) throw new Error('有 add 失败')
    const all = ids().filter((r) => r.kind === 'add')
    const uniq = new Set(all.map((r) => r.id))
    if (uniq.size !== all.length) throw new Error(`id 重复：${all.map((r) => r.id).join(', ')}`)
    return `${all.length} ids unique`
  })

  check('open → fixed 非法（必须先 routed/in-progress）', () => {
    const rid = ids().find((r) => r.class === 'no-todo').id
    expect(run(['update', '--id', rid, '--status', 'fixed', '--evidence', 'x']), 2, 'illegal')
    return 'exit 2'
  })

  check('乐观锁：--expect 不匹配就拒绝', () => {
    const rid = ids().find((r) => r.class === 'no-todo').id
    expect(run(['update', '--id', rid, '--status', 'routed', '--owner', 'code-factory', '--expect', 'open']), 0, 'expect-ok')
    expect(run(['update', '--id', rid, '--status', 'in-progress', '--expect', 'open']), 2, 'expect-stale')
    return 'stale rejected'
  })

  check('fixed 必须带 evidence', () => {
    const rid = ids().find((r) => r.class === 'no-todo').id
    expect(run(['update', '--id', rid, '--status', 'in-progress', '--expect', 'routed']), 0, 'progress')
    expect(run(['update', '--id', rid, '--status', 'fixed']), 2, 'fixed-no-evidence')
    return 'exit 2'
  })

  check('fixed 带证据成功，show --md 可导出', () => {
    const rid = ids().find((r) => r.class === 'no-todo').id
    expect(run(['update', '--id', rid, '--status', 'fixed', '--evidence', 'gate --full → X1 pass']), 0, 'fixed')
    const show = run(['show', '--md'])
    expect(show, 0, 'show')
    if (!show.out.includes('问题台账') || !show.out.includes('fixed')) throw new Error('show --md 内容异常')
    return 'fixed + md ok'
  })

  check('snapshot + --stale 能标出代码已变的问题', () => {
    const scope = '/Users/xfpan/Documents/deepseek-harness/dsh-code-factory-skill'
    run(['add', '--class', 'stale-probe', '--title', '旧版本问题', '--scope', `project:${scope}`, '--snapshot', 'deadbeef'])
    const stale = run(['list', '--stale', '--json'])
    expect(stale, 0, 'list-stale')
    if (!stale.out.includes('stale-probe')) throw new Error('未标出 stale')
    return 'stale detected'
  })

  check('wontfix 必须带原因', () => {
    run(['add', '--class', 'legacy-noise', '--title', '误报', '--severity', 'minor'])
    const rid = ids().find((r) => r.class === 'legacy-noise').id
    expect(run(['update', '--id', rid, '--status', 'wontfix']), 2, 'wontfix-no-note')
    expect(run(['update', '--id', rid, '--status', 'wontfix', '--note', '第三方库限制']), 0, 'wontfix')
    return 'note required'
  })
} finally {
  rmSync(base, { recursive: true, force: true })
}

console.log('\ncode-factory-manager selftest')
for (const r of results) console.log(`  ${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? `  — ${r.detail}` : ''}`)
const failed = results.filter((r) => !r.ok).length
console.log(`\n  ${failed ? 'FAIL' : 'PASS'}  ${results.length - failed}/${results.length}\n`)
process.exit(failed ? 1 : 0)
