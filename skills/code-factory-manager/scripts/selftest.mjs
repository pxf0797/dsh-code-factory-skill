#!/usr/bin/env node
/**
 * code-factory-manager · 自检（清单保证 + 并发 + 乐观锁）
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
function runAsync(args) {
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
  if (r.code !== want) throw new Error(`${label}：期望退出码 ${want}，实际 ${r.code}\n${r.out.slice(0, 700)}`)
}
const rows = () => (existsSync(ledger) ? readFileSync(ledger, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const issues = () => rows().filter((r) => r.kind === 'add')
const runIdOf = (out) => {
  const m = /(run-[\w-]+)/.exec(out)
  if (!m) throw new Error(`拿不到 runId：${out}`)
  return m[1]
}

try {
  let run1, issue1
  check('一轮完整管理：run-start → add → dispatch → run-end，清单可导出', () => {
    run1 = runIdOf(expectOK(run(['run-start', '--goal', '把 port=0 物化成检查'])))
    const a = run(['add', '--class', 'port-zero', '--title', 'port=0 未被拒绝', '--evidence', 'node -e → 返回对象', '--severity', 'major'])
    expect(a, 0, 'add')
    issue1 = a.out.trim().split(/\s+/)[0]
    const d = run(['dispatch', '--issue', issue1, '--target', 'code-factory', '--goal', '加 port 校验检查', '--acceptance', '注入 port=0 后 gate exit 1', '--inputs', 'src/index.ts', '--artifacts', 'factory.json', '--out-of-scope', '不改业务代码'])
    expect(d, 0, 'dispatch')
    expect(run(['run-end', '--outcome', 'dispatched']), 0, 'run-end')
    const show = run(['show', '--md'])
    expect(show, 0, 'show-md')
    for (const needle of ['管理清单', '运行', '派工单', '问题']) if (!show.out.includes(needle)) throw new Error(`show --md 缺「${needle}」`)
    if (!show.out.includes('code-factory')) throw new Error('派工单没进清单')
    return `${run1} / ${issue1}`
  })

  check('派工单缺验收 → 拒绝（不接受「优化一下」）', () => {
    run(['add', '--class', 'no-acceptance', '--title', '缺验收测试'])
    const id = issues().find((i) => i.class === 'no-acceptance').id
    expect(run(['dispatch', '--issue', id, '--target', 'code-factory', '--goal', '做点什么']), 2, 'thin-brief')
    return 'exit 2'
  })

  check('同一 issue 重复派工 → 拒绝', () => {
    expect(run(['dispatch', '--issue', issue1, '--target', 'code-factory', '--goal', 'x', '--acceptance', 'y']), 2, 'dup-dispatch')
    return 'exit 2'
  })

  check('run-end dispatched 但没有派工单 → 拒绝', () => {
    run(['run-start', '--goal', '空跑'])
    expect(run(['run-end', '--outcome', 'dispatched']), 2, 'empty-dispatch')
    return 'exit 2'
  })

  check('no-action 必须写原因', () => {
    expect(run(['run-end', '--outcome', 'no-action']), 2, 'no-note')
    expect(run(['run-end', '--outcome', 'no-action', '--note', '本轮无新问题，扫描 0 候选']), 0, 'no-action')
    return 'note required'
  })

  check('悬空 run 会让 audit 红；补 run-end 后转绿', () => {
    run(['run-start', '--goal', '故意悬空'])
    expect(run(['audit']), 1, 'audit-dangling')
    run(['run-end', '--outcome', 'escalated', '--note', '需要人决定优先级'])
    expect(run(['audit']), 0, 'audit-clean')
    return 'red → green'
  })

  await checkAsync('并发 6 个同 class add：只有 1 条落地', async () => {
    const outs = await Promise.all(Array.from({ length: 6 }, () => runAsync(['add', '--class', 'race-class', '--title', '并发测试'])))
    const landed = outs.filter((o) => o.code === 0 && !o.out.includes('duplicate'))
    const dups = outs.filter((o) => o.out.includes('"duplicate":true'))
    if (landed.length !== 1) throw new Error(`应只有 1 个非 duplicate，实际 ${landed.length}`)
    if (dups.length !== 5) throw new Error(`应有 5 个 duplicate，实际 ${dups.length}`)
    if (issues().filter((i) => i.class === 'race-class').length !== 1) throw new Error('台账出现多条')
    return '1 win / 5 duplicate'
  })

  await checkAsync('并发 6 个不同 class：id 不冲突', async () => {
    const outs = await Promise.all(Array.from({ length: 6 }, (_, i) => runAsync(['add', '--class', `race-multi-${i}`, '--title', `m${i}`])))
    if (outs.some((o) => o.code !== 0)) throw new Error('有 add 失败')
    const all = issues()
    if (new Set(all.map((i) => i.id)).size !== all.length) throw new Error('id 重复')
    return `${all.length} ids unique`
  })

  check('乐观锁：--expect 不匹配就拒绝', () => {
    const a = run(['add', '--class', 'expect-probe', '--title', '乐观锁测试'])
    const id = a.out.trim().split(/\s+/)[0]
    expect(run(['update', '--id', id, '--status', 'routed', '--owner', 'code-factory', '--expect', 'open']), 0, 'expect-ok')
    expect(run(['update', '--id', id, '--status', 'in-progress', '--expect', 'open']), 2, 'expect-stale')
    return 'stale rejected'
  })

  check('fixed 必须带 evidence', () => {
    const id = issues().find((i) => i.class === 'expect-probe').id
    expect(run(['update', '--id', id, '--status', 'in-progress', '--expect', 'routed']), 0, 'progress')
    expect(run(['update', '--id', id, '--status', 'fixed']), 2, 'no-evidence')
    expect(run(['update', '--id', id, '--status', 'fixed', '--evidence', 'gate --full → X1 fail']), 0, 'fixed')
    return 'evidence required'
  })

  check('status 输出「现在/在办/下一步」，--json 可机读', () => {
    const txt = run(['status'])
    expect(txt, 0, 'status')
    for (const needle of ['现在：', '在办：', '工厂：', '下一步：']) if (!txt.out.includes(needle)) throw new Error(`status 缺「${needle}」`)
    const j = run(['status', '--json'])
    expect(j, 0, 'status-json')
    const d = JSON.parse(j.out)
    if (!('doing' in d) || !('open' in d) || !('dispatches' in d)) throw new Error('status --json 字段不全')
    return `doing ${d.doing.length} / open ${d.open} / dispatches ${d.dispatches}`
  })

  check('snapshot + --stale 能标出代码已变的问题', () => {
    const scope = '/Users/xfpan/Documents/deepseek-harness/dsh-code-factory-skill'
    run(['add', '--class', 'stale-probe', '--title', '旧版本问题', '--scope', `project:${scope}`, '--snapshot', 'deadbeef'])
    const stale = run(['list', '--stale', '--json'])
    expect(stale, 0, 'list-stale')
    if (!stale.out.includes('stale-probe')) throw new Error('未标出 stale')
    return 'stale detected'
  })
} finally {
  rmSync(base, { recursive: true, force: true })
}

function expectOK(r) {
  expect(r, 0, 'run-start')
  return r.out
}

console.log('\ncode-factory-manager selftest')
for (const r of results) console.log(`  ${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? `  — ${r.detail}` : ''}`)
const failed = results.filter((r) => !r.ok).length
console.log(`\n  ${failed ? 'FAIL' : 'PASS'}  ${results.length - failed}/${results.length}\n`)
process.exit(failed ? 1 : 0)
