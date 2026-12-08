import { chromium, expect } from '@playwright/test'
import { javaExe, evidenceDirectory } from './runtime.mjs'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const frontend = fileURLToPath(new URL('../', import.meta.url))
const root = path.resolve(frontend, '..')
const evidence = evidenceDirectory
const env = { ...process.env, SPRING_PROFILES_ACTIVE: 'local' }
for (const line of (await readFile(path.join(root, '.tools', 'database.env'), 'utf8')).split(/\r?\n/)) {
  const match = /^([A-Z_]+)=(.+)$/.exec(line)
  if (match) env[match[1]] = match[2]
}
const java = javaExe
const jar = path.join(root, 'backend', 'target', 'chat-backend-0.0.1-SNAPSHOT.jar')
const composeArgs = ['compose', '--env-file', path.join(root, '.tools', 'database.env'), '-f', path.join(root, 'deploy', 'compose.yaml')]
let backend, vite, browser
let databaseStopped = false
const steps = [], pageErrors = []

function compose(args) {
  return execFileSync('docker', [...composeArgs, ...args], { encoding: 'utf8', windowsHide: true, timeout: 120000 })
}
function query(sql) {
  return execFileSync('docker', [...composeArgs, 'exec', '-T', 'mysql', 'sh', '-c',
    'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -h 127.0.0.1 -u chat_app -D chat_dev --batch --skip-column-names --raw -e "$1"', 'sh', sql],
    { encoding: 'utf8', windowsHide: true, timeout: 15000 }).trim()
}
async function ready(url) {
  await expect.poll(async () => {
    try { return (await fetch(url, { signal: AbortSignal.timeout(1000) })).ok } catch { return false }
  }, { timeout: 45000 }).toBe(true)
}
async function stop(child) {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit'); child.kill(); await exited
  }
}
function startBackend() { return spawn(java, ['-jar', jar], { cwd: root, env, stdio: 'ignore', windowsHide: true }) }
async function portFree(url) {
  let inUse = false
  try { await fetch(url, { signal: AbortSignal.timeout(1000) }); inUse = true } catch {}
  if (inUse) throw new Error(`请先运行 scripts/stop.ps1：${url}`)
}
async function signIn(page, username, password) {
  await page.getByLabel('账号', { exact: true }).fill(username)
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: '登录', exact: true }).click()
}

try {
  await mkdir(evidence, { recursive: true })
  await portFree('http://127.0.0.1:8080/api/health')
  await portFree('http://127.0.0.1:5173')
  backend = startBackend()
  vite = spawn(process.execPath, [path.join(frontend, 'node_modules', 'vite', 'bin', 'vite.js')], { cwd: frontend, env, stdio: 'ignore', windowsHide: true })
  await Promise.all([ready('http://127.0.0.1:8080/api/health'), ready('http://127.0.0.1:5173')])
  // HTTP 已启动并不等于演示账号初始化结束。
  await expect.poll(() => query("SELECT COUNT(*) FROM users WHERE username IN ('alice','bob')"), { timeout: 15000 }).toBe('2')
  const snapshotSql = "SELECT id,username,password_hash,created_at FROM users WHERE username IN ('alice','bob') ORDER BY username"
  const beforeRestart = query(snapshotSql)
  expect(query("SELECT COUNT(*) FROM users WHERE username IN ('alice','bob') AND password_hash LIKE '$2a$12$%' AND LENGTH(password_hash)=60")).toBe('2')
  expect(query("SELECT COUNT(DISTINCT password_hash) FROM users WHERE username IN ('alice','bob')")).toBe('2')
  steps.push('真实 MySQL 中有两个演示账号；密码为 BCrypt cost 12 哈希，同密码使用不同盐')

  browser = await chromium.launch({ headless: true, channel: 'msedge' })
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'zh-CN' })
  const page = await context.newPage()
  page.on('pageerror', error => pageErrors.push(error.message))
  await page.goto('http://127.0.0.1:5173')
  await expect(page.getByRole('heading', { name: '登录你的账号' })).toBeVisible()
  await page.screenshot({ path: path.join(evidence, 'stage1-login.png'), fullPage: true })
  await signIn(page, 'alice', 'wrong-password')
  await expect(page.getByRole('alert')).toHaveText('账号或密码错误')
  await page.screenshot({ path: path.join(evidence, 'stage1-wrong-password.png'), fullPage: true })
  await signIn(page, 'does_not_exist', 'wrong-password')
  await expect(page.getByRole('alert')).toHaveText('账号或密码错误')
  expect((await context.cookies()).some(cookie => cookie.name === 'CHAT_SESSION')).toBe(false)
  steps.push('错误密码和未知账号均失败，不签发登录 Cookie，显示统一中文提示')

  await signIn(page, 'alice', 'ChatDemo!2026')
  await expect(page.getByRole('heading', { name: '欢迎，小艾' })).toBeVisible()
  const cookie = (await context.cookies()).find(cookie => cookie.name === 'CHAT_SESSION')
  expect(cookie.httpOnly).toBe(true)
  expect(cookie.sameSite).toBe('Strict')
  expect(await page.evaluate(() => document.cookie.includes('CHAT_SESSION'))).toBe(false)
  await page.screenshot({ path: path.join(evidence, 'stage1-welcome.png'), fullPage: true })
  await page.reload()
  await expect(page.getByRole('heading', { name: '欢迎，小艾' })).toBeVisible()
  steps.push('正确密码登录成功，HttpOnly Cookie 不暴露给页面 JavaScript，刷新后恢复身份')

  await stop(backend)
  backend = startBackend()
  await ready('http://127.0.0.1:8080/api/health')
  await page.reload()
  await expect(page.getByRole('heading', { name: '欢迎，小艾' })).toBeVisible()
  expect(query(snapshotSql)).toBe(beforeRestart)
  steps.push('重启 Java 后仍可恢复原登录态，账号 ID、创建时间、密码哈希不变')

  await stop(backend)
  compose(['stop', 'mysql']); databaseStopped = true
  compose(['up', '-d', '--wait', '--wait-timeout', '90']); databaseStopped = false
  backend = startBackend()
  await ready('http://127.0.0.1:8080/api/health')
  await page.reload()
  await expect(page.getByRole('heading', { name: '欢迎，小艾' })).toBeVisible()
  expect(query(snapshotSql)).toBe(beforeRestart)
  steps.push('停止并重启 MySQL 与 Java 后，账号和登录记录均保留')

  await page.getByRole('button', { name: '退出登录', exact: true }).click()
  await expect(page.getByRole('heading', { name: '登录你的账号' })).toBeVisible()
  const oldSession = await fetch('http://127.0.0.1:5173/api/auth/me', { headers: { Cookie: `CHAT_SESSION=${cookie.value}` } })
  expect(oldSession.status).toBe(401)
  await page.reload()
  await expect(page.getByRole('heading', { name: '登录你的账号' })).toBeVisible()
  steps.push('退出删除服务端会话，重放原 Cookie 返回 401，刷新不会再次登录')

  await signIn(page, 'bob', 'ChatDemo!2026')
  await expect(page.getByRole('heading', { name: '欢迎，小博' })).toBeVisible()
  await page.getByRole('button', { name: '退出登录', exact: true }).click()
  compose(['stop', 'mysql']); databaseStopped = true
  await signIn(page, 'alice', 'ChatDemo!2026')
  await expect(page.getByRole('alert')).toHaveText('数据库暂时不可用，请确认 MySQL 已启动后重试', { timeout: 15000 })
  compose(['up', '-d', '--wait', '--wait-timeout', '90']); databaseStopped = false
  await signIn(page, 'alice', 'ChatDemo!2026')
  await expect(page.getByRole('heading', { name: '欢迎，小艾' })).toBeVisible()
  await page.getByRole('button', { name: '退出登录', exact: true }).click()
  steps.push('数据库停止时登录返回中文不可用提示；恢复 MySQL 后可再次登录')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: path.join(evidence, 'stage1-mobile.png'), fullPage: true })
  await page.goto('http://127.0.0.1:5173/health')
  await expect(page.getByRole('heading', { name: '后端连接成功', exact: true })).toBeVisible()
  expect(pageErrors).toEqual([])
  steps.push('bob 可独立登录；390 像素布局无横向溢出；原健康页仍可使用；页面无未捕获异常')
  await writeFile(path.join(evidence, 'stage1-result.json'), JSON.stringify({ passed: true, checkedAt: new Date().toISOString(), browser: browser.version(), steps, pageErrors }, null, 2))
  console.log(JSON.stringify({ passed: true, steps }, null, 2))
} finally {
  await browser?.close()
  await Promise.all([stop(backend), stop(vite)])
  if (databaseStopped) compose(['up', '-d', '--wait'])
}
