#!/usr/bin/env node
/**
 * code-factory-check · 自检
 * 用法：node selftest.mjs
 * 退出码：0 全过；1 有失败
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(new URL('..', import.meta.url).pathname)
const SCAN = join(root, 'scripts/scan.mjs')
const NODE = process.execPath
const base = mkdtempSync(join(tmpdir(), 'cfc-selftest-'))
const proj = join(base, 'proj')
const ledger = join(base, 'issues.jsonl')
const cmap = join(base, 'correction-map.md')

function scan(args = []) {
  const r = spawnSync(NODE, [SCAN, '--dir', proj, '--ledger', ledger, '--correction-map', cmap, ...args], { encoding: 'utf8', timeout: 60000 })
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }
}
const results = []
function check(name, fn) {
  try {
    results.push({ name, ok: true, detail: fn() ?? '' })
  } catch (e) {
    results.push({ name, ok: false, detail: e.message })
  }
}
function json(args) {
  const r = scan([...args, '--json'])
  if (r.code !== 0) throw new Error(`scan 退出码 ${r.code}\n${r.out.slice(0, 500)}`)
  return JSON.parse(r.out)
}

try {
  mkdirSync(join(proj, '.dsh', 'factory'), { recursive: true })
  writeFileSync(join(proj, 'factory.json'), JSON.stringify({ requiredArtifacts: [{ path: 'src/index.ts' }], extraChecks: [{ name: 'no-todo' }] }))
  writeFileSync(join(proj, 'gate-report.json'), JSON.stringify({ status: 'pass_with_skips', layers: [{ id: 'L1', status: 'skip' }, { id: 'L2', status: 'skip' }, { id: 'L3', status: 'pass' }] }))
  writeFileSync(
    join(proj, '.dsh', 'factory', 'r1.jsonl'),
    [
      JSON.stringify({ kind: 'meta', runId: 'r1' }),
      JSON.stringify({ kind: 'finding', severity: 'major', where: 'src/index.ts:42', problem: 'port=0 未被拒绝', evidence: 'node -e start({port:0}) → 返回对象', level: 4 }),
      JSON.stringify({ kind: 'finding', severity: 'minor', where: 'src/a.ts:1', problem: '命名不一致', evidence: 'x', level: 4 }),
    ].join('\n') + '\n',
  )
  writeFileSync(
    cmap,
    [
      '# 纠正 → 检查',
      '| 日期 | 纠正内容 | 落层 | 为什么不能更高 | enforcedBy | provenBy |',
      '|---|---|---|---|---|---|',
      '| 2026-12-14 | 日志字段名不统一 | L2 lint | 可写成规则 | 待接入 eslint 规则 | — |',
      '| 2026-12-15 | README 缺运行段 | L5 契约 | 段落可判定 | mustContain: ["## 运行"] | PR#150 |',
      '| 2026-12-16 | 该接口该不该分页 | L4 人工 | 语义判断 | 人工 review | PR#141 |',
      '| 2026-12-17 | 用了 no-todo 检查 | X1 | 已物化 | extraChecks[name=no-todo] | PR#160 |',
    ].join('\n') + '\n',
  )

  check('发现 correction-map 缺口，忽略已物化/人工行', () => {
    const r = json([])
    const classes = r.candidates.map((c) => c.class)
    if (!classes.some((c) => c.includes('日志字段名'))) throw new Error(`未发现缺口：${classes}`)
    if (classes.some((c) => c.includes('readme'))) throw new Error('已物化的行不该成为候选')
    if (classes.some((c) => c.includes('分页'))) throw new Error('人工层不该成为候选')
    if (classes.some((c) => c.includes('no-todo'))) throw new Error('带连字符的真实检查名被误判成缺口')
    return classes.join(', ')
  })

  check('发现运行记录里 major finding，忽略 minor', () => {
    const r = json([])
    const cls = r.candidates.map((c) => c.class)
    if (!cls.some((c) => c.includes('port'))) throw new Error(`未发现 finding 候选：${cls}`)
    if (cls.some((c) => c.includes('命名'))) throw new Error('minor 不该成为候选')
    return 'major only'
  })

  check('已覆盖的额外检查会过滤对应 finding', () => {
    const f = JSON.parse(readFileSync(join(proj, 'factory.json'), 'utf8'))
    f.extraChecks.push({ name: 'port=0 未被拒绝' })
    writeFileSync(join(proj, 'factory.json'), JSON.stringify(f))
    const r = json([])
    if (r.candidates.some((c) => c.class.includes('port'))) throw new Error('已被 extraChecks 覆盖却仍成候选')
    f.extraChecks.pop()
    writeFileSync(join(proj, 'factory.json'), JSON.stringify(f))
    return 'filtered'
  })

  check('预算：max=1 时只派 1 条，其余标超预算', () => {
    const r = json(['--max', '1'])
    if (r.route.length !== 1) throw new Error(`route 应为 1，实际 ${r.route.length}`)
    if (r.deferredCount < 1) throw new Error('应有超预算候选')
    return `route ${r.route.length} / deferred ${r.deferredCount}`
  })

  check('台账里同指纹 → duplicate，不再派', () => {
    const first = json([])
    const target = first.route[0]
    writeFileSync(
      ledger,
      JSON.stringify({ kind: 'add', id: 'iss-1', class: target.class, title: target.title, fingerprint: target.fingerprint, status: 'routed', severity: target.severity }) + '\n',
    )
    const r = json([])
    const dup = r.candidates.find((c) => c.fingerprint === target.fingerprint)
    if (!dup || !dup.duplicate) throw new Error('未识别台账重复')
    if (r.route.some((c) => c.fingerprint === target.fingerprint)) throw new Error('重复项仍被派发')
    return `duplicate ${dup.ledgerId}`
  })

  check('skip 层只进提示，不路由', () => {
    const r = json([])
    if (!r.info.some((i) => i.class === 'gate-skips')) throw new Error('缺少 gate-skips 提示')
    if (r.candidates.some((c) => c.class === 'gate-skips')) throw new Error('skip 不该成为候选')
    return 'info only'
  })
} finally {
  rmSync(base, { recursive: true, force: true })
}

console.log('\ncode-factory-check selftest')
for (const r of results) console.log(`  ${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? `  — ${r.detail}` : ''}`)
const failed = results.filter((r) => !r.ok).length
console.log(`\n  ${failed ? 'FAIL' : 'PASS'}  ${results.length - failed}/${results.length}\n`)
process.exit(failed ? 1 : 0)
