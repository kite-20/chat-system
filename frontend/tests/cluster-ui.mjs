import { chromium, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { lockClusterRun, origin } from './cluster-client.mjs'
lockClusterRun()

const root = fileURLToPath(new URL('../../', import.meta.url))
const directory = path.join(root, 'docs/evidence/complete')
const base = origin
const errors = [], checks = []
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHAT_BROWSER_EXE ? { executablePath: process.env.CHAT_BROWSER_EXE } : {}),
})
let result
try {
  const contextA = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  const contextB = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  let interceptedId, retries = 0
  const text = `UI rate retry ${randomUUID()}`
  await contextA.routeWebSocket('**/ws', socket => {
    const server = socket.connectToServer()
    let errorSubscription
    socket.onMessage(message => {
      const frame = String(message)
      if (frame.startsWith('SUBSCRIBE') && frame.includes('destination:/user/queue/errors'))
        errorSubscription = /^id:(.*)$/m.exec(frame)?.[1]
      if (frame.startsWith('SEND') && frame.includes(text)) {
        const body = JSON.parse(frame.slice(frame.indexOf('\n\n') + 2).replace(/\0.*$/s, ''))
        if (!interceptedId && errorSubscription) {
          interceptedId = body.clientMessageId
          const response = JSON.stringify({ code: 'RATE_LIMITED', message: '发送过于频繁，请稍后用原编号重试',
            clientMessageId: interceptedId, retryAfterMs: 100 })
          socket.send(`MESSAGE\nsubscription:${errorSubscription}\nmessage-id:test-limit\ndestination:/user/queue/errors\ncontent-type:application/json\ncontent-length:${Buffer.byteLength(response)}\n\n${response}\0`)
          return
        }
        expect(body.clientMessageId).toBe(interceptedId)
        retries++
      }
      server.send(message)
    })
  })
  const a = await contextA.newPage(), b = await contextB.newPage()
  for (const page of [a, b]) page.on('pageerror', error => errors.push(error.message))
  async function login(page, name) {
    await page.goto(base)
    await page.getByLabel('账号', { exact: true }).fill(name)
    await page.getByLabel('密码', { exact: true }).fill('ChatDemo!2026')
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible()
    const conversations = await page.evaluate(async () => (await fetch('/api/conversations')).json())
    const direct = conversations.find(c => c.type === 'DIRECT')
    await page.locator(`[data-conversation-id="${direct.id}"]`).click()
    await expect(page.getByText('实时在线', { exact: true })).toBeVisible({ timeout: 30000 })
    await expect(page.locator('.sync-banner')).toHaveAttribute('data-sync-state', 'idle', { timeout: 45000 })
  }
  await login(a, 'alice'); await login(b, 'bob')
  await a.getByLabel('输入消息').fill(text)
  await a.getByRole('button', { name: '发送', exact: true }).click()
  await expect(a.getByText(/发送过于频繁/)).toBeVisible()
  await expect(a.getByRole('button', { name: '原编号重试', exact: true })).toBeVisible()
  await a.getByRole('button', { name: '原编号重试', exact: true }).click()
  await expect(b.getByText(text, { exact: true })).toBeVisible({ timeout: 30000 })
  await expect(a.locator(`[data-client-id="${interceptedId}"] [data-send-state="saved"]`)).toBeVisible({ timeout: 30000 })
  expect(retries).toBe(1)
  checks.push('Protocol-injected RATE_LIMITED preserves content; retry sends the original ID and receives a real saved response')
  await mkdir(directory, { recursive: true })
  await a.screenshot({ path: path.join(directory, 'desktop.png'), fullPage: false })
  await a.reload()
  await expect(a.getByText(text, { exact: true })).toBeVisible({ timeout: 30000 })
  await expect(a.getByText('实时在线', { exact: true })).toBeVisible({ timeout: 30000 })
  await expect(a.locator('.sync-banner')).toHaveAttribute('data-sync-state', 'idle', { timeout: 30000 })
  checks.push('Saved message and authenticated session survive reload through the two-gateway Nginx entry')
  await a.setViewportSize({ width: 390, height: 844 })
  expect(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await expect(a.getByLabel('输入消息')).toBeVisible()
  await expect(a.getByRole('button', { name: '发送', exact: true })).toBeInViewport()
  await a.screenshot({ path: path.join(directory, 'mobile.png'), fullPage: false })
  checks.push('390px mobile layout has no horizontal overflow and the composer remains usable')
  expect(errors).toEqual([])
  result = { status: 'PASS', checks, pageErrors: errors, checkedAt: new Date().toISOString() }
} catch (error) {
  result = { status: 'FAIL', checks, pageErrors: errors, error: error.stack, checkedAt: new Date().toISOString() }
  process.exitCode = 1
} finally {
  await browser.close()
  await mkdir(directory, { recursive: true })
  await writeFile(path.join(directory, 'cluster-ui.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result))
}
