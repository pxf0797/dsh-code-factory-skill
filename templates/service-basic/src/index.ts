/**
 * {{serviceName}} · 最小服务骨架
 *
 * 约定：
 * - 零依赖，Node >= 22 直接运行 .ts（类型剥离），不需要 tsc 也能跑。
 * - 错误码统一从 ERROR_CODES 取，禁止在业务处写字面量。
 * - 日志只用 log()，字段名固定为 ts/level/service/event + 业务字段。
 */
export interface StartOptions {
  port?: number
  host?: string
}

export const SERVICE_NAME = '{{serviceName}}'

export const ERROR_CODES = {
  INVALID_OPTIONS: 'INVALID_OPTIONS',
} as const

export interface StartResult {
  name: string
  host: string
  port: number
}

/** 解析并校验启动参数；非法入参直接抛 INVALID_OPTIONS。 */
export function start(options: StartOptions = {}): StartResult {
  const port = options.port ?? 8080
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`${ERROR_CODES.INVALID_OPTIONS}: port=${String(port)}`)
  }
  return { name: SERVICE_NAME, host: options.host ?? '127.0.0.1', port }
}

/** 结构化日志：一个事件一行 JSON，便于 grep 与采集。 */
export function log(event: string, fields: Record<string, unknown> = {}): void {
  const line = { ts: new Date().toISOString(), level: 'info', service: SERVICE_NAME, event, ...fields }
  console.log(JSON.stringify(line))
}

// 直接 `node src/index.ts` 时启动；被 import 时不启动。
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  const result = start({ port: Number(process.env.PORT ?? 8080) })
  log('started', { host: result.host, port: result.port })
}
