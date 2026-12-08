export interface HealthResponse {
  status: 'UP'
  service: string
  message: string
  timestamp: string
}

// TypeScript 的 interface 类似 Java 中的数据契约，但运行时仍需验证外部数据。
export async function getHealth(): Promise<HealthResponse> {
  const response = await fetch('/api/health', {
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) throw new Error(`健康检查返回 HTTP ${response.status}`)

  const data: unknown = await response.json()
  if (
    typeof data !== 'object' || data === null ||
    !('status' in data) || data.status !== 'UP' ||
    !('service' in data) || typeof data.service !== 'string' ||
    !('message' in data) || typeof data.message !== 'string' ||
    !('timestamp' in data) || typeof data.timestamp !== 'string' ||
    Number.isNaN(Date.parse(data.timestamp))
  ) throw new Error('后端返回的数据格式不符合健康检查约定')

  return data as HealthResponse
}
