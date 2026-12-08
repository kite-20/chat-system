<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { getCurrentUser, login, logout, type CurrentUser } from './api/auth'
import ChatView from './views/ChatView.vue'
import HealthView from './views/HealthView.vue'
import { setLoginScope, clearChatStorage } from './api/sessionScope'
import { cachedLoginIds, clearPersistentCache } from './api/localCache'

const isHealthPage = window.location.pathname === '/health'
const user = ref<CurrentUser | null>(null)
const username = ref('')
const password = ref('')
const pending = ref(false)
const restoring = ref(true)
const restoreError = ref('')
const message = ref('')

async function restoreSession() {
  restoring.value = true
  restoreError.value = ''
  try {
    const knownLogins = await cachedLoginIds().catch(() => [] as string[])
    user.value = await getCurrentUser()
    if (user.value) setLoginScope(user.value.loginId)
    else {
      clearChatStorage()
      for (const id of knownLogins) await clearPersistentCache(undefined,id).catch(() => { message.value = '本地缓存清理失败，请清理本站点数据后重试' })
    }
  }
  catch (error) { restoreError.value = `无法完成登录及权限确认，暂不展示本地缓存。${error instanceof Error ? error.message : '读取登录状态失败'}` }
  finally { restoring.value = false }
}

async function submitLogin() {
  if (pending.value) return
  pending.value = true
  message.value = ''
  try {
    user.value = await login(username.value.trim(), password.value)
    setLoginScope(user.value.loginId)
    password.value = ''
  } catch (error) { message.value = error instanceof Error ? error.message : '登录失败，请重试' }
  finally { pending.value = false }
}

function onChatLogout() {
  user.value = null
  setLoginScope('')
  username.value = ''
  message.value = '已退出登录'
}

onMounted(() => {
  window.addEventListener('chat-session-invalid', () => { onChatLogout(); message.value = '本设备登录已失效，请重新登录' })
  if (!isHealthPage) restoreSession()
})
</script>

<template>
  <HealthView v-if="isHealthPage" />
  <ChatView v-else-if="user" :key="user.loginId" :user="user" @logout="onChatLogout" />
  <div v-else-if="restoring" class="page auth-page" role="status">正在读取登录状态…</div>
  <div v-else-if="restoreError" class="page auth-page">
    <p role="alert">{{ restoreError }}</p><button @click="restoreSession">重新连接</button>
  </div>
  <div v-else class="page auth-page">
    <header class="topbar">
      <a class="brand" href="/" aria-label="初见首页"><span class="brand-mark">初</span>初见<span class="brand-caption">让交流从这里开始</span></a>
      <a class="phase" href="/health">服务连接检查 ↗</a>
    </header>
    <main class="auth-main">
      <section class="intro auth-intro">
        <p class="eyebrow">认识彼此 · 好友与群聊</p>
        <h1>你好，<br />很高兴再次见面。</h1>
        <p class="intro-copy">从一个属于你的账号开始。<br />登录初见，为下一次交流做好准备。</p>
        <div class="auth-note"><span class="note-dot"></span>本地学习版 · 账号保存在 MySQL</div>
      </section>
      <section class="connection-card login-card" aria-labelledby="login-heading">
        <div class="card-top"><span class="small-label">欢迎来到初见</span><span class="live-label">账号登录</span></div>
        <h2 id="login-heading">登录你的账号</h2>
        <p class="form-description">输入账号和密码，继续你的旅程。</p>
        <form @submit.prevent="submitLogin">
          <label for="username">账号</label>
          <input id="username" v-model="username" name="username" autocomplete="username" placeholder="请输入账号，例如 alice" required maxlength="32" pattern="[a-zA-Z0-9_]{1,32}" :disabled="pending" />
          <label for="password">密码</label>
          <input id="password" v-model="password" name="password" type="password" autocomplete="current-password" placeholder="请输入密码" required maxlength="72" :disabled="pending" />
          <p v-if="message" role="alert" class="form-message">{{ message }}</p>
          <button class="login-button" type="submit" :disabled="pending">{{ pending ? '正在登录…' : '登录' }}<span aria-hidden="true"> →</span></button>
        </form>
        <div class="demo-hint"><span>本地演示账号</span><p><code>alice</code>、<code>bob</code>、<code>carol</code>、<code>dave</code></p><p>密码：<code>ChatDemo!2026</code></p></div>
      </section>
    </main>
    <footer><span>初见 · 多端即时通信系统</span><span>好友管理 · 单聊与群聊学习版</span></footer>
  </div>
</template>
