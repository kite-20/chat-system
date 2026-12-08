<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue'
import { request } from '../api/chat'
import { clearChatStorage } from '../api/sessionScope'

interface Device { id: string; name: string; current: boolean; lastSeenAt: string; state: 'ACTIVE' | 'REVOKED' | 'EXPIRED' }
const emit = defineEmits<{ logout: [] }>()
const devices = ref<Device[]>([]), error = ref(''), notice = ref(''), loading = ref(true), busy = ref('')
let disposed = false
let timer: ReturnType<typeof setInterval> | undefined
const stateText = { ACTIVE: '有效', REVOKED: '已退出', EXPIRED: '已过期' }
async function refresh() {
  try { const list = await request<Device[]>('devices'); if (!disposed) { devices.value = list; error.value = '' } }
  catch (e) { if (!disposed) error.value = e instanceof Error ? e.message : '读取设备失败' }
  finally { loading.value = false }
}
async function revoke(device: Device) {
  if (busy.value) return
  busy.value = device.id; error.value = ''; notice.value = ''
  try {
    await request(`devices/${encodeURIComponent(device.id)}/revoke`, { method: 'POST' })
    if (disposed) return
    if (device.current) { clearChatStorage(); emit('logout'); return }
    notice.value = '该设备已退出，当前设备可继续聊天'; await refresh()
  } catch (e) { error.value = e instanceof Error ? e.message : '退出结果未知，请刷新列表确认后重试' }
  finally { busy.value = '' }
}
const time = (s: string) => new Date(s).toLocaleString('zh-CN', { hour12: false })
onMounted(() => { void refresh(); timer = setInterval(() => { void refresh() }, 5000) })
onBeforeUnmount(() => { disposed = true; clearInterval(timer) })
</script>

<template>
  <section class="friends-panel" aria-label="设备管理">
    <header class="friends-heading"><div><h1>我的设备</h1><p>只显示你自己的登录设备</p></div><button @click="refresh">刷新设备</button></header>
    <p class="friends-hint">普通标签页可能共享身份。最近活动约每分钟更新；有效表示登录凭证有效，不代表设备当前在线。</p>
    <p v-if="loading" role="status">正在读取设备…</p>
    <p v-if="error" role="alert">{{ error }}</p><p v-if="notice" role="status">{{ notice }}</p>
    <article v-for="device in devices" :key="device.id" :data-device-id="device.id" :data-current="device.current" class="person-card">
      <div><strong>{{ device.name }} <span v-if="device.current">（当前设备）</span></strong>
        <small>设备编号：{{ device.id }}</small><small>最近活动：{{ time(device.lastSeenAt) }}</small><small>状态：{{ stateText[device.state] }}</small>
      </div>
      <button v-if="device.state === 'ACTIVE'" :disabled="!!busy" @click="revoke(device)">{{ busy === device.id ? '正在退出…' : device.current ? '退出当前设备' : '退出此设备' }}</button>
    </article>
  </section>
</template>
