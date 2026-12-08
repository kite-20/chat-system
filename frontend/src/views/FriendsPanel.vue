<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ApiRequestError } from '../api/chat'
import { currentLoginId } from '../api/sessionScope'
import { applyFriend, listFriendRequests, listFriends, respondFriend, searchUsers,
  type FriendRequest, type Person, type SearchResult } from '../api/friends'

const props = defineProps<{ userId: string; openError: string }>()
const emit = defineEmits<{ open: [id: string]; changed: [] }>()
const friends = ref<Person[]>([])
const requests = ref<FriendRequest[]>([])
const results = ref<SearchResult[]>([])
const query = ref('')
const searched = ref(false)
const busy = ref(false)
const refreshing = ref(false)
const searching = ref(false)
const error = ref('')
const notice = ref('')
const attemptKey = `chat-friend-attempt-v2:${props.userId}:${currentLoginId()}`
const attempt = ref<{ targetUserId: string; clientRequestId: string } | null>(null)
let refreshTimer: ReturnType<typeof setInterval> | undefined
let searchVersion = 0
let disposed = false
try {
  const saved = JSON.parse(sessionStorage.getItem(attemptKey) || 'null')
  if (saved && typeof saved.targetUserId === 'string' && typeof saved.clientRequestId === 'string') attempt.value = saved
} catch { /* 暂存不可用时仍在本页内保留请求。 */ }
const incoming = computed(() => requests.value.filter(item => item.receiverId === props.userId))
const sent = computed(() => requests.value.filter(item => item.senderId === props.userId))
const stateText = { PENDING: '待处理', ACCEPTED: '已接受', REJECTED: '已拒绝' }

function saveAttempt() {
  try {
    if (attempt.value) sessionStorage.setItem(attemptKey, JSON.stringify(attempt.value))
    else sessionStorage.removeItem(attemptKey)
  } catch { notice.value = '浏览器暂存不可用；申请结果未知时请留在本页重试' }
}
async function search() {
  const value = query.value.trim()
  const version = ++searchVersion
  if (!/^[a-zA-Z0-9_]{1,32}$/.test(value)) { error.value = '请输入 1–32 位字母、数字或下划线账号前缀'; return }
  searching.value = true
  error.value = ''
  try {
    const found = await searchUsers(value)
    if (version === searchVersion && !disposed) { results.value = found; searched.value = true }
  } catch (err) { if (version === searchVersion) error.value = message(err) }
  finally { if (version === searchVersion) searching.value = false }
}
async function refresh() {
  if (refreshing.value || disposed) return
  refreshing.value = true
  try {
    const [people, entries] = await Promise.all([listFriends(), listFriendRequests()])
    if (disposed) return
    friends.value = people; requests.value = entries
    emit('changed')
    // 查询框未改动时，更新已显示结果中的好友/申请状态。
    const prefix = query.value.trim()
    if (searched.value && !searching.value && /^[a-zA-Z0-9_]{1,32}$/.test(prefix)) {
      const version = searchVersion
      const found = await searchUsers(prefix)
      if (version === searchVersion && prefix === query.value.trim() && !disposed) results.value = found
    }
  } catch (err) { if (!disposed) error.value = message(err) }
  finally { refreshing.value = false }
}
async function apply(targetUserId?: string) {
  if (busy.value) return
  if (!attempt.value && targetUserId) {
    attempt.value = { targetUserId, clientRequestId: crypto.randomUUID() }
    saveAttempt()
  }
  if (!attempt.value) return
  busy.value = true; error.value = ''; notice.value = ''
  try {
    const result = await applyFriend(attempt.value.targetUserId, attempt.value.clientRequestId)
    attempt.value = null; saveAttempt()
    notice.value = result.status === 'PENDING' ? '申请已发送，等待对方处理' : `原申请${stateText[result.status]}`
    await refresh()
  } catch (err) {
    error.value = message(err)
    if (err instanceof ApiRequestError && err.status < 500) { attempt.value = null; saveAttempt(); await refresh() }
    else notice.value = '申请结果未确认，请使用原编号重试申请'
  } finally { busy.value = false }
}
async function respond(id: string, decision: 'accept' | 'reject') {
  if (busy.value) return
  busy.value = true; error.value = ''; notice.value = ''
  try {
    await respondFriend(id, decision)
    notice.value = decision === 'accept' ? '已接受，双方已成为好友' : '已拒绝；对方可以重新申请'
    await refresh()
  } catch (err) { error.value = message(err); await refresh() }
  finally { busy.value = false }
}
function message(err: unknown) { return err instanceof Error ? err.message : '操作失败，请重试' }
onMounted(() => { void refresh(); refreshTimer = setInterval(() => { void refresh() }, 5000) })
onBeforeUnmount(() => { disposed = true; clearInterval(refreshTimer) })
</script>

<template>
  <div class="friends-panel">
    <header class="friends-heading"><div><h1>好友与申请</h1><p>添加好友后，就可以发起单聊</p></div>
      <button :disabled="refreshing" @click="refresh">刷新好友与申请</button></header>
    <p v-if="error || openError" class="form-message" role="alert">{{ error || openError }}</p>
    <p v-if="notice" class="friend-notice" role="status">{{ notice }}</p>
    <div v-if="attempt" class="request-retry"><span>有一份尚未确认结果的申请</span>
      <button :disabled="busy" @click="apply()">原编号重试申请</button></div>
    <section class="friends-section" aria-label="搜索用户">
      <h2>添加好友</h2>
      <form class="friend-search" @submit.prevent="search">
        <label class="sr-only" for="friend-search">搜索账号</label>
        <input id="friend-search" v-model="query" maxlength="32" placeholder="账号前缀，如 carol" autocomplete="off">
        <button :disabled="searching" type="submit">{{ searching ? '搜索中…' : '搜索用户' }}</button>
      </form>
      <p class="friends-hint">最多显示 20 人，不显示自己；拒绝后可以重新申请。</p>
      <p v-if="searched && !results.length" class="friends-hint">没有找到匹配用户</p>
      <article v-for="person in results" :key="person.id" class="person-card" :data-search-user="person.username">
        <div><strong>{{ person.nickname }}</strong><small>{{ person.username }}</small></div>
        <button v-if="person.relationship === 'NONE'" :disabled="busy || !!attempt" @click="apply(person.id)">申请好友</button>
        <button v-else-if="person.relationship === 'FRIEND'" @click="emit('open', person.id)">发消息</button>
        <span v-else class="friend-badge">{{ person.relationship === 'OUTGOING' ? '已申请，待处理' : '对方向你申请，请在下方处理' }}</span>
      </article>
    </section>
    <section class="friends-section" aria-label="我的好友">
      <h2>我的好友 <span>{{ friends.length }}</span></h2>
      <p v-if="!friends.length" class="friends-hint">还没有好友，先搜索一个账号吧</p>
      <article v-for="person in friends" :key="person.id" class="person-card" :data-friend-user="person.username">
        <div><strong>{{ person.nickname }}</strong><small>{{ person.username }}</small></div>
        <button @click="emit('open', person.id)">发消息</button>
      </article>
    </section>
    <section class="friends-section" aria-label="收到的申请">
      <h2>收到的申请</h2><p v-if="!incoming.length" class="friends-hint">暂无收到的申请</p>
      <article v-for="item in incoming" :key="item.id" class="person-card" :data-request-id="item.id">
        <div><strong>{{ item.senderNickname }}</strong><small>{{ item.senderUsername }} · {{ stateText[item.status] }}</small></div>
        <div v-if="item.status === 'PENDING'" class="friend-actions">
          <button :disabled="busy" @click="respond(item.id, 'accept')">接受</button>
          <button class="secondary-button" :disabled="busy" @click="respond(item.id, 'reject')">拒绝</button>
        </div>
      </article>
    </section>
    <section class="friends-section" aria-label="发出的申请">
      <h2>发出的申请</h2><p v-if="!sent.length" class="friends-hint">暂无发出的申请</p>
      <article v-for="item in sent" :key="item.id" class="person-card" :data-sent-request-id="item.id">
        <div><strong>{{ item.receiverNickname }}</strong><small>{{ item.receiverUsername }} · {{ stateText[item.status] }}</small></div>
      </article>
    </section>
    <p class="friends-hint">本页每 5 秒自动更新，也可手动刷新。申请记录显示最近 100 条。</p>
  </div>
</template>
