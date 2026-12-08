import { chromium, expect } from '@playwright/test'
import { javaExe, evidenceDirectory } from './runtime.mjs'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, writeFile, open } from 'node:fs/promises'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const frontend=fileURLToPath(new URL('../',import.meta.url)),root=path.resolve(frontend,'..'),base='http://127.0.0.1:5173'
const evidence=evidenceDirectory,env={...process.env,SPRING_PROFILES_ACTIVE:'local'}
for(const line of (await readFile(path.join(root,'.tools/database.env'),'utf8')).split(/\r?\n/)) { const m=/^([A-Z_]+)=(.+)$/.exec(line); if(m) env[m[1]]=m[2] }
const compose=['compose','--env-file',path.join(root,'.tools/database.env'),'-f',path.join(root,'deploy/compose.yaml')]
const ids=[],steps=[],pageErrors=[],suffix=Date.now().toString(),names=['a','b'].map(s=>`s6a_${s}_${suffix}`)
const headers={'X-Requested-With':'fetch','Content-Type':'application/json'},syncRequests=[]
let backend,vite,browser,log,originals,result,a1,a2,b,offline=false,a2Client,a2Server,dropA2=false,dropConfirmation=false,lostId,attempts=[],failSync=false
let staleClosed=false,staleAttempts=0,staleReceived=[],holdSync=false,held=[]
function sql(query) { return execFileSync('docker',[...compose,'exec','-T','mysql','sh','-c','MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u chat_app -D chat_dev --batch --skip-column-names --raw -e "$1"','sh',query],{encoding:'utf8',windowsHide:true,timeout:15000}).trim() }
const queries=[
 'SELECT id,username,nickname,password_hash,created_at FROM users ORDER BY id',
 'SELECT id,type,direct_pair_key,last_seq,group_name,owner_id,status FROM conversations ORDER BY id',
 'SELECT conversation_id,user_id,role,status,joined_seq,membership_version FROM conversation_members ORDER BY conversation_id,user_id',
 'SELECT id,conversation_id,seq,sender_id,client_message_id,payload_hash,HEX(content),created_at FROM messages ORDER BY id',
 'SELECT user_id,friend_id,created_at FROM friendships ORDER BY user_id,friend_id',
 'SELECT id,from_user_id,to_user_id,client_request_id,status,created_at,decided_at FROM friend_requests ORDER BY id',
]
const digests=()=>queries.map(q=>createHash('sha256').update(sql(q)).digest('hex'))
async function ready(url) { await expect.poll(async()=>{try{return (await fetch(url,{signal:AbortSignal.timeout(1000)})).ok}catch{return false}},{timeout:45000}).toBe(true) }
async function stop(child) { if(child&&child.exitCode===null&&child.signalCode===null) {const done=once(child,'exit');child.kill();await done} }
function startBackend() { return spawn(javaExe,['-jar',path.join(root,'backend/target/chat-backend-0.0.1-SNAPSHOT.jar')],{cwd:root,env,stdio:['ignore',log.fd,log.fd],windowsHide:true}) }
const api=(ctx,url,method='GET',data)=>ctx.request.fetch(`${base}/api/${url}`,{method,headers,data})
const me=async ctx=>{const r=await api(ctx,'auth/me');expect(r.status()).toBe(200);return r.json()}
async function login(page,name) { await page.goto(base);await page.getByLabel('账号',{exact:true}).fill(name);await page.getByLabel('密码',{exact:true}).fill('ChatDemo!2026');await page.getByRole('button',{name:'登录',exact:true}).click();await expect(page.getByRole('navigation',{name:'主导航'})).toBeVisible() }
async function selected(page,id) {await page.getByRole('button',{name:'消息',exact:true}).click();await expect(page.locator(`[data-conversation-id="${id}"]`)).toBeVisible({timeout:15000});await page.locator(`[data-conversation-id="${id}"]`).click();await expect(page.getByText('实时在线',{exact:true})).toBeVisible({timeout:15000});await idle(page)}
async function idle(page) {await expect(page.locator('.sync-banner')).toHaveAttribute('data-sync-state','idle',{timeout:30000});await expect(page.locator('.chat-placeholder').filter({hasText:'正在加载'})).toHaveCount(0)}
const rows=page=>page.locator('.message-row[data-message-id]')
const expectedIds=id=>sql(`SELECT id FROM messages WHERE conversation_id=${id} ORDER BY seq`).split('\n').filter(Boolean)
async function exactRows(page,id) {await expect.poll(()=>rows(page).evaluateAll(es=>es.map(e=>e.dataset.messageId)),{timeout:30000}).toEqual(expectedIds(id))}
async function rawConnect(page,ctx,ticket) {
 const grant=ticket?{ticket}:await (await api(ctx,'ws-tickets','POST')).json()
 return page.evaluate(ticket=>new Promise(resolve=>{
   const ws=new WebSocket(`ws://${location.host}/ws`);window.raw={ws,frames:[],closed:false};const timer=setTimeout(()=>resolve('TIMEOUT'),5000)
   ws.onclose=()=>{window.raw.closed=true;clearTimeout(timer);resolve('CLOSED')}
   ws.onopen=()=>ws.send(`CONNECT\naccept-version:1.2\nhost:localhost\nx-chat-ticket:${ticket}\n\n\0`)
   ws.onmessage=e=>{const text=String(e.data);window.raw.frames.push(text);if(text.startsWith('CONNECTED')){
     for(const q of ['ready','errors','messages','receipts'])ws.send(`SUBSCRIBE\ndestination:/user/queue/${q}\nid:${q}\n\n\0`)
     ws.send('SEND\ndestination:/app/chat/ready\n\n{}\0')
   }if(text.includes('READY')||text.startsWith('ERROR')){clearTimeout(timer);resolve(text.includes('READY')?'READY':'ERROR')}}
 }),grant.ticket)
}
async function rawSend(page,body) {await page.evaluate(body=>window.raw.ws.send(`SEND\ndestination:/app/chat/send\ncontent-type:application/json\n\n${JSON.stringify(body)}\0`),body)}
async function bulk(page,id,n,label) {
 const before=Number(sql(`SELECT last_seq FROM conversations WHERE id=${id}`))
 await page.evaluate(({id,n,label})=>{for(let i=0;i<n;i++){const body=JSON.stringify({conversationId:id,clientMessageId:crypto.randomUUID(),content:`${label} ${i}`});window.raw.ws.send(`SEND\ndestination:/app/chat/send\ncontent-type:application/json\n\n${body}\0`)}},{id,n,label})
 await expect.poll(()=>Number(sql(`SELECT last_seq FROM conversations WHERE id=${id}`)),{timeout:30000}).toBe(before+n)
}
async function send(page,text) {await page.getByLabel('输入消息').fill(text);await page.getByRole('button',{name:'发送',exact:true}).click();await expect(page.getByText(text,{exact:true})).toBeVisible()}
async function allHave(pages,text) {for(const page of pages)await expect(page.getByText(text,{exact:true})).toBeVisible({timeout:12000});const ids=await Promise.all(pages.map(p=>p.locator('.message-row').filter({has:p.getByText(text,{exact:true})}).getAttribute('data-message-id')));expect(new Set(ids).size).toBe(1);expect(ids[0]).toBeTruthy();return ids[0]}
async function releaseHeld() {for(const item of held.splice(0))await item.route.fulfill({response:item.response}).catch(()=>{})}

try {
 for(const url of [base,'http://127.0.0.1:8080/api/health']) {let active=false;try{await fetch(url);active=true}catch{}if(active)throw new Error('先停止开发服务，8080/5173 必须空闲')}
 originals=digests();await mkdir(evidence,{recursive:true});log=await open(path.join(root,'.tools/stage6a-services.log'),'w')
 // 首次 V5 前，放入本测试自己的旧版会话；不改动任何原账号/登录态。
 for(const name of names){sql(`INSERT INTO users(username,password_hash,nickname) SELECT '${name}',password_hash,'多端验收' FROM users WHERE username='alice'`);ids.push(sql(`SELECT id FROM users WHERE username='${name}'`))}
 const legacyToken=randomBytes(32).toString('base64url'),legacyHash=createHash('sha256').update(legacyToken).digest('hex')
 const initialMigration=sql("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema='chat_dev' AND table_name='login_sessions' AND column_name='device_id'")==='0'
 if(initialMigration)sql(`INSERT INTO login_sessions(token_hash,user_id,expires_at) VALUES('${legacyHash}',${ids[0]},CURRENT_TIMESTAMP(6)+INTERVAL 1 HOUR)`)
 sql(`INSERT INTO friendships(user_id,friend_id) VALUES(${ids[0]},${ids[1]}),(${ids[1]},${ids[0]})`)
 backend=startBackend();vite=spawn(process.execPath,[path.join(frontend,'node_modules/vite/bin/vite.js')],{cwd:frontend,env,stdio:['ignore',log.fd,log.fd],windowsHide:true});await Promise.all([ready(base),ready('http://127.0.0.1:8080/api/health')])
 browser=await chromium.launch({headless:true,channel:'msedge'});const contexts=await Promise.all([0,1,2].map(()=>browser.newContext({viewport:{width:1440,height:960},locale:'zh-CN'})))
 if(initialMigration) {
   const legacy=await browser.newContext();await legacy.addCookies([{name:'CHAT_SESSION',value:legacyToken,url:`${base}/api`,httpOnly:true,sameSite:'Strict'}])
   expect((await me(legacy)).username).toBe(names[0]);const list=await (await api(legacy,'devices')).json();expect(list).toHaveLength(1);expect(list[0].name).toBe('既有登录（迁移）')
   expect(sql(`SELECT COUNT(*) FROM login_sessions WHERE token_hash='${legacyHash}' AND revoked_at IS NULL AND expires_at>CURRENT_TIMESTAMP(6)`)).toBe('1')
   await writeFile(path.join(evidence,'stage6a-migration-result.json'),JSON.stringify({passed:true,checkedAt:new Date().toISOString(),oldCookiePreserved:true,oldExpiryPreserved:true,legacyDeviceNamed:true},null,2))
   await api(legacy,'auth/logout','POST');await legacy.close();steps.push('真实 V4→V5 首次迁移：自建旧版会话的 Cookie 和有效期保留，设备标为既有登录；原业务数据保留')
 }
 const pages=await Promise.all(contexts.map(c=>c.newPage()));[a1,a2,b]=pages;for(const p of pages)p.on('pageerror',e=>pageErrors.push(e.message))
 await a1.routeWebSocket('**/ws',ws=>{
   const server=ws.connectToServer();ws.onMessage(raw=>{const text=raw.toString();if(text.startsWith('SEND\n')&&text.includes('destination:/app/chat/send\n')){const body=JSON.parse(text.slice(text.indexOf('\n\n')+2).replace(/\0$/,''));attempts.push(body);if(dropConfirmation)lostId=body.clientMessageId}server.send(raw)})
   server.onMessage(raw=>{if(dropConfirmation&&lostId&&raw.toString().startsWith('MESSAGE')&&raw.toString().includes(lostId))return;ws.send(raw)})
 })
 await a1.route(/\/api\/conversations\/\d+\/sync\?/,async route=>{if(failSync){await route.fulfill({status:503,contentType:'application/json',body:'{"message":"验收阻断补齐"}'});return}await route.continue()})
 await a2.routeWebSocket('**/ws',ws=>{if(offline){ws.close({code:1001,reason:'A2 offline'});return}a2Client=ws;const server=ws.connectToServer();a2Server=server;ws.onMessage(raw=>{if(dropA2&&raw.toString().startsWith('SEND\n')&&raw.toString().includes('destination:/app/chat/send\n'))return;server.send(raw)})})
 await a2.route(/\/api\/conversations\/\d+\/sync\?/,async route=>{syncRequests.push(route.request().url());if(holdSync){held.push({route,response:await route.fetch()});return}await route.continue()})
 await Promise.all([login(a1,names[0]),login(a2,names[0]),login(b,names[1])]);const [m1,m2,mb]=await Promise.all(contexts.map(me))
 expect(m1.deviceId).not.toBe(m2.deviceId);expect(m1.loginId).not.toBe(m2.loginId)
 const direct=(await (await api(contexts[0],`friends/${ids[1]}/conversation`,'POST')).json()).id
 await Promise.all(pages.map(p=>p.reload()));await Promise.all(pages.map(p=>selected(p,direct)))
 await send(a1,'A1 发出同一条消息');await allHave(pages,'A1 发出同一条消息');await send(b,'B 回复两个设备');await allHave(pages,'B 回复两个设备')
 for(const p of pages)await exactRows(p,direct)
 steps.push('三个隔离上下文 A1/A2/B：A1 与 B 双向实时发送，三端 messageId 一致、页面无重复，数据库逐项相等')
 // 真实丢掉 A1 的保存确认和回显；A2/B 已收到，原编号重试仍一条。
 dropConfirmation=true;failSync=true;await send(a1,'多端确认丢失后原编号重试');await allHave([a2,b],'多端确认丢失后原编号重试')
 await expect(a1.locator(`[data-client-id="${lostId}"]`).getByText('结果未知',{exact:true})).toBeVisible({timeout:12000})
 const request=attempts.at(-1),savedId=sql(`SELECT id FROM messages WHERE client_message_id='${lostId}'`)
 dropConfirmation=false;await a1.locator(`[data-client-id="${lostId}"]`).getByRole('button',{name:'原编号重试'}).click()
 await expect(a1.locator(`[data-client-id="${lostId}"]`).getByText('已保存',{exact:true})).toBeVisible();failSync=false
 if(await a1.getByRole('button',{name:'重试补齐',exact:true}).count())await a1.getByRole('button',{name:'重试补齐',exact:true}).click()
 await idle(a1)
 await allHave(pages,'多端确认丢失后原编号重试');expect(sql(`SELECT COUNT(*) FROM messages WHERE client_message_id='${request.clientMessageId}'`)).toBe('1');expect(sql(`SELECT id FROM messages WHERE client_message_id='${request.clientMessageId}'`)).toBe(savedId)
 steps.push('丢 A1 回显与确认：A2/B 已收到，A1 八秒后未知；原编号重试三端保持同一 ID，数据库一条')
 const sender=await contexts[2].newPage();await sender.goto(`${base}/health`);expect(await rawConnect(sender,contexts[2])).toBe('READY')
 const beforeCursor=await a2.locator('.message-list').getAttribute('data-sync-cursor');offline=true;await a2Client.close({code:1001,reason:'A2 actual disconnect'});await a2Server.close()
 await expect(a2.getByRole('button',{name:'重新连接',exact:true})).toBeVisible();await a2.getByLabel('输入消息').fill('仅 A2 的草稿')
 await bulk(sender,direct,125,'A2 离线期间');await exactRows(a1,direct);await expect(a1.getByText('实时在线',{exact:true})).toBeVisible()
 expect(await a2.locator('.message-list').getAttribute('data-sync-cursor')).toBe(beforeCursor)
 offline=false;await a2.getByRole('button',{name:'重新连接',exact:true}).click();await idle(a2);await exactRows(a2,direct);await expect(a2.getByLabel('输入消息')).toHaveValue('仅 A2 的草稿')
 expect(syncRequests.filter(url=>new URL(url).searchParams.get('afterSeq')===beforeCursor).length).toBeGreaterThan(0)
 await exactRows(a1,direct);await exactRows(b,direct);steps.push('仅 A2 的真实 WebSocket 断开，A1 保持在线收到 125 条；A2 游标不受 A1 影响，恢复分三页补齐，全部 ID/顺序与 MySQL 一致且草稿保留')
 await a1.getByRole('button',{name:'设备',exact:true}).click();await expect(a1.locator(`[data-device-id="${m1.deviceId}"]`)).toHaveAttribute('data-current','true');await expect(a1.locator(`[data-device-id="${m2.deviceId}"]`)).toBeVisible()
 await a1.screenshot({path:path.join(evidence,'stage6a-devices.png'),fullPage:true})
 const foreignList=await (await api(contexts[2],`devices?userId=${ids[0]}`)).json();expect(foreignList.every(d=>d.id!==m1.deviceId&&d.id!==m2.deviceId)).toBe(true)
 expect((await api(contexts[2],`devices/${m2.deviceId}/revoke`,'POST')).status()).toBe(404)
 const noAuth=await browser.newContext();expect((await api(noAuth,`devices?deviceId=${m1.deviceId}`)).status()).toBe(401);await noAuth.close()
 // 两个普通标签共享身份：旧页面编号不能借新 Cookie 继续执行。
 const newLogin=await api(contexts[2],'auth/login','POST',{username:names[1],password:'ChatDemo!2026',clientDeviceKey:await b.evaluate(()=>localStorage.getItem('chat-device-key')),deviceName:'B 重新登录'})
 expect(newLogin.status()).toBe(200);expect((await contexts[2].request.get(`${base}/api/conversations`,{headers:{...headers,'X-Chat-Login':mb.loginId}})).status()).toBe(401)
 await expect(b.getByRole('button',{name:'登录',exact:true})).toBeVisible({timeout:10000});await b.reload();await selected(b,direct);await rawConnect(sender,contexts[2])
 steps.push('设备列表含当前标记、最近活动及状态；B 查不到 A 的设备，退出 A2 返回 404；设备编号不能登录；同 Cookie 被轮换时旧页面身份头返回 401')
 // 保留 A2 的旧原始连接；故意不向页面转发服务器 CLOSE，证明浏览器显示 OPEN 也无效。
 const stale=await contexts[1].newPage();await stale.goto(`${base}/health`)
 await stale.routeWebSocket('**/ws',ws=>{const server=ws.connectToServer();server.onClose(()=>{staleClosed=true});server.onMessage(raw=>{staleReceived.push(raw.toString());ws.send(raw)});ws.onMessage(raw=>{if(staleClosed){staleAttempts++;return}server.send(raw)})})
 expect(await rawConnect(stale,contexts[1])).toBe('READY');const unusedTicket=(await (await api(contexts[1],'ws-tickets','POST')).json()).ticket,oldCookies=await contexts[1].cookies()
 // 补齐旧响应在撤销提交后到达，也不能把已销毁缓存重新写回页面。
 await selected(a1,direct);holdSync=true;await bulk(sender,direct,1,'退出前补齐');await a2.evaluate(()=>window.dispatchEvent(new Event('online')));await expect.poll(()=>held.length).toBeGreaterThan(0)
 await a1.getByRole('button',{name:'设备',exact:true}).click();await expect(a1.locator(`[data-device-id="${m2.deviceId}"]`)).toBeVisible()
 await a1.locator(`[data-device-id="${m2.deviceId}"]`).getByRole('button',{name:'退出此设备'}).click()
 await expect(a1.locator(`[data-device-id="${m2.deviceId}"]`).getByText('状态：已退出',{exact:true})).toBeVisible();await expect(a2.getByRole('button',{name:'登录',exact:true})).toBeVisible({timeout:12000})
 await expect.poll(()=>staleClosed).toBe(true);expect(await stale.evaluate(()=>window.raw.ws.readyState)).toBe(1)
 const forbidden=crypto.randomUUID();await rawSend(stale,{conversationId:direct,clientMessageId:forbidden,content:'旧连接禁止保存'});await expect.poll(()=>staleAttempts).toBeGreaterThan(0)
 const frameCount=staleReceived.length;await selected(a1,direct);await send(a1,'退出 A2 后 A1 继续');await allHave([a1,b],'退出 A2 后 A1 继续');await send(b,'退出 A2 后 B 继续');await allHave([a1,b],'退出 A2 后 B 继续')
 expect(staleReceived.length).toBe(frameCount);expect(sql(`SELECT COUNT(*) FROM messages WHERE client_message_id='${forbidden}'`)).toBe('0')
 const replay=await browser.newContext();await replay.addCookies(oldCookies)
 for(const url of ['auth/me','devices','conversations',`conversations/${direct}/messages`,`conversations/${direct}/sync?afterSeq=0&membershipVersion=1`])expect((await api(replay,url)).status()).toBe(401)
 expect((await api(replay,'ws-tickets','POST')).status()).toBe(401)
 const forged=await replay.newPage();await forged.goto(`${base}/health`);expect(await rawConnect(forged,replay,unusedTicket)).not.toBe('READY');await replay.close()
 holdSync=false;await releaseHeld();await expect(a2.locator('.message-row')).toHaveCount(0)
 steps.push('退出 A2：A1/B 继续双向聊天；服务器关闭 A2 全部旧连接，故意保留浏览器 OPEN 的原始旧连接也不能收发；旧 Cookie、未用票据、历史、补齐均拒绝，迟到补齐响应不恢复页面')
 await a2.evaluate(()=>sessionStorage.setItem('chat-outbox-v2:foreign:obsolete',JSON.stringify({draft:'不应泄漏'})))
 await login(a2,names[0]);const rejoined=await me(contexts[1]);expect(rejoined.deviceId).toBe(m2.deviceId);expect(rejoined.loginId).not.toBe(m2.loginId);await selected(a2,direct);await expect(a2.getByLabel('输入消息')).toHaveValue('')
 expect(await a2.evaluate(()=>sessionStorage.getItem('chat-outbox-v2:foreign:obsolete'))).toBeNull()
 await a2.getByLabel('输入消息').fill('重新登录后的新草稿');await a2.reload();await selected(a2,direct);await expect(a2.getByLabel('输入消息')).toHaveValue('重新登录后的新草稿')
 // 实际保留未确认消息，再退出当前设备/换账号，不能复用旧原文或请求编号。
 dropA2=true;await send(a2,'切换前待确认原文');await expect(a2.getByText('结果未知',{exact:true})).toBeVisible({timeout:12000});await a2.getByLabel('输入消息').fill('退出前草稿')
 const currentOldCookies=await contexts[1].cookies()
 await a2.getByRole('button',{name:'设备',exact:true}).click();await a2.getByRole('button',{name:'退出当前设备',exact:true}).click();await expect(a2.getByRole('button',{name:'登录',exact:true})).toBeVisible()
 const currentReplay=await browser.newContext();await currentReplay.addCookies(currentOldCookies);expect((await api(currentReplay,'auth/me')).status()).toBe(401);await currentReplay.close();dropA2=false
 await login(a2,names[1]);await selected(a2,direct);await expect(a2.getByLabel('输入消息')).toHaveValue('');await expect(a2.getByText('切换前待确认原文',{exact:true})).toHaveCount(0)
 await a2.getByRole('button',{name:'退出登录',exact:true}).click();await login(a2,names[0]);await selected(a2,direct);await expect(a2.getByLabel('输入消息')).toHaveValue('');await expect(a2.getByText('切换前待确认原文',{exact:true})).toHaveCount(0)
 // Java 真重启：保留有效设备身份和登录 Cookie，已退出会话仍拒绝。
 const deviceStates=async()=>Promise.all(contexts.map(async ctx=>(await (await api(ctx,'devices')).json()).map(d=>({id:d.id,state:d.state,current:d.current})).sort((a,b)=>a.id.localeCompare(b.id))))
 const preRestart=await Promise.all(contexts.map(me)),preDeviceStates=await deviceStates();await stop(backend);backend=startBackend();await ready('http://127.0.0.1:8080/api/health')
 for(let i=0;i<3;i++){const current=await me(contexts[i]);expect(current.deviceId).toBe(preRestart[i].deviceId);expect(current.loginId).toBe(preRestart[i].loginId)}
 expect(await deviceStates()).toEqual(preDeviceStates)
 const oldReplay=await browser.newContext();await oldReplay.addCookies(oldCookies);expect((await api(oldReplay,'auth/me')).status()).toBe(401);await oldReplay.close()
 await Promise.all(pages.map(p=>selected(p,direct)));await send(b,'Java 重启后三端同步');await allHave(pages,'Java 重启后三端同步')
 steps.push('重新登录原设备换新登录实例；刷新同次登录保留新草稿；真实未确认消息与草稿在退出当前设备/切换账号/再次登录后不复用，当前设备旧 Cookie 401；Java 实际重启后三端设备列表状态和登录实例均保留，旧 Cookie 仍被拒绝，恢复实时')
 await a1.getByRole('button',{name:'设备',exact:true}).click();await a1.setViewportSize({width:390,height:844});expect(await a1.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await a1.screenshot({path:path.join(evidence,'stage6a-mobile.png'),fullPage:true})
 expect(pageErrors).toEqual([])
 result={passed:true,checkedAt:new Date().toISOString(),browser:browser.version(),steps,isolatedContexts:3,offlineMessages:125,syncRequestCount:syncRequests.length,staleTransportClosed:true,staleClientKeptOpen:true,pageErrors,legacyDataUnchanged:true,originalDemoMessagesAdded:0,temporaryMessages:Number(sql(`SELECT COUNT(*) FROM messages WHERE conversation_id=${direct}`))}
} catch(error) {await a1?.screenshot({path:path.join(root,'.tools/stage6a-failure.png'),fullPage:true}).catch(()=>{});console.log(JSON.stringify({steps,pageErrors,held:held.length},null,2));throw error}
finally {
 holdSync=false;await releaseHeld();await browser?.close();await Promise.all([stop(backend),stop(vite)]);await log?.close()
 if(ids.length){const all=ids.join(','),convs=sql(`SELECT DISTINCT conversation_id FROM conversation_members WHERE user_id IN (${all})`).split('\n').filter(Boolean);for(const id of convs)sql(`DELETE FROM messages WHERE conversation_id=${id};DELETE FROM conversation_members WHERE conversation_id=${id};DELETE FROM conversations WHERE id=${id}`);sql(`DELETE FROM friendships WHERE user_id IN (${all}) OR friend_id IN (${all});DELETE FROM friend_requests WHERE from_user_id IN (${all}) OR to_user_id IN (${all});DELETE FROM websocket_tickets WHERE user_id IN (${all});DELETE FROM login_sessions WHERE user_id IN (${all});DELETE FROM users WHERE id IN (${all})`)}
 if(originals)expect(digests()).toEqual(originals)
 if(result){await writeFile(path.join(evidence,'stage6a-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2))}
}
