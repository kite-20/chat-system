import { Client } from '@stomp/stompjs'
import { randomUUID } from 'node:crypto'
import { openSync, closeSync, readFileSync, writeFileSync, unlinkSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { readSettings } from '../../scripts/lib/local-config.mjs'

export function lockClusterRun() {
  const file = fileURLToPath(new URL('../../.tools/cluster-verification.lock', import.meta.url))
  mkdirSync(fileURLToPath(new URL('../../.tools/', import.meta.url)), { recursive: true })
  let handle
  try { handle = openSync(file, 'wx') }
  catch (error) {
    if (error.code !== 'EEXIST') throw error
    let alive = true
    try { process.kill(JSON.parse(readFileSync(file, 'utf8')).pid, 0) }
    catch (probe) { alive = probe.code !== 'ESRCH' }
    if (alive) throw new Error('Another cluster verification is running. Run functional, faults, UI and load tests sequentially.')
    unlinkSync(file)
    handle = openSync(file, 'wx')
  }
  writeFileSync(handle, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }))
  closeSync(handle)
  process.once('exit', () => {
    try { if (JSON.parse(readFileSync(file, 'utf8')).pid === process.pid) unlinkSync(file) } catch {}
  })
}

const settings = readSettings()
export const origin = settings.CHAT_CLUSTER_ORIGIN || `http://127.0.0.1:${settings.CHAT_FRONTEND_PORT || 5190}`
export const endpoints = [
  { http: `http://127.0.0.1:${settings.CHAT_A_HTTP_PORT || 8180}`, ws: `ws://127.0.0.1:${settings.CHAT_A_WS_PORT || 8181}/ws` },
  { http: `http://127.0.0.1:${settings.CHAT_B_HTTP_PORT || 8280}`, ws: `ws://127.0.0.1:${settings.CHAT_B_WS_PORT || 8281}/ws` },
]
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
export async function until(check, timeout = 30000, label = 'condition') {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await check()) return
    await sleep(50)
  }
  throw new Error(`Timed out: ${label}`)
}

export class ClusterClient {
  constructor(username, node = 0, options = {}) {
    this.username = username
    this.node = node
    this.endpoint = endpoints[node]
    this.messages = new Map()
    this.sentIds = new Set()
    this.receipts = new Map()
    this.errors = new Map()
    this.rawReceiptIds = new Set()
    this.rawErrorIds = new Set()
    this.frames = 0
    this.closes = 0
    this.onMessage = options.onMessage
    this.onReceipt = options.onReceipt
    this.idle = options.idle || false
    this.receiptOnly = options.receiptOnly || false
    this.readyCount = 0
  }
  async api(path, method = 'GET', body, node = this.node) {
    const response = await fetch(`${endpoints[node].http}/api/${path}`, {
      method, headers: {
        'Content-Type': 'application/json', 'X-Requested-With': 'fetch', Origin: origin,
        ...(this.cookie ? { Cookie: this.cookie } : {}),
        ...(this.loginId ? { 'X-Chat-Login': this.loginId } : {}),
        ...(path === 'metrics' && settings.CHAT_CLUSTER_OPS_TOKEN
          ? { 'X-Chat-Ops-Token': settings.CHAT_CLUSTER_OPS_TOKEN } : {}),
      }, body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) {
      const error = await response.json().catch(() => ({}))
      throw Object.assign(new Error(`${path}: ${response.status} ${error.message || ''}`), error, { status: response.status })
    }
    if (path === 'auth/login') this.cookie = response.headers.get('set-cookie').split(';')[0]
    return response.status === 204 ? null : response.json()
  }
  async login() {
    this.user = await this.api('auth/login', 'POST', {
      username: this.username, password: process.env.CHAT_DEMO_PASSWORD || 'ChatDemo!2026',
      clientDeviceKey: randomUUID(), deviceName: 'Cluster verification',
    })
    this.loginId = this.user.loginId
    return this
  }
  async connect(ticketNode = this.node) {
    const { ticket } = await this.api('ws-tickets', 'POST', undefined, ticketNode)
    this.ticket = ticket
    await this.connectWithTicket(ticket)
    return this
  }
  async connectWithTicket(ticket) {
    this.client = new Client({
      webSocketFactory: () => new WebSocket(this.endpoint.ws),
      connectHeaders: { 'x-chat-ticket': ticket },
      reconnectDelay: 0, connectionTimeout: 15000, heartbeatIncoming: 10000, heartbeatOutgoing: 10000,
      onWebSocketClose: () => { this.closes++ },
    })
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('STOMP connection timeout')), 20000)
      this.client.onStompError = frame => { clearTimeout(timer); reject(new Error(`STOMP: ${frame.body}`)) }
      this.client.onConnect = () => {
        this.client.subscribe('/user/queue/ready', () => {
          this.readyCount++
          clearTimeout(timer)
          resolve()
        })
        if (!this.idle) {
          if (!this.receiptOnly)
            this.client.subscribe('/user/queue/messages', frame => {
              const message = JSON.parse(frame.body)
              this.frames++
              this.messages.set(message.clientMessageId, message)
              this.onMessage?.(message)
            })
          this.client.subscribe('/user/queue/receipts', frame => {
            const receipt = JSON.parse(frame.body)
            this.rawReceiptIds.add(receipt.clientMessageId)
            if (!this.sentIds.has(receipt.clientMessageId)) return
            this.receipts.set(receipt.clientMessageId, receipt)
            this.onReceipt?.(receipt)
          })
          this.client.subscribe('/user/queue/errors', frame => {
            const error = JSON.parse(frame.body)
            this.rawErrorIds.add(error.clientMessageId)
            if (!this.sentIds.has(error.clientMessageId)) return
            this.errors.set(error.clientMessageId, error)
          })
        }
        this.client.publish({ destination: '/app/chat/ready', body: '{}' })
      }
      this.client.activate()
    })
  }
  send(conversationId, content, clientMessageId = randomUUID()) {
    this.sentIds.add(clientMessageId)
    this.client.publish({ destination: '/app/chat/send',
      body: JSON.stringify({ conversationId, clientMessageId, content }) })
    return clientMessageId
  }
  async saved(conversationId, content, clientMessageId = randomUUID()) {
    this.send(conversationId, content, clientMessageId)
    await until(() => this.receipts.has(clientMessageId) || this.errors.has(clientMessageId), 30000, 'send receipt')
    if (this.errors.has(clientMessageId)) throw Object.assign(new Error('Send rejected'), this.errors.get(clientMessageId))
    return this.receipts.get(clientMessageId)
  }
  async sync(conversation, cursor) {
    const messages = []
    let upper
    let pages = 0
    do {
      const query = new URLSearchParams({ afterSeq: String(cursor), membershipVersion: conversation.membershipVersion, limit: '50' })
      if (upper !== undefined) query.set('throughSeq', upper)
      const page = await this.api(`conversations/${conversation.id}/sync?${query}`)
      upper = page.throughSeq
      messages.push(...page.messages)
      cursor = page.nextAfterSeq
      pages++
      if (!page.hasMore) break
    } while (true)
    return { messages, cursor, pages }
  }
  async close() {
    if (this.client) await this.client.deactivate({ force: true })
  }
}
