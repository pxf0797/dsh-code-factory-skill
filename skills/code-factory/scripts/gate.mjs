#!/usr/bin/env node
/**
 * code-factory · 分层门禁编排器
 *
 * 用法：
 *   node gate.mjs [--dir <项目目录>] [--fast|--full] [--json gate-report.json]
 *                 [--factory factory.json] [--timeout 180000]
 *
 * 退出码：0 = 无 fail（可能有 skip）；1 = 有 fail；2 = 用法/环境错误
 *
 * 三态纪律：pass / fail / skip，**永不把 skip 写成 pass**。
 * 有 skip 时顶层 status = pass_with_skips，调用方必须在交付文案里复述「未执行」。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'

const argv = process.argv.slice(2)
const hasFlag = (f) => argv.includes(f)
const opt = (name, def) => {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def
}

const dir = resolve(opt('--dir', process.cwd()))
const mode = hasFlag('--full') ? 'full' : 'fast'
const timeoutMs = Number(opt('--timeout', '180000'))
if (!existsSync(dir) || !statSync(dir).isDirectory()) {
  console.error(`[gate] 目录不存在：${dir}`)
  process.exit(2)
}

const factoryArg = opt('--factory', '')
const factoryPath = factoryArg
  ? resolve(dir, factoryArg)
  : existsSync(join(dir, 'factory.json'))
    ? join(dir, 'factory.json')
    : ''
const runId = opt('--run-id', '')
// 并发跑 gate 时用 --run-id，报告落到 .dsh/factory/gate-<runId>.json，避免互相覆盖
const reportPath = resolve(dir, opt('--json', runId ? join('.dsh', 'factory', `gate-${runId}.json`) : 'gate-report.json'))
const skillRoot = resolve(new URL('..', import.meta.url).pathname)

// ---------- 载入契约（extraChecks 与 --list-checks 都要用） ----------
let factoryJson = null
if (factoryPath && existsSync(factoryPath)) {
  try {
    factoryJson = JSON.parse(readFileSync(factoryPath, 'utf8'))
  } catch (e) {
    console.error(`[gate] factory.json 不是合法 JSON：${e.message}`)
    process.exit(2)
  }
}

const BASE_CHECKS = [
  ['L0', 'syntax', 'node --check src/**', 'always'],
  ['L1', 'type', 'tsc --noEmit', 'always'],
  ['L2', 'lint', 'eslint .', 'always'],
  ['L3', 'test', 'node --test / pytest -q', 'always'],
  ['L4', 'build', 'npm run build', 'full'],
  ['L5', 'contract', 'verify-artifact.mjs', 'full'],
  ['L6', 'quality', 'agent verifier（不在 gate.mjs 内）', 'manual'],
]

if (hasFlag('--list-checks')) {
  console.log(`\ncode-factory checks · ${dir}`)
  console.log('  内置层：')
  for (const [id, name, cmd, when] of BASE_CHECKS) console.log(`    ${id}  ${name.padEnd(9)} ${when.padEnd(6)} ${cmd}`)
  const ex = factoryJson?.extraChecks
  console.log('  自定义检查（factory.json extraChecks）：')
  if (!Array.isArray(ex) || ex.length === 0) console.log('    （无）')
  else ex.forEach((c, i) => console.log(`    X${i + 1}  ${String(c?.name ?? 'unnamed').padEnd(9)} ${(c?.when ?? 'full').padEnd(6)} ${[c?.cmd, ...(c?.args ?? [])].join(' ')}`))
  console.log('')
  process.exit(0)
}

const layers = []
const LEVELS = { PASS: 'pass', FAIL: 'fail', SKIP: 'skip' }
const record = (id, name, status, cmd, code, note = '', durationMs = 0) =>
  layers.push({ id, name, status, cmd, code, note, durationMs })

// ---------- 基础工具 ----------
function which(cmd) {
  const r = spawnSync('which', [cmd], { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() : ''
}
function localBin(name) {
  const p = join(dir, 'node_modules', '.bin', name)
  return existsSync(p) ? p : ''
}
function run(cmd, args, label) {
  const t0 = Date.now()
  const r = spawnSync(cmd, args, {
    cwd: dir,
    encoding: 'utf8',
    timeout: timeoutMs,
    env: { ...process.env, CI: '1', FORCE_COLOR: '0' },
  })
  const ms = Date.now() - t0
  if (r.error) {
    if (r.error.code === 'ENOENT') return { status: LEVELS.SKIP, code: null, out: '', note: '命令不存在，未执行', ms }
    if (r.error.code === 'ETIMEDOUT') return { status: LEVELS.FAIL, code: null, out: '', note: `超时 ${timeoutMs}ms`, ms }
    return { status: LEVELS.FAIL, code: null, out: String(r.error.message), note: '执行异常', ms }
  }
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim()
  return { status: r.status === 0 ? LEVELS.PASS : LEVELS.FAIL, code: r.status, out, note: '', ms }
}

// ---------- 栈识别 ----------
const pkgPath = join(dir, 'package.json')
const hasNode = existsSync(pkgPath)
const hasPython = ['pyproject.toml', 'requirements.txt', 'setup.py', 'pytest.ini'].some((f) => existsSync(join(dir, f)))
let pkg = null
if (hasNode) {
  try {
    pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  } catch {
    pkg = null
  }
}

// ---------- 文件枚举 ----------
const IGNORE = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.venv', '__pycache__'])
function walk(root, depth = 0, acc = []) {
  if (depth > 4 || !existsSync(root)) return acc
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (IGNORE.has(entry.name)) continue
    const p = join(root, entry.name)
    if (entry.isDirectory()) walk(p, depth + 1, acc)
    else acc.push(p)
  }
  return acc
}
const NODE_TEST_RE = /\.(test|spec)\.(js|mjs|cjs|ts|mts|cts)$/
const PY_TEST_RE = /(^|\/)(test_[^/]*\.py|[^/]*_test\.py)$/
const allFiles = walk(dir)
const nodeTests = allFiles.filter((f) => NODE_TEST_RE.test(f))
const pyTests = allFiles.filter((f) => PY_TEST_RE.test(f))
const isPythonStack = hasPython || allFiles.some((f) => f.endsWith('.py'))
const srcFiles = allFiles.filter(
  (f) => f.startsWith(join(dir, 'src') + '/') && /\.(js|mjs|ts|mts)$/.test(f) && !NODE_TEST_RE.test(f),
)

// ---------- L0 语法 ----------
if (srcFiles.length === 0) {
  record('L0', 'syntax', LEVELS.SKIP, 'node --check src/**', null, '无 src/ 源文件，未执行')
} else {
  let bad = null
  for (const f of srcFiles) {
    const r = run(process.execPath, ['--check', f], 'L0')
    if (r.status === LEVELS.FAIL) {
      bad = { f, r }
      break
    }
  }
  if (bad) record('L0', 'syntax', LEVELS.FAIL, `node --check ${bad.f.replace(dir + '/', '')}`, bad.r.code, trim(bad.r.out))
  else record('L0', 'syntax', LEVELS.PASS, `node --check src/** (${srcFiles.length} files)`, 0, '')
}

// ---------- L1 类型 ----------
const tsconfig = join(dir, 'tsconfig.json')
if (existsSync(tsconfig)) {
  const tsc = localBin('tsc') || which('tsc')
  if (tsc) {
    const r = run(tsc, ['--noEmit'], 'L1')
    record('L1', 'type', r.status, 'tsc --noEmit', r.code, r.note || trim(r.out), r.ms)
  } else {
    record('L1', 'type', LEVELS.SKIP, 'tsc --noEmit', null, 'tsc 未安装（本地与 PATH 都没有），未执行')
  }
} else if (isPythonStack && (which('pyright') || which('mypy'))) {
  const tool = which('pyright') ? 'pyright' : 'mypy'
  const r = run(tool, ['.'], 'L1')
  record('L1', 'type', r.status, tool, r.code, r.note || trim(r.out), r.ms)
} else {
  record('L1', 'type', LEVELS.SKIP, 'tsc --noEmit', null, '无 tsconfig.json / 无类型检查器，未执行')
}

// ---------- L2 lint ----------
const eslint = localBin('eslint') || which('eslint')
if (eslint && hasNode) {
  const r = run(eslint, ['.'], 'L2')
  record('L2', 'lint', r.status, 'eslint .', r.code, r.note || trim(r.out), r.ms)
} else if (isPythonStack && which('ruff')) {
  const r = run(which('ruff'), ['check', '.'], 'L2')
  record('L2', 'lint', r.status, 'ruff check .', r.code, r.note || trim(r.out), r.ms)
} else {
  record('L2', 'lint', LEVELS.SKIP, 'eslint .', null, 'eslint 未安装（本地与 PATH 都没有），未执行')
}

// ---------- L3 单测（无测试文件 = fail，不是 skip） ----------
// 按测试文件类型分别跑：node 测试用 node --test，python 测试用 pytest；两者都有就都跑。
if (nodeTests.length === 0 && pyTests.length === 0) {
  record('L3', 'test', LEVELS.FAIL, 'node --test', null, '未发现测试文件（*.test.* / *.spec.* / test_*.py）；按契约「无测试 = fail」')
} else {
  const parts = []
  if (nodeTests.length) {
    // node --test 不带位置参数：由 Node 自己发现测试文件（传目录会被当成模块路径）
    const r = run(process.execPath, ['--test'], 'L3')
    const zero = r.status === LEVELS.PASS && /ℹ tests 0\b/.test(r.out)
    parts.push({ label: 'node --test', status: zero ? LEVELS.FAIL : r.status, code: r.code, out: r.note || trim(r.out), ms: r.ms,
      note: zero ? '发现了测试文件但 Node 未执行任何用例（检查文件名/路径）' : '' })
  }
  if (pyTests.length) {
    if (which('pytest')) {
      const r = run(which('pytest'), ['-q'], 'L3')
      parts.push({ label: 'pytest -q', status: r.status, code: r.code, out: r.note || trim(r.out), ms: r.ms, note: '' })
    } else {
      parts.push({ label: 'pytest -q', status: LEVELS.SKIP, code: null, out: '', ms: 0, note: 'pytest 未安装，未执行' })
    }
  }
  const failed = parts.find((p) => p.status === LEVELS.FAIL)
  const passed = parts.find((p) => p.status === LEVELS.PASS)
  const status = failed ? LEVELS.FAIL : passed ? LEVELS.PASS : LEVELS.SKIP
  const cmd = parts.map((p) => p.label).join(' + ')
  const note = parts
    .map((p) => {
      if (p.note) return `${p.label}: ${p.note}`
      if (!p.out) return ''
      return `${p.label}: ${p.status === LEVELS.FAIL ? p.out.slice(0, 1500) : p.out.split('\n')[0]}`
    })
    .filter(Boolean)
    .join('\n')
  record('L3', 'test', status, cmd, failed?.code ?? null, note, parts.reduce((a, p) => a + p.ms, 0))
}

// ---------- L4 构建（仅 --full） ----------
if (mode !== 'full') {
  record('L4', 'build', LEVELS.SKIP, 'npm run build', null, 'fast 模式不跑构建')
} else if (pkg?.scripts?.build) {
  const r = run('npm', ['run', 'build'], 'L4')
  record('L4', 'build', r.status, 'npm run build', r.code, r.note || trim(r.out), r.ms)
} else {
  record('L4', 'build', LEVELS.SKIP, 'npm run build', null, 'package.json 未定义 build 脚本，未执行')
}

// ---------- L5 契约（仅 --full） ----------
if (mode !== 'full') {
  record('L5', 'contract', LEVELS.SKIP, 'verify-artifact.mjs', null, 'fast 模式不跑契约层')
} else if (!factoryPath || !existsSync(factoryPath)) {
  record('L5', 'contract', LEVELS.SKIP, 'verify-artifact.mjs', null, '无 factory.json，契约层未启用')
} else {
  const r = run(process.execPath, [join(skillRoot, 'scripts', 'verify-artifact.mjs'), '--dir', dir, '--factory', factoryPath], 'L5')
  record('L5', 'contract', r.status, 'verify-artifact.mjs', r.code, r.note || trim(r.out), r.ms)
}

// ---------- X 自定义检查（factory.json.extraChecks；默认只在 --full 跑） ----------
const extraChecks = factoryJson?.extraChecks
if (extraChecks !== undefined && !Array.isArray(extraChecks)) {
  record('X', 'extra', LEVELS.FAIL, 'factory.json.extraChecks', null, 'extraChecks 必须是数组')
} else if (Array.isArray(extraChecks)) {
  extraChecks.forEach((c, i) => {
    const id = `X${i + 1}`
    const name = typeof c?.name === 'string' && c.name ? c.name : `extra-${i + 1}`
    const when = c?.when === 'always' ? 'always' : 'full'
    if (mode !== 'full' && when !== 'always') {
      record(id, name, LEVELS.SKIP, String(c?.cmd ?? '?'), null, 'fast 模式不跑（when=full）')
      return
    }
    if (typeof c?.cmd !== 'string' || !c.cmd) {
      record(id, name, LEVELS.FAIL, '?', null, 'extraChecks 条目缺少 cmd')
      return
    }
    const args = Array.isArray(c.args) ? c.args.map(String) : []
    const r = run(c.cmd, args, id)
    record(id, name, r.status, [c.cmd, ...args].join(' '), r.code, r.note || trim(r.out), r.ms)
  })
}

// ---------- 汇总 ----------
const fails = layers.filter((l) => l.status === LEVELS.FAIL)
const skips = layers.filter((l) => l.status === LEVELS.SKIP)
const status = fails.length ? 'fail' : skips.length ? 'pass_with_skips' : 'pass'
const report = {
  tool: 'code-factory/gate',
  version: 1,
  status,
  mode,
  dir,
  ranAt: new Date().toISOString(),
  layers,
  summary: { pass: layers.filter((l) => l.status === LEVELS.PASS).length, fail: fails.length, skip: skips.length },
}
mkdirSync(dirname(reportPath), { recursive: true })
writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n')

// ---------- 输出（默认只给人看核心状态；细节用 --verbose） ----------
const verbose = hasFlag('--verbose')
console.log(`code-factory gate · ${mode} · ${status}  (pass ${report.summary.pass} / fail ${fails.length} / skip ${skips.length})`)
if (verbose) {
  const icon = { pass: '✓', fail: '✗', skip: '—' }
  for (const l of layers) console.log(`  ${icon[l.status]} ${l.id} ${l.name.padEnd(8)} ${l.status.padEnd(5)} ${l.note ? l.note.split('\n')[0].slice(0, 100) : ''}`)
} else {
  for (const f of fails) {
    const lines = (f.note || '').split('\n').filter(Boolean)
    const head = lines[0] ?? ''
    const tail = lines.length > 1 ? lines[lines.length - 1] : ''
    const brief = tail && tail !== head ? `${head} … ${tail}` : head
    console.log(`  ✗ ${f.id} ${f.name}：${brief.slice(0, 160)}`)
  }
  if (skips.length) console.log(`  — 未执行：${skips.map((s) => s.id).join(', ')}（交付文案必须复述）`)
}
if (verbose) {
  for (const f of fails) {
    const body = (f.note || '').split('\n').slice(0, 12).join('\n')
    if (body) console.log(`\n  ✗ ${f.id} ${f.name}:\n${body}`)
  }
}
console.log(`  report: ${reportPath}`)
process.exit(fails.length ? 1 : 0)

function trim(s, max = 4000) {
  if (!s) return ''
  const lines = s.split('\n').filter(Boolean)
  return lines.slice(0, 40).join('\n').slice(0, max)
}
