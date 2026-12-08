<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { logout, type CurrentUser } from '../api/auth'
import { connectChat, listConversations, listMessages, type ChatError, type ChatMessage, type Conversation, type SendReceipt } from '../api/chat'
import { openDirect } from '../api/friends'
import { ConversationSync, type ConversationCache } from '../api/conversationSync'
import FriendsPanel from './FriendsPanel.vue'
import GroupsPanel from './GroupsPanel.vue'
import DevicesPanel from './DevicesPanel.vue'
import { clearChatStorage } from '../api/sessionScope'
import { LocalCache, type PendingMessage } from '../api/localCache'
import { DeviceAck } from '../api/deviceAck'

const props = defineProps<{ user: CurrentUser }>()
const emit = defineEmits<{ logout: [] }>()
type SendState = 'sending' | 'saved' | 'unknown' | 'failed'
type Outgoing = PendingMessage
const storageKey = `chat-outbox-v2:${props.user.id}:${props.user.loginId}`
const conversations = ref<Conversation[]>([])
const active = ref<Conversation | null>(null)
const messages = ref<ChatMessage[]>([])
const outgoing = ref<Outgoing[]>([])
const draft = ref('')
const drafts = ref<Record<string, string>>({})
const panel = ref<'chat' | 'friends' | 'groups' | 'devices'>('chat')
const groupPanelId = ref<string | null>(null)
const groupVersions = ref<Record<string, string>>({})
const loading = ref(true)
const loadingOlder = ref(false)
const hasMore = ref(false)
const nextBeforeSeq = ref<string | null>(null)
const historyError = ref('')
const status = ref<'connecting' | 'connected' | 'disconnected' | 'error'>('connecting')
const detail = ref('')
const storageWarning = ref('')
const messageList = ref<HTMLDivElement | null>(null)
const atBottom = ref(true)
const timers = new Map<string, ReturnType<typeof setTimeout>>()
let socket: ReturnType<typeof connectChat> | undefined
let selectionVersion = 0
let refreshingConversations = false
let conversationListVersion = 0
let conversationTimer: ReturnType<typeof setInterval> | undefined
let disposed = false
let startingSocket = false
let booting = false
let cacheReady = false
let restoringCache = false
const localCache = new LocalCache(props.user, message => { storageWarning.value = message })
const saveQueued = new WeakSet<ConversationCache>()
const savedVersions = new Map<string, string>()
const cacheNotice = ref('正在向服务器确认会话权限…')
const syncRevision = ref(0)
const deviceAck = new DeviceAck(localCache, () => { syncRevision.value++ })
let ackTimer: ReturnType<typeof setInterval> | undefined
const activeAck = computed(() => { void syncRevision.value; return active.value ? deviceAck.states.get(`${active.value.id}:${active.value.membershipVersion}`) : undefined })
function retryAck() { for (const c of conversations.value) void deviceAck.confirm(c) }
const synchronizer = new ConversationSync(cacheChanged, id => {
  if (disposed) return
  conversations.value = conversations.value.filter(c => c.id !== id)
  if (active.value?.id === id) clearActive()
  void refreshConversations()
}, () => { void refreshConversations() }, (id, version) => { void localCache.retire(id, version) })
const syncFailures = computed(() => { void syncRevision.value; return [...synchronizer.caches.values()].filter(c => c.phase === 'failed') })
const syncing = computed(() => { void syncRevision.value; return [...synchronizer.caches.values()].some(c => c.phase === 'syncing') })
const activeCursor = computed(() => { void syncRevision.value; return active.value ? synchronizer.caches.get(active.value.id)?.cursor : null })
const activeDurableCursor = computed(() => { void syncRevision.value; return active.value ? synchronizer.caches.get(active.value.id)?.durableCursor : null })

function cacheVersion(cache: ConversationCache) {
  return `${cache.conversation.membershipVersion}:${cache.cursor}:${cache.messages.length}:${cache.nextBeforeSeq}:${cache.hasMore}`
}
function saveCache(cache: ConversationCache) {
  if (!cacheReady || disposed || cache.cursor === null || cache.baselineSeq === null || saveQueued.has(cache)) return
  saveQueued.add(cache)
  queueMicrotask(() => {
    if (disposed || !synchronizer.current(cache)) { saveQueued.delete(cache); return }
    const version = cacheVersion(cache)
    if (savedVersions.get(cache.conversation.id) === version) { saveQueued.delete(cache); return }
    savedVersions.set(cache.conversation.id, version)
    // Keep one write in flight; arrivals during it are covered by the next latest snapshot.
    void localCache.saveSnapshot({ conversation: cache.conversation, messages: cache.messages, baselineSeq: cache.baselineSeq,
      cursor: cache.cursor, nextBeforeSeq: cache.nextBeforeSeq, hasMore: cache.hasMore }).then(cursor => {
        if (!disposed && synchronizer.current(cache) && cursor !== null) { cache.durableCursor = cursor; syncRevision.value++; void deviceAck.confirm(cache.conversation) }
        else if (cursor === null) savedVersions.delete(cache.conversation.id)
      }).finally(() => {
        saveQueued.delete(cache)
        if (!disposed && synchronizer.current(cache) && cacheVersion(cache) !== version) saveCache(cache)
      })
  })
}
async function retryLocalSave() {
  storageWarning.value = ''; savedVersions.clear()
  // 初始化在存储重新可用后补建范围/权限；不以旧磁盘内容覆盖正在使用的内存。
  await localCache.reconcile(conversations.value)
  for (const cache of synchronizer.caches.values()) saveCache(cache)
  await persist()
}

function cacheChanged(cache: ConversationCache) {
  if (disposed || !synchronizer.current(cache)) return
  syncRevision.value++
  saveCache(cache)
  // 只有当前成员版本内实际收到的消息才能消除本地待确认原文。
  for (const message of cache.messages) if (message.senderId === props.user.id) {
    const pending = outgoing.value.find(item => item.clientMessageId === message.clientMessageId &&
      item.conversationId === cache.conversation.id &&
      (cache.conversation.type !== 'GROUP' || item.membershipVersion === cache.conversation.membershipVersion))
    if (pending) settle(pending.clientMessageId)
  }
  if (active.value?.id !== cache.conversation.id || active.value.membershipVersion !== cache.conversation.membershipVersion) return
  const follow = atBottom.value && !loadingOlder.value
  messages.value = cache.messages; hasMore.value = cache.hasMore; nextBeforeSeq.value = cache.nextBeforeSeq
  if (cache.cursor !== null) loading.value = false
  if (follow) void scrollBottom(messageList.value?.scrollTop)
}
function syncAll(force = false) {
  for (const cache of synchronizer.caches.values()) if (force || (cache.phase !== 'failed' &&
    (cache.cursor === null || BigInt(cache.conversation.lastSeq) > BigInt(cache.cursor)))) void synchronizer.sync(cache)
}
function retrySync() { syncAll(true) }

// 先读取但不展示；会话权限核验完成后才应用标签页暂存。
let tabStored: { draft?: string; drafts?: Record<string,string>; groupVersions?: Record<string,string>; outgoing?: Outgoing[] } | null = null
try {
  const stored = JSON.parse(sessionStorage.getItem(storageKey) || 'null')
  if (stored && typeof stored.draft === 'string' && Array.isArray(stored.outgoing)) {
    tabStored = stored
    tabStored!.outgoing = stored.outgoing.filter((item: Outgoing) =>
      typeof item.conversationId === 'string' && typeof item.clientMessageId === 'string' &&
      typeof item.content === 'string' && typeof item.createdAt === 'string'
    ).map((item: Outgoing) => ({ ...item,
      state: item.state === 'sending' ? 'unknown' : item.state,
      reason: item.state === 'sending' ? '页面已刷新，尚未确认保存，请原编号重试' : item.reason,
    }))
  }
} catch { storageWarning.value = '浏览器暂存不可用；关闭或刷新前请复制未确认消息' }

async function persist() {
  if (disposed) return
  try { sessionStorage.setItem(storageKey, JSON.stringify({ draft: draft.value, drafts: drafts.value, groupVersions: groupVersions.value, outgoing: outgoing.value })) }
  catch { storageWarning.value = '浏览器暂存不可用；关闭或刷新前请复制未确认消息' }
  if (cacheReady && !restoringCache) await localCache.saveUI(conversations.value, drafts.value, outgoing.value)
}
watch([draft, outgoing], persist, { deep: true, flush: 'sync' })
function draftKey(conversation: Conversation) { return conversation.type === 'GROUP' ? `${conversation.id}:${conversation.membershipVersion}` : conversation.id }
watch(draft, value => { if (active.value) drafts.value[draftKey(active.value)] = value; persist() }, { flush: 'sync' })
// 超时提示和重试按钮会增加气泡高度；原本在底部时继续保持按钮可见。
watch(outgoing, () => { if (atBottom.value && !loadingOlder.value) void scrollBottom() }, { deep: true })
const statusText = computed(() => ({
  connecting: '正在连接', connected: '实时在线', disconnected: '连接中断，正在重连', error: detail.value || '连接异常',
}[status.value]))
const stateText: Record<SendState, string> = { sending: '发送中', saved: '已保存', unknown: '结果未知', failed: '发送失败' }
function currentMembership(item: Outgoing) {
  const conversation = conversations.value.find(c => c.id === item.conversationId)
  return !!conversation && (conversation.type !== 'GROUP' || item.membershipVersion === conversation.membershipVersion)
}
const localMessages = computed(() => outgoing.value.filter(item => item.conversationId === active.value?.id && currentMembership(item)))
const unavailableOutgoing = computed(() => outgoing.value.filter(item => !currentMembership(item)))

function clearTimer(id: string) { clearTimeout(timers.get(id)); timers.delete(id) }
function settle(id: string) {
  clearTimer(id)
  outgoing.value = outgoing.value.filter(item => item.clientMessageId !== id)
}
function onScroll() {
  const list = messageList.value
  if (list) atBottom.value = list.scrollHeight - list.scrollTop - list.clientHeight < 60
}
async function scrollBottom(expectedTop?: number) {
  await nextTick()
  // 等待 Vue 绘制期间用户可能已向上滚动；迟到的跟随任务不能抢回阅读位置。
  if (expectedTop !== undefined && (!atBottom.value || messageList.value?.scrollTop !== expectedTop)) return
  messageList.value?.scrollTo(0, messageList.value.scrollHeight)
  onScroll()
}
function mergeMessages(incoming: ChatMessage[]) {
  for (const message of incoming) {
    const cache = synchronizer.caches.get(message.conversationId)
    if (!cache) { void refreshConversations(); continue }
    // Outbox重投同一编号不应触发重绘/自动滚动，也不改变已有连续位置。
    if (cache.messages.some(saved => saved.id === message.id)) continue
    // 首屏有意未下载的旧范围只能通过历史分页扩展，迟到推送不能插入孤立片段。
    if (cache.baselineSeq !== null && BigInt(message.seq) <= BigInt(cache.baselineSeq)) {
      receiptReceived({ clientMessageId: message.clientMessageId, messageId: message.id, seq: message.seq, status: 'SAVED' })
      continue
    }
    synchronizer.merge(cache, [message])
    if (status.value === 'connected' && cache.phase === 'idle' &&
      (cache.cursor === null || BigInt(message.seq) > BigInt(cache.cursor))) void synchronizer.sync(cache)
  }
}
function receiptReceived(receipt: SendReceipt) {
  if (receipt.status !== 'SAVED') return
  const item = outgoing.value.find(item => item.clientMessageId === receipt.clientMessageId)
  if (item) {
    clearTimer(item.clientMessageId)
    item.state = 'saved'
    item.reason = '数据库已确认保存'
  }
}
function sendError(error: ChatError) {
  const item = outgoing.value.find(item => item.clientMessageId === error.clientMessageId)
  if (!item || item.state === 'saved') return
  clearTimer(item.clientMessageId)
  // 数据库/事务异常可能包含提交结果不明，不能直接标成“没有保存”。
  item.state = error.code === 'DATABASE_UNAVAILABLE' ? 'unknown' : 'failed'
  item.reason = error.retryAfterMs ? `${error.message}（约 ${Math.ceil(error.retryAfterMs / 1000)} 秒）` : error.message
  item.retryable = ['DATABASE_UNAVAILABLE', 'RATE_LIMITED', 'RATE_LIMIT_UNAVAILABLE'].includes(error.code)
}
function connectionLost() {
  for (const item of outgoing.value) {
    if (item.state !== 'sending') continue
    clearTimer(item.clientMessageId)
    item.state = 'unknown'
    item.reason = '连接中断，尚未确认保存；恢复后可原编号重试'
  }
}
async function loadConversation() {
  if (booting || disposed) return
  booting = true
  loading.value = true
  detail.value = ''
  try {
    conversations.value = await listConversations()
    if (disposed) return
    // /auth/me 已完成；/conversations 再确认本次成员版本，之后才读取并展示持久内容。
    restoringCache = true
    const restored = await localCache.reconcile(conversations.value)
    if (disposed) return
    drafts.value = { ...restored.drafts, ...tabStored?.drafts, ...drafts.value }
    if (tabStored?.groupVersions) groupVersions.value = tabStored.groupVersions
    const restoredOutgoing = new Map(restored.outgoing.map(item => [item.clientMessageId, item]))
    for (const item of tabStored?.outgoing || []) if (conversations.value.some(c => c.id === item.conversationId &&
      (c.type !== 'GROUP' || c.membershipVersion === item.membershipVersion))) restoredOutgoing.set(item.clientMessageId, item)
    tabStored = null
    for (const item of outgoing.value) restoredOutgoing.set(item.clientMessageId, item)
    outgoing.value = [...restoredOutgoing.values()].map(item => item.state === 'sending'
      ? { ...item, state: 'unknown', reason: '页面重新打开，保存结果尚未确认，请补齐或原编号重试' } : item)
    restoringCache = false; cacheReady = true
    reconcileMemberships(conversations.value)
    synchronizer.reconcile(conversations.value)
    synchronizer.restore(restored.snapshots)
    cacheNotice.value = restored.snapshots.length ? `已从 IndexedDB 恢复 ${restored.snapshots.length} 个会话；继续补齐新消息` : '首次打开会话，从最新一页建立缓存'
    if (conversations.value[0]) void selectConversation(conversations.value[0], false)
    syncAll()
    await reconnect()
  } catch (error) {
    detail.value = `无法完成会话权限确认，暂不展示持久缓存。${error instanceof Error ? error.message : '加载聊天失败'}`
    status.value = 'error'
  } finally { loading.value = false; booting = false }
}
async function reconnect() {
  if (startingSocket || disposed) return
  startingSocket = true
  try {
  await socket?.close()
  if (disposed) return
  socket = connectChat(message => {
      if (disposed) return
      mergeMessages([message])
      if (!conversations.value.some(item => item.id === message.conversationId)) void refreshConversations()
    }, (next, error) => {
      if (disposed) return
      status.value = next
      detail.value = error ?? ''
      if (next !== 'connected') { connectionLost(); synchronizer.pause(); syncRevision.value++ }
      if (next === 'connected') { syncAll(true); void refreshConversations() }
    }, receiptReceived, sendError)
  } finally { startingSocket = false }
}
async function refreshConversations() {
  if (!cacheReady) { await loadConversation(); return }
  if (refreshingConversations || disposed) return
  refreshingConversations = true
  const version = ++conversationListVersion
  try {
    const latest = await listConversations()
    if (version === conversationListVersion && !disposed) {
      await localCache.reconcile(latest)
      if (version !== conversationListVersion || disposed) return
      reconcileMemberships(latest)
      conversations.value = latest
      synchronizer.reconcile(latest)
      syncRevision.value++
      if (active.value) {
        const current = latest.find(c => c.id === active.value!.id)
        if (!current) clearActive()
        else if (current.membershipVersion !== active.value.membershipVersion) await selectConversation(current, false)
        else active.value = current
      }
      if (status.value === 'connected') syncAll()
    }
  }
  catch (error) { detail.value = error instanceof Error ? error.message : '会话列表更新失败' }
  finally { refreshingConversations = false }
}
function reconcileMemberships(latest: Conversation[]) {
  for (const key of Object.keys(drafts.value)) if (!latest.some(c => draftKey(c) === key)) delete drafts.value[key]
  for (const conversation of latest.filter(c => c.type === 'GROUP')) {
    const old = groupVersions.value[conversation.id]
    if (old && old !== conversation.membershipVersion) delete drafts.value[`${conversation.id}:${old}`]
    groupVersions.value[conversation.id] = conversation.membershipVersion
  }
  persist()
}
function clearActive() {
  if (active.value) drafts.value[draftKey(active.value)] = draft.value
  selectionVersion++
  active.value = null; draft.value = ''; messages.value = []; hasMore.value = false
  loading.value = false; loadingOlder.value = false; historyError.value = ''
  detail.value = '会话已不可访问，可能已退出、被移除或群已解散'
  persist()
}
function manageGroup(id: string | null) { groupPanelId.value = id; panel.value = 'groups' }
async function openConversation(conversation: Conversation) {
  conversationListVersion++
  if (!conversations.value.some(c => c.id === conversation.id)) conversations.value.push(conversation)
  reconcileMemberships(conversations.value)
  await localCache.reconcile(conversations.value)
  if (disposed) return
  synchronizer.reconcile(conversations.value)
  await selectConversation(conversation)
}
async function selectConversation(conversation: Conversation, reveal = true) {
  if (!cacheReady || disposed) return
  if (active.value) drafts.value[draftKey(active.value)] = draft.value
  const initialDraft = active.value ? '' : draft.value
  const version = ++selectionVersion
  active.value = conversation
  draft.value = drafts.value[draftKey(conversation)] ?? (conversation.type === 'GROUP' ? '' : initialDraft)
  const cache = synchronizer.ensure(conversation)
  messages.value = cache.messages; hasMore.value = cache.hasMore; nextBeforeSeq.value = cache.nextBeforeSeq
  historyError.value = ''; detail.value = ''; loadingOlder.value = false
  loading.value = cache.cursor === null; atBottom.value = true
  // 后台初始化/成员版本刷新不覆盖用户已经选择的好友、群聊或设备面板。
  if (reveal) panel.value = 'chat'
  void scrollBottom()
  try {
    await synchronizer.sync(cache)
    if (version !== selectionVersion) return
    cacheChanged(cache)
  } catch (error) {
    if (version === selectionVersion) historyError.value = error instanceof Error ? error.message : '历史加载失败，请重新点击会话'
  } finally { if (version === selectionVersion) loading.value = false }
}
async function openFriend(id: string) {
  detail.value = ''
  try {
    const conversation = await openDirect(id)
    // 创建前发出的列表响应可能尚未包含新会话，不能覆盖刚刚打开的结果。
    conversationListVersion++
    if (!conversations.value.some(item => item.id === conversation.id)) conversations.value.push(conversation)
    await localCache.reconcile(conversations.value)
    if (disposed) return
    await selectConversation(conversation)
  } catch (error) { detail.value = error instanceof Error ? error.message : '打开会话失败' }
}
async function loadOlder() {
  if (!active.value || !nextBeforeSeq.value || loadingOlder.value || !hasMore.value) return
  loadingOlder.value = true
  const version = selectionVersion
  const conversationId = active.value.id
  const cache = synchronizer.caches.get(conversationId)
  if (!cache) { loadingOlder.value = false; return }
  try {
    const page = await listMessages(conversationId, nextBeforeSeq.value)
    if (version !== selectionVersion || !synchronizer.current(cache)) return
    if (page.membershipVersion !== cache.conversation.membershipVersion) { synchronizer.remove(conversationId); clearActive(); void refreshConversations(); return }
    // 在响应到达时捕获位置，允许用户在等待期间继续滚动。
    const list = messageList.value
    const anchor = list ? [...list.querySelectorAll<HTMLElement>('[data-message-id]')]
      .find(row => row.getBoundingClientRect().bottom > list.getBoundingClientRect().top) : undefined
    const top = anchor?.getBoundingClientRect().top ?? 0
    historyError.value = ''
    cache.hasMore = page.hasMore; cache.nextBeforeSeq = page.nextBeforeSeq
    synchronizer.merge(cache, page.messages)
    hasMore.value = page.hasMore
    nextBeforeSeq.value = page.nextBeforeSeq
    // 历史布局和锚点校正完成前继续保持加载状态，迟到实时回调不能抢先跟随到底部。
    await nextTick()
    if (list && anchor?.isConnected) list.scrollTop += anchor.getBoundingClientRect().top - top
    onScroll()
  } catch (error) { if (version === selectionVersion) historyError.value = error instanceof Error ? error.message : '历史消息加载失败，请重试' }
  finally { if (version === selectionVersion) loadingOlder.value = false }
}
function transmit(item: Outgoing) {
  if (item.state === 'sending' || item.state === 'saved') return
  clearTimer(item.clientMessageId)
  if (!currentMembership(item)) { item.state = 'failed'; item.retryable = false; item.reason = '会话或本次成员身份已失效，原文保留'; return }
  if (status.value !== 'connected' || !socket) {
    item.reason = item.state === 'unknown' ? '连接未恢复，原消息仍待确认' : '实时连接尚未就绪，请连接恢复后重试'
    return
  }
  item.state = 'sending'
  item.reason = ''
  try {
    // publish 抛错也保守视为结果未知，只有匹配的确认才能证明保存成功。
    socket.publish(item.conversationId, item.clientMessageId, item.content)
    timers.set(item.clientMessageId, setTimeout(() => {
      timers.delete(item.clientMessageId)
      if (item.state !== 'sending') return
      item.state = 'unknown'
      item.reason = '等待确认超时，可能已保存；请原编号重试'
    }, 8000))
  } catch (error) {
    item.state = 'unknown'
    item.reason = error instanceof Error ? error.message : '尚未确认保存，请原编号重试'
  }
}
async function sendMessage() {
  const content = draft.value.trim()
  if (!active.value || loading.value || !content || content.length > 2000) return
  const item: Outgoing = { conversationId: active.value.id, clientMessageId: crypto.randomUUID(), content,
    membershipVersion: active.value.type === 'GROUP' ? active.value.membershipVersion : undefined,
    createdAt: new Date().toISOString(), state: status.value === 'connected' ? 'unknown' : 'failed',
    reason: status.value === 'connected' ? '消息已暂存，尚未确认保存' : '实时连接尚未就绪，请连接恢复后重试', retryable: true }
  outgoing.value.push(item)
  draft.value = ''
  // 原文和原请求号先尝试落盘，再发送；失败明确降级，仍允许当前页面聊天。
  await persist()
  if (disposed) return
  // 使用响应式数组中的对象，确保计时器里的状态变化会更新 Vue 页面。
  const pending = outgoing.value.find(p => p.clientMessageId === item.clientMessageId)
  if (pending) transmit(pending)
  void scrollBottom()
}
async function signOut() {
  try {
    await logout()
    disposed = true; synchronizer.dispose(); selectionVersion++
    clearChatStorage()
    emit('logout')
  } catch (error) { detail.value = error instanceof Error ? error.message : '退出登录失败' }
}
function time(value: string) {
  return new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' }).format(new Date(value))
}
function networkOffline() { status.value = 'disconnected'; connectionLost(); synchronizer.pause(); void socket?.close() }
function networkOnline() { void reconnect() }
function cacheEvent(event: Event) {
  const detail = (event as CustomEvent<{ type: string; scope?: string }>).detail
  if (detail.type === 'permissions' && detail.scope === localCache.scope) void refreshConversations()
}
function cacheWarning(event: Event) { storageWarning.value = (event as CustomEvent<string>).detail }
onMounted(() => {
  void loadConversation(); conversationTimer = setInterval(() => { void refreshConversations() }, 5000)
  ackTimer = setInterval(retryAck, 4000)
  window.addEventListener('offline', networkOffline); window.addEventListener('online', networkOnline)
  window.addEventListener('chat-cache-event', cacheEvent); window.addEventListener('chat-cache-warning', cacheWarning)
})
onBeforeUnmount(() => {
  disposed = true; deviceAck.dispose(); clearInterval(ackTimer); synchronizer.dispose(); selectionVersion++; clearInterval(conversationTimer)
  localCache.dispose()
  window.removeEventListener('offline', networkOffline); window.removeEventListener('online', networkOnline)
  window.removeEventListener('chat-cache-event', cacheEvent); window.removeEventListener('chat-cache-warning', cacheWarning)
  for (const timer of timers.values()) clearTimeout(timer); void socket?.close()
})
</script>

<template>
  <div class="chat-shell">
    <header class="chat-topbar">
      <a class="brand" href="/" aria-label="初见首页"><span class="brand-mark">初</span>初见<span class="brand-caption">多端即时通信</span></a>
      <h2 class="sr-only">欢迎，{{ user.nickname }}</h2>
      <div class="account-menu"><span>{{ user.nickname }} · {{ user.username }}</span><button class="signout-button" @click="signOut">退出登录</button></div>
    </header>
    <main class="chat-layout">
      <aside class="conversation-list" aria-label="会话列表">
        <nav class="sidebar-tabs" aria-label="主导航">
          <button :aria-pressed="panel === 'chat'" @click="panel = 'chat'">消息</button>
          <button :aria-pressed="panel === 'friends'" @click="panel = 'friends'">好友</button>
          <button :aria-pressed="panel === 'groups'" @click="manageGroup(null)">群聊</button>
          <button :aria-pressed="panel === 'devices'" @click="panel = 'devices'">设备</button>
        </nav>
        <template v-if="panel === 'chat'">
        <div class="list-heading"><span>消息</span><span class="list-count">{{ conversations.length }}</span></div>
        <button v-for="item in conversations" :key="item.id" :data-conversation-id="item.id" class="conversation-item" :class="{ selected: active?.id === item.id }" @click="selectConversation(item)">
          <span class="peer-avatar">{{ item.partnerNickname.slice(0, 1) }}</span>
          <span class="peer-copy"><strong>{{ item.partnerNickname }}</strong><small>{{ item.type === 'GROUP' ? '群聊' : item.partnerUsername }}</small></span>
          <span class="presence-dot" :aria-label="item.type === 'GROUP' ? '群聊' : '单聊'"></span>
        </button>
        <p v-if="!loading && !conversations.length" class="empty-list">暂无会话</p>
        </template>
        <p v-else class="contact-nav-hint">{{ panel === 'friends' ? '搜索用户 · 处理申请' : panel === 'devices' ? '查看设备 · 管理登录' : '创建群聊 · 管理成员' }}</p>
        <details v-if="unavailableOutgoing.length" class="retired-outgoing"><summary>失效会话待确认原文</summary><p v-for="item in unavailableOutgoing" :key="item.clientMessageId">{{ item.content }}<small>权限已变化，请勿当作新消息自动重发</small></p></details>
      </aside>
      <section class="chat-panel" aria-label="聊天内容">
        <div class="sync-banner" role="status" :data-sync-state="syncFailures.length ? 'failed' : syncing ? 'syncing' : 'idle'">
          <span v-if="syncFailures.length">补齐失败：{{ syncFailures.map(c => `${c.conversation.title}：${c.error}`).join('；') }}</span>
          <span v-else-if="syncing">正在补齐消息…已收到的消息和草稿会保留</span>
          <span v-else-if="status === 'connected'">消息已补齐</span>
          <span v-else>{{ statusText }}</span>
          <button v-if="syncFailures.length" @click="retrySync">重试补齐</button>
          <button v-if="status !== 'connected'" @click="reconnect">重新连接</button>
        </div>
        <div class="cache-banner" role="status" :data-cache-state="storageWarning ? 'failed' : 'ready'">
          <span>{{ storageWarning || cacheNotice }}</span>
          <small v-if="activeDurableCursor !== null && !storageWarning">本地事务已保存至 {{ activeDurableCursor }}</small>
          <button v-if="storageWarning" @click="retryLocalSave">重试本地保存</button>
        </div>
        <FriendsPanel v-if="panel === 'friends'" :user-id="user.id" :open-error="detail" @open="openFriend" @changed="refreshConversations" />
        <GroupsPanel v-else-if="panel === 'groups'" :key="groupPanelId || 'create'" :user-id="user.id" :selected-id="groupPanelId" :conversations="conversations" @open="openConversation" @manage="manageGroup" @changed="refreshConversations" />
        <DevicesPanel v-else-if="panel === 'devices'" @logout="emit('logout')" />
        <template v-else-if="active">
          <header class="chat-heading">
            <span class="peer-avatar heading-avatar">{{ active.partnerNickname.slice(0, 1) }}</span>
            <div><h1>{{ active.partnerNickname }}</h1><p :data-state="status">{{ statusText }}</p></div>
            <button v-if="active.type === 'GROUP'" class="group-details-button" @click="manageGroup(active.id)">群详情</button>
            <button v-if="!atBottom" class="jump-latest" @click="scrollBottom()">回到最新消息</button>
          </header>
          <div class="ack-banner" role="status" :data-ack-state="activeAck?.phase || 'waiting'">
            <span>设备确认：{{ activeAck?.phase === 'confirmed' ? `服务器已确认至 ${activeAck.cursor}` : activeAck?.phase === 'confirming' ? '正在确认本地已提交批次…' : activeAck?.phase === 'failed' ? activeAck.error : '等待本地完整缓存提交' }} · 不代表已读</span>
            <button v-if="activeAck?.phase === 'failed' || activeAck?.phase === 'waiting'" @click="retryAck">重试设备确认</button>
          </div>
          <div ref="messageList" class="message-list" role="log" aria-label="聊天记录" :data-sync-cursor="activeCursor" :data-persisted-cursor="activeDurableCursor" :data-server-ack="activeAck?.cursor" aria-live="polite" aria-relevant="additions" @scroll="onScroll">
            <button v-if="hasMore" class="load-older" :disabled="loadingOlder" @click="loadOlder">{{ loadingOlder ? '正在加载…' : '加载更早消息' }}</button>
            <p v-else-if="messages.length" class="history-start">已显示全部历史消息</p>
            <p v-if="historyError" class="history-error" role="alert">{{ historyError }}</p>
            <p v-if="loading" class="chat-placeholder">正在加载聊天记录…</p>
            <p v-else-if="!messages.length && !localMessages.length" class="chat-placeholder">向 {{ active.partnerNickname }} 发送第一条消息</p>
            <article v-for="message in messages" :key="message.id" class="message-row" :data-message-id="message.id" :data-seq="message.seq"
              :data-client-id="message.clientMessageId" :class="{ own: message.senderId === user.id }">
              <span v-if="message.senderId !== user.id" class="peer-avatar message-avatar">{{ message.senderNickname.slice(0, 1) }}</span>
              <div class="message-body">
                <div class="message-meta"><strong>{{ message.senderId === user.id ? '我' : message.senderNickname }}</strong><time>{{ time(message.createdAt) }}</time></div>
                <p class="message-bubble">{{ message.content }}</p>
                <small v-if="message.senderId === user.id" class="send-state" data-send-state="saved">已保存</small>
              </div>
            </article>
            <article v-for="item in localMessages" :key="item.clientMessageId" class="message-row own" :data-client-id="item.clientMessageId">
              <div class="message-body">
                <div class="message-meta"><strong>我</strong><time>{{ time(item.createdAt) }}</time></div>
                <p class="message-bubble">{{ item.content }}</p>
                <small class="send-state" :data-send-state="item.state" role="status">{{ stateText[item.state] }}</small>
                <small v-if="item.reason" class="send-reason">{{ item.reason }}</small>
                <button v-if="(item.state === 'unknown' || item.state === 'failed') && item.retryable" class="retry-message"
                  :disabled="status !== 'connected'" @click="transmit(item)">原编号重试</button>
                <button v-if="item.state === 'failed' && !item.retryable" class="retry-message" @click="draft = item.content">编辑为新消息</button>
              </div>
            </article>
          </div>
          <form class="composer" @submit.prevent="sendMessage">
            <label class="sr-only" for="message-draft">输入消息</label>
            <textarea id="message-draft" v-model="draft" maxlength="2000" rows="2" placeholder="输入消息，按 Enter 发送"
              @keydown.enter.exact.prevent="sendMessage"></textarea>
            <div class="composer-footer">
              <p v-if="storageWarning || detail" role="alert">{{ storageWarning || detail }}</p>
              <span v-else>{{ draft.length }}/2000 · 已保存不代表对方已读</span>
              <button type="submit" :disabled="loading || !draft.trim()">发送</button>
            </div>
          </form>
        </template>
        <section v-else class="chat-empty"><h1>{{ loading ? '正在打开聊天…' : '还没有可用会话' }}</h1>
          <p>{{ loading ? '请稍候' : '点击左侧“好友”，搜索账号并添加好友，即可发起单聊。' }}</p>
          <button v-if="!loading" @click="panel = 'friends'">添加好友</button>
          <p v-if="detail" role="alert">{{ detail }}</p><button v-if="!loading" @click="loadConversation">重新加载</button>
        </section>
      </section>
    </main>
    <footer class="chat-footer"><span>初见 · 聊天学习版</span><span>消息保存于 MySQL</span></footer>
  </div>
</template>
