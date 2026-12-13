#!/usr/bin/env node
/**
 * code-factory-intake · 把一句问题 / 一条候选 / 一个 finding 规范成标准问题卡
 *
 * 只做识别与格式化，不判断真假、不写台账、不修复。
 * 输出一份标准 JSON，可直接喂给 code-factory-manager 的 add / dispatch。
 *
 * 用法：
 *   node intake.mjs --problem "..." [--title "..."] [--class kebab] [--where "file:line"]
 *                    [--severity blocker|major|minor] [--evidence "cmd → 输出"]
 *                    [--level 1-5] [--repro "..."] [--acceptance "..."]
 *                    [--scope family|project:<path>] [--dir <project>] [--json]
 *
 * 退出码：0 成功（含 duplicate）；1 读取失败；2 格式不合格（缺必填/规则冲突）
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'

const argv = process.argv.slice(2)
const opt = (n, d = '') => {
  const i = argv.indexOf(n)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d
}
const has = (f) => argv.includes(f)

const dir = resolve(opt('--dir', process.cwd()))
const ledgerPath = opt('--ledger', process.env.DSH_FAMILY_LEDGER || join(homedir(), '.dsh', 'family', 'issues.jsonl'))
const slug = (s) => String(s).toLowerCase().replace(/[^\w\u4e00-\u9fa5]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
const fp = (s) => createHash('sha1').update(String(s).trim().toLowerCase()).digest('hex').slice(0, 12)

const problem = opt('--problem', '')
const title = opt('--title', '') || problem
const evidence = opt('--evidence', '')
const where = opt('--where', '')
const severity = opt('--severity', 'major')
const level = Number(opt('--level', evidence ? '4' : '3'))
const cls = opt('--class', '') || slug(problem || title)
const scopeArg = opt('--scope', '')
const scope = scopeArg ? (scopeArg.startsWith('project:') ? scopeArg.slice(8) : scopeArg) : `project:${dir}`

const missing = []
if (!problem && !title) missing.push('--problem 或 --title')
if (!cls) missing.push('--class（或可推导的问题描述）')
if (!evidence) missing.push('--evidence（命令+输出，或 commit / file:line）')
if (!['blocker', 'major', 'minor'].includes(severity)) missing.push('--severity 只能是 blocker|major|minor')
if (!Number.isInteger(level) || level < 1 || level > 5) missing.push('--level 取 1-5')
if (severity === 'blocker' && level < 4) missing.push('blocker 必须 level>=4（没真跑过的观察只能标 major/minor）')
if (evidence && evidence.trim().length < 8) missing.push('--evidence 太短：只收指针（command → output / commit / file:line）')

if (missing.length) {
  console.error('问题卡不合格：')
  for (const m of missing) console.error(`  ✗ ${m}`)
  console.error('\n先补全再交给 manager；不合格的卡派出去也会被退回。')
  process.exit(2)
}

// ---------- 只读：工厂是否已覆盖 / 台账是否已有 ----------
const covered = { byCheck: null, knownGap: false }
const factoryPath = join(dir, 'factory.json')
if (existsSync(factoryPath)) {
  try {
    const f = JSON.parse(readFileSync(factoryPath, 'utf8'))
    for (const c of f.extraChecks ?? []) {
      const n = String(c?.name ?? '')
      if (n && (n === cls || n.includes(cls) || cls.includes(slug(n)))) covered.byCheck = `extraChecks[name=${n}]`
    }
  } catch {
    /* 契约坏了是 gate 的事 */
  }
}
for (const p of [join(dir, '.dsh', 'factory', 'correction-map.md'), join(dir, 'correction-map.md')]) {
  if (!existsSync(p)) continue
  for (const line of readFileSync(p, 'utf8').split('\n').filter((l) => /^\|\s*\d{4}-\d{2}-\d{2}/.test(l))) {
    const cells = line.split('|').map((c) => c.trim())
    const correction = cells[2] ?? ''
    const enforcedBy = (cells[5] ?? '').replace(/`/g, '')
    if (slug(correction) !== cls) continue
    if (!enforcedBy || /待接入|待补|缺失|未物化|^-$|^—$/.test(enforcedBy)) covered.knownGap = true
    else covered.byCheck = covered.byCheck || enforcedBy
  }
}
let duplicateOf = null
if (existsSync(ledgerPath)) {
  const folded = new Map()
  for (const line of readFileSync(ledgerPath, 'utf8').split('\n').filter(Boolean)) {
    let r
    try {
      r = JSON.parse(line)
    } catch {
      continue
    }
    if (r.kind === 'add') folded.set(r.id, { ...r })
    else if (r.kind === 'update' && folded.has(r.id)) folded.get(r.id).status = r.status ?? folded.get(r.id).status
  }
  const hit = [...folded.values()].find((i) => i.fingerprint === fp(cls))
  if (hit) duplicateOf = { id: hit.id, status: hit.status }
}

const record = {
  standard: 'code-factory/problem/v1',
  class: cls,
  title,
  scope,
  severity,
  where,
  evidence,
  level,
  repro: opt('--repro', ''),
  acceptanceHint: opt('--acceptance', ''),
  owner: opt('--owner', 'code-factory'),
  checks: { coveredBy: covered.byCheck, knownGap: covered.knownGap, duplicateOf },
  fingerprint: fp(cls),
}

if (has('--json')) {
  console.log(JSON.stringify(record, null, 2))
  process.exit(0)
}

const flags = [
  covered.byCheck ? `已覆盖 ${covered.byCheck}` : '未覆盖',
  covered.knownGap ? '纠正表有缺口' : '',
  duplicateOf ? `台账已有 ${duplicateOf.id}(${duplicateOf.status})` : '台账无同类',
]
  .filter(Boolean)
  .join(' · ')

console.log(`问题卡 ✓ ${severity} · ${cls}`)
console.log(`  ${title.slice(0, 70)}`)
console.log(`  ${flags}`)
if (duplicateOf) {
  console.log(`  下一步：不要新建，改用 update --id ${duplicateOf.id}（或先关闭旧项）`)
} else if (covered.byCheck) {
  console.log('  下一步：已有检查覆盖，先复现它为什么没拦住，再决定修检查还是修代码')
} else {
  console.log(`  下一步：node issues.mjs add --class ${cls} --title "${title.slice(0, 30)}" --evidence "${evidence.slice(0, 40)}"`)
}
