import type { CurrentUser } from './auth'
import type { ChatMessage, Conversation } from './chat'

// 不存凭证。所有公开编号只划分缓存；权限仍由 Java/MySQL 判断。
export const CACHE_DB = 'chujian-cache-v1'
const stores = ['scopes', 'grants', 'conversations', 'ui'] as const
type StoreName = typeof stores[number]
type Scope = { key: string; loginId: string; closed: boolean }
type Grant = { key: string; scope: string; id: string; version: string; active: boolean; generation?: string; hasSnapshot?: boolean }
export interface Snapshot {
  cacheGeneration?: string
  conversation: Conversation
  messages: ChatMessage[]
  baselineSeq: string | null
  cursor: string | null
  nextBeforeSeq: string | null
  hasMore: boolean
}
type Saved = Snapshot & { key: string; scope: string }
export interface PendingMessage {
  conversationId: string; membershipVersion?: string; clientMessageId: string; content: string
  createdAt: string; state: 'sending' | 'saved' | 'unknown' | 'failed'; reason: string; retryable: boolean
}
type UIEntry = { key: string; scope: string; id: string; version: string; kind: 'draft' | 'outgoing';
  value: string | PendingMessage | null; settled?: boolean }
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const key = (...parts: string[]) => JSON.stringify(parts)
export const identityKey = (user: CurrentUser) => `${user.id}:${user.deviceId}:${user.loginId}`
export const conversationDraftKey = (c: Conversation) => c.type === 'GROUP' ? `${c.id}:${c.membershipVersion}` : c.id

let opening: Promise<IDBDatabase> | undefined
const writeErrors = new WeakMap<IDBTransaction, unknown>()
function abort(tx: IDBTransaction) {
  try { tx.abort() }
  catch (error) { if (!(error instanceof DOMException && error.name === 'InvalidStateError')) throw error }
}
function put(store: IDBObjectStore, value: unknown) {
  const tx = store.transaction!
  if (writeErrors.has(tx)) return false
  try { store.put(value); return true }
  catch (error) { writeErrors.set(tx, error); abort(tx); return false }
}
function database(): Promise<IDBDatabase> {
  if (!opening) opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(CACHE_DB, 1)
    request.onupgradeneeded = () => { for (const name of stores) request.result.createObjectStore(name, { keyPath: 'key' }) }
    request.onerror = () => reject(request.error || new Error('IndexedDB 不可用'))
    request.onblocked = () => reject(new Error('缓存数据库被其他页面占用，请关闭旧页面后重试'))
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => { db.close(); opening = undefined }
      resolve(db)
    }
  }).catch(error => { opening = undefined; throw error })
  return opening
}
// 所有写事务都包含 scopes/grants，因此撤销、成员变化与在途写入串行化。
async function transaction<T>(body: (s: Record<StoreName, IDBObjectStore>, result: (value: T) => void) => void): Promise<T> {
  const db = await database()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction([...stores], 'readwrite', { durability: 'strict' })
    const s = Object.fromEntries(stores.map(name => [name, tx.objectStore(name)])) as Record<StoreName, IDBObjectStore>
    let value: T
    tx.oncomplete = () => resolve(value)
    tx.onabort = () => reject(writeErrors.get(tx) || tx.error || new Error('本地事务已中止，未持久化'))
    tx.onerror = () => { /* 由 abort 统一报告；不阻止浏览器回滚。 */ }
    try { body(s, next => { value = next }) } catch (error) { abort(tx); reject(error) }
  })
}

type CacheEvent = { type: 'logout' | 'permissions'; scope?: string; loginId?: string }
const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('chujian-cache-events')
function received(event: CacheEvent) { window.dispatchEvent(new CustomEvent('chat-cache-event', { detail: event })) }
if (channel) channel.onmessage = event => received(event.data as CacheEvent)
function broadcast(event: CacheEvent) { channel?.postMessage(event); received(event) }

// 只读取公开范围编号；在登录核验开始前捕获，迟到401只清这批旧范围。
export async function cachedLoginIds(): Promise<string[]> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('scopes', 'readonly'), request = tx.objectStore('scopes').getAll()
    let ids: string[] = []
    request.onsuccess = () => { ids = (request.result as Scope[]).filter(s => !s.closed).map(s => s.loginId) }
    tx.oncomplete = () => resolve(ids)
    tx.onabort = () => reject(tx.error)
  })
}

export async function clearPersistentCache(keepLoginId?: string, removeLoginId?: string) {
  // 已排队的事务会先提交，随后本事务清理；更晚的写被墓碑拒绝。
  await transaction<void>((s, done) => {
    const request = s.scopes.getAll()
    request.onsuccess = () => {
      for (const scope of request.result as Scope[]) if (scope.loginId !== keepLoginId && (!removeLoginId || scope.loginId === removeLoginId)) {
        s.scopes.put({ ...scope, closed: true })
        if (!scope.closed) request.transaction!.addEventListener('complete', () => broadcast({ type: 'logout', loginId: scope.loginId }))
        for (const name of ['grants', 'conversations', 'ui'] as const) {
          const rows = s[name].getAll()
          rows.onsuccess = () => { for (const row of rows.result) if (row.scope === scope.key) s[name].delete(row.key) }
        }
      }
      done()
    }
  })
}

export function continuous(messages: ChatMessage[], baseline: string): string {
  const present = new Set(messages.map(m => m.seq))
  let cursor = BigInt(baseline)
  while (present.has((cursor + 1n).toString())) cursor++
  return cursor.toString()
}
function validSnapshot(row: Saved, c: Conversation) {
  try {
    return row.conversation.membershipVersion === c.membershipVersion && row.baselineSeq !== null && row.cursor !== null &&
      BigInt(row.baselineSeq) >= BigInt(c.joinedSeq) - 1n &&
      row.messages.every(m => m.conversationId === c.id && BigInt(m.seq) >= BigInt(c.joinedSeq)) &&
      continuous(row.messages, row.baselineSeq) === row.cursor &&
      new Set(row.messages.map(m => m.id)).size === row.messages.length && new Set(row.messages.map(m => m.seq)).size === row.messages.length
  } catch { return false }
}

export class LocalCache {
  readonly scope: string
  private closed = false
  private lastUI = new Map<string, string>()
  private generations = new Map<string, string>()
  constructor(private user: CurrentUser, private failed: (message: string) => void) { this.scope = identityKey(user) }
  private failure(error: unknown) {
    this.failed(`本地缓存未保存：${error instanceof Error ? error.message : '存储不可用或空间不足'}。当前使用内存；关闭前请复制未确认原文，可重试本地保存。`)
  }
  dispose() { this.closed = true }
  async reconcile(conversations: Conversation[]) {
    if (this.closed) return { snapshots: [] as Saved[], drafts: {} as Record<string, string>, outgoing: [] as PendingMessage[] }
    try {
      const generations = new Map<string, string>()
      const result = await transaction<{ snapshots: Saved[]; drafts: Record<string, string>; outgoing: PendingMessage[] }>((s, done) => {
        const scope = s.scopes.get(this.scope)
        scope.onsuccess = () => {
          if (scope.result?.closed || this.closed) { done({ snapshots: [], drafts: {}, outgoing: [] }); return }
          s.scopes.put({ key: this.scope, loginId: this.user.loginId, closed: false } satisfies Scope)
          const request = s.grants.getAll()
          request.onsuccess = () => {
            const old = (request.result as Grant[]).filter(g => g.scope === this.scope)
            const allowed = new Map<string, Conversation>()
            let changed = false
            for (const c of conversations) {
              const prior = old.find(g => g.id === c.id)
              // 同版本撤权墓碑不可重新激活；重新加入只能使用服务端更大的版本。
              if (prior && (BigInt(prior.version) > BigInt(c.membershipVersion) ||
                (!prior.active && prior.version === c.membershipVersion))) continue
              allowed.set(c.id, c)
              if (prior && prior.version !== c.membershipVersion) changed = true
              const generation = prior?.version === c.membershipVersion && prior.generation ? prior.generation : crypto.randomUUID()
              generations.set(c.id, generation)
              s.grants.put({ key: key(this.scope, c.id), scope: this.scope, id: c.id, version: c.membershipVersion, active: true,
                generation, hasSnapshot: prior?.version === c.membershipVersion && prior.hasSnapshot } satisfies Grant)
            }
            for (const prior of old) if (!conversations.some(c => c.id === prior.id) && prior.active) {
              s.grants.put({ ...prior, active: false }); changed = true
            }
            const rows = s.conversations.getAll()
            rows.onsuccess = () => {
              const snapshots: Saved[] = []
              const intact = new Set<string>()
              for (const row of rows.result as Saved[]) if (row.scope === this.scope) {
                const c = allowed.get(row.conversation.id)
                if (c && validSnapshot(row, c) && (!row.cacheGeneration || row.cacheGeneration === generations.get(c.id))) {
                  intact.add(c.id)
                  const migrated = { ...row, conversation: c, cacheGeneration: generations.get(c.id) }
                  snapshots.push(migrated)
                  if (!row.cacheGeneration) put(s.conversations,copy(migrated))
                }
                else s.conversations.delete(row.key)
              }
              for (const c of allowed.values()) if (!intact.has(c.id)) {
                const prior = old.find(g => g.id === c.id && g.version === c.membershipVersion)
                if (prior?.hasSnapshot) generations.set(c.id, crypto.randomUUID())
                s.grants.put({ key:key(this.scope,c.id),scope:this.scope,id:c.id,version:c.membershipVersion,active:true,
                  generation:generations.get(c.id),hasSnapshot:false } satisfies Grant)
              }
              const ui = s.ui.getAll()
              ui.onsuccess = () => {
                const drafts: Record<string, string> = {}, outgoing: PendingMessage[] = []
                for (const row of ui.result as UIEntry[]) if (row.scope === this.scope) {
                  const c = allowed.get(row.id)
                  if (!c || c.membershipVersion !== row.version) { s.ui.delete(row.key); continue }
                  if (row.kind === 'draft' && typeof row.value === 'string') drafts[conversationDraftKey(c)] = row.value
                  if (row.kind === 'outgoing' && row.value && typeof row.value !== 'string' && !row.settled) outgoing.push(row.value)
                }
                done({ snapshots, drafts, outgoing })
                // 广播在提交后由调用方之外排队；消息仅触发服务器复查，不授予权限。
                if (changed) ui.transaction!.addEventListener('complete', () => broadcast({ type: 'permissions', scope: this.scope }))
              }
            }
          }
        }
      })
      for (const [id,generation] of generations) {
        // 旧页面不能无声采用另一页面重建的代次。
        const c=conversations.find(c=>c.id===id)!, k=key(id,c.membershipVersion), old=this.generations.get(k)
        if (!old || old === generation) this.generations.set(k,generation)
      }
      return result
    } catch (error) { this.failure(error); return { snapshots: [], drafts: {}, outgoing: [] } }
  }
  async retire(id: string, version: string) {
    if (this.closed) return
    try {
      await transaction<void>((s, done) => {
        const request = s.grants.get(key(this.scope, id))
        request.onsuccess = () => {
          if (request.result?.version === version) s.grants.put({ ...request.result, active: false })
          s.conversations.delete(key(this.scope, id, version))
          const ui = s.ui.getAll()
          ui.onsuccess = () => { for (const row of ui.result as UIEntry[]) if (row.scope === this.scope && row.id === id && row.version === version) s.ui.delete(row.key); done() }
        }
      })
    } catch (error) { this.failure(error) }
  }
  private guard(s: Record<StoreName, IDBObjectStore>, c: Conversation, action: () => void, denied: () => void) {
    const scope = s.scopes.get(this.scope)
    scope.onsuccess = () => {
      if (this.closed || !scope.result || scope.result.closed) { denied(); return }
      const grant = s.grants.get(key(this.scope, c.id))
      grant.onsuccess = () => {
        if (!grant.result?.active || grant.result.version !== c.membershipVersion ||
          (this.generations.has(key(c.id,c.membershipVersion)) && this.generations.get(key(c.id,c.membershipVersion)) !== grant.result.generation)) { denied(); return }
        action()
      }
    }
  }
  async saveSnapshot(snapshot: Snapshot): Promise<string | null> {
    if (this.closed || snapshot.cursor === null || snapshot.baselineSeq === null) return null
    const incoming = copy(snapshot), c = incoming.conversation
    try {
      return await transaction<string | null>((s, done) => {
        this.guard(s, c, () => {
          const id = key(this.scope, c.id, c.membershipVersion), request = s.conversations.get(id)
          request.onsuccess = () => {
            const grantRequest = s.grants.get(key(this.scope,c.id))
            grantRequest.onsuccess = () => {
            const grant = grantRequest.result as Grant
            if (incoming.cacheGeneration && incoming.cacheGeneration !== grant.generation) { done(null); return }
            incoming.cacheGeneration = grant.generation
            const old = request.result as Saved | undefined
            const usable = old && validSnapshot(old, { ...c, lastSeq: BigInt(old.cursor!) > BigInt(c.lastSeq) ? old.cursor! : c.lastSeq }) ? old : undefined
            const messages = new Map((usable?.messages || []).map(m => [m.id, m]))
            for (const message of incoming.messages) messages.set(message.id, message)
            incoming.messages = [...messages.values()].sort((a,b) => BigInt(a.seq) < BigInt(b.seq) ? -1 : 1)
            if (usable && BigInt(usable.baselineSeq!) < BigInt(incoming.baselineSeq!)) incoming.baselineSeq = usable.baselineSeq
            incoming.cursor = continuous(incoming.messages, incoming.baselineSeq!)
            if (usable && (!usable.hasMore || (usable.nextBeforeSeq && incoming.nextBeforeSeq && BigInt(usable.nextBeforeSeq) < BigInt(incoming.nextBeforeSeq)))) {
              incoming.hasMore = usable.hasMore; incoming.nextBeforeSeq = usable.nextBeforeSeq
            }
            // 一条记录含消息和连续游标；请求 success 后仍需等待事务 complete。
            if (!put(s.conversations, { ...incoming, key: id, scope: this.scope } satisfies Saved)) return
            put(s.grants,{ ...grant,hasSnapshot:true })
            for (const message of incoming.messages) if (message.senderId === this.user.id) {
              put(s.ui, { key: key(this.scope, c.id, c.membershipVersion, 'outgoing', message.clientMessageId),
                scope: this.scope, id: c.id, version: c.membershipVersion, kind: 'outgoing', value: null, settled: true } satisfies UIEntry)
            }
            done(incoming.cursor)
            }
          }
        }, () => done(null))
      })
    } catch (error) { this.failure(error); return null }
  }
  // 仅从已提交事务读取；ACK 调用者不得使用内存 cursor 代替这份快照。
  async committed(c: Conversation): Promise<Snapshot | null> {
    if (this.closed) return null
    return transaction<Snapshot | null>((s,done) => {
      this.guard(s,c,() => {
        const q=s.conversations.get(key(this.scope,c.id,c.membershipVersion))
        q.onsuccess=()=>done(q.result && validSnapshot(q.result,c) && q.result.cacheGeneration ? q.result : null)
      },()=>done(null))
    })
  }
  async saveUI(conversations: Conversation[], drafts: Record<string, string>, outgoing: PendingMessage[]) {
    if (this.closed) return
    const entries: { c: Conversation; row: UIEntry; serialized: string }[] = []
    for (const c of conversations) {
      const draft = drafts[conversationDraftKey(c)]
      const candidates: UIEntry[] = typeof draft === 'string' ? [{ key: key(this.scope,c.id,c.membershipVersion,'draft'), scope:this.scope,
        id:c.id, version:c.membershipVersion, kind:'draft', value:draft }] : []
      for (const item of outgoing.filter(o => o.conversationId === c.id && (c.type !== 'GROUP' || o.membershipVersion === c.membershipVersion))) {
        candidates.push({ key:key(this.scope,c.id,c.membershipVersion,'outgoing',item.clientMessageId), scope:this.scope,
          id:c.id,version:c.membershipVersion,kind:'outgoing',value:copy(item) })
      }
      for (const row of candidates) { const serialized = JSON.stringify(row); if (this.lastUI.get(row.key) !== serialized) entries.push({ c,row,serialized }) }
    }
    if (!entries.length) return
    try {
      await transaction<void>((s, done) => {
        for (const { c,row } of entries) this.guard(s,c,() => {
          if (row.kind === 'draft') { put(s.ui,row); return }
          const request = s.ui.get(row.key)
          request.onsuccess = () => {
            if (request.result?.settled) return // 其他标签已确认的请求不能被旧状态复活。
            if (typeof request.result?.value === 'object' && request.result?.value?.state === 'saved' && (row.value as PendingMessage).state !== 'saved') return
            put(s.ui,row)
          }
        }, () => {})
        done()
      })
      for (const e of entries) this.lastUI.set(e.row.key,e.serialized)
    } catch (error) { this.failure(error) }
  }
}
