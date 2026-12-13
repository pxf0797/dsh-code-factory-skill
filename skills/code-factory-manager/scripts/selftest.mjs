#!/usr/bin/env node
/**
 * code-factory-manager · 自检
 * 用法：node selftest.mjs
 * 退出码：0 全过；1 有失败
 */
import { spawnSync } from 'node:child_process'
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
function check(name, fn) {
  try {
    results.push({ name, ok: true, detail: fn() ?? '' })
  } catch (e) {
    results.push({ name, ok: false, detail: e.message })
  }
}
function expect(r, want, label) {
  if (r.code !== want) throw new Error(`${label}：期望退出码 ${want}，实际 ${r.code}\n${r.out.slice(0, 600)}`)
}

try {
  check('add 建一条 open 问题', () => {
    const r = run(['add', '--class', 'no-todo', '--title', 'src 出现 TODO', '--where', 'src/a.ts:1', '--evidence', 'grep → 1 处'])
    expect(r, 0, 'add')
    if (!existsSync(ledger)) throw new Error('台账未生成')
    if (!/iss-\d{8}-001/.test(r.out)) throw new Error(`id 异常：${r.out}`)
    return r.out.trim().split(/\s+/)[0]
  })

  check('同 class 再次 add → duplicate，不新建', () => {
    const r = run(['add', '--class', 'no-todo', '--title', '另一处 TODO'])
    expect(r, 0, 'dup')
    if (!r.out.includes('"duplicate":true')) throw new Error(`未识别重复：${r.out}`)
    const lines = readFileSync(ledger, 'utf8').trim().split('\n')
    if (lines.length !== 1) throw new Error(`台账应只有 1 行，实际 ${lines.length}`)
    return 'duplicate ok'
  })

  check('open → fixed 非法（必须先 routed/in-progress）', () => {
    const id = run(['list', '--json']).out
    const rid = JSON.parse(id)[0].id
    expect(run(['update', '--id', rid, '--status', 'fixed', '--evidence', 'x']), 2, 'illegal')
    return 'exit 2'
  })

  check('fixed 必须带 evidence', () => {
    const rid = JSON.parse(run(['list', '--json']).out)[0].id
    expect(run(['update', '--id', rid, '--status', 'routed', '--owner', 'code-factory']), 0, 'route')
    expect(run(['update', '--id', rid, '--status', 'in-progress']), 0, 'progress')
    expect(run(['update', '--id', rid, '--status', 'fixed']), 2, 'fixed-no-evidence')
    return 'exit 2'
  })

  check('fixed 带证据成功，且 show --md 可导出', () => {
    const rid = JSON.parse(run(['list', '--json']).out)[0].id
    expect(run(['update', '--id', rid, '--status', 'fixed', '--evidence', 'gate --full → X1 pass']), 0, 'fixed')
    const show = run(['show', '--md'])
    expect(show, 0, 'show')
    if (!show.out.includes('问题台账')) throw new Error('show --md 缺标题')
    if (!show.out.includes('fixed')) throw new Error('show --md 缺状态')
    return 'fixed + md ok'
  })

  check('wontfix 必须带原因', () => {
    run(['add', '--class', 'legacy-noise', '--title', '误报', '--severity', 'minor'])
    const rid = JSON.parse(run(['list', '--json', '--status', 'open']).out)[0].id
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
