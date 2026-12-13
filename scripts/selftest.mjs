#!/usr/bin/env node
/**
 * code-factory · 自检
 *
 * 用法：node selftest.mjs
 * 退出码：0 = 全部通过；1 = 有失败
 *
 * 它验的是「这套工厂自己是否还能跑」：脚手架能生成、门禁能绿、破坏契约后门禁会红、
 * 非法输入被拒绝。不验业务代码质量（那是 L6 verifier 的事）。
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(new URL('..', import.meta.url).pathname)
const SCAFFOLD = join(root, 'scripts/scaffold.mjs')
const GATE = join(root, 'scripts/gate.mjs')
const VERIFY = join(root, 'scripts/verify-artifact.mjs')
const NODE = process.execPath

const results = []
function check(name, fn) {
  try {
    const detail = fn()
    results.push({ name, ok: true, detail: detail ?? '' })
  } catch (e) {
    results.push({ name, ok: false, detail: e.message })
  }
}
function run(script, args, cwd) {
  const r = spawnSync(NODE, [script, ...args], { cwd, encoding: 'utf8', timeout: 120000 })
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }
}
function expectCode(r, want, label) {
  if (r.code !== want) throw new Error(`${label}：期望退出码 ${want}，实际 ${r.code}\n${r.out.slice(0, 800)}`)
}
function walk(p, acc = []) {
  for (const e of readdirSync(p, { withFileTypes: true })) {
    const f = join(p, e.name)
    if (e.isDirectory()) walk(f, acc)
    else acc.push(f)
  }
  return acc
}

const base = mkdtempSync(join(tmpdir(), 'code-factory-selftest-'))
const demo = join(base, 'billing')

try {
  // 1 脚手架生成
  check('scaffold 生成 5 个文件', () => {
    const r = run(SCAFFOLD, ['--template', 'service-basic', '--out', demo, '--var', 'serviceName=billing'], base)
    expectCode(r, 0, 'scaffold')
    const files = walk(demo)
    if (files.length !== 5) throw new Error(`文件数 ${files.length} != 5：${files.join(', ')}`)
    const pkg = JSON.parse(readFileSync(join(demo, 'package.json'), 'utf8'))
    if (pkg.name !== 'billing') throw new Error(`package.json name = ${pkg.name}`)
    return files.map((f) => f.slice(demo.length + 1)).join(', ')
  })

  // 2 门禁全量
  check('gate --full 不红（允许 skip）', () => {
    const r = run(GATE, ['--full', '--dir', demo], demo)
    expectCode(r, 0, 'gate')
    const report = JSON.parse(readFileSync(join(demo, 'gate-report.json'), 'utf8'))
    if (report.status === 'fail') throw new Error('status=fail')
    if (!['pass', 'pass_with_skips'].includes(report.status)) throw new Error(`未知 status=${report.status}`)
    const L3 = report.layers.find((l) => l.id === 'L3')
    if (L3.status !== 'pass') throw new Error(`L3 应为 pass，实际 ${L3.status}`)
    return `${report.status} (pass ${report.summary.pass}/skip ${report.summary.skip})`
  })

  // 3 契约通过
  check('contract 通过', () => {
    const r = run(VERIFY, ['--dir', demo, '--factory', 'factory.json'], demo)
    expectCode(r, 0, 'verify')
    return '4 条契约全过'
  })

  // 4 破坏契约 → 必须红
  check('删掉错误码导出后 contract 与 gate 都红', () => {
    const target = join(demo, 'src/index.ts')
    const src = readFileSync(target, 'utf8')
    writeFileSync(target, src.replace('export const ERROR_CODES', 'const ERROR_CODES'))
    const v = run(VERIFY, ['--dir', demo, '--factory', 'factory.json'], demo)
    expectCode(v, 1, 'verify-after-break')
    const g = run(GATE, ['--full', '--dir', demo], demo)
    expectCode(g, 1, 'gate-after-break')
    writeFileSync(target, src) // 还原
    return 'verify=1, gate=1'
  })

  // 5 删测试文件 → L3 fail（不是 skip）
  check('无测试文件时 L3=fail 而非 skip', () => {
    const testDir = join(demo, 'test')
    rmSync(testDir, { recursive: true, force: true })
    const r = run(GATE, ['--full', '--dir', demo], demo)
    expectCode(r, 1, 'gate-no-tests')
    const report = JSON.parse(readFileSync(join(demo, 'gate-report.json'), 'utf8'))
    const L3 = report.layers.find((l) => l.id === 'L3')
    if (L3.status !== 'fail') throw new Error(`L3 应为 fail，实际 ${L3.status}`)
    mkdirSync(testDir, { recursive: true })
    writeFileSync(join(testDir, 'index.test.ts'), readFileSync(join(root, 'templates/service-basic/test/index.test.ts'), 'utf8'))
    return 'L3=fail'
  })

  // 6 目标非空拒绝
  check('目标非空时拒绝覆盖', () => {
    const r = run(SCAFFOLD, ['--template', 'service-basic', '--out', demo, '--var', 'serviceName=x'], base)
    expectCode(r, 2, 'scaffold-nonempty')
    return 'exit 2'
  })

  // 7 缺变量拒绝
  check('缺 --var 时整体拒绝', () => {
    const r = run(SCAFFOLD, ['--template', 'service-basic', '--out', join(base, 'x')], base)
    expectCode(r, 2, 'scaffold-missing-var')
    return 'exit 2'
  })

  // 8 契约文件不合法 → exit 2
  check('requiredArtifacts 为空时拒绝', () => {
    const bad = join(base, 'bad')
    mkdirSync(bad, { recursive: true })
    writeFileSync(join(bad, 'factory.json'), JSON.stringify({ template: 'x', requiredArtifacts: [] }))
    const r = run(VERIFY, ['--dir', bad, '--factory', 'factory.json'], bad)
    expectCode(r, 2, 'verify-empty-contract')
    return 'exit 2'
  })
  // 9 自定义检查：加进去就生效，失败会让 full 变红
  check('extraChecks 生效且能拦住', () => {
    const fp = join(demo, 'factory.json')
    const orig = readFileSync(fp, 'utf8')
    const j = JSON.parse(orig)
    j.extraChecks = [{ name: 'probe-ok', cmd: NODE, args: ['-e', 'process.exit(0)'], when: 'always' }]
    writeFileSync(fp, JSON.stringify(j, null, 2))
    const ok = run(GATE, ['--full', '--dir', demo], demo)
    expectCode(ok, 0, 'extra-pass')
    j.extraChecks.push({ name: 'probe-bad', cmd: NODE, args: ['-e', 'process.exit(3)'], when: 'always' })
    writeFileSync(fp, JSON.stringify(j, null, 2))
    const bad = run(GATE, ['--full', '--dir', demo], demo)
    expectCode(bad, 1, 'extra-fail')
    const report = JSON.parse(readFileSync(join(demo, 'gate-report.json'), 'utf8'))
    const x = report.layers.filter((l) => l.id.startsWith('X'))
    if (x.length !== 2 || !x.some((l) => l.status === 'fail')) throw new Error(`X 层异常：${JSON.stringify(x.map((l) => [l.id, l.status]))}`)
    writeFileSync(fp, orig)
    return 'ok=0, bad=1'
  })
} finally {
  rmSync(base, { recursive: true, force: true })
}

console.log('\ncode-factory selftest')
for (const r of results) {
  console.log(`  ${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? `  — ${r.detail}` : ''}`)
}
const failed = results.filter((r) => !r.ok).length
console.log(`\n  ${failed ? 'FAIL' : 'PASS'}  ${results.length - failed}/${results.length}\n`)
process.exit(failed ? 1 : 0)
