import { chromium, expect } from '@playwright/test'
import { javaExe, evidenceDirectory } from './runtime.mjs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const frontend = fileURLToPath(new URL('../', import.meta.url))
const root = path.resolve(frontend, '..')
const env = { ...process.env, SPRING_PROFILES_ACTIVE: 'local' }
for (const line of (await readFile(path.join(root, '.tools', 'database.env'), 'utf8')).split(/\r?\n/)) {
  const match = /^([A-Z_]+)=(.+)$/.exec(line)
  if (match) env[match[1]] = match[2]
}
const evidence = evidenceDirectory
const java = javaExe
const jar = path.join(root, 'backend', 'target', 'chat-backend-0.0.1-SNAPSHOT.jar')
let backend
let vite
let browser
const steps = []
const pageErrors = []

async function ready(url) {
  await expect.poll(async () => {
    try { return (await fetch(url, { signal: AbortSignal.timeout(1000) })).ok }
    catch { return false }
  }, { timeout: 30000 }).toBe(true)
}

function startBackend() {
  return spawn(java, ['-jar', jar], { cwd: root, env, stdio: 'ignore', windowsHide: true })
}
function startFrontend() {
  return spawn(process.execPath, [path.join(frontend, 'node_modules', 'vite', 'bin', 'vite.js')], {
    cwd: frontend, stdio: 'ignore', windowsHide: true,
  })
}
async function stop(child) {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit')
    child.kill()
    await exited
  }
}
async function ensurePortFree(url) {
  let occupied = false
  try { await fetch(url, { signal: AbortSignal.timeout(1000) }); occupied = true } catch {}
  if (occupied) throw new Error(`请先停止已有开发服务再验收：${url}`)
}

try {
  await mkdir(evidence, { recursive: true })
  await ensurePortFree('http://127.0.0.1:8080/api/health')
  await ensurePortFree('http://127.0.0.1:5173')
  backend = startBackend()
  vite = startFrontend()
  await Promise.all([ready('http://127.0.0.1:8080/api/health'), ready('http://127.0.0.1:5173')])
  const direct = await (await fetch('http://127.0.0.1:8080/api/health')).json()
  const proxied = await (await fetch('http://127.0.0.1:5173/api/health')).json()
  expect(direct.status).toBe('UP')
  expect(proxied.message).toBe('后端连接成功')
  steps.push('后端直连及 Vite 代理均返回真实健康响应')

  browser = await chromium.launch({ headless: true, channel: process.env.STAGE0_BROWSER_CHANNEL || 'msedge' })
  const page = await browser.newPage({ viewport: { width: 1366, height: 1000 }, locale: 'zh-CN' })
  page.on('pageerror', error => pageErrors.push(error.message))
  await page.goto('http://127.0.0.1:5173/health')
  await expect(page.getByRole('heading', { name: '后端连接成功', exact: true })).toBeVisible()
  await expect(page.getByText('chat-backend', { exact: true })).toBeVisible()
  await page.screenshot({ path: path.join(evidence, 'stage0-desktop.png'), fullPage: true })
  steps.push('本机 Edge 真实加载中文首页，自动检查显示后端连接成功')

  await stop(backend)
  await page.getByRole('button', { name: '重新检查' }).click()
  await expect(page.getByRole('heading', { name: '暂时无法连接后端' })).toBeVisible()
  await expect(page.getByText('等待响应', { exact: true })).toBeVisible()
  await page.screenshot({ path: path.join(evidence, 'stage0-backend-stopped.png'), fullPage: true })
  steps.push('停止 Java 后端后，重新检查显示中文失败提示并清除旧响应')

  backend = startBackend()
  await ready('http://127.0.0.1:8080/api/health')
  await page.getByRole('button', { name: '重新检查' }).click()
  await expect(page.getByRole('heading', { name: '后端连接成功', exact: true })).toBeVisible()
  steps.push('重启 Java 后端后，重新检查恢复连接成功')

  await stop(vite)
  vite = startFrontend()
  await ready('http://127.0.0.1:5173')
  await page.reload()
  await expect(page.getByRole('heading', { name: '后端连接成功', exact: true })).toBeVisible()
  steps.push('停止并重启前端后，刷新首页再次连接成功')

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('button', { name: '重新检查' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: path.join(evidence, 'stage0-mobile.png'), fullPage: true })
  expect(pageErrors).toEqual([])
  steps.push('390 像素宽度无横向溢出；页面无 JavaScript 未捕获异常')

  await writeFile(path.join(evidence, 'stage0-result.json'), JSON.stringify({
    passed: true, checkedAt: new Date().toISOString(), browser: browser.version(), steps, pageErrors,
  }, null, 2))
  console.log(JSON.stringify({ passed: true, steps }, null, 2))
} finally {
  await browser?.close()
  await Promise.all([stop(backend), stop(vite)])
}
