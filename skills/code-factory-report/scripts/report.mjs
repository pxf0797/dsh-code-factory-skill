#!/usr/bin/env node
/**
 * code-factory-report · 把已解决的问题整理成标准报告与修复台账
 *
 * 读台账（+ 可选的项目运行记录与门禁报告），输出标准 Markdown：
 *   --issue <id>   单个问题报告（问题/状态/证据/验证）
 *   --all          所有已关闭问题的修复台账表
 *
 * 用法：
 *   node report.mjs --ledger <path> [--dir <project>] --issue iss-... [--out <file>] [--strict]
 *   node report.mjs --ledger <path> [--dir <project>] --all [--out <file>] [--strict]
 *   node report.mjs ... --json
 *
 * 退出码：0 成功；1 --strict 且证据缺失；2 用法错误
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { homedir } from 'node:os'
import { spawnSync } from 'node:child_process'

const argv = process.argv.slice(2)
const opt = (n, d = '') => {
  const i = argv.indexOf(n)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d
}
const has = (f) => argv.includes(f)

const LEDGER = opt('--ledger', process.env.DSH_FAMILY_LEDGER || join(homedir(), '.dsh', 'family', 'issues.jsonl'))
const dir = opt('--dir', '')
const issueId = opt('--issue', '')
const all = has('--all')
const strict = has('--strict')

if (!issueId && !all) {
  console.error('report 需要 --issue <id> 或 --all')
  process.exit(2)
}
if (!existsSync(LEDGER)) {
  console.error(`找不到台账：${LEDGER}`)
  process.exit(2)
}

// ---------- 折叠台账 ----------
const folded = new Map()
for (const line of readFileSync(LEDGER, 'utf8').split('\n').filter(Boolean)) {
  let r
  try {
    r = JSON.parse(line)
  } catch {
    continue
  }
  if (r.kind === 'add') folded.set(r.id, { ...r, updates: [] })
  else if (r.kind === 'update' && folded.has(r.id)) {
    const cur = folded.get(r.id)
    cur.status = r.status ?? cur.status
    cur.evidence = r.evidence ?? cur.evidence
    cur.enforcedBy = r.enforcedBy ?? cur.enforcedBy
    cur.owner = r.owner ?? cur.owner
    cur.updatedAt = r.ts
    cur.updates.push(r)
  }
}
const issues = [...folded.values()]
const closed = issues.filter((i) => ['fixed', 'wontfix', 'blocked'].includes(i.status))
const selected = issueId ? issues.filter((i) => i.id === issueId) : closed
if (issueId && !selected.length) {
  console.error(`台账里没有 ${issueId}`)
  process.exit(2)
}

// ---------- 关联证据：项目运行记录里的同位置 finding ----------
function runEvidence(issue) {
  if (!dir) return []
  const fd = join(dir, '.dsh', 'factory')
  if (!existsSync(fd)) return []
  const hits = []
  for (const f of readdirSync(fd).filter((n) => n.endsWith('.jsonl'))) {
    for (const line of readFileSync(join(fd, f), 'utf8').split('\n').filter(Boolean)) {
      let r
      try {
        r = JSON.parse(line)
      } catch {
        continue
      }
      if (r.kind !== 'finding') continue
      if (issue.where && r.where && r.where !== issue.where) continue
      hits.push({ run: f.replace(/\.jsonl$/, ''), where: r.where, problem: r.problem, evidence: r.evidence, level: r.level })
    }
  }
  return hits
}
function gateState() {
  if (!dir) return null
  const p = join(dir, 'gate-report.json')
  if (!existsSync(p)) return null
  try {
    const g = JSON.parse(readFileSync(p, 'utf8'))
    return { status: g.status, skips: (g.layers ?? []).filter((l) => l.status === 'skip').map((l) => l.id) }
  } catch {
    return null
  }
}
function gitHeadAt(scope) {
  if (!scope || !scope.startsWith('/')) return ''
  const r = spawnSync('git', ['-C', scope, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() : ''
}

// ---------- 渲染 ----------
const missingEvidence = selected.filter((i) => i.status === 'fixed' && !i.evidence)
function singleMd(i) {
  const ev = runEvidence(i)
  const g = gateState()
  const L = []
  L.push(`# 问题报告 ${i.id}`)
  L.push('')
  L.push(`| 项 | 值 |`)
  L.push(`|---|---|`)
  L.push(`| 问题 | ${i.title} |`)
  L.push(`| 类别 | \`${i.class}\` |`)
  L.push(`| 状态 | ${i.status} |`)
  L.push(`| 严重度 | ${i.severity} |`)
  L.push(`| 归属 | ${i.owner || '-'} |`)
  L.push(`| 落地检查 | ${i.enforcedBy || '-'} |`)
  L.push(`| 位置 | ${i.where || '-'} |`)
  if (i.snapshot) L.push(`| 代码版本 | ${i.snapshot} |`)
  L.push(`| 关闭时间 | ${i.updatedAt || '-'} |`)
  L.push('')
  L.push('## 证据')
  L.push('')
  L.push(`- 台账证据：${i.evidence || '**缺失**'}`)
  for (const e of ev) L.push(`- 运行记录（${e.run}，level ${e.level ?? '?'}）：${e.evidence}（${e.where}）`)
  L.push('')
  L.push('## 验证')
  L.push('')
  if (g) L.push(`- 门禁：${g.status}${g.skips.length ? `（${g.skips.join(', ')} 未执行）` : ''}`)
  else L.push('- 门禁：未提供 --dir 或没有 gate-report.json')
  const head = i.scope && i.scope.startsWith('/') ? gitHeadAt(i.scope) : ''
  if (i.snapshot && head) L.push(`- 当前 HEAD：${head}（记录时 ${i.snapshot}${head === i.snapshot ? '，一致' : '，已变化 → 需重验'}）`)
  return L.join('\n')
}
function tableMd(list) {
  const g = gateState()
  const L = []
  L.push('# 修复台账')
  L.push('')
  L.push(`- 记录：\`${LEDGER}\``)
  if (g) L.push(`- 最近门禁：${g.status}${g.skips.length ? `（${g.skips.join(', ')} 未执行）` : ''}`)
  L.push('')
  L.push('| id | 问题 | 状态 | 严重度 | 落地检查 | 证据 |')
  L.push('|---|---|---|---|---|---|')
  for (const i of list) L.push(`| ${i.id} | ${i.title} | ${i.status} | ${i.severity} | ${i.enforcedBy || '-'} | ${i.evidence || '**缺失**'} |`)
  return L.join('\n')
}

let out
if (all) out = tableMd(selected)
else out = singleMd(selected[0])

if (has('--json')) {
  console.log(JSON.stringify(selected.map((i) => ({ ...i, runEvidence: runEvidence(i) })), null, 2))
  process.exit(strict && missingEvidence.length ? 1 : 0)
}

const outPath = opt('--out', '')
if (outPath) {
  mkdirSync(dirname(resolve(outPath)), { recursive: true })
  writeFileSync(resolve(outPath), out + '\n')
  console.log(`[report] 已写入 ${resolve(outPath)}`)
} else if (dir) {
  // 给了 --dir 就一定有文件产出：单条 → <id>.md；--all → 修复台账.md
  const p = all ? join(dir, '.dsh', 'reports', '修复台账.md') : join(dir, '.dsh', 'reports', `${selected[0].id}.md`)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, out + '\n')
  console.log(`[report] 已写入 ${p}`)
} else {
  console.log(out)
}

if (missingEvidence.length) {
  console.error(`\n[report] ${missingEvidence.length} 条 fixed 缺少证据：${missingEvidence.map((i) => i.id).join(', ')}`)
  process.exit(strict ? 1 : 0)
}
