import { chromium, expect } from '@playwright/test'
import { javaExe, evidenceDirectory } from './runtime.mjs'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, writeFile, open } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { coldMessageCache } from './cache-reset.mjs'

const frontend = fileURLToPath(new URL('../', import.meta.url)), root = path.resolve(frontend, '..')
const evidence = evidenceDirectory, base = 'http://127.0.0.1:5173'
const env = { ...process.env, SPRING_PROFILES_ACTIVE: 'local' }
for (const line of (await readFile(path.join(root, '.tools/database.env'), 'utf8')).split(/\r?\n/)) {
  const match = /^([A-Z_]+)=(.+)$/.exec(line); if (match) env[match[1]] = match[2]
}
const compose = ['compose', '--env-file', path.join(root, '.tools/database.env'), '-f', path.join(root, 'deploy/compose.yaml')]
const suffix = Date.now().toString(), names = ['a','b','c','d'].map(s => `g4b_${s}_${suffix}`)
const steps = [], ids = [], errors = [], requests = [], createAttempts = [], frames = [], scrollChecks = []
const headers = { 'X-Requested-With': 'fetch', 'Content-Type': 'application/json' }
let backend, vite, browser, log, a, mode = 'normal', lostId, lostCreate, dropCreate = true, serverRoute
let originalDigests, finalResult
let dropMemberRequest = false
const memberRequests = []
function sql(query) {
  return execFileSync('docker', [...compose, 'exec', '-T', 'mysql', 'sh', '-c',
    'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u chat_app -D chat_dev --batch --skip-column-names --raw -e "$1"', 'sh', query],
    { encoding: 'utf8', windowsHide: true, timeout: 15000 }).trim()
}
function digest(query) { return createHash('sha256').update(sql(query)).digest('hex') }
const legacyQueries = [
  'SELECT id,username,nickname,password_hash,created_at FROM users ORDER BY id',
  'SELECT id,type,direct_pair_key,last_seq,created_at FROM conversations ORDER BY id',
  'SELECT conversation_id,user_id,joined_at FROM conversation_members ORDER BY conversation_id,user_id',
  'SELECT id,conversation_id,seq,sender_id,client_message_id,payload_hash,HEX(content),created_at FROM messages ORDER BY id',
  'SELECT user_id,friend_id,created_at FROM friendships ORDER BY user_id,friend_id',
  'SELECT id,from_user_id,to_user_id,client_request_id,status,created_at,decided_at FROM friend_requests ORDER BY id',
]
async function ready(url) { await expect.poll(async () => { try { return (await fetch(url, { signal: AbortSignal.timeout(1000) })).ok } catch { return false } }, { timeout: 45000 }).toBe(true) }
async function stop(child) { if (child && child.exitCode === null && child.signalCode === null) { const done = once(child, 'exit'); child.kill(); await done } }
function startBackend() { return spawn(javaExe, ['-jar', path.join(root, 'backend/target/chat-backend-0.0.1-SNAPSHOT.jar')], { cwd: root, env, stdio: ['ignore', log.fd, log.fd], windowsHide: true }) }
const api = (context, url, method = 'GET', data) => context.request.fetch(`${base}/api/${url}`, { method, headers, data })
async function login(page, name) {
  await page.goto(base); await page.getByLabel('账号', { exact: true }).fill(name); await page.getByLabel('密码', { exact: true }).fill('ChatDemo!2026')
  await page.getByRole('button', { name: '登录', exact: true }).click(); await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible()
}
async function groups(page) { await page.getByRole('button', { name: '群聊', exact: true }).click(); await expect(page.getByRole('heading', { name: '群聊', exact: true })).toBeVisible() }
async function select(page, id) {
  await page.getByRole('button', { name: '消息', exact: true }).click()
  await expect(page.locator(`[data-conversation-id="${id}"]`)).toBeVisible({ timeout: 10000 })
  await page.locator(`[data-conversation-id="${id}"]`).click()
  await expect(page.getByText('实时在线', { exact: true })).toBeVisible({ timeout: 15000 })
  await expect(page.getByRole('button', { name: '正在加载…' })).toHaveCount(0)
}
async function send(page, content) {
  await page.getByLabel('输入消息').fill(content); await page.getByRole('button', { name: '发送', exact: true }).click()
  await expect(page.getByText(content, { exact: true })).toBeVisible()
  // 第6B阶段先异步持久化再发帧；气泡出现不代表请求已通过浏览器网络层。
  if (page === a) await expect.poll(() => requests.some(r => r.content === content)).toBe(true)
}
function sendFrame(body) { const text = JSON.stringify(body); return `SEND\ndestination:/app/chat/send\ncontent-type:application/json\ncontent-length:${Buffer.byteLength(text)}\n\n${text}\0` }
async function rawConnect(page, context) {
  const grant = await (await api(context, 'ws-tickets', 'POST')).json()
  return page.evaluate(ticket => new Promise(resolve => {
    const ws = new WebSocket(`ws://${location.host}/ws`), state = { ws, frames: [] }; window.rawGroup = state
    const timer = setTimeout(() => resolve('TIMEOUT'), 5000)
    ws.onopen = () => ws.send(`CONNECT\naccept-version:1.2\nhost:localhost\nx-chat-ticket:${ticket}\n\n\0`)
    ws.onmessage = e => { const text = String(e.data); state.frames.push(text); if (text.startsWith('CONNECTED') || text.startsWith('ERROR')) { clearTimeout(timer); resolve(text.startsWith('CONNECTED') ? 'CONNECTED' : 'ERROR') } }
  }), grant.ticket)
}
async function rawFrame(page, command, destination, body, id = 's1') {
  await page.evaluate(({ command, destination, body, id }) => { const content = body === undefined ? '' : JSON.stringify(body); window.rawGroup.ws.send(`${command}\ndestination:${destination}\nid:${id}\ncontent-type:application/json\n\n${content}\0`) }, { command, destination, body, id })
}
const hasFrame = (page, text) => page.evaluate(text => window.rawGroup.frames.some(f => f.includes(text)), text)
async function subscribeRaw(page, context) {
  expect(await rawConnect(page, context)).toBe('CONNECTED')
  await rawFrame(page, 'SUBSCRIBE', '/user/queue/messages', undefined, 'messages')
  await rawFrame(page, 'SUBSCRIBE', '/user/queue/errors', undefined, 'errors')
  await rawFrame(page, 'SUBSCRIBE', '/user/queue/ready', undefined, 'ready')
  await rawFrame(page, 'SEND', '/app/chat/ready', {})
  await expect.poll(() => hasFrame(page, 'READY')).toBe(true)
}
const count = id => sql(`SELECT COUNT(*) FROM messages WHERE client_message_id='${id}'`)
try {
  for (const url of [base, 'http://127.0.0.1:8080/api/health']) { let active = false; try { await fetch(url); active = true } catch {} if (active) throw new Error('请先停止开发服务，8080/5173 必须空闲') }
  const originals = legacyQueries.map(digest); originalDigests = originals
  await mkdir(evidence, { recursive: true }); log = await open(path.join(root, '.tools/stage4b-browser-backend.log'), 'w')
  backend = startBackend(); vite = spawn(process.execPath, [path.join(frontend, 'node_modules/vite/bin/vite.js')], { cwd: frontend, env, stdio: 'ignore', windowsHide: true })
  await Promise.all([ready(base), ready('http://127.0.0.1:8080/api/health')])
  expect(legacyQueries.map(digest)).toEqual(originals)
  steps.push('V4 迁移/初始化前后全部原账号、会话、成员、消息、好友和申请摘要一致')
  for (const [i, name] of names.entries()) { sql(`INSERT INTO users(username,password_hash,nickname) SELECT '${name}',password_hash,'群验收${['甲','乙','丙','丁'][i]}' FROM users WHERE username='alice'`); ids.push(sql(`SELECT id FROM users WHERE username='${name}'`)) }
  sql(`INSERT INTO friendships(user_id,friend_id) VALUES(${ids[0]},${ids[1]}),(${ids[1]},${ids[0]}),(${ids[0]},${ids[2]}),(${ids[2]},${ids[0]})`)
  browser = await chromium.launch({ headless: true, channel: 'msedge' })
  const contexts = await Promise.all(names.map(() => browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' })))
  const pages = await Promise.all(contexts.map(c => c.newPage())); [a] = pages; const [,b,c,d] = pages
  for (const page of pages) page.on('pageerror', err => errors.push(err.message))
  // 保留原编号人工重试场景；自动补齐恢复保存结果由 Stage5 单独验收。
  await a.route(/\/api\/conversations\/\d+\/sync\?/, route => mode === 'drop-confirmation'
    ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: '验收：暂时阻断补齐以检查原编号重试' }) })
    : route.continue())
  await c.routeWebSocket('**/ws', ws => {
    const server = ws.connectToServer()
    ws.onMessage(raw => {
      const text = raw.toString()
      if (dropMemberRequest && text.startsWith('SEND\n') && text.includes('destination:/app/chat/send\n')) {
        memberRequests.push(JSON.parse(text.slice(text.indexOf('\n\n') + 2).replace(/\0$/, ''))); return
      }
      server.send(raw)
    })
    server.onMessage(raw => ws.send(raw))
  })
  await a.routeWebSocket('**/ws', ws => {
    const server = ws.connectToServer(); serverRoute = server
    ws.onMessage(raw => {
      const text = raw.toString()
      if (text.startsWith('SEND\n') && text.includes('destination:/app/chat/send\n')) {
        const body = JSON.parse(text.slice(text.indexOf('\n\n') + 2).replace(/\0$/, '')); requests.push(body)
        if (mode === 'drop-request') return
        if (mode === 'drop-confirmation') lostId = body.clientMessageId
      }
      server.send(raw)
    })
    server.onMessage(raw => { const text = raw.toString(); frames.push(text); if (mode === 'drop-confirmation' && lostId && text.includes(lostId) && text.startsWith('MESSAGE')) return; ws.send(raw) })
  })
  await a.route(/\/api\/groups$/, async route => {
    if (route.request().method() !== 'POST') return route.continue()
    createAttempts.push(route.request().postDataJSON())
    if (!dropCreate) return route.continue()
    dropCreate = false; const response = await route.fetch(); expect(response.status()).toBe(200); lostCreate = await response.json(); await route.abort('failed')
  })
  await Promise.all(pages.map((p,i) => login(p,names[i])))
  await groups(a); await a.getByLabel('群名称', { exact: true }).fill(`群验收${suffix}`)
  await a.getByRole('checkbox', { name: `群验收乙 · ${names[1]}` }).check()
  await a.getByRole('button', { name: '创建群聊', exact: true }).click()
  await expect(a.getByText('建群结果未知，请用原编号重试建群；不要重复创建')).toBeVisible()
  await a.reload(); await groups(a); await a.getByRole('button', { name: '原编号重试建群' }).click()
  await expect(a.getByRole('heading', { name: `群验收${suffix}`, exact: true })).toBeVisible()
  expect(createAttempts[1]).toEqual(createAttempts[0]); const group = lostCreate.id
  expect(sql(`SELECT COUNT(*) FROM conversations WHERE owner_id=${ids[0]}`)).toBe('1')
  expect((await api(contexts[0], 'groups', 'POST', { ...createAttempts[0], name: '改变群名' })).status()).toBe(409)
  await select(b,group)
  const beforeInvite = `群验收${suffix}：邀请丙之前的消息`
  await send(a,beforeInvite); await expect(b.getByText(beforeInvite, { exact: true })).toBeVisible()
  for (const context of [contexts[2],contexts[3]]) {
    expect((await api(context,`groups/${group}`)).status()).toBe(404)
    expect((await api(context,`conversations/${group}/messages`)).status()).toBe(404)
  }
  const anonymous = await browser.newContext()
  expect((await api(anonymous,`groups/${group}`)).status()).toBe(401)
  expect((await api(anonymous,'groups','POST',createAttempts[0])).status()).toBe(401)
  await a.getByRole('button', { name: '群详情', exact: true }).click()
  await a.getByLabel('选择好友', { exact: true }).selectOption(ids[2]); await a.getByRole('button', { name: '邀请加入' }).click()
  await expect(a.locator(`[data-member-user="${names[2]}"]`)).toBeVisible()
  expect((await api(contexts[0],`groups/${group}/members`,'POST',{ userId: ids[2] })).status()).toBe(200)
  expect((await api(contexts[0],`groups/${group}/members`,'POST',{ userId: ids[3] })).status()).toBe(403)
  expect((await api(contexts[1],`groups/${group}/members`,'POST',{ userId: ids[3] })).status()).toBe(403)
  expect((await api(contexts[0],`groups/${group}/leave`,'POST')).status()).toBe(400)
  await select(c,group); await expect(c.getByText(beforeInvite, { exact: true })).toHaveCount(0)
  expect((await (await api(contexts[2],`conversations/${group}/messages?beforeSeq=999999`)).json()).messages).toEqual([])
  await select(a,group)
  for (const [i,page] of [a,b,c].entries()) {
    const text = `群验收${suffix}：成员${i}实时消息`; await send(page,text)
    for (const other of [a,b,c]) await expect(other.getByText(text, { exact: true })).toBeVisible()
  }
  await a.screenshot({ path: path.join(evidence,'stage4b-chat.png'), fullPage: true })
  steps.push('真实丢弃建群成功响应，刷新原编号重试仍一群；改内容 409；邀请自己的好友、重复邀请、非好友/非群主拒绝；三人实时收发；新成员看不到入群前消息')

  mode = 'drop-confirmation'; const before = requests.length
  await send(a,`群验收${suffix}：数据库已保存但确认丢失`)
  await expect.poll(() => requests.length).toBeGreaterThan(before); const lost = requests.at(-1)
  await expect(b.getByText(lost.content, { exact: true })).toBeVisible()
  await expect(a.locator(`[data-client-id="${lost.clientMessageId}"]`).getByText('结果未知', { exact: true })).toBeVisible({ timeout: 11000 })
  const original = sql(`SELECT id,seq FROM messages WHERE client_message_id='${lost.clientMessageId}'`)
  mode = 'normal'; await a.locator(`[data-client-id="${lost.clientMessageId}"]`).getByRole('button', { name: '原编号重试', exact: true }).click()
  await expect(a.locator(`[data-client-id="${lost.clientMessageId}"] [data-send-state="saved"]`)).toBeVisible()
  expect(count(lost.clientMessageId)).toBe('1'); expect(sql(`SELECT id,seq FROM messages WHERE client_message_id='${lost.clientMessageId}'`)).toBe(original)
  const start = frames.length; serverRoute.send(sendFrame({ ...lost, content: '原编号改内容' }))
  await expect.poll(() => frames.slice(start).some(f => f.includes('CLIENT_MESSAGE_ID_CONFLICT'))).toBe(true)
  mode = 'drop-request'; await send(a,`群验收${suffix}：请求未到达 Java`); const absent = requests.at(-1)
  await expect(a.locator(`[data-client-id="${absent.clientMessageId}"]`).getByText('结果未知', { exact: true })).toBeVisible({ timeout: 11000 })
  expect(count(absent.clientMessageId)).toBe('0'); mode = 'normal'
  await a.reload(); await select(a,group)
  await a.locator(`[data-client-id="${absent.clientMessageId}"]`).getByRole('button', { name: '原编号重试', exact: true }).click()
  await expect(a.locator(`[data-client-id="${absent.clientMessageId}"] [data-send-state="saved"]`)).toBeVisible(); expect(count(absent.clientMessageId)).toBe('1')
  steps.push('群消息真实丢确认与丢请求后未知状态、刷新保留及原编号重试均成功；数据库一条、原 id/seq 不变；同编号改内容拒绝')

  const direct = await (await api(contexts[0],`friends/${ids[1]}/conversation`,'POST')).json()
  mode = 'drop-request'
  await send(a,`群验收${suffix}：切换会话时仍待确认的群消息`)
  const switchingPending = requests.at(-1)
  await a.getByLabel('输入消息').fill('群聊独立草稿')
  await expect.poll(async () => (await (await api(contexts[0],'conversations')).json()).length).toBe(2)
  await select(a,direct.id); await expect(a.getByText(beforeInvite, { exact: true })).toHaveCount(0)
  await expect(a.locator(`[data-client-id="${switchingPending.clientMessageId}"]`)).toHaveCount(0)
  await a.getByLabel('输入消息').fill('单聊独立草稿'); await send(b,`群验收${suffix}：切换期间的群消息`)
  await expect(a.getByText(`群验收${suffix}：切换期间的群消息`, { exact: true })).toHaveCount(0)
  await select(a,group); await expect(a.getByLabel('输入消息')).toHaveValue('群聊独立草稿')
  await expect(a.locator(`[data-client-id="${switchingPending.clientMessageId}"]`).getByText('结果未知',{exact:true})).toBeVisible({timeout:11000})
  mode = 'normal'
  await a.locator(`[data-client-id="${switchingPending.clientMessageId}"]`).getByRole('button',{name:'原编号重试',exact:true}).click()
  await expect(a.locator(`[data-client-id="${switchingPending.clientMessageId}"] [data-send-state="saved"]`)).toBeVisible()
  expect(count(switchingPending.clientMessageId)).toBe('1')
  await select(a,direct.id); await expect(a.getByLabel('输入消息')).toHaveValue('单聊独立草稿')
  await select(a,group)
  // 用真实发送入口准备超过两页的群历史；随后与 SQL 逐项比较。
  const sampleIds = []
  for (let i=0;i<105;i++) { const id = crypto.randomUUID(); sampleIds.push(id); serverRoute.send(sendFrame({ conversationId: group, clientMessageId: id, content: `群验收${suffix}分页${i}` })) }
  await expect.poll(() => sql(`SELECT COUNT(*) FROM messages WHERE client_message_id IN (${sampleIds.map(id=>`'${id}'`).join(',')})`), { timeout: 20000 }).toBe('105')
  // 冷缓存分页与第6B阶段的刷新恢复分别验收。
  await coldMessageCache(a,base); await select(a,group); await expect(a.locator('[data-message-id]')).toHaveCount(50)
  while (await a.getByRole('button',{ name: '加载更早消息', exact: true }).count()) {
    await a.locator('.message-list').evaluate(e => { e.scrollTop = 0 })
    const anchor = await a.locator('[data-message-id]').first().evaluate(e=>({ id:e.dataset.messageId, top:e.getBoundingClientRect().top }))
    const oldCount = await a.locator('[data-message-id]').count()
    await a.getByRole('button',{name:'加载更早消息',exact:true}).click()
    await expect.poll(()=>a.locator('[data-message-id]').count()).toBeGreaterThan(oldCount)
    await expect(a.getByRole('button',{name:'正在加载…',exact:true})).toHaveCount(0)
    const top = await a.locator(`[data-message-id="${anchor.id}"]`).evaluate(e=>e.getBoundingClientRect().top)
    const delta = Math.abs(top-anchor.top); scrollChecks.push(delta); expect(delta).toBeLessThanOrEqual(3)
  }
  expect(await a.locator('[data-message-id]').evaluateAll(rows=>rows.map(e=>e.dataset.messageId))).toEqual(sql(`SELECT id FROM messages WHERE conversation_id=${group} ORDER BY seq`).split('\n'))
  steps.push('群聊/单聊切换历史、草稿和实时消息隔离；群历史超过两页，ID 与数据库逐项一致、无重复无遗漏，加载锚点偏移不超过 3px')

  const rawC = await contexts[2].newPage(), rawD = await contexts[3].newPage()
  await Promise.all([rawC.goto(`${base}/health`),rawD.goto(`${base}/health`)])
  await subscribeRaw(rawC,contexts[2]); await subscribeRaw(rawD,contexts[3])
  const deniedId = crypto.randomUUID()
  await rawFrame(rawD,'SEND','/app/chat/send',{ conversationId: group, clientMessageId: deniedId, content:'非成员伪造发送' })
  await expect.poll(()=>hasFrame(rawD,'CONVERSATION_NOT_FOUND')).toBe(true); expect(count(deniedId)).toBe('0')
  await rawFrame(rawD,'SUBSCRIBE',`/topic/groups/${group}`,undefined,'forbidden')
  await expect.poll(()=>hasFrame(rawD,'ERROR')).toBe(true)
  dropMemberRequest = true
  const retiredText = `群验收${suffix}：上次成员身份未确认的原文`
  await send(c,retiredText); await expect.poll(()=>memberRequests.length).toBe(1)
  expect(count(memberRequests[0].clientMessageId)).toBe('0')
  dropMemberRequest = false
  await c.getByLabel('输入消息').fill('上次成员身份的草稿不能带进新身份')
  await a.getByRole('button',{name:'群详情',exact:true}).click()
  await a.locator(`[data-member-user="${names[2]}"]`).getByRole('button',{name:'移除',exact:true}).click()
  await a.getByRole('button',{name:'确认移除',exact:true}).click()
  await expect(a.locator(`[data-member-user="${names[2]}"]`)).toHaveCount(0)
  expect((await api(contexts[2],`conversations/${group}/messages`)).status()).toBe(404)
  const removedId = crypto.randomUUID(); await rawFrame(rawC,'SEND','/app/chat/send',{conversationId:group,clientMessageId:removedId,content:'被移除者旧连接伪造发送'})
  await expect.poll(()=>hasFrame(rawC,removedId)).toBe(true); expect(count(removedId)).toBe('0')
  await select(a,group); const duringRemoval = `群验收${suffix}：移除后旧连接不能收到`
  await send(a,duringRemoval); await expect(b.getByText(duringRemoval,{exact:true})).toBeVisible()
  await b.getByLabel('输入消息').fill(''); await new Promise(r=>setTimeout(r,500)); expect(await hasFrame(rawC,duringRemoval)).toBe(false)
  await expect(c.locator(`[data-conversation-id="${group}"]`)).toHaveCount(0,{timeout:10000})
  await a.getByRole('button',{name:'群详情',exact:true}).click()
  await a.getByLabel('选择好友',{exact:true}).selectOption(ids[2]); await a.getByRole('button',{name:'邀请加入'}).click()
  await expect(a.locator(`[data-member-user="${names[2]}"]`)).toBeVisible()
  await select(c,group); await expect(c.getByLabel('输入消息')).toHaveValue(''); await expect(c.locator('[data-message-id]')).toHaveCount(0)
  await expect(c.locator('.message-list').getByText(retiredText,{exact:true})).toHaveCount(0)
  await expect(c.locator('.retired-outgoing')).toContainText(retiredText)
  expect((await (await api(contexts[2],`conversations/${group}/messages?beforeSeq=999999`)).json()).messages).toEqual([])
  await select(a,group); const afterRejoin = `群验收${suffix}：本次重新加入后的消息`
  await send(a,afterRejoin); await expect(c.getByText(afterRejoin,{exact:true})).toBeVisible()
  await expect.poll(()=>hasFrame(rawC,afterRejoin)).toBe(true)
  await c.reload(); await select(c,group); await expect(c.getByText(afterRejoin,{exact:true})).toBeVisible(); await expect(c.getByText(beforeInvite,{exact:true})).toHaveCount(0)
  await c.getByRole('button',{name:'群详情',exact:true}).click(); await c.getByRole('button',{name:'退出群',exact:true}).click()
  const leaveResponse = c.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === `/api/groups/${group}/leave`)
  await c.getByRole('button',{name:'确认退出',exact:true}).click()
  expect((await leaveResponse).status()).toBe(204)
  expect(sql(`SELECT status FROM conversation_members WHERE conversation_id=${group} AND user_id=${ids[2]}`)).toBe('LEFT')
  expect((await api(contexts[2],`groups/${group}`)).status()).toBe(404)
  const exitId=crypto.randomUUID(); await rawFrame(rawC,'SEND','/app/chat/send',{conversationId:group,clientMessageId:exitId,content:'退出后旧连接伪造发送'})
  await expect.poll(()=>hasFrame(rawC,exitId)).toBe(true); expect(count(exitId)).toBe('0')
  const afterExit=`群验收${suffix}：退出后不能收到`; await send(a,afterExit); await expect(b.getByText(afterExit,{exact:true})).toBeVisible()
  await new Promise(r=>setTimeout(r,500)); expect(await hasFrame(rawC,afterExit)).toBe(false)
  steps.push('非成员订阅公共群地址/伪造发送拒绝；移除和退出后旧 WebSocket 无法收发、历史 404；重新加入后旧草稿及待确认消息不串入、原文单独保留、全部旧历史不可见，旧连接可接收本次加入后消息')

  // 实际 Java 重启后群资料、成员状态和历史必须恢复。
  const groupSnapshot=sql(`SELECT id,last_seq,status FROM conversations WHERE id=${group}`)
  await stop(backend); backend=startBackend(); await ready('http://127.0.0.1:8080/api/health')
  await b.reload(); await select(b,group); await expect(b.getByText(afterExit,{exact:true})).toBeVisible()
  expect(sql(`SELECT id,last_seq,status FROM conversations WHERE id=${group}`)).toBe(groupSnapshot)
  await a.reload(); await select(a,group); await a.getByRole('button',{name:'群详情',exact:true}).click()
  await a.screenshot({path:path.join(evidence,'stage4b-members.png'),fullPage:true})
  await a.setViewportSize({width:390,height:844})
  expect(await a.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await a.screenshot({path:path.join(evidence,'stage4b-mobile.png'),fullPage:true})
  await a.setViewportSize({width:1440,height:960})
  const rawB=await contexts[1].newPage(); await rawB.goto(`${base}/health`); await subscribeRaw(rawB,contexts[1])
  const messageCount=sql(`SELECT COUNT(*) FROM messages WHERE conversation_id=${group}`)
  await a.getByRole('button',{name:'解散群',exact:true}).click(); await a.getByRole('button',{name:'确认解散',exact:true}).click()
  // click 只保证事件已触发；等解散事务提交后再检查撤权。
  await expect(a.getByRole('heading',{name:'群聊',exact:true})).toBeVisible()
  await expect.poll(()=>sql(`SELECT status FROM conversations WHERE id=${group}`)).toBe('DISSOLVED')
  for(const context of contexts) { expect((await api(context,`conversations/${group}/messages`)).status()).toBe(404); expect((await api(context,`groups/${group}`)).status()).toBe(404) }
  const dissolvedId=crypto.randomUUID(); await rawFrame(rawB,'SEND','/app/chat/send',{conversationId:group,clientMessageId:dissolvedId,content:'解散后的旧连接发送'})
  await expect.poll(()=>hasFrame(rawB,dissolvedId)).toBe(true); expect(count(dissolvedId)).toBe('0')
  expect(sql(`SELECT COUNT(*) FROM messages WHERE conversation_id=${group}`)).toBe(messageCount)
  expect(sql(`SELECT status FROM conversations WHERE id=${group}`)).toBe('DISSOLVED')
  expect(sql(`SELECT COUNT(*) FROM conversation_members WHERE conversation_id=${group}`)).toBe('3')
  await expect(b.locator(`[data-conversation-id="${group}"]`)).toHaveCount(0,{timeout:10000})
  expect(errors).toEqual([])
  steps.push('真实 Java 重启后群/成员状态/消息持久化；解散后所有人接口 404、旧连接不能发送，数据库群/成员/消息原行保留；390px 无横向溢出、页面异常 0')
  finalResult={passed:true,checkedAt:new Date().toISOString(),browser:browser.version(),steps,scrollChecks,pageErrors:errors,legacyDataUnchanged:true}
} catch(error) { await a?.screenshot({path:path.join(root,'.tools/stage4b-failure.png'),fullPage:true}).catch(()=>{}); console.log(JSON.stringify({steps,errors,mode},null,2)); throw error }
finally {
  await browser?.close(); await Promise.all([stop(backend),stop(vite)]); await log?.close()
  if(ids.length) {
    const all=ids.join(','), convs=sql(`SELECT DISTINCT conversation_id FROM conversation_members WHERE user_id IN (${all})`).split('\n').filter(Boolean)
    for(const id of convs) sql(`DELETE FROM messages WHERE conversation_id=${id}; DELETE FROM conversation_members WHERE conversation_id=${id}; DELETE FROM conversations WHERE id=${id}`)
    sql(`DELETE FROM friendships WHERE user_id IN (${all}) OR friend_id IN (${all}); DELETE FROM friend_requests WHERE from_user_id IN (${all}) OR to_user_id IN (${all}); DELETE FROM websocket_tickets WHERE user_id IN (${all}); DELETE FROM login_sessions WHERE user_id IN (${all}); DELETE FROM users WHERE id IN (${all})`)
  }
  if(originalDigests) expect(legacyQueries.map(digest)).toEqual(originalDigests)
  if(finalResult) { await writeFile(path.join(evidence,'stage4b-result.json'),JSON.stringify(finalResult,null,2)); console.log(JSON.stringify(finalResult,null,2)) }
}
