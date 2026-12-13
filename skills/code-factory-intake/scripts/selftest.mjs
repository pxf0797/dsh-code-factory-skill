#!/usr/bin/env node
/** code-factory-intake · 自检 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'

const root = resolve(new URL('..', import.meta.url).pathname)
const INTAKE = join(root, 'scripts/intake.mjs')
const NODE = process.execPath
const base = mkdtempSync(join(tmpdir(), 'cfi-selftest-'))
const proj = join(base, 'proj')
const ledger = join(base, 'issues.jsonl')
const results = []
const fp = (s) => createHash('sha1').update(String(s).trim().toLowerCase()).digest('hex').slice(0, 12)

function run(args) {
  const r = spawnSync(NODE, [INTAKE, '--dir', proj, '--ledger', ledger, ...args], { encoding: 'utf8', timeout: 60000 })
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
  if (r.code !== want) throw new Error(`${label}：期望 ${want}，实际 ${r.code}\n${r.out.slice(0, 500)}`)
}

try {
  mkdirSync(proj, { recursive: true })
  writeFileSync(join(proj, 'factory.json'), JSON.stringify({ requiredArtifacts: [], extraChecks: [{ name: 'no-todo' }] }))
  mkdirSync(join(proj, '.dsh', 'factory'), { recursive: true })
  writeFileSync(
    join(proj, '.dsh', 'factory', 'correction-map.md'),
    '| 日期 | 纠正内容 | 落层 | 为什么 | enforcedBy | provenBy |\n|---|---|---|---|---|---|\n' +
      '| 2026-12-14 | 日志字段名不统一 | L2 lint | 可写规则 | 待接入 eslint | — |\n',
  )

  check('一句问题 → 标准问题卡（JSON）', () => {
    const r = run(['--problem', '代码里遗留 TODO', '--evidence', 'grep -n TODO src/a.ts → 1 处', '--where', 'src/a.ts:1', '--json'])
    expect(r, 0, 'intake')
    const j = JSON.parse(r.out)
    if (j.standard !== 'code-factory/problem/v1') throw new Error('standard 字段缺失')
    if (j.class !== '代码里遗留-todo') throw new Error(`class 异常：${j.class}`)
    if (j.severity !== 'major' || j.level !== 4) throw new Error('默认 severity/level 异常')
    return `${j.class} · ${j.severity} · L${j.level}`
  })

  check('缺 evidence → 拒绝（exit 2）', () => {
    const r = run(['--problem', '某个问题'])
    expect(r, 2, 'no-evidence')
    if (!r.out.includes('--evidence')) throw new Error('没有指出缺 evidence')
    return 'exit 2'
  })

  check('blocker + level 3 → 拒绝', () => {
    const r = run(['--problem', '严重问题', '--severity', 'blocker', '--level', '3', '--evidence', 'cmd → out'])
    expect(r, 2, 'blocker-level')
    return 'exit 2'
  })

  check('已覆盖的检查能识别出来', () => {
    const r = run(['--problem', 'no-todo 检查相关', '--class', 'no-todo', '--evidence', 'cmd → out', '--json'])
    expect(r, 0, 'covered')
    const j = JSON.parse(r.out)
    if (!j.checks.coveredBy) throw new Error('没有识别出 coveredBy')
    return j.checks.coveredBy
  })

  check('纠正表缺口能识别出来', () => {
    const r = run(['--problem', '日志字段名不统一', '--evidence', 'review → 字段不一致', '--json'])
    expect(r, 0, 'gap')
    const j = JSON.parse(r.out)
    if (!j.checks.knownGap) throw new Error('没有识别出 knownGap')
    return 'knownGap=true'
  })

  check('台账已有同类 → duplicateOf', () => {
    const cls = '重复问题'
    writeFileSync(
      ledger,
      JSON.stringify({ kind: 'add', id: 'iss-1', class: cls, fingerprint: fp(cls), status: 'routed', title: cls }) + '\n',
    )
    const r = run(['--problem', cls, '--evidence', 'cmd → out', '--json'])
    expect(r, 0, 'dup')
    const j = JSON.parse(r.out)
    if (!j.checks.duplicateOf || j.checks.duplicateOf.id !== 'iss-1') throw new Error('未识别 duplicateOf')
    return j.checks.duplicateOf.id
  })
} finally {
  rmSync(base, { recursive: true, force: true })
}

console.log('\ncode-factory-intake selftest')
for (const r of results) console.log(`  ${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? `  — ${r.detail}` : ''}`)
const failed = results.filter((r) => !r.ok).length
console.log(`\n  ${failed ? 'FAIL' : 'PASS'}  ${results.length - failed}/${results.length}\n`)
process.exit(failed ? 1 : 0)
