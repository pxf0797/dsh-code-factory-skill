#!/usr/bin/env node
/**
 * code-factory · 模板渲染器（唯一写入口）
 *
 * 用法：
 *   node scaffold.mjs --template service-basic --out ../billing-service \
 *        --var serviceName=billing --var port=8080 [--force] [--dry-run]
 *
 * 规则：
 *   - 只渲染 templates/<id>/ 下的文件；{{var}} 占位符必须全部在 --var 里给出，否则整体拒绝（不做半成品）。
 *   - 目标目录已存在且非空 → 拒绝（除非 --force；--force 也只覆盖模板产出的同名文件）。
 *   - 文件名以 .example 结尾 → 写出时去掉 .example。
 *   - 写完后扫残留 {{...}}：有残留即视为模板缺陷，退出码 1。
 *
 * 退出码：0 成功；1 渲染/写盘失败；2 用法错误
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, copyFileSync } from 'node:fs'
import { join, resolve, dirname, basename } from 'node:path'

const argv = process.argv.slice(2)
const hasFlag = (f) => argv.includes(f)
const opt = (name, def) => {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def
}
const optAll = (name) => {
  const out = []
  argv.forEach((a, i) => {
    if (a === name && argv[i + 1] && !argv[i + 1].startsWith('--')) out.push(argv[i + 1])
  })
  return out
}

const templateId = opt('--template', 'service-basic')
const outDir = opt('--out', '')
const force = hasFlag('--force')
const dryRun = hasFlag('--dry-run')
const skillRoot = resolve(new URL('..', import.meta.url).pathname)
const templateDir = join(skillRoot, 'templates', templateId)

if (!outDir) {
  console.error('[scaffold] 缺少 --out <目标目录>')
  process.exit(2)
}
if (!existsSync(templateDir)) {
  const available = existsSync(join(skillRoot, 'templates')) ? readdirSync(join(skillRoot, 'templates')).join(', ') : '无'
  console.error(`[scaffold] 模板不存在：${templateId}（可用：${available}）`)
  process.exit(2)
}

// ---------- 变量 ----------
const vars = {}
for (const pair of optAll('--var')) {
  const eq = pair.indexOf('=')
  if (eq <= 0) {
    console.error(`[scaffold] --var 格式应为 key=value，收到：${pair}`)
    process.exit(2)
  }
  vars[pair.slice(0, eq)] = pair.slice(eq + 1)
}

// ---------- 收集模板文件 ----------
function walk(root, depth = 0, acc = []) {
  if (depth > 6) return acc
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const p = join(root, entry.name)
    if (entry.isDirectory()) walk(p, depth + 1, acc)
    else acc.push(p)
  }
  return acc
}
const files = walk(templateDir)
if (files.length === 0) {
  console.error(`[scaffold] 模板目录为空：${templateDir}`)
  process.exit(2)
}

const PH = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g
const renders = []
const missing = new Set()
const used = new Set()

for (const file of files) {
  const buf = readFileSync(file)
  const isBinary = buf.includes(0)
  const targetName = basename(file).replace(/\.example$/, '')
  const relDir = dirname(file).slice(templateDir.length + 1)
  const target = join(outDir, relDir, targetName)

  if (isBinary) {
    renders.push({ src: file, target, binary: true, content: null })
    continue
  }
  const text = buf.toString('utf8')
  for (const m of text.matchAll(PH)) {
    used.add(m[1])
    if (!(m[1] in vars)) missing.add(m[1])
  }
  const rendered = text.replace(PH, (_, k) => (k in vars ? vars[k] : `{{${k}}}`))
  renders.push({ src: file, target, binary: false, content: rendered })
}

if (missing.size) {
  console.error(`[scaffold] 以下占位符未提供 --var：${[...missing].join(', ')}`)
  console.error(`[scaffold] 模板 ${templateId} 需要的变量：${[...used].join(', ')}`)
  process.exit(2)
}

// ---------- 目标目录检查 ----------
if (existsSync(outDir)) {
  const entries = readdirSync(outDir)
  if (entries.length && !force) {
    console.error(`[scaffold] 目标目录非空：${outDir}（确认要覆盖模板文件再加 --force）`)
    console.error(`[scaffold] 现有内容：${entries.slice(0, 10).join(', ')}${entries.length > 10 ? ' …' : ''}`)
    process.exit(2)
  }
}

// ---------- 写盘 ----------
const written = []
for (const r of renders) {
  if (dryRun) {
    written.push({ target: r.target, bytes: r.binary ? 'binary' : r.content.length, dry: true })
    continue
  }
  mkdirSync(dirname(r.target), { recursive: true })
  if (r.binary) copyFileSync(r.src, r.target)
  else writeFileSync(r.target, r.content)
  written.push({ target: r.target, bytes: r.binary ? 'binary' : r.content.length })
}

// ---------- 残留占位符检查 ----------
const residual = []
for (const r of renders) {
  if (r.binary || r.content == null) continue
  for (const m of r.content.matchAll(PH)) residual.push(`${r.target}: {{${m[1]}}}`)
}

console.log(`\ncode-factory scaffold · ${templateId}${dryRun ? ' (dry-run)' : ''}`)
console.log(`  vars: ${Object.entries(vars).map(([k, v]) => `${k}=${v}`).join(' ') || '（无）'}`)
for (const w of written) console.log(`  ${dryRun ? '·' : '✓'} ${w.target.replace(resolve(outDir) + '/', '')}`)
if (residual.length) {
  console.log(`\n  ✗ 残留占位符 ${residual.length} 处：`)
  for (const s of residual) console.log(`    ${s}`)
  process.exit(1)
}
console.log(`\n  ${dryRun ? '将写入' : '已写入'} ${written.length} 个文件 → ${resolve(outDir)}`)
console.log(`  下一步：cd ${resolve(outDir)} && node ${join(skillRoot, 'scripts', 'gate.mjs')} --full\n`)
