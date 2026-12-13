#!/usr/bin/env node
/**
 * code-factory-manager · 问题台账 + 派工单 + 运行记录
 *
 * 一个追加式 JSONL，四类事件：run（每轮管理）、dispatch（派工单）、add（问题）、update（状态）。
 * 并发安全：所有写操作持文件锁（mkdir），同一 class 只有一个人能领。
 *
 * 用法：
 *   node issues.mjs run-start [--goal "..."] [--scope family|project:<path>]
 *   node issues.mjs add       --class <kebab> --title "..." [--scope ...] [--kind code|skill|process]
 *                             [--where "file:line"] [--severity ...] [--owner ...] [--enforcedBy ...]
 *                             [--evidence "..."] [--note "..."] [--snapshot <sha>] [--parent iss-...]
 *   node issues.mjs dispatch  --issue <iss-id> --target <skill> --goal "..." --acceptance "..."
 *                             [--inputs "..."] [--artifacts "..."] [--out-of-scope "..."]
 *   node issues.mjs run-end   --outcome dispatched|no-action|escalated [--note "..."]
 *   node issues.mjs update    --id <id> --status <...> [--expect <旧状态>] [--evidence ...]
 *                             [--owner ...] [--enforcedBy ...] [--note ...] [--snapshot ...]
 *   node issues.mjs audit     [--json]       # 机械校验：悬空 run、半张派工单、无证据关闭
 *   node issues.mjs list      [--status ...] [--class ...] [--scope ...] [--stale] [--json]
 *   node issues.mjs get       --id <id>
 *   node issues.mjs show      [--md]
 *
 * 台账默认路径：$DSH_FAMILY_LEDGER 或 ~/.dsh/family/issues.jsonl
 * 退出码：0 成功/duplicate；1 读取或锁失败、audit 有违规；2 用法、状态迁移或规则冲突
 */
import { existsSync, mkdirSync, readFileSync, appendFileSync, statSync, rmSync, writeFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { spawnSync } from 'node:child_process'

const argv = process.argv.slice(2)
const cmd = argv[0]
const opt = (name, def = '') => {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def
}
const has = (f) => argv.includes(f)

const LEDGER = opt('--ledger', process.env.DSH_FAMILY_LEDGER || join(homedir(), '.dsh', 'family', 'issues.jsonl'))
const CURRENT_RUN = `${LEDGER}.current-run`
const STATUSES = ['open', 'routed', 'in-progress', 'blocked', 'fixed', 'wontfix']
const TRANSITIONS = {
  open: ['routed', 'in-progress', 'blocked', 'wontfix'],
  routed: ['in-progress', 'blocked', 'fixed', 'wontfix', 'open'],
  'in-progress': ['fixed', 'blocked', 'wontfix'],
  blocked: ['open', 'in-progress', 'wontfix'],
  fixed: ['open'],
  wontfix: ['open'],
}
const SEV = ['blocker', 'major', 'minor']
const OUTCOMES = ['dispatched', 'no-action', 'escalated']
const REQUIRED_BRIEF = ['goal', 'acceptance']

class Fail extends Error {
  constructor(msg, code = 2) {
    super(msg)
    this.code = code
  }
}
function die(msg, code = 2) {
  console.error(`[issues] ${msg}`)
  process.exit(code)
}
const fingerprint = (cls) => createHash('sha1').update(String(cls).trim().toLowerCase()).digest('hex').slice(0, 12)
const stamp = () => new Date().toISOString()

function readRows() {
  if (!existsSync(LEDGER)) return []
  return readFileSync(LEDGER, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap((l) => {
      try {
        return [JSON.parse(l)]
      } catch {
        return []
      }
    })
}
function foldIssues() {
  const byId = new Map()
  for (const r of readRows()) {
    if (r.kind === 'add') byId.set(r.id, { ...r, history: [] })
    else if (r.kind === 'update' && byId.has(r.id)) {
      const cur = byId.get(r.id)
      const before = cur.status
      cur.status = r.status ?? cur.status
      cur.owner = r.owner ?? cur.owner
      cur.enforcedBy = r.enforcedBy ?? cur.enforcedBy
      cur.evidence = r.evidence ?? cur.evidence
      cur.note = r.note ?? cur.note
      cur.snapshot = r.snapshot ?? cur.snapshot
      cur.updatedAt = r.ts
      cur.history.push({ ts: r.ts, from: before, to: cur.status, note: r.note ?? '' })
    }
  }
  return [...byId.values()]
}
function foldRuns() {
  const runs = new Map()
  for (const r of readRows()) {
    if (r.kind === 'run' && r.event === 'start') runs.set(r.runId, { ...r, dispatches: [], endedAt: null, outcome: null, note: '' })
    else if (r.kind === 'run' && r.event === 'end' && runs.has(r.runId)) {
      const cur = runs.get(r.runId)
      cur.endedAt = r.ts
      cur.outcome = r.outcome
      cur.note = r.note ?? ''
    } else if (r.kind === 'dispatch') {
      const run = runs.get(r.runId)
      if (run) run.dispatches.push(r)
    }
  }
  return [...runs.values()]
}
function dispatches() {
  return readRows().filter((r) => r.kind === 'dispatch')
}
function append(obj) {
  mkdirSync(dirname(LEDGER), { recursive: true })
  appendFileSync(LEDGER, JSON.stringify({ ts: stamp(), ...obj }) + '\n')
}

// ---------- 文件锁 ----------
const LOCK = `${LEDGER}.lock`
const LOCK_STALE_MS = 15000
const LOCK_WAIT_MS = 8000
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
function withLock(fn) {
  const start = Date.now()
  for (;;) {
    try {
      mkdirSync(LOCK)
      try {
        writeFileSync(join(LOCK, 'owner'), `${process.pid} ${stamp()}\n`)
      } catch {
        /* diagnostic only */
      }
      break
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
      try {
        if (Date.now() - statSync(LOCK).mtimeMs > LOCK_STALE_MS) {
          rmSync(LOCK, { recursive: true, force: true })
          continue
        }
      } catch {
        /* released */
      }
      if (Date.now() - start > LOCK_WAIT_MS) die(`台账被另一个进程占用超过 ${LOCK_WAIT_MS}ms（锁：${LOCK}）`, 1)
      sleep(40)
    }
  }
  try {
    return fn()
  } finally {
    rmSync(LOCK, { recursive: true, force: true })
  }
}
function runLocked(fn) {
  try {
    return withLock(fn)
  } catch (e) {
    if (e instanceof Fail) die(e.message, e.code)
    throw e
  }
}

function nextSeq(prefix, taken) {
  const d = new Date()
  const day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
  const base = `${prefix}-${day}-`
  const used = new Set([...taken].filter((id) => id.startsWith(base)))
  let n = used.size + 1
  while (used.has(`${base}${String(n).padStart(3, '0')}`)) n++
  return `${base}${String(n).padStart(3, '0')}`
}
function nextRunId() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `run-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${Math.random().toString(36).slice(2, 5)}`
}
function currentRunId() {
  if (!existsSync(CURRENT_RUN)) return ''
  return readFileSync(CURRENT_RUN, 'utf8').trim()
}

// ---------- run-start ----------
if (cmd === 'run-start') {
  const runId = runLocked(() => {
    const id = nextRunId()
    append({ kind: 'run', event: 'start', runId: id, goal: opt('--goal', ''), scope: opt('--scope', 'family') })
    mkdirSync(dirname(CURRENT_RUN), { recursive: true })
    writeFileSync(CURRENT_RUN, id + '\n')
    return id
  })
  const open = foldRuns().filter((r) => !r.endedAt)
  console.log(`[run] ${runId} 开启（未结束的 run：${open.length}）`)
  if (open.length > 1) {
    console.log(`  ⚠ 还有 ${open.length - 1} 个未结束的 run：${open.filter((r) => r.runId !== runId).map((r) => r.runId).join(', ')}`)
    console.log('  并发场景请显式传 --run；结束用 run-end，别让 run 悬空')
  }
  process.exit(0)
}

// ---------- add ----------
if (cmd === 'add') {
  const cls = opt('--class')
  const title = opt('--title')
  if (!cls || !title) die('add 需要 --class 与 --title')
  const sev = opt('--severity', 'major')
  if (!SEV.includes(sev)) die(`--severity 只能是 ${SEV.join(' / ')}`)
  const scopeArg = opt('--scope', 'family')
  const scope = scopeArg.startsWith('project:') ? scopeArg.slice(8) : scopeArg
  const snapshot = opt('--snapshot', '')
  const result = runLocked(() => {
    const items = foldIssues()
    const fp = fingerprint(cls)
    const existing = items.find((i) => i.fingerprint === fp && !['fixed', 'wontfix'].includes(i.status))
    if (existing) return { duplicate: true, id: existing.id, status: existing.status, fingerprint: fp }
    const issue = {
      kind: 'add',
      id: nextSeq('iss', items.map((i) => i.id)),
      scope,
      issueKind: opt('--kind', 'code'),
      class: cls,
      title,
      where: opt('--where', ''),
      severity: sev,
      status: 'open',
      owner: opt('--owner', ''),
      enforcedBy: opt('--enforcedBy', ''),
      evidence: opt('--evidence', ''),
      note: opt('--note', ''),
      parent: opt('--parent', ''),
      snapshot,
      runId: currentRunId(),
      fingerprint: fp,
      history: [],
    }
    append(issue)
    return issue
  })
  if (result.duplicate) console.log(JSON.stringify(result))
  else console.log(`${result.id}  ${sev}  ${cls}  ${title}  (fp ${result.fingerprint})`)
  process.exit(0)
}

// ---------- dispatch（派工单；同时把 issue 推到 routed） ----------
if (cmd === 'dispatch') {
  const issueId = opt('--issue', '')
  const target = opt('--target', '')
  const brief = {
    goal: opt('--goal', ''),
    acceptance: opt('--acceptance', ''),
    inputs: opt('--inputs', ''),
    artifacts: opt('--artifacts', ''),
    outOfScope: opt('--out-of-scope', ''),
  }
  if (!issueId || !target) die('dispatch 需要 --issue 与 --target')
  for (const k of REQUIRED_BRIEF) if (!brief[k]) die(`派工单缺 ${k}：「目标/验收」缺一段就是没派清楚`)
  const result = runLocked(() => {
    const items = foldIssues()
    const issue = items.find((i) => i.id === issueId)
    if (!issue) throw new Fail(`找不到 ${issueId}`, 1)
    if (issue.status === 'fixed' || issue.status === 'wontfix') throw new Fail(`${issueId} 已关闭（${issue.status}），先 open 再重派`)
    const openDispatch = dispatches().find((d) => d.issueId === issueId)
    if (openDispatch && !['fixed', 'wontfix'].includes(issue.status)) throw new Fail(`${issueId} 已有派工单 ${openDispatch.id}（${openDispatch.target}），不要重复派；要改派先 update 回 open`)
    const id = nextSeq('dsp', dispatches().map((d) => d.id))
    const runId = currentRunId()
    if (!runId) throw new Fail('没有进行中的 run：先 run-start（每次管理都要有运行记录）', 1)
    append({ kind: 'dispatch', id, issueId, target, brief, runId })
    if (issue.status === 'open') append({ kind: 'update', id: issueId, status: 'routed', owner: target })
    return { id, runId, from: issue.status }
  })
  console.log(`[dispatch] ${result.id} → ${target}（issue ${issueId}: ${result.from} → routed，run ${result.runId}）`)
  process.exit(0)
}

// ---------- run-end ----------
if (cmd === 'run-end') {
  const outcome = opt('--outcome', '')
  if (!OUTCOMES.includes(outcome)) die(`--outcome 只能是 ${OUTCOMES.join(' / ')}`)
  const result = runLocked(() => {
    const runId = opt('--run', '') || currentRunId()
    if (!runId) throw new Fail('没有进行中的 run：先 run-start', 1)
    const runs = foldRuns()
    const run = runs.find((r) => r.runId === runId)
    if (!run) throw new Fail(`找不到 run ${runId}`, 1)
    if (run.endedAt) throw new Fail(`run ${runId} 已经结束（${run.outcome}）`)
    if (outcome === 'dispatched' && run.dispatches.length === 0) {
      throw new Fail('outcome=dispatched 但本轮没有任何派工单：要么先 dispatch，要么如实记 no-action')
    }
    if (outcome !== 'dispatched' && !opt('--note', '')) throw new Fail(`${outcome} 必须带 --note（写清为什么这一轮没有派工）`)
    append({ kind: 'run', event: 'end', runId, outcome, note: opt('--note', '') })
    return { runId, outcome, count: run.dispatches.length }
  })
  console.log(`[run] ${result.runId} 结束：${result.outcome}（派工 ${result.count} 张）`)
  console.log(`  下一步：issues.mjs status [--dir <项目>] 看当前状态全貌`)
  process.exit(0)
}

// ---------- update ----------
if (cmd === 'update') {
  const id = opt('--id')
  const status = opt('--status')
  if (!id || !status) die('update 需要 --id 与 --status')
  if (!STATUSES.includes(status)) die(`--status 只能是 ${STATUSES.join(' / ')}`)
  const result = runLocked(() => {
    const cur = foldIssues().find((i) => i.id === id)
    if (!cur) throw new Fail(`找不到 ${id}`, 1)
    const expect = opt('--expect', '')
    if (expect && cur.status !== expect) throw new Fail(`乐观锁失败：${id} 当前是 ${cur.status}，不是 ${expect}（别人先改了，重新读一遍）`)
    if (!TRANSITIONS[cur.status].includes(status)) throw new Fail(`非法状态迁移：${cur.status} → ${status}（允许：${TRANSITIONS[cur.status].join(', ')}）`)
    if (status === 'fixed' && !opt('--evidence', '')) throw new Fail('fixed 必须带 --evidence（这一次的证明，不是当初的观察）')
    if (status === 'wontfix' && !opt('--note', '')) throw new Fail('wontfix 必须带 --note（写清为什么不修）')
    append({
      kind: 'update',
      id,
      status,
      owner: opt('--owner', '') || undefined,
      enforcedBy: opt('--enforcedBy', '') || undefined,
      evidence: opt('--evidence', '') || undefined,
      note: opt('--note', '') || undefined,
      snapshot: opt('--snapshot', '') || undefined,
    })
    return { from: cur.status, to: status }
  })
  console.log(`${id}: ${result.from} → ${result.to}`)
  process.exit(0)
}

// ---------- audit（设计保证：清单不完整就红） ----------
if (cmd === 'audit') {
  const issues = foldIssues()
  const runs = foldRuns()
  const dsps = dispatches()
  const problems = []
  const warnings = []
  for (const r of runs) {
    if (!r.endedAt) problems.push({ code: 'dangling-run', id: r.runId, msg: `run ${r.runId} 开了没结束（run-end 缺失）` })
    if (r.endedAt && r.outcome === 'dispatched' && r.dispatches.length === 0) problems.push({ code: 'empty-dispatch-run', id: r.runId, msg: `run ${r.runId} 报 dispatched 但无派工单` })
    if (r.endedAt && r.outcome !== 'dispatched' && !r.note) problems.push({ code: 'silent-no-action', id: r.runId, msg: `run ${r.runId} 无派工且没写原因` })
  }
  for (const d of dsps) {
    for (const k of REQUIRED_BRIEF) if (!d.brief?.[k]) problems.push({ code: 'thin-brief', id: d.id, msg: `派工单 ${d.id} 缺 ${k}` })
    const issue = issues.find((i) => i.id === d.issueId)
    if (!issue) problems.push({ code: 'orphan-dispatch', id: d.id, msg: `派工单 ${d.id} 指向不存在的 issue ${d.issueId}` })
    else if (['fixed', 'wontfix'].includes(issue.status) && !issue.evidence) problems.push({ code: 'closed-without-evidence', id: issue.id, msg: `${issue.id} 已关闭但没有证据` })
  }
  for (const i of issues) {
    if (!i.runId) warnings.push({ code: 'issue-without-run', id: i.id, msg: `${i.id} 没有 run 记录（手工补记可以，但清单里追不到它是哪一轮）` })
    if (i.status === 'routed' && !dsps.some((d) => d.issueId === i.id)) warnings.push({ code: 'routed-without-dispatch', id: i.id, msg: `${i.id} 是 routed 但没有派工单` })
    if (i.status === 'routed' && i.updatedAt && Date.now() - Date.parse(i.updatedAt) > 30 * 60 * 1000) warnings.push({ code: 'stale-routed', id: i.id, msg: `${i.id} 已 routed 超过 30 分钟没推进` })
    if (i.status === 'fixed' && String(i.scope || '').startsWith('/')) {
      const rp = join(i.scope, '.dsh', 'reports', `${i.id}.md`)
      if (!existsSync(rp)) warnings.push({ code: 'fixed-without-report', id: i.id, msg: `${i.id} 已 fixed 但没有 .dsh/reports/${i.id}.md（用 code-factory-report 生成）` })
    }
  }
  const report = { ledger: LEDGER, runs: runs.length, dispatches: dsps.length, issues: issues.length, problems, warnings }
  if (has('--json')) {
    console.log(JSON.stringify(report, null, 2))
    process.exit(problems.length ? 1 : 0)
  }
  const base = `runs ${runs.length} · dispatches ${dsps.length} · issues ${issues.length}`
  if (problems.length) {
    console.log(`audit ✗ ${problems.length} 违规（${base}）`)
    for (const p of problems) console.log(`  [${p.code}] ${p.msg}`)
  } else console.log(`audit ✓ 清单完整（${base}）`)
  if (warnings.length) {
    console.log(`  — 提醒 ${warnings.length} 条${has('--verbose') ? '' : '（--verbose 看）'}`)
    if (has('--verbose')) for (const w of warnings) console.log(`    [${w.code}] ${w.msg}`)
  }
  process.exit(problems.length ? 1 : 0)
}

// ---------- status（派生视图：现在在干什么 / 卡在哪） ----------
function fmtAge(ms) {
  if (!ms || ms < 0) return '刚刚'
  const s = Math.floor(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m${s % 60}s`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h${m % 60}m`
  return `${Math.floor(h / 24)}d${h % 24}h`
}
function fmtClock(ts) {
  try {
    return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false })
  } catch {
    return String(ts).slice(11, 19)
  }
}
function factoryInfo(dir) {
  if (!dir) return null
  const fd = join(dir, '.dsh', 'factory')
  if (!existsSync(fd)) return null
  const files = readdirSync(fd).filter((n) => n.endsWith('.jsonl')).map((n) => join(fd, n))
  if (!files.length) return null
  files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  const f = files[0]
  const rows = readFileSync(f, 'utf8').split('\n').filter(Boolean).flatMap((l) => {
    try {
      return [JSON.parse(l)]
    } catch {
      return []
    }
  })
  const stages = rows.filter((r) => r.kind === 'stage')
  const findings = rows.filter((r) => r.kind === 'finding')
  const last = stages[stages.length - 1]
  return {
    runId: files[0].split('/').pop().replace(/\.jsonl$/, ''),
    stage: last?.stage ?? null,
    status: last?.status ?? null,
    findings: findings.length,
    age: Date.now() - statSync(f).mtimeMs,
  }
}
function gateInfo(dir) {
  if (!dir) return null
  const p = join(dir, 'gate-report.json')
  if (!existsSync(p)) return null
  try {
    const g = JSON.parse(readFileSync(p, 'utf8'))
    const skips = (g.layers ?? []).filter((l) => l.status === 'skip').map((l) => l.id)
    return { status: g.status, skips, age: Date.now() - statSync(p).mtimeMs }
  } catch {
    return null
  }
}
if (cmd === 'status') {
  const dir = opt('--dir', '')
  const render = () => {
    const runs = foldRuns()
    const all = foldIssues()
    const dsps = dispatches()
    const openRun = runs.find((r) => !r.endedAt)
    const doing = all.filter((i) => ['routed', 'in-progress'].includes(i.status))
    const open = all.filter((i) => i.status === 'open')
    const blocked = all.filter((i) => i.status === 'blocked')
    const closed = all.filter((i) => ['fixed', 'wontfix'].includes(i.status))
    const g = gateInfo(dir)
    const rows = readRows().slice(-6).reverse()
    const events = rows.map((r) => {
      if (r.kind === 'run' && r.event === 'start') return `${fmtClock(r.ts)}  run 开始 · ${r.goal || '(无目标)'}`
      if (r.kind === 'run' && r.event === 'end') return `${fmtClock(r.ts)}  run 结束 · ${r.outcome}`
      if (r.kind === 'dispatch') return `${fmtClock(r.ts)}  派工 ${r.id} → ${r.target}（${r.issueId}）`
      if (r.kind === 'add') return `${fmtClock(r.ts)}  记问题 ${r.id} · ${r.class}`
      if (r.kind === 'update') return `${fmtClock(r.ts)}  ${r.id} → ${r.status}`
      return `${fmtClock(r.ts)}  ${r.kind}`
    })

    let next = '无在办；可以再跑一次 check 扫描'
    const staleDoing = doing.filter((i) => Date.now() - Date.parse(i.updatedAt ?? i.ts) > 30 * 60 * 1000)
    if (openRun && openRun.dispatches.length === 0 && Date.now() - Date.parse(openRun.ts) > 10 * 60 * 1000) {
      next = 'run 开了 10 分钟还没派工：要么 dispatch，要么 run-end --outcome no-action --note ...'
    } else if (staleDoing.length) {
      next = `${staleDoing[0].id} 超过 30 分钟没推进 → 催办或接管（update --status open --note "接管 ..."）`
    } else if (open.length && !openRun) {
      next = `有 ${open.length} 条待办：run-start 后 dispatch 一条`
    } else if (blocked.length) {
      next = `有 ${blocked.length} 条阻塞：先确认在等谁`
    } else if (doing.length) {
      next = `等 ${doing[0].owner || '对方'} 回证据；回来后 update --status fixed --evidence ...`
    }

    const L = []
    L.push(`code-factory · 家族状态 · ${new Date().toLocaleString('zh-CN', { hour12: false })}`)
    L.push(`现在：${openRun ? `${openRun.runId} · ${openRun.goal || '(无目标)'} · 已 ${fmtAge(Date.now() - Date.parse(openRun.ts))}` : '没有进行中的 run'}`)
    if (doing.length) {
      L.push(`在办：${doing.length} 条`)
      for (const i of doing) L.push(`  ${i.id}  ${i.severity.padEnd(7)} ${i.class.padEnd(24)} ${(i.owner || '-').padEnd(14)} ${fmtAge(Date.now() - Date.parse(i.updatedAt ?? i.ts))}`)
    } else L.push('在办：0 条')
    L.push(`待办：${open.length} · 阻塞：${blocked.length} · 已关闭：${closed.length} · 派工单：${dsps.length}`)
    const f = factoryInfo(dir)
    L.push(`门禁：${g ? `${g.status}${g.skips.length ? `（${g.skips.join(', ')} 未执行）` : ''} · ${fmtAge(g.age)}前` : '（未提供 --dir 或无 gate-report.json）'}`)
    L.push(`工厂：${f ? `${f.runId} · ${f.stage ? `阶段 ${f.stage} · ${f.status}` : '未跑 stage'} · findings ${f.findings} · ${fmtAge(f.age)}前` : '（无运行记录）'}`)
    if (has('--verbose') && events.length) {
      L.push('最近：')
      for (const e of events) L.push(`  ${e}`)
    }
    L.push(`下一步：${next}`)
    return L.join('\n')
  }
  if (has('--json')) {
    const runs = foldRuns()
    const all = foldIssues()
    console.log(JSON.stringify({ openRun: runs.find((r) => !r.endedAt) ?? null, doing: all.filter((i) => ['routed', 'in-progress'].includes(i.status)), open: all.filter((i) => i.status === 'open').length, blocked: all.filter((i) => i.status === 'blocked').length, closed: all.filter((i) => ['fixed', 'wontfix'].includes(i.status)).length, dispatches: dispatches().length, gate: gateInfo(opt('--dir', '')), factory: factoryInfo(opt('--dir', '')) }, null, 2))
    process.exit(0)
  }
  if (has('--watch')) {
    const every = Math.max(1, Number(opt('--watch', '2')) || 2)
    for (;;) {
      process.stdout.write('\x1b[2J\x1b[H')
      console.log(render())
      sleep(every * 1000)
    }
  }
  console.log(render())
  process.exit(0)
}

// ---------- 只读 ----------
function gitHead(dir) {
  const r = spawnSync('git', ['-C', dir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() : ''
}

let items = foldIssues()
if (cmd === 'get') {
  const id = opt('--id')
  if (!id) die('get 需要 --id')
  const one = items.find((i) => i.id === id)
  if (!one) die(`找不到 ${id}`, 1)
  console.log(JSON.stringify(one, null, 2))
  process.exit(0)
}
if (cmd === 'list') {
  const st = opt('--status', '')
  if (st) {
    const set = new Set(st.split(',').map((s) => s.trim()))
    for (const s of set) if (!STATUSES.includes(s)) die(`未知状态：${s}`)
    items = items.filter((i) => set.has(i.status))
  }
  const cls = opt('--class', '')
  if (cls) items = items.filter((i) => i.class === cls)
  const scope = opt('--scope', '')
  if (scope) items = items.filter((i) => i.scope.startsWith(scope))
  if (has('--stale')) {
    items = items.filter((i) => {
      if (!i.snapshot || !i.scope.startsWith('/')) return false
      const head = gitHead(i.scope)
      return head && head !== i.snapshot
    })
  }
  if (has('--json')) {
    console.log(JSON.stringify(items, null, 2))
    process.exit(0)
  }
  for (const i of items) console.log(`${i.id}  ${i.status.padEnd(11)} ${i.severity.padEnd(7)} ${i.class.padEnd(26)} ${i.title.slice(0, 60)}`)
  if (!items.length) console.log('（无）')
  process.exit(0)
}
if (cmd === 'show') {
  const runs = foldRuns()
  const dsps = dispatches()
  const open = items.filter((i) => !['fixed', 'wontfix'].includes(i.status))
  if (has('--md')) {
    console.log('## 管理清单\n')
    console.log(`- 台账：\`${LEDGER}\``)
    console.log(`- run ${runs.length} 轮 · 派工单 ${dsps.length} 张 · 问题 ${items.length} 条（未关闭 ${open.length}）\n`)
    console.log('### 运行\n')
    console.log('| run | 目标 | 结束 | 结果 | 派工 |')
    console.log('|---|---|---|---|---|')
    for (const r of runs) console.log(`| ${r.runId} | ${r.goal || '-'} | ${r.endedAt ?? '未结束'} | ${r.outcome ?? '-'} | ${r.dispatches.length} |`)
    console.log('\n### 派工单\n')
    if (!dsps.length) console.log('（无）')
    else {
      console.log('| id | 目标 skill | issue | 目标 | 验收 |')
      console.log('|---|---|---|---|---|')
      for (const d of dsps) console.log(`| ${d.id} | ${d.target} | ${d.issueId} | ${d.brief.goal} | ${d.brief.acceptance} |`)
    }
    console.log('\n### 问题\n')
    console.log('| id | 状态 | 严重度 | 类别 | 问题 | 归属 | 落地检查 | 证据 |')
    console.log('|---|---|---|---|---|---|---|---|')
    for (const i of items) console.log(`| ${i.id} | ${i.status} | ${i.severity} | ${i.class} | ${i.title} | ${i.owner || '-'} | ${i.enforcedBy || '-'} | ${i.evidence || '-'} |`)
    console.log('\n### 证据\n')
    const withEvidence = items.filter((i) => i.evidence || i.snapshot)
    if (!withEvidence.length) console.log('（无）')
    else {
      console.log('| issue | 证据 | 版本 |')
      console.log('|---|---|---|')
      for (const i of withEvidence) console.log(`| ${i.id} | ${i.evidence || '-'} | ${i.snapshot || '-'} |`)
    }
    process.exit(0)
  }
  console.log(`\n运行 ${runs.length} 轮 / 派工单 ${dsps.length} 张 / 问题 ${items.length} 条（未关闭 ${open.length}）`)
  for (const r of runs) console.log(`  ${r.runId}  ${(r.outcome ?? '进行中').padEnd(12)} 派工 ${r.dispatches.length}  ${r.goal}`)
  for (const d of dsps) console.log(`  ${d.id} → ${d.target}  ${d.brief.goal}`)
  for (const i of items) {
    console.log(`  ${i.id}  ${i.status.padEnd(11)} ${i.severity.padEnd(7)} ${i.class}`)
    if (i.enforcedBy) console.log(`      enforcedBy: ${i.enforcedBy}`)
    if (i.evidence) console.log(`      evidence:   ${i.evidence}`)
  }
  console.log(`\n台账：${LEDGER}`)
  process.exit(0)
}

die(`未知子命令：${cmd ?? '(空)'}；可用：run-start / add / dispatch / run-end / update / audit / list / get / show`)
