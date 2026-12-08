import { Client, type IMessage } from '@stomp/stompjs'
import { currentLoginId, invalidateLogin } from './sessionScope'

export interface Conversation {
  id: string
  partnerId: string
  partnerUsername: string
  partnerNickname: string
  lastSeq: string
  type: 'DIRECT' | 'GROUP'
  title: string
  ownerId: string | null
  membershipVersion: string
  joinedSeq: string
}

export interface ChatMessage {
  id: string
  conversationId: string
  seq: string
  senderId: string
  senderUsername: string
  senderNickname: string
  clientMessageId: string
  content: string
  createdAt: string
}

export interface MessagePage {
  messages: ChatMessage[]
  hasMore: boolean
  nextBeforeSeq: string | null
  snapshotSeq: string
  membershipVersion: string
  joinedSeq: string
}
export interface SyncPage {
  messages: ChatMessage[]
  hasMore: boolean
  nextAfterSeq: string
  throughSeq: string
  membershipVersion: string
  joinedSeq: string
}

export interface SendReceipt {
  clientMessageId: string
  messageId: string
  seq: string
  status: 'SAVED'
}

export interface ChatError {
  code: string
  message: string
  clientMessageId: string | null
  retryAfterMs?: number | null
}

export class ApiRequestError extends Error {
  constructor(message: string, public status: number, public code: string) { super(message) }
}

export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const scope = currentLoginId()
  let response: Response
  try { response = await fetch(`/api/${path}`, {
    ...options,
    credentials: 'same-origin',
    cache: 'no-store',
    signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch', ...(scope ? { 'X-Chat-Login': scope } : {}), ...options.headers },
  }) } catch (error) {
    throw new Error(error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')
      ? '请求超时，操作结果尚未确认，请重试'
      : '网络连接失败，操作结果尚未确认，请检查连接后重试')
  }
  if (!response.ok) {
    if (response.status === 401) invalidateLogin(scope)
    const body = await response.json().catch(() => null)
    throw new ApiRequestError(typeof body?.message === 'string' ? body.message : '请求失败，请重试', response.status, body?.code || 'REQUEST_FAILED')
  }
  const body = response.status === 204 ? undefined as T : await response.json() as T
  if (scope !== currentLoginId()) throw new Error('登录身份已变化，已忽略旧请求结果')
  return body
}

export const listConversations = () => request<Conversation[]>('conversations')
export const listMessages = (id: string, beforeSeq?: string, signal?: AbortSignal) => {
  const query = new URLSearchParams({ limit: '50' })
  if (beforeSeq) query.set('beforeSeq', beforeSeq)
  return request<MessagePage>(`conversations/${encodeURIComponent(id)}/messages?${query}`, { signal })
}
export const syncMessages = (id: string, afterSeq: string, membershipVersion: string, throughSeq?: string, signal?: AbortSignal) => {
  const query = new URLSearchParams({ afterSeq, membershipVersion, limit: '50' })
  if (throughSeq !== undefined) query.set('throughSeq', throughSeq)
  return request<SyncPage>(`conversations/${encodeURIComponent(id)}/sync?${query}`, { signal })
}

export function connectChat(onMessage: (message: ChatMessage) => void,
  onState: (state: 'connecting' | 'connected' | 'disconnected' | 'error', detail?: string) => void,
  onReceipt: (receipt: SendReceipt) => void,
  onSendError: (error: ChatError) => void) {
  const client = new Client({
    brokerURL: `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`,
    reconnectDelay: 2000,
    connectionTimeout: 5000,
    heartbeatIncoming: 10000,
    heartbeatOutgoing: 10000,
    beforeConnect: async () => {
      onState('connecting')
      try {
        const ticket = await request<{ ticket: string }>('ws-tickets', { method: 'POST' })
        client.connectHeaders = { 'x-chat-ticket': ticket.ticket }
      } catch (error) {
        // 申请失败不抛出未处理 Promise；空票据会被服务器拒绝并触发有限间隔重连。
        client.connectHeaders = {}
        onState('error', error instanceof Error ? error.message : '实时连接凭证申请失败')
      }
    },
    onConnect: () => {
      client.subscribe('/user/queue/ready', () => onState('connected'))
      client.subscribe('/user/queue/messages', (frame: IMessage) => {
        try { onMessage(JSON.parse(frame.body) as ChatMessage) }
        catch { onState('error', '收到无法识别的消息') }
      })
      client.subscribe('/user/queue/errors', (frame: IMessage) => {
        try { onSendError(JSON.parse(frame.body) as ChatError) }
        catch { onState('error', '收到无法识别的发送结果') }
      })
      client.subscribe('/user/queue/receipts', (frame: IMessage) => {
        try { onReceipt(JSON.parse(frame.body) as SendReceipt) }
        catch { onState('error', '收到无法识别的保存确认') }
      })
      client.publish({ destination: '/app/chat/ready', body: '{}' })
    },
    onWebSocketClose: () => onState('disconnected'),
    onStompError: frame => onState('error', frame.body || '实时连接出错'),
    onWebSocketError: () => onState('error', '实时连接失败，正在重试'),
  })
  onState('connecting')
  client.activate()
  return {
    publish(conversationId: string, clientMessageId: string, content: string) {
      if (!client.connected) throw new Error('实时连接尚未就绪，请稍后重试')
      client.publish({ destination: '/app/chat/send', body: JSON.stringify({ conversationId, clientMessageId, content }) })
    },
    close: () => client.deactivate({ force: true }),
  }
}
