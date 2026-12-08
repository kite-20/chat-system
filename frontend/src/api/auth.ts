import { currentLoginId, invalidateLogin } from './sessionScope'
export interface CurrentUser { id: string; username: string; nickname: string; deviceId: string; loginId: string }

async function request(path: string, options: RequestInit = {}): Promise<Response> {
  let response: Response
  try {
    response = await fetch(`/api/auth/${path}`, {
      ...options,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch', ...(path === 'logout' && currentLoginId() ? { 'X-Chat-Login': currentLoginId() } : {}) },
    })
  } catch { throw new Error('暂时无法连接后端，请确认服务已启动后重试') }
  if (!response.ok && !(path === 'me' && response.status === 401)) {
    if (path === 'logout' && response.status === 401) invalidateLogin(currentLoginId())
    const error = await response.json().catch(() => null)
    throw new Error(typeof error?.message === 'string' ? error.message : '请求失败，请稍后重试')
  }
  return response
}

function parseUser(value: unknown): CurrentUser {
  if (typeof value !== 'object' || value === null ||
    !('id' in value) || typeof value.id !== 'string' ||
    !('username' in value) || typeof value.username !== 'string' ||
    !('nickname' in value) || typeof value.nickname !== 'string' ||
    !('deviceId' in value) || typeof value.deviceId !== 'string' ||
    !('loginId' in value) || typeof value.loginId !== 'string') {
    throw new Error('用户信息格式异常，请重试')
  }
  return value as CurrentUser
}

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const response = await request('me')
  return response.status === 401 ? null : parseUser(await response.json())
}
export async function login(username: string, password: string): Promise<CurrentUser> {
  let clientDeviceKey: string
  try {
    clientDeviceKey = localStorage.getItem('chat-device-key') || crypto.randomUUID()
    localStorage.setItem('chat-device-key', clientDeviceKey)
  } catch { clientDeviceKey = crypto.randomUUID() }
  const browser = /Edg\//.test(navigator.userAgent) ? 'Edge' : /Firefox\//.test(navigator.userAgent) ? 'Firefox' : /Chrome\//.test(navigator.userAgent) ? 'Chrome' : '浏览器'
  const response = await request('login', { method: 'POST', body: JSON.stringify({ username, password, clientDeviceKey, deviceName: `${browser} · 浏览器设备` }) })
  return parseUser(await response.json())
}
export async function logout(): Promise<void> { await request('logout', { method: 'POST' }) }
