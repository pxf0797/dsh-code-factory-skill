#!/usr/bin/env node
/**
 * code-factory-check · 候选扫描器（只读，不改任何东西）
 *
 * 从四个来源找「可能的新问题类」，并用「工厂是否已覆盖」与「台账是否已在处理」去重：
 *   1. correction-map.md 里 enforcedBy 为空/待接入 的行（已知但没物化）
 *   2. 目标项目 .dsh/factory/*.jsonl 里 severity major/blocker 的 finding
 *   3. gate-report.json 的 skip 层（证据缺口，仅 info）
 *   4. 最近改动但没有测试改动的源文件（仅 info）
 *
 * 用法：
 *   node scan.mjs --dir <project> [--since 30.days] [--ledger <path>]
 *                 [--correction-map <path>] [--max 3] [--json]
 *
 * 退出码：0 扫描完成（有候选也是 0）；1 目录不可读；2 用法错误
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve, basename } from 'node:path'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { spawnSync } from 'node:child_process'

const argv = process.argv.slice(2)
const opt = (n, d = '') => {
  const i = argv.indexOf(n)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d
}
const has = (f) => argv.includes(f)

const dir = resolve(opt('--dir', process.cwd()))
if (!existsSync(dir)) {
  console.error(`[scan] 目录不存在：${dir}`)
  process.exit(2)
}
const since = opt('--since', '30.days')
const max = Number(opt('--max', '3'))
const ledgerPath = opt('--ledger', process.env.DSH_FAMILY_LEDGER || join(homedir(), '.dsh', 'family', 'issues.jsonl'))
// 纠正表是项目本地的（每项目一份）；skill 里那份只是模板，不参与扫描
const correctionMap = opt('--correction-map', [
  join(dir, '.dsh', 'factory', 'correction-map.md'),
  join(dir, 'correction-map.md'),
].find((p) => existsSync(p)) ?? '')

const fp = (s) => createHash('sha1').update(String(s).trim().toLowerCase()).digest('hex').slice(0, 12)
const slug = (s) => String(s).toLowerCase().replace(/[^\w\u4e00-\u9fa5]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
const sevRank = { blocker: 3, major: 2, minor: 1 }

// ---------- 工厂已覆盖的检查 ----------
const guarded = { checks: [], artifacts: [] }
const factoryPath = join(dir, 'factory.json')
if (existsSync(factoryPath)) {
  try {
    const f = JSON.parse(readFileSync(factoryPath, 'utf8'))
    guarded.checks = (f.extraChecks ?? []).map((c) => String(c?.name ?? '')).filter(Boolean)
    guarded.artifacts = (f.requiredArtifacts ?? []).map((a) => String(a?.path ?? '')).filter(Boolean)
  } catch {
    /* 契约坏了不归 scan 管 */
  }
}

// ---------- 台账（折叠 add/update） ----------
const ledger = new Map()
if (existsSync(ledgerPath)) {
  for (const line of readFileSync(ledgerPath, 'utf8').split('\n').filter(Boolean)) {
    let r
    try {
      r = JSON.parse(line)
    } catch {
      continue
    }
    if (r.kind === 'add') ledger.set(r.id, { ...r })
    else if (r.kind === 'update' && ledger.has(r.id)) {
      const cur = ledger.get(r.id)
      cur.status = r.status ?? cur.status
      cur.enforcedBy = r.enforcedBy ?? cur.enforcedBy
    }
  }
}
const ledgerByFp = new Map([...ledger.values()].map((i) => [i.fingerprint, i]))

// ---------- 来源 1：correction-map 缺口 ----------
const candidates = []
const info = []
if (correctionMap && existsSync(correctionMap)) {
  const rows = readFileSync(correctionMap, 'utf8')
    .split('\n')
    .filter((l) => l.startsWith('|') && /^\|\s*\d{4}-\d{2}-\d{2}/.test(l))
  for (const line of rows) {
    const cells = line.split('|').map((c) => c.trim())
    // | 日期 | 纠正 | 落层 | 为什么不能更高 | enforcedBy | provenBy |
    const [, , correction, layer, why, enforcedBy] = cells
    if (!correction) continue
    const en = (enforcedBy ?? '').replace(/`/g, '')
    const isManual = /人工/.test(en) || /人工/.test(layer ?? '')
    // 占位符只认：空 / 单个短横 / 单个破折号 / 「待接入·待补·缺失·未物化」
    // 注意：不能用 /-/ 判断，否则 extraChecks[name=no-todo] 这类真检查会被误判成缺口
    const placeholder = !en || en === '-' || en === '—' || en === '——' || /待接入|待补|缺失|未物化/.test(en)
    const isGap = isManual ? false : placeholder
    if (!isGap) continue
    const cls = slug(correction)
    candidates.push({
      fingerprint: fp(cls),
      class: cls,
      title: correction.slice(0, 80),
      where: 'correction-map',
      severity: 'major',
      reason: 'known-unenforced',
      source: 'correction-map',
      note: `落层 ${layer}；enforcedBy 为空或待接入`,
    })
  }
}

if (!correctionMap || !existsSync(correctionMap)) {
  info.push({ class: 'no-correction-map', title: '项目里没有 correction-map.md（.dsh/factory/ 或根目录），跳过缺口扫描', note: '从 code-factory 的 references/correction-map.md 复制一份模板过来' })
}

// ---------- 来源 2：运行记录里未关闭的 finding ----------
const factoryDir = join(dir, '.dsh', 'factory')
let findings = []
if (existsSync(factoryDir)) {
  for (const f of readdirSync(factoryDir).filter((n) => n.endsWith('.jsonl'))) {
    for (const line of readFileSync(join(factoryDir, f), 'utf8').split('\n').filter(Boolean)) {
      let r
      try {
        r = JSON.parse(line)
      } catch {
        continue
      }
      if (r.kind !== 'finding') continue
      if (!['blocker', 'major'].includes(r.severity)) continue
      findings.push(r)
    }
  }
}
for (const f of findings) {
  const cls = slug(f.problem || f.where || 'finding')
  const covered = guarded.checks.some((c) => cls.includes(slug(c)) || c.includes(cls))
  if (covered) continue
  candidates.push({
    fingerprint: fp(cls),
    class: cls,
    title: (f.problem || '').slice(0, 80),
    where: f.where || 'unknown',
    severity: f.severity,
    reason: 'open-finding',
    source: 'run-record',
    note: `证据：${(f.evidence || '').slice(0, 80)}（level ${f.level ?? '?'}）`,
  })
}

// ---------- 来源 3/4：仅 info ----------
const gatePath = join(dir, 'gate-report.json')
if (existsSync(gatePath)) {
  try {
    const g = JSON.parse(readFileSync(gatePath, 'utf8'))
    const skips = (g.layers ?? []).filter((l) => l.status === 'skip')
    if (skips.length) info.push({ class: 'gate-skips', title: `${skips.length} 层未执行：${skips.map((s) => s.id).join(', ')}`, note: '证据缺口，不算新问题；要补的话派 code-factory 装工具或改配置' })
  } catch {
    /* ignore */
  }
}
const git = spawnSync('git', ['-C', dir, 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' })
if (git.status === 0 && git.stdout.trim() === 'true') {
  const log = spawnSync('git', ['-C', dir, 'log', `--since=${since}`, '--name-only', '--pretty=format:__C__%H'], { encoding: 'utf8' })
  const files = new Set()
  for (const l of (log.stdout ?? '').split('\n')) if (l && !l.startsWith('__C__')) files.add(l)
  const src = [...files].filter((f) => /\.(js|mjs|ts|tsx|py)$/.test(f) && !/\.(test|spec)\./.test(f) && !f.startsWith('test'))
  const touchedTests = [...files].some((f) => /\.(test|spec)\./.test(f))
  if (src.length && !touchedTests) info.push({ class: 'changed-without-tests', title: `近 ${since} 改动了 ${src.length} 个源文件但没有测试改动：${src.slice(0, 3).join(', ')}`, note: '提示；是否成 class 由人/agent 判断，扫描器不路由' })
} else {
  info.push({ class: 'not-a-git-repo', title: '目录不是 git 仓库，跳过改动扫描', note: '' })
}

// ---------- 去重 + 预算 ----------
const seen = new Set()
const deduped = []
for (const c of candidates) {
  if (seen.has(c.fingerprint)) {
    const prev = deduped.find((x) => x.fingerprint === c.fingerprint)
    if (prev && sevRank[c.severity] > sevRank[prev.severity]) prev.severity = c.severity
    continue
  }
  seen.add(c.fingerprint)
  const inLedger = ledgerByFp.get(c.fingerprint)
  deduped.push({
    ...c,
    duplicate: Boolean(inLedger), // 台账里出现过（无论状态）就不再派；fixed 后由检查兜底
    ledgerId: inLedger?.id ?? null,
    ledgerStatus: inLedger?.status ?? null,
  })
}
const routed = deduped.filter((c) => !c.duplicate).sort((a, b) => sevRank[b.severity] - sevRank[a.severity])
const deferred = routed.slice(max)
const toRoute = routed.slice(0, max)
for (const c of deferred) c.note = `${c.note ?? ''}（超预算，本次不派）`.trim()

const report = {
  tool: 'code-factory-check/scan',
  version: 1,
  dir,
  since,
  generatedAt: new Date().toISOString(),
  ledger: existsSync(ledgerPath) ? ledgerPath : null,
  guarded: { checks: guarded.checks, artifacts: guarded.artifacts.length },
  candidates: deduped,
  route: toRoute.map((c) => ({ fingerprint: c.fingerprint, class: c.class, title: c.title, severity: c.severity })),
  deferredCount: deferred.length,
  info,
}
if (has('--json')) {
  console.log(JSON.stringify(report, null, 2))
  process.exit(0)
}

const verbose = has('--verbose')
const routable = toRoute.length
console.log(`code-factory-check · 候选 ${deduped.length}（可派 ${routable}/${max}）`)
for (const c of deduped) {
  const tag = c.duplicate
    ? c.ledgerStatus === 'open'
      ? `待办 ${c.ledgerId}(open)`
      : ['fixed', 'wontfix'].includes(c.ledgerStatus)
        ? `已关闭 ${c.ledgerId}(${c.ledgerStatus})`
        : `在办 ${c.ledgerId}(${c.ledgerStatus})`
    : toRoute.includes(c)
      ? '→ 派给 code-factory'
      : '超预算'
  console.log(`  ${c.severity.padEnd(7)} ${c.class.padEnd(28)} ${tag}`)
  if (verbose) {
    console.log(`    ${c.title}`)
    if (c.note) console.log(`    ${c.note}`)
  }
}
if (info.length) console.log(`  — 提示 ${info.length} 条${verbose ? '' : '（--verbose 看）'}`)
if (verbose) for (const i of info) console.log(`    · ${i.class}: ${i.title}`)
if (deferred.length) console.log(`  — 超预算 ${deferred.length} 条，下轮再扫`)

