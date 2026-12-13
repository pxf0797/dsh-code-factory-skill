import { test } from 'node:test'
import assert from 'node:assert/strict'
import { start, log, SERVICE_NAME, ERROR_CODES } from '../src/index.ts'

test('start 使用默认 host/port', () => {
  const r = start()
  assert.equal(r.name, SERVICE_NAME)
  assert.equal(r.host, '127.0.0.1')
  assert.equal(r.port, 8080)
})

test('start 接受合法 port', () => {
  const r = start({ port: 3001, host: '0.0.0.0' })
  assert.equal(r.port, 3001)
  assert.equal(r.host, '0.0.0.0')
})

test('start 对非法 port 抛 INVALID_OPTIONS', () => {
  for (const port of [0, -1, 65536, 1.5]) {
    assert.throws(
      () => start({ port }),
      (err: unknown) => err instanceof Error && err.message.startsWith(ERROR_CODES.INVALID_OPTIONS),
      `port=${port} 应当被拒绝`,
    )
  }
})

test('log 输出单行 JSON 且含固定字段', () => {
  const lines: string[] = []
  const original = console.log
  console.log = (s: string) => lines.push(s)
  try {
    log('started', { port: 8080 })
  } finally {
    console.log = original
  }
  assert.equal(lines.length, 1)
  const parsed = JSON.parse(lines[0])
  assert.equal(parsed.service, SERVICE_NAME)
  assert.equal(parsed.event, 'started')
  assert.equal(parsed.port, 8080)
  assert.ok(typeof parsed.ts === 'string')
})
