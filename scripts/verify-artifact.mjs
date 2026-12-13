#!/usr/bin/env node
/**
 * code-factory · 契约校验器
 *
 * 用法：
 *   node verify-artifact.mjs [--dir .] [--factory factory.json] [--json contract-report.json]
 *
 * 退出码：0 = 契约通过；1 = 有缺失/违规；2 = 用法或 factory.json 不合法
 *
 * 它只做布尔判定：文件在不在、导出有没有、必需段落有没有。
 * 「好不好」不归它管——那是 L6 agent verifier 的事。
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const argv = process.argv.slice(2)
const opt = (name, def) => {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def
}

const dir = resolve(opt('--dir', process.cwd()))
const factoryPath = resolve(dir, opt('--factory', 'factory.json'))
const reportPath = resolve(dir, opt('--json', 'contract-report.json'))

if (!existsSync(factoryPath)) {
  console.error(`[contract] 找不到 factory.json：${factoryPath}`)
  process.exit(2)
}

let factory
try {
  factory = JSON.parse(readFileSync(factoryPath, 'utf8'))
} catch (e) {
  console.error(`[contract] factory.json 不是合法 JSON：${e.message}`)
  process.exit(2)
}

const artifacts = factory.requiredArtifacts
if (!Array.isArray(artifacts) || artifacts.length === 0) {
  console.error('[contract] factory.json 缺少 requiredArtifacts（非空数组）；契约层没有判定对象')
  process.exit(2)
}

// ---------- 文件枚举（支持 * 与 **） ----------
const IGNORE = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.venv', '__pycache__'])
function walk(root, depth = 0, acc = []) {
  if (depth > 6 || !existsSync(root)) return acc
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (IGNORE.has(entry.name)) continue
    const p = join(root, entry.name)
    if (entry.isDirectory()) walk(p, depth + 1, acc)
    else acc.push(p)
  }
  return acc
}
const all = walk(dir)
const rel = (p) => p.slice(dir.length + 1)

function globToRe(glob) {
  let out = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === '*') {
      if (glob[i + 1] === '*') {
        out += '.*'
        i++
        if (glob[i + 1] === '/') i++
      } else out += '[^/]*'
    } else if ('\\^$+.()|{}[]'.includes(c)) out += '\\' + c
    else out += c
  }
  return new RegExp('^' + out + '$')
}
function matchArtifacts(pattern) {
  if (!pattern.includes('*')) {
    const p = join(dir, pattern)
    return existsSync(p) && statSync(p).isFile() ? [p] : []
  }
  const re = globToRe(pattern)
  return all.filter((p) => re.test(rel(p)))
}

// ---------- 逐条判定 ----------
const issues = []
const checked = []

for (const a of artifacts) {
  if (!a || typeof a.path !== 'string') {
    issues.push({ path: String(a?.path ?? '?'), rule: 'schema', problem: 'requiredArtifacts 条目缺少 path' })
    continue
  }
  const hits = matchArtifacts(a.path)
  const item = { path: a.path, found: hits.length, rules: [], ok: true }

  if (a.mustExist === false) {
    if (hits.length > 0) {
      item.rules.push('mustExist:false')
      issues.push({ path: a.path, rule: 'mustExist:false', problem: `文件不应存在，但找到 ${hits.length} 个` })
      item.ok = false
    }
    checked.push(item)
    continue
  }

  if (hits.length === 0) {
    issues.push({ path: a.path, rule: 'exists', problem: '文件缺失' })
    item.ok = false
    checked.push(item)
    continue
  }

  if (a.mustExport) {
    const names = Array.isArray(a.mustExport) ? a.mustExport : [a.mustExport]
    const text = hits.map((h) => readFileSync(h, 'utf8')).join('\n')
    for (const name of names) {
      const re = new RegExp(
        `(?:export\\s+(?:async\\s+)?(?:function|const|let|var|class|default)\\s+${escapeRe(name)}\\b)` +
          `|(?:export\\s*\\{[^}]*\\b${escapeRe(name)}\\b)` +
          `|(?:exports\\.${escapeRe(name)}\\s*=)`,
      )
      item.rules.push(`export:${name}`)
      if (!re.test(text)) {
        issues.push({ path: a.path, rule: `export:${name}`, problem: `未找到导出 ${name}` })
        item.ok = false
      }
    }
  }

  if (a.mustContain) {
    const needles = Array.isArray(a.mustContain) ? a.mustContain : [a.mustContain]
    const text = hits.map((h) => readFileSync(h, 'utf8')).join('\n')
    for (const needle of needles) {
      item.rules.push(`contain:${needle}`)
      if (!text.includes(needle)) {
        issues.push({ path: a.path, rule: `contain:${needle}`, problem: `缺少必需内容：${needle}` })
        item.ok = false
      }
    }
  }

  if (a.mustNotContain) {
    const needles = Array.isArray(a.mustNotContain) ? a.mustNotContain : [a.mustNotContain]
    const text = hits.map((h) => readFileSync(h, 'utf8')).join('\n')
    for (const needle of needles) {
      item.rules.push(`not-contain:${needle}`)
      if (text.includes(needle)) {
        issues.push({ path: a.path, rule: `not-contain:${needle}`, problem: `出现禁止内容：${needle}` })
        item.ok = false
      }
    }
  }

  checked.push(item)
}

const report = {
  tool: 'code-factory/verify-artifact',
  version: 1,
  status: issues.length ? 'fail' : 'pass',
  dir,
  factory: factoryPath,
  template: factory.template ?? null,
  checked,
  issues,
  ranAt: new Date().toISOString(),
}
writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n')

console.log(`\ncode-factory contract · ${issues.length ? 'FAIL' : 'PASS'} · ${artifacts.length} 条契约`)
for (const c of checked) console.log(`  ${c.ok ? '✓' : '✗'} ${c.path}  (files ${c.found})`)
if (issues.length) {
  console.log('')
  for (const i of issues) console.log(`  ✗ [${i.rule}] ${i.path}: ${i.problem}`)
}
console.log(`  report: ${reportPath}\n`)
process.exit(issues.length ? 1 : 0)

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
