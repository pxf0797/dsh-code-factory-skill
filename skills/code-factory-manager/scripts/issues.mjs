#!/usr/bin/env node
/**
 * code-factory-manager · 问题台账（issues.jsonl）
 *
 * 追加式：新增写一条 add，状态变化写一条 update；读取时按 id 折叠。
 * 并发安全：add / update 全程持有文件锁（mkdir 实现），因此「同一 class 只有一个人能领」。
 *
 * 用法：
 *   node issues.mjs add    --class <kebab> --title "..." [--scope family|project:<path>] [--kind code|skill|process]
 *                          [--where "file:line"] [--severity blocker|major|minor] [--owner code-factory]
 *                          [--enforcedBy "..."] [--evidence "..."] [--note "..."] [--parent iss-...]
 *                          [--snapshot <git sha>]      # 记录问题发生时的代码版本
 *   node issues.mjs update --id <id> --status <open|routed|in-progress|blocked|fixed|wontfix>
 *                          [--expect <当前状态>]        # 乐观锁：状态被别人改过就拒绝
 *                          [--evidence "..."] [--owner ...] [--enforcedBy ...] [--note "..."] [--snapshot ...]
 *   node issues.mjs list   [--status open,routed] [--class <k>] [--scope ...] [--stale] [--json]
 *   node issues.mjs get    --id <id>
 *   node issues.mjs show   [--md]
 *
 * 台账默认路径：$DSH_FAMILY_LEDGER 或 ~/.dsh/family/issues.jsonl
 * 退出码：0 成功 / duplicate；1 读取或锁失败；2 用法、状态迁移或乐观锁失败
 */
import { existsSync, mkdirSync, readFileSync, appendFileSync, statSync, rmSync, writeFileSync } from 'node:fs'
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

function die(msg, code = 2) {
  console.error(`[issues] ${msg}`)
  process.exit(code)
}
function fingerprint(cls) {
  return createHash('sha1').update(String(cls).trim().toLowerCase()).digest('hex').slice(0, 12)
}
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
function fold() {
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
function append(obj) {
  mkdirSync(dirname(LEDGER), { recursive: true })
  appendFileSync(LEDGER, JSON.stringify({ ts: new Date().toISOString(), ...obj }) + '\n')
}

// ---------- 跨进程锁：mkdir 原子 + 过期接管 ----------
const LOCK = `${LEDGER}.lock`
const LOCK_STALE_MS = 15000
const LOCK_WAIT_MS = 8000
function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}
function withLock(fn) {
  const start = Date.now()
  for (;;) {
    try {
      mkdirSync(LOCK)
      try {
        writeFileSync(join(LOCK, 'owner'), `${process.pid} ${new Date().toISOString()}\n`)
      } catch {
        /* owner 只是诊断信息 */
      }
      break
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
      try {
        const age = Date.now() - statSync(LOCK).mtimeMs
        if (age > LOCK_STALE_MS) {
          rmSync(LOCK, { recursive: true, force: true })
          continue
        }
      } catch {
        /* 锁刚被释放 */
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

function nextId(items) {
  const d = new Date()
  const day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
  const used = new Set(items.filter((i) => i.id.startsWith(`iss-${day}-`)).map((i) => i.id))
  let n = used.size + 1
  while (used.has(`iss-${day}-${String(n).padStart(3, '0')}`)) n++
  return `iss-${day}-${String(n).padStart(3, '0')}`
}

// ---------- add ----------
class Fail extends Error {
  constructor(msg, code = 2) {
    super(msg)
    this.code = code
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
    const items = fold()
    const fp = fingerprint(cls)
    const existing = items.find((i) => i.fingerprint === fp && !['fixed', 'wontfix'].includes(i.status))
    if (existing) return { duplicate: true, id: existing.id, status: existing.status, fingerprint: fp }
    const issue = {
      kind: 'add',
      id: nextId(items),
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

// ---------- update ----------
if (cmd === 'update') {
  const id = opt('--id')
  const status = opt('--status')
  if (!id || !status) die('update 需要 --id 与 --status')
  if (!STATUSES.includes(status)) die(`--status 只能是 ${STATUSES.join(' / ')}`)
  const result = runLocked(() => {
    const cur = fold().find((i) => i.id === id)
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

// ---------- 只读命令 ----------
function gitHead(dir) {
  const r = spawnSync('git', ['-C', dir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() : ''
}

let items = fold()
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
  const open = items.filter((i) => !['fixed', 'wontfix'].includes(i.status))
  if (has('--md')) {
    console.log('## 问题台账\n')
    console.log(`- 总 ${items.length} 条，未关闭 ${open.length} 条`)
    console.log(`- 台账：\`${LEDGER}\`\n`)
    console.log('| id | 状态 | 严重度 | 类别 | 问题 | 归属 | 落地检查 | 证据 |')
    console.log('|---|---|---|---|---|---|---|---|')
    for (const i of items) console.log(`| ${i.id} | ${i.status} | ${i.severity} | ${i.class} | ${i.title} | ${i.owner || '-'} | ${i.enforcedBy || '-'} | ${i.evidence || '-'} |`)
    process.exit(0)
  }
  for (const i of items) {
    console.log(`${i.id}  ${i.status.padEnd(11)} ${i.severity.padEnd(7)} ${i.class.padEnd(26)} ${i.title}`)
    if (i.enforcedBy) console.log(`    enforcedBy: ${i.enforcedBy}`)
    if (i.evidence) console.log(`    evidence:   ${i.evidence}`)
    if (i.snapshot) console.log(`    snapshot:   ${i.snapshot}`)
    if (i.history.length) console.log(`    history:    ${i.history.map((h) => `${h.from}→${h.to}`).join(' → ')}`)
  }
  console.log(`\n台账：${LEDGER}（未关闭 ${open.length}/${items.length}）`)
  process.exit(0)
}

die(`未知子命令：${cmd ?? '(空)'}；可用：add / update / list / get / show`)
