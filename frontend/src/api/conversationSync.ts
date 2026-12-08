import { ApiRequestError, listMessages, syncMessages, type ChatMessage, type Conversation } from './chat'
import type { Snapshot } from './localCache'

export interface ConversationCache {
  conversation: Conversation
  messages: ChatMessage[]
  cursor: string | null
  baselineSeq: string | null
  restored: boolean
  durableCursor: string | null
  nextBeforeSeq: string | null
  hasMore: boolean
  phase: 'idle' | 'syncing' | 'failed'
  error: string
  run?: AbortController
}

// 内存负责合并；LocalCache 在服务器校验之后恢复、在本地事务中保存完整快照。
export class ConversationSync {
  readonly caches = new Map<string, ConversationCache>()
  private disposed = false
  constructor(private changed: (cache: ConversationCache) => void,
    private revoked: (id: string) => void, private membershipChanged: () => void,
    private retired: (id: string, version: string) => void = () => {}) {}

  current(cache: ConversationCache) {
    return !this.disposed && this.caches.get(cache.conversation.id) === cache
  }
  ensure(conversation: Conversation) {
    let cache = this.caches.get(conversation.id)
    if (cache && cache.conversation.membershipVersion !== conversation.membershipVersion) {
      this.remove(conversation.id); cache = undefined
    }
    if (!cache) {
      cache = { conversation, messages: [], cursor: null, baselineSeq: null, restored: false, durableCursor: null, nextBeforeSeq: null, hasMore: false, phase: 'idle', error: '' }
      this.caches.set(conversation.id, cache)
    } else cache.conversation = conversation
    return cache
  }
  restore(snapshots: Snapshot[]) {
    for (const snapshot of snapshots) {
      const cache = this.ensure(snapshot.conversation)
      if (cache.cursor !== null) continue
      Object.assign(cache, snapshot, { restored: true, durableCursor: snapshot.cursor })
      this.changed(cache)
    }
  }
  reconcile(conversations: Conversation[]) {
    for (const id of this.caches.keys()) if (!conversations.some(c => c.id === id)) this.remove(id)
    for (const conversation of conversations) this.ensure(conversation)
  }
  remove(id: string) {
    const cache = this.caches.get(id)
    cache?.run?.abort()
    this.caches.delete(id)
    if (cache) this.retired(id, cache.conversation.membershipVersion)
  }
  pause() {
    for (const cache of this.caches.values()) {
      cache.run?.abort(); cache.run = undefined
      if (cache.phase === 'syncing') cache.phase = 'idle'
      this.changed(cache)
    }
  }
  dispose() { this.disposed = true; this.pause(); this.caches.clear() }
  merge(cache: ConversationCache, incoming: ChatMessage[]) {
    if (!this.current(cache)) return
    const merged = new Map(cache.messages.map(m => [m.id, m]))
    for (const message of incoming) if (message.conversationId === cache.conversation.id &&
      BigInt(message.seq) >= BigInt(cache.conversation.joinedSeq)) merged.set(message.id, message)
    cache.messages = [...merged.values()].sort((a,b) => BigInt(a.seq) < BigInt(b.seq) ? -1 : 1)
    // 向上加载历史后扩大本地连续覆盖范围；同步位置本身不倒退。
    if (cache.baselineSeq !== null && cache.messages[0] && BigInt(cache.messages[0].seq) - 1n < BigInt(cache.baselineSeq)) {
      cache.baselineSeq = (BigInt(cache.messages[0].seq) - 1n).toString()
    }
    if (cache.cursor !== null) {
      const present = new Set(cache.messages.map(m => m.seq))
      let next = BigInt(cache.cursor)
      // 实时收到 105 不能跨过尚未补齐的 101～104。
      while (present.has((next + 1n).toString())) next++
      cache.cursor = next.toString()
    }
    this.changed(cache)
  }
  async sync(cache: ConversationCache) {
    if (!this.current(cache) || cache.run) return
    const run = new AbortController()
    cache.run = run; cache.phase = 'syncing'; cache.error = ''; this.changed(cache)
    const valid = () => this.current(cache) && cache.run === run && !run.signal.aborted
    try {
      if (cache.cursor === null) {
        const page = await listMessages(cache.conversation.id, undefined, run.signal)
        if (!valid()) return
        if (page.membershipVersion !== cache.conversation.membershipVersion) { this.remove(cache.conversation.id); this.membershipChanged(); return }
        cache.conversation = { ...cache.conversation, joinedSeq: page.joinedSeq }
        cache.nextBeforeSeq = page.nextBeforeSeq; cache.hasMore = page.hasMore
        const baseline = page.messages[0] ? (BigInt(page.messages[0].seq) - 1n).toString() : page.snapshotSeq
        // 基线HTTP返回前可能先到旧Outbox帧；丢弃有意未下载范围的孤立片段，保留新实时消息。
        cache.messages = cache.messages.filter(message => BigInt(message.seq) > BigInt(baseline))
        this.merge(cache, page.messages)
        // 首屏之前是有意未下载的旧历史；snapshotSeq 来自与首屏相同的事务。
        cache.cursor = page.snapshotSeq
        cache.baselineSeq = baseline
        this.merge(cache, [])
      }
      let upper: string | undefined
      do {
        const page = await syncMessages(cache.conversation.id, cache.cursor!, cache.conversation.membershipVersion, upper, run.signal)
        if (!valid()) return
        if (page.membershipVersion !== cache.conversation.membershipVersion) throw new Error('成员身份已变化')
        upper = page.throughSeq
        this.merge(cache, page.messages)
        if (BigInt(page.nextAfterSeq) > BigInt(cache.cursor!)) throw new Error('消息序号存在缺口，已保留同步位置，请重试补齐')
        if (BigInt(cache.cursor!) >= BigInt(upper)) {
          // 若实时消息已经提示更远的缺口，再捕获一轮上界。
          if (cache.messages.some(m => BigInt(m.seq) > BigInt(cache.cursor!))) { upper = undefined; continue }
          break
        }
        if (!page.hasMore) throw new Error('补齐未到达上界，请重试')
      } while (valid())
      if (valid()) cache.phase = 'idle'
    } catch (error) {
      if (!valid()) return
      if (error instanceof ApiRequestError && (error.status === 404 || error.status === 401)) {
        this.remove(cache.conversation.id); this.revoked(cache.conversation.id); return
      }
      if (error instanceof ApiRequestError && error.code === 'MEMBERSHIP_CHANGED') {
        this.remove(cache.conversation.id); this.membershipChanged(); return
      }
      cache.phase = 'failed'; cache.error = error instanceof Error ? error.message : '补齐失败，请重试'
    } finally {
      if (valid()) { cache.run = undefined; this.changed(cache) }
    }
  }
}
