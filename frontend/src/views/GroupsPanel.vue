<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ApiRequestError, type Conversation } from '../api/chat'
import { currentLoginId } from '../api/sessionScope'
import { listFriends, type Person } from '../api/friends'
import { createGroup, groupDetail, inviteMember, removeMember, leaveGroup, dissolveGroup, type CreateGroup, type GroupDetail } from '../api/groups'

const props = defineProps<{ userId: string; selectedId: string | null; conversations: Conversation[] }>()
const emit = defineEmits<{ open: [conversation: Conversation]; manage: [id: string | null]; changed: [] }>()
const friends = ref<Person[]>([]), selected = ref<string[]>([]), name = ref('')
const detail = ref<GroupDetail | null>(null), invitee = ref(''), confirmation = ref('')
const busy = ref(false), error = ref(''), notice = ref('')
const pending = ref<CreateGroup | null>(null)
const storageKey = `chat-group-create-v2:${props.userId}:${currentLoginId()}`
let timer: ReturnType<typeof setInterval> | undefined
let disposed = false
try { const saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null'); if (saved && typeof saved.name === 'string' && Array.isArray(saved.memberIds) && typeof saved.clientRequestId === 'string') { pending.value = saved; name.value = saved.name; selected.value = saved.memberIds } } catch {}
const owner = computed(() => detail.value?.ownerId === props.userId)
const candidates = computed(() => friends.value.filter(f => !detail.value?.members.some(m => m.id === f.id)))
function savePending() {
  try { if (pending.value) sessionStorage.setItem(storageKey, JSON.stringify(pending.value)); else sessionStorage.removeItem(storageKey) }
  catch { notice.value = '浏览器暂存不可用；建群结果未知时请留在本页重试' }
}
async function refresh() {
  try {
    const [people, group] = await Promise.all([listFriends(), props.selectedId ? groupDetail(props.selectedId) : Promise.resolve(null)])
    if (!disposed) { friends.value = people; detail.value = group }
  } catch (err) {
    if (!disposed) { error.value = message(err); if (err instanceof ApiRequestError && err.status === 404) detail.value = null }
  }
}
async function create() {
  if (busy.value) return
  if (!pending.value) { pending.value = { name: name.value.trim(), memberIds: [...selected.value], clientRequestId: crypto.randomUUID() }; savePending() }
  busy.value = true; error.value = ''; notice.value = ''
  try {
    const conversation = await createGroup(pending.value)
    pending.value = null; savePending(); emit('open', conversation)
  } catch (err) {
    error.value = message(err)
    if (err instanceof ApiRequestError && err.status < 500) { pending.value = null; savePending() }
    else notice.value = '建群结果未知，请用原编号重试建群；不要重复创建'
  } finally { busy.value = false }
}
async function action(kind: 'invite' | 'remove' | 'leave' | 'dissolve', memberId?: string) {
  if (!props.selectedId || busy.value) return
  busy.value = true; error.value = ''; notice.value = ''
  try {
    if (kind === 'invite') await inviteMember(props.selectedId, invitee.value)
    if (kind === 'remove' && memberId) await removeMember(props.selectedId, memberId)
    if (kind === 'leave') await leaveGroup(props.selectedId)
    if (kind === 'dissolve') await dissolveGroup(props.selectedId)
    emit('changed')
    if (kind === 'leave' || kind === 'dissolve') emit('manage', null)
    else { invitee.value = ''; notice.value = kind === 'invite' ? '成员已加入，仅能查看本次加入后的消息' : '已移除成员'; await refresh() }
    confirmation.value = ''
  } catch (err) { error.value = message(err); await refresh() }
  finally { busy.value = false }
}
function message(err: unknown) { return err instanceof Error ? err.message : '操作失败，请重试' }
onMounted(() => { void refresh(); timer = setInterval(() => { if (!busy.value) void refresh() }, 5000) })
onBeforeUnmount(() => { disposed = true; clearInterval(timer) })
</script>

<template>
  <div class="friends-panel groups-panel">
    <header class="friends-heading"><div><h1>{{ selectedId ? '群详情' : '群聊' }}</h1><p>每群最多 50 人；新成员只能看本次加入后的消息</p></div>
      <button @click="refresh">刷新群资料</button></header>
    <p v-if="error" class="form-message" role="alert">{{ error }}</p>
    <p v-if="notice" class="friend-notice" role="status">{{ notice }}</p>
    <template v-if="!selectedId">
      <form class="group-form friends-section" @submit.prevent="create">
        <h2>创建群聊</h2>
        <label for="group-name">群名称</label><input id="group-name" v-model="name" maxlength="60" :disabled="!!pending" placeholder="例如：Java 学习小组">
        <fieldset :disabled="!!pending || busy"><legend>选择初始好友（1–49 人）</legend>
          <label v-for="person in friends" :key="person.id" class="group-choice"><input v-model="selected" type="checkbox" :value="person.id">{{ person.nickname }} · {{ person.username }}</label>
          <p v-if="!friends.length" class="friends-hint">先到“好友”页添加并接受好友，再来创建群聊。</p>
        </fieldset>
        <button v-if="pending" :disabled="busy" type="submit">原编号重试建群</button>
        <button v-else :disabled="busy || !name.trim() || !selected.length || selected.length > 49" type="submit">创建群聊</button>
      </form>
      <section class="friends-section"><h2>我的群聊</h2>
        <article v-for="group in conversations.filter(c => c.type === 'GROUP')" :key="group.id" class="person-card" :data-group-id="group.id">
          <div><strong>{{ group.title }}</strong><small>群聊</small></div><div class="friend-actions"><button @click="emit('open', group)">进入聊天</button><button class="secondary-button" @click="emit('manage', group.id)">群详情</button></div>
        </article>
        <p v-if="!conversations.some(c => c.type === 'GROUP')" class="friends-hint">还没有加入的群聊</p>
      </section>
    </template>
    <template v-else-if="detail">
      <section class="friends-section"><h2>{{ detail.name }} · {{ detail.members.length }}/50 人</h2>
        <p class="friends-hint">{{ owner ? '你是群主，可以邀请自己的好友、移除成员或解散群。' : '你是普通成员，可以查看成员或退出群。' }}</p>
        <article v-for="member in detail.members" :key="member.id" class="person-card" :data-member-user="member.username">
          <div><strong>{{ member.nickname }}</strong><small>{{ member.username }} · {{ member.role === 'OWNER' ? '群主' : '成员' }}</small></div>
          <button v-if="owner && member.id !== userId" class="secondary-button" :disabled="busy" @click="confirmation = member.id">移除</button>
        </article>
      </section>
      <form v-if="owner" class="group-form friends-section" @submit.prevent="action('invite')"><h2>邀请好友</h2>
        <label for="group-invite">选择好友</label><select id="group-invite" v-model="invitee"><option value="">请选择</option><option v-for="person in candidates" :key="person.id" :value="person.id">{{ person.nickname }} · {{ person.username }}</option></select>
        <button :disabled="busy || !invitee || detail.members.length >= 50">邀请加入</button>
        <p v-if="!candidates.length" class="friends-hint">你的好友都已在群内</p>
      </form>
      <div class="friend-actions"><button v-if="owner" class="danger-button" @click="confirmation = 'dissolve'">解散群</button><button v-else class="danger-button" @click="confirmation = 'leave'">退出群</button><button class="secondary-button" @click="emit('manage', null)">返回群聊列表</button></div>
      <div v-if="confirmation" class="group-confirm" role="alert"><p>{{ confirmation === 'dissolve' ? '解散后所有人都不能再访问此群，确认解散？' : confirmation === 'leave' ? '退出后不能继续访问群消息，确认退出？' : '移除后对方不能继续访问群消息，确认移除？' }}</p>
        <button :disabled="busy" @click="action(confirmation === 'dissolve' ? 'dissolve' : confirmation === 'leave' ? 'leave' : 'remove', confirmation)">确认{{ confirmation === 'dissolve' ? '解散' : confirmation === 'leave' ? '退出' : '移除' }}</button><button class="secondary-button" @click="confirmation = ''">取消</button>
      </div>
    </template>
    <button v-else-if="selectedId" @click="emit('manage', null)">返回群聊列表</button>
    <p class="friends-hint">列表和成员资料每 5 秒更新；消息实时接收。</p>
  </div>
</template>
