#!/usr/bin/env node
/** code-factory-report · 自检 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(new URL('..', import.meta.url).pathname)
const REPORT = join(root, 'scripts/report.mjs')
const NODE = process.execPath
const base = mkdtempSync(join(tmpdir(), 'cfr-selftest-'))
const ledger = join(base, 'issues.jsonl')
const proj = join(base, 'proj')
const results = []

function run(args) {
  const r = spawnSync(NODE, [REPORT, '--ledger', ledger, '--dir', proj, ...args], { encoding: 'utf8', timeout: 60000 })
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
  if (r.code !== want) throw new Error(`${label}：期望 ${want}，实际 ${r.code}\n${r.out.slice(0, 600)}`)
}

try {
  writeFileSync(join(base, 'placeholder'), '')
  // 台账：一条 fixed 带证据、一条 fixed 缺证据、一条 open
  const rows = [
    { kind: 'add', id: 'iss-1', class: 'no-todo', title: '代码里遗留 TODO', status: 'fixed', severity: 'major', owner: 'code-factory', enforcedBy: 'extraChecks[name=no-todo]', evidence: 'gate --full → X1 fail；删除后 pass', where: 'src/a.ts:1' },
    { kind: 'add', id: 'iss-2', class: 'no-metric', title: '缺指标', status: 'fixed', severity: 'minor', owner: 'code-factory' },
    { kind: 'add', id: 'iss-3', class: 'pending', title: '未完成', status: 'open', severity: 'major' },
  ]
  writeFileSync(ledger, rows.map((r) => JSON.stringify(r)).join('\n') + '\n')

  check('--issue 单条报告含问题/证据/验证', () => {
    const r = run(['--issue', 'iss-1', '--out', join(base, 'one.md')])
    expect(r, 0, 'issue')
    if (!existsSync(join(base, 'one.md'))) throw new Error('没有写文件')
    const md = readFileSync(join(base, 'one.md'), 'utf8')
    for (const k of ['问题报告', '代码里遗留 TODO', '## 证据', 'gate --full', '## 验证']) {
      if (!md.includes(k)) throw new Error(`报告缺「${k}」`)
    }
    return 'one.md ok'
  })

  check('--all 修复台账：含表格与缺失标记', () => {
    const outFile = join(base, 'table.md')
    const r = run(['--all', '--out', outFile])
    expect(r, 0, 'all')
    const md = readFileSync(outFile, 'utf8')
    for (const k of ['修复台账', '| iss-1 |', '| iss-2 |', '**缺失**']) {
      if (!md.includes(k)) throw new Error(`台账缺「${k}」`)
    }
    if (md.includes('iss-3')) throw new Error('open 的问题不该进修复台账')
    return 'table ok'
  })

  check('--strict 遇到缺证据 → exit 1', () => {
    const r = run(['--all', '--strict'])
    expect(r, 1, 'strict')
    if (!r.out.includes('iss-2')) throw new Error('没指出缺证据的条目')
    return 'exit 1'
  })

  check('--all 给了 --dir 就自动写 .dsh/reports/修复台账.md', () => {
    const r = run(['--all', '--out', ''])
    expect(r, 0, 'all-default-path')
    const p = join(proj, '.dsh', 'reports', '修复台账.md')
    if (!existsSync(p)) throw new Error('没有写默认台账文件')
    return p.replace(proj, '<proj>')
  })

  check('--json 可机读', () => {
    const r = run(['--all', '--json'])
    expect(r, 0, 'json')
    const j = JSON.parse(r.out)
    if (!Array.isArray(j) || j.length !== 2) throw new Error(`应有 2 条 closed，实际 ${Array.isArray(j) ? j.length : '非数组'}`)
    return `${j.length} closed`
  })

  check('未知 issue → exit 2', () => {
    expect(run(['--issue', 'iss-404']), 2, 'unknown')
    return 'exit 2'
  })
} finally {
  rmSync(base, { recursive: true, force: true })
}

console.log('\ncode-factory-report selftest')
for (const r of results) console.log(`  ${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? `  — ${r.detail}` : ''}`)
const failed = results.filter((r) => !r.ok).length
console.log(`\n  ${failed ? 'FAIL' : 'PASS'}  ${results.length - failed}/${results.length}\n`)
process.exit(failed ? 1 : 0)
