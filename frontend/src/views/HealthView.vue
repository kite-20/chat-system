<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { getHealth, type HealthResponse } from '../api/health'

const state = ref<'checking' | 'success' | 'error'>('checking')
const health = ref<HealthResponse | null>(null)
const checkedAt = ref('')
const errorDetail = ref('')
const title = computed(() => ({
  checking: '正在连接后端…',
  success: '后端连接成功',
  error: '暂时无法连接后端',
})[state.value])

async function checkConnection() {
  state.value = 'checking'
  health.value = null
  errorDetail.value = ''
  try {
    health.value = await getHealth()
    state.value = 'success'
  } catch (error) {
    state.value = 'error'
    errorDetail.value = error instanceof Error ? error.message : '请求失败'
  } finally {
    checkedAt.value = new Date().toLocaleTimeString('zh-CN', { hour12: false })
  }
}

onMounted(checkConnection)
</script>

<template>
  <div class="page">
    <header class="topbar">
      <a class="brand" href="/" aria-label="初见首页"><span class="brand-mark">初</span>初见<span class="brand-caption">让交流从这里开始</span></a>
      <span class="phase">第 0 阶段 · 连接检查</span>
    </header>

    <main>
      <section class="intro">
        <p class="eyebrow">从第一声「你好」开始</p>
        <h1>让每一次交流，<br />从连接开始。</h1>
        <p class="intro-copy">这是我们一起搭建的聊天系统。<br />先连接前后端，再一步步让消息抵达彼此。</p>
      </section>

      <section class="connection-card" aria-labelledby="connection-heading">
        <div class="card-top"><span class="small-label">服务连接</span><span class="live-label">本地开发环境</span></div>
        <div class="connection-status" :data-state="state" role="status" aria-live="polite" aria-atomic="true">
          <span class="status-icon" aria-hidden="true">{{ state === 'success' ? '✓' : state === 'error' ? '!' : '…' }}</span>
          <div>
            <h2 id="connection-heading">{{ title }}</h2>
            <p v-if="state === 'success'">前端已收到 Java 服务的真实响应。</p>
            <p v-else-if="state === 'error'">请确认后端已启动，再点击「重新检查」。</p>
            <p v-else>正在向 Java 服务发送健康检查请求。</p>
          </div>
        </div>
        <dl class="connection-details">
          <div><dt>服务名称</dt><dd>{{ health?.service ?? '等待响应' }}</dd></div>
          <div><dt>健康状态</dt><dd>{{ health?.status ?? '—' }}</dd></div>
          <div><dt>最近检查</dt><dd>{{ checkedAt || '检查中' }}</dd></div>
        </dl>
        <details v-if="state === 'error'" class="error-detail"><summary>查看请求详情</summary><p>{{ errorDetail }}</p></details>
        <div class="card-bottom">
          <span class="hint">{{ state === 'success' ? '一次小小的连接，是整个系统的起点。' : '每次检查都会重新请求后端。' }}</span>
          <button :disabled="state === 'checking'" @click="checkConnection">{{ state === 'checking' ? '检查中…' : '重新检查' }}<span aria-hidden="true"> ↗</span></button>
        </div>
      </section>

      <section class="roadmap" aria-labelledby="roadmap-heading">
        <h2 id="roadmap-heading">我们的搭建路线</h2>
        <div class="roadmap-grid">
          <article class="milestone current"><span class="step">00</span><h3>让系统运行</h3><p>中文首页 · 后端健康检查</p><span class="step-tag">当前阶段</span></article>
          <article class="milestone"><span class="step">01</span><h3>认识彼此</h3><p>注册登录 · 身份与会话</p><span class="step-tag">后续计划</span></article>
          <article class="milestone"><span class="step">02</span><h3>传递第一条消息</h3><p>实时单聊 · 保存聊天记录</p><span class="step-tag">后续计划</span></article>
        </div>
      </section>
    </main>
    <footer><span>初见 · 多端即时通信系统</span><span>一步一步，把想法变成可以使用的软件。</span></footer>
  </div>
</template>

