#!/usr/bin/env node
/**
 * code-factory · 运行记录（证据与问题）
 *
 * 追加式 JSONL：`.dsh/factory/<runId>.jsonl`，一行一个事件，只追加、不修改。
 * 记录四类东西：gate 结果（证据）、决策、finding（问题）、verdict（判决）。
 *
 * 用法：
 *   node record.mjs init     --dir . [--run-id 20261213-2230-ledger] [--template service-basic]
 *   node record.mjs stage    --dir . --stage 5                # 读 gate-report.json 落一行
 *   node record.mjs decision --dir . --phase implement --decision "..." --why "..." --evidence "..." --result "tests green"
 *   node record.mjs finding  --dir . --severity major --where "src/index.ts:42" --problem "..." --fix "..." --evidence "command → exit 1" [--level 4]
 *   node record.mjs verdict  --dir . --reviewer t2v --verdict pass_with_issues [--blocker 0 --major 1 --minor 11]
 *   node record.mjs show     --dir . [--md]
 *
 * 硬规则：finding 必须有 evidence；severity=blocker 必须 level>=4（真跑过）。
 * 退出码：0 成功；1 读取/写入失败；2 用法或规则错误
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const argv = process.argv.slice(2)
const cmd = argv[0]
const hasFlag = (f) => argv.includes(f)
const opt = (name, def) => {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def
}
const num = (name, def) => {
  const v = opt(name, '')
  return v === '' ? def : Number(v)
}

const dir = resolve(opt('--dir', process.cwd()))
const factoryDir = join(dir, '.dsh', 'factory')
const SEV = new Set(['blocker', 'major', 'minor'])
const VERDICT = new Set(['pass', 'pass_with_issues', 'fail'])

function die(msg, code = 2) {
  console.error(`[record] ${msg}`)
  process.exit(code)
}

function resolveRunId(need = true) {
  const explicit = opt('--run-id', '')
  if (explicit) return explicit
  const cur = join(factoryDir, 'current')
  if (existsSync(cur)) return readFileSync(cur, 'utf8').trim()
  if (need) die('找不到 runId：先 `record.mjs init` 或显式传 --run-id')
  return ''
}

function logPath(runId) {
  return join(factoryDir, `${runId}.jsonl`)
}

function append(runId, obj) {
  const line = JSON.stringify({ ts: new Date().toISOString(), ...obj })
  appendFileSync(logPath(runId), line + '\n')
  return logPath(runId)
}

function readLog(runId) {
  const p = logPath(runId)
  if (!existsSync(p)) die(`记录不存在：${p}`, 1)
  return readFileSync(p, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
}

function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
}

// ---------- init ----------
if (cmd === 'init') {
  const template = opt('--template', '')
  const given = opt('--run-id', '')
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const rand = Math.random().toString(36).slice(2, 5)
  const auto = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${template ? '-' + slug(template) : ''}-${rand}`
  const runId = given || auto
  mkdirSync(factoryDir, { recursive: true })
  const p = logPath(runId)
  if (existsSync(p) && readFileSync(p, 'utf8').trim()) {
    console.error(`[record] 该 runId 已有记录：${p}（换个 --run-id，或直接用 show 查看）`)
    process.exit(1)
  }
  append(runId, { kind: 'meta', runId, template: template || null, dir })
  writeFileSync(join(factoryDir, 'current'), runId + '\n')
  console.log(`\ncode-factory record · ${runId}`)
  console.log(`  ${p}`)
  console.log('  下一步：跑 gate 后 `record.mjs stage --stage <n>`\n')
  process.exit(0)
}

// ---------- use ----------
if (cmd === 'use') {
  const runId = opt('--run-id', '')
  if (!runId) die('use 需要 --run-id')
  if (!existsSync(logPath(runId))) die(`记录不存在：${logPath(runId)}`, 1)
  mkdirSync(factoryDir, { recursive: true })
  writeFileSync(join(factoryDir, 'current'), runId + '\n')
  console.log(`[record] current → ${runId}`)
  process.exit(0)
}

// ---------- stage ----------
if (cmd === 'stage') {
  const stage = num('--stage', 0)
  if (!stage) die('缺少 --stage <1-6>')
  const runId = resolveRunId()
  const gatePath = join(dir, opt('--gate', 'gate-report.json'))
  if (!existsSync(gatePath)) die(`找不到 ${gatePath}：先跑 gate.mjs --full`, 1)
  const g = JSON.parse(readFileSync(gatePath, 'utf8'))
  append(runId, {
    kind: 'stage',
    stage,
    status: g.status,
    mode: g.mode,
    summary: g.summary,
    layers: (g.layers ?? []).map((l) => ({ id: l.id, status: l.status, note: (l.note || '').split('\n')[0].slice(0, 160) })),
  })
  console.log(`[record] stage ${stage} → ${g.status}（pass ${g.summary?.pass ?? '?'} / fail ${g.summary?.fail ?? '?'} / skip ${g.summary?.skip ?? '?'}）`)
  process.exit(0)
}

// ---------- decision ----------
if (cmd === 'decision') {
  const runId = resolveRunId()
  const decision = opt('--decision', '')
  const evidence = opt('--evidence', '')
  if (!decision || !evidence) die('decision 需要 --decision 与 --evidence（证据只收指针：commit/PR/file:line/产物路径）')
  append(runId, {
    kind: 'decision',
    phase: opt('--phase', 'implement'),
    decision,
    why: opt('--why', ''),
    evidence,
    result: opt('--result', ''),
  })
  console.log(`[record] decision · ${opt('--phase', 'implement')} · ${decision.slice(0, 60)}`)
  process.exit(0)
}

// ---------- finding ----------
if (cmd === 'finding') {
  const runId = resolveRunId()
  const severity = opt('--severity', 'major')
  const where = opt('--where', '')
  const problem = opt('--problem', '')
  const fix = opt('--fix', '')
  const evidence = opt('--evidence', '')
  const level = num('--level', 4)
  if (!SEV.has(severity)) die(`--severity 只能是 ${[...SEV].join(' / ')}`)
  if (!where || !problem) die('finding 需要 --where 与 --problem')
  if (!evidence) die('finding 必须有 --evidence（命令 + 实际输出，或 file:line）')
  if (!Number.isInteger(level) || level < 1 || level > 5) die('--level 取 1-5（4=真跑过，5=在运行的应用里复现）')
  if (severity === 'blocker' && level < 4) die('blocker 必须 level>=4：没真跑过的观察只能标 major/minor（见 gate-matrix.md L6）')
  append(runId, { kind: 'finding', severity, where, problem, fix, evidence, level })
  console.log(`[record] finding · ${severity} · ${where} · level ${level}`)
  process.exit(0)
}

// ---------- verdict ----------
if (cmd === 'verdict') {
  const runId = resolveRunId()
  const verdict = opt('--verdict', '')
  if (!VERDICT.has(verdict)) die(`--verdict 只能是 ${[...VERDICT].join(' / ')}`)
  append(runId, {
    kind: 'verdict',
    reviewer: opt('--reviewer', 'unknown'),
    verdict,
    counts: { blocker: num('--blocker', 0), major: num('--major', 0), minor: num('--minor', 0) },
    summary: opt('--summary', ''),
  })
  console.log(`[record] verdict · ${verdict}`)
  process.exit(0)
}

// ---------- show ----------
if (cmd === 'show') {
  const runId = resolveRunId()
  const rows = readLog(runId)
  const meta = rows.find((r) => r.kind === 'meta') ?? {}
  const stages = rows.filter((r) => r.kind === 'stage')
  const decisions = rows.filter((r) => r.kind === 'decision')
  const findings = rows.filter((r) => r.kind === 'finding')
  const verdicts = rows.filter((r) => r.kind === 'verdict')
  const md = hasFlag('--md')
  const open = findings.filter((f) => f.severity === 'blocker').length

  if (md) {
    const L = []
    L.push(`## 运行记录 ${runId}`)
    L.push('')
    if (meta.template) L.push(`- 模板：\`${meta.template}\``)
    L.push(`- 记录：\`.dsh/factory/${runId}.jsonl\``)
    L.push('')
    L.push('### 门禁')
    L.push('')
    L.push('| 阶段 | 状态 | pass | fail | skip |')
    L.push('|---|---|---|---|---|')
    for (const s of stages) L.push(`| ${s.stage} | ${s.status} | ${s.summary?.pass ?? ''} | ${s.summary?.fail ?? ''} | ${s.summary?.skip ?? ''} |`)
    if (decisions.length) {
      L.push('')
      L.push('### 决策')
      L.push('')
      L.push('| 阶段 | 决策 | 理由 | 证据 | 结果 |')
      L.push('|---|---|---|---|---|')
      for (const d of decisions) L.push(`| ${d.phase} | ${d.decision} | ${d.why || '-'} | ${d.evidence} | ${d.result || '-'} |`)
    }
    if (findings.length) {
      L.push('')
      L.push('### 问题')
      L.push('')
      L.push('| 严重度 | 位置 | 问题 | 改法 | 证据 | 级 |')
      L.push('|---|---|---|---|---|---|')
      for (const f of findings) L.push(`| ${f.severity} | ${f.where} | ${f.problem} | ${f.fix || '-'} | ${f.evidence} | ${f.level} |`)
    }
    if (verdicts.length) {
      L.push('')
      L.push('### 判决')
      L.push('')
      for (const v of verdicts) L.push(`- ${v.reviewer}: **${v.verdict}**（blocker ${v.counts.blocker} / major ${v.counts.major} / minor ${v.counts.minor}）`)
    }
    console.log(L.join('\n'))
    process.exit(0)
  }

  console.log(`\ncode-factory record · ${runId}`)
  if (meta.template) console.log(`  template: ${meta.template}`)
  for (const s of stages) console.log(`  stage ${s.stage}  ${s.status.padEnd(16)} pass ${s.summary?.pass ?? '-'} / fail ${s.summary?.fail ?? '-'} / skip ${s.summary?.skip ?? '-'}`)
  if (decisions.length) console.log(`  decisions: ${decisions.length}`)
  if (findings.length) {
    console.log(`  findings: ${findings.length}（blocker ${open}）`)
    for (const f of findings) console.log(`    ${f.severity.padEnd(8)} ${f.where.padEnd(28)} ${f.problem.slice(0, 60)}  [L${f.level}]`)
  }
  for (const v of verdicts) console.log(`  verdict: ${v.reviewer} → ${v.verdict}`)
  console.log(`  file: ${logPath(runId)}\n`)
  process.exit(0)
}

die(`未知子命令：${cmd ?? '(空)'}；可用：init / stage / decision / finding / verdict / show`)
