// 公开的登录实例编号只隔离页面数据，不能充当登录凭证。
import { clearPersistentCache } from './localCache'
let loginId = ''
export const currentLoginId = () => loginId
export function clearChatStorage(keepLoginId?: string) {
  // 旧标签识别失效时只能撤销自己的旧登录，不能清掉另一个标签的新登录。
  if (loginId && loginId !== keepLoginId) void clearPersistentCache(undefined, loginId).catch(() => {
    window.dispatchEvent(new CustomEvent('chat-cache-warning', { detail: '本地缓存清理失败；当前登录范围已停用。请关闭旧页面并清理本站点数据后重试。' }))
  })
  try {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith('chat-') &&
      (!keepLoginId || !key.endsWith(`:${keepLoginId}`))) sessionStorage.removeItem(key)
  } catch { /* 页面仍可使用内存缓存。 */ }
}
window.addEventListener('chat-cache-event', ((event: CustomEvent<{ type: string; loginId?: string }>) => {
  if (event.detail.type === 'logout' && event.detail.loginId === loginId) invalidateLogin(loginId)
}) as EventListener)
export function setLoginScope(next: string) { clearChatStorage(next); loginId = next }
export function invalidateLogin(expected: string) {
  if (expected && expected === loginId) {
    clearChatStorage(); loginId = ''
    window.dispatchEvent(new Event('chat-session-invalid'))
  }
}
