import { chromium, expect } from '@playwright/test'
import { javaExe, evidenceDirectory } from './runtime.mjs'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, writeFile, open } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const frontend=fileURLToPath(new URL('../',import.meta.url)),root=path.resolve(frontend,'..'),base='http://127.0.0.1:5173'
const evidence=evidenceDirectory,env={...process.env,SPRING_PROFILES_ACTIVE:'local'}
for(const line of (await readFile(path.join(root,'.tools/database.env'),'utf8')).split(/\r?\n/)) { const m=/^([A-Z_]+)=(.+)$/.exec(line); if(m) env[m[1]]=m[2] }
const compose=['compose','--env-file',path.join(root,'.tools/database.env'),'-f',path.join(root,'deploy/compose.yaml')]
const ids=[],steps=[],pageErrors=[],syncRequests=[],scrollChecks=[],suffix=Date.now().toString(),names=['a','b','c','d'].map(s=>`s5_${s}_${suffix}`)
const mqDrainWaits=[]
const headers={'X-Requested-With':'fetch','Content-Type':'application/json'}
let backend,vite,browser,log,a,originals,result,clientRoute,serverRoute,offline=false,dropConfirmation=false,lostId,holdSync=false,failSync=false,held=[],attempts=[],blackhole=false,connectionCount=0,heartbeatDetectMs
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
async function login(page,name) { await page.goto(base);await page.getByLabel('账号',{exact:true}).fill(name);await page.getByLabel('密码',{exact:true}).fill('ChatDemo!2026');await page.getByRole('button',{name:'登录',exact:true}).click();await expect(page.getByRole('navigation',{name:'主导航'})).toBeVisible() }
async function selected(page,id) {await page.getByRole('button',{name:'消息',exact:true}).click();await expect(page.locator(`[data-conversation-id="${id}"]`)).toBeVisible({timeout:15000});await page.locator(`[data-conversation-id="${id}"]`).click();await expect(page.getByText('实时在线',{exact:true})).toBeVisible({timeout:15000});await idle(page)}
async function idle(page) {await expect(page.locator('.sync-banner')).toHaveAttribute('data-sync-state','idle',{timeout:30000});await expect(page.locator('.chat-placeholder').filter({hasText:'正在加载'})).toHaveCount(0)}
const rows=page=>page.locator('.message-row[data-message-id]')
const cursor=page=>page.locator('.message-list').getAttribute('data-sync-cursor')
const expectedIds=id=>sql(`SELECT id FROM messages WHERE conversation_id=${id} ORDER BY seq`).split('\n').filter(Boolean)
async function exactRows(page,id) {await expect.poll(()=>rows(page).evaluateAll(es=>es.map(e=>e.dataset.messageId)),{timeout:30000}).toEqual(expectedIds(id))}
async function rawConnect(page,ctx) {
 const grant=await (await api(ctx,'ws-tickets','POST')).json()
 const answer=await page.evaluate(ticket=>new Promise(resolve=>{const ws=new WebSocket(`ws://${location.host}/ws`);window.raw={ws,frames:[]};const timeout=setTimeout(()=>resolve('TIMEOUT'),5000);ws.onopen=()=>ws.send(`CONNECT\naccept-version:1.2\nhost:localhost\nx-chat-ticket:${ticket}\n\n\0`);ws.onmessage=e=>{const text=String(e.data);window.raw.frames.push(text);if(text.startsWith('CONNECTED')){ws.send('SUBSCRIBE\ndestination:/user/queue/ready\nid:ready\n\n\0');ws.send('SUBSCRIBE\ndestination:/user/queue/errors\nid:errors\n\n\0');ws.send('SEND\ndestination:/app/chat/ready\n\n{}\0')}if(text.includes('READY')||text.startsWith('ERROR')){clearTimeout(timeout);resolve(text.includes('READY')?'READY':'ERROR')}}}),grant.ticket)
 expect(answer).toBe('READY')
}
async function bulk(page,id,n,label) {
 const before=Number(sql(`SELECT last_seq FROM conversations WHERE id=${id}`))
 await page.evaluate(({id,n,label})=>{for(let i=0;i<n;i++){const body=JSON.stringify({conversationId:id,clientMessageId:crypto.randomUUID(),content:`${label} ${i}`});window.raw.ws.send(`SEND\ndestination:/app/chat/send\ncontent-type:application/json\n\n${body}\0`)}},{id,n,label})
 await expect.poll(()=>Number(sql(`SELECT last_seq FROM conversations WHERE id=${id}`)),{timeout:30000}).toBe(before+n)
 // 7B是真实异步消费。先让离线批次处理结束，再精确构造“只有126实时先到”的场景。
 // 否则恢复连接后，旧MQ积压也会到达，与本用例刻意保留的HTTP缺口混在一起。
 if(offline&&sql("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='chat_dev' AND table_name='mq_consumption_attempts'")==='1'){
  const pending=()=>Number(sql(`SELECT COUNT(*) FROM outbox_events e JOIN messages m ON m.id=e.message_id WHERE m.conversation_id=${id} AND e.delivery_mode='ROCKETMQ' AND (e.status<>'PUBLISHED' OR NOT EXISTS(SELECT 1 FROM mq_consumption_attempts c WHERE c.event_id=e.id AND c.status='RETURN_SUCCESS'))`)),started=Date.now(),beforePending=pending()
  await expect.poll(pending,{timeout:90000}).toBe(0)
  mqDrainWaits.push({conversationId:id,messages:n,pendingAtStart:beforePending,elapsedMs:Date.now()-started,realMqConsumed:true})
 }
}
async function disconnect() {offline=true;await clientRoute.close({code:1001,reason:'Stage5 actual disconnect'});await serverRoute.close();await expect(a.getByRole('button',{name:'重新连接',exact:true})).toBeVisible()}
async function reconnect() {offline=false;await a.getByRole('button',{name:'重新连接',exact:true}).click();await expect(a.getByText('实时在线',{exact:true})).toBeVisible({timeout:15000})}
async function releaseHeld() {const list=held.splice(0);for(const item of list) await item.route.fulfill({response:item.response}).catch(()=>{})}

try {
 for(const url of [base,'http://127.0.0.1:8080/api/health']) {let active=false;try{await fetch(url);active=true}catch{}if(active)throw new Error('先停止开发服务，8080/5173 必须空闲')}
 originals=digests();await mkdir(evidence,{recursive:true});log=await open(path.join(root,'.tools/stage5-browser-backend.log'),'w')
 backend=startBackend();vite=spawn(process.execPath,[path.join(frontend,'node_modules/vite/bin/vite.js')],{cwd:frontend,env,stdio:'ignore',windowsHide:true});await Promise.all([ready(base),ready('http://127.0.0.1:8080/api/health')])
 expect(digests()).toEqual(originals)
 for(const [i,name] of names.entries()) {sql(`INSERT INTO users(username,password_hash,nickname) SELECT '${name}',password_hash,'补齐验收${['甲','乙','丙','丁'][i]}' FROM users WHERE username='alice'`);ids.push(sql(`SELECT id FROM users WHERE username='${name}'`))}
 sql(`INSERT INTO friendships(user_id,friend_id) VALUES(${ids[0]},${ids[1]}),(${ids[1]},${ids[0]}),(${ids[0]},${ids[2]}),(${ids[2]},${ids[0]})`)
 browser=await chromium.launch({headless:true,channel:'msedge'});const contexts=await Promise.all(names.map(()=>browser.newContext({viewport:{width:1440,height:960},locale:'zh-CN'})))
 const pages=await Promise.all(contexts.map(c=>c.newPage()));[a]=pages;const [,b,c,d]=pages
 for(const page of pages)page.on('pageerror',e=>pageErrors.push(e.message))
 await a.routeWebSocket('**/ws',ws=>{
   if(offline){ws.close({code:1001,reason:'Stage5 offline'});return}
   const server=ws.connectToServer();clientRoute=ws;serverRoute=server;connectionCount++
   ws.onMessage(raw=>{const text=raw.toString();if(text.startsWith('SEND\n')&&text.includes('destination:/app/chat/send\n')){const body=JSON.parse(text.slice(text.indexOf('\n\n')+2).replace(/\0$/,''));attempts.push(body);if(dropConfirmation)lostId=body.clientMessageId}server.send(raw)})
   server.onMessage(raw=>{const text=raw.toString();if(blackhole)return;if(dropConfirmation&&lostId&&text.startsWith('MESSAGE')&&text.includes(lostId))return;ws.send(raw)})
 })
 await a.route(/\/api\/conversations\/\d+\/sync\?/,async route=>{
   syncRequests.push(route.request().url())
   if(failSync){await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({code:'TEST_FAILURE',message:'验收：补齐暂时失败'})});return}
   if(holdSync){const response=await route.fetch();held.push({route,response});return}
   await route.continue()
 })
 await Promise.all(pages.map((p,i)=>login(p,names[i])))
 const direct=(await (await api(contexts[0],`friends/${ids[1]}/conversation`,'POST')).json()).id
 const group=(await (await api(contexts[0],'groups','POST',{name:`补齐验收群${suffix}`,memberIds:[ids[1],ids[2]],clientRequestId:crypto.randomUUID()})).json()).id
 await Promise.all([a.reload(),b.reload(),c.reload()]);await selected(a,direct);await selected(b,direct);await selected(c,group)
 const sender=await contexts[1].newPage();await sender.goto(`${base}/health`);await rawConnect(sender,contexts[1])
 // 建立两个会话的空基线，再实际断开接收者；发送走真实 WebSocket/Java/MySQL。
 expect(await cursor(a)).toBe('0');await a.getByLabel('输入消息').fill('单聊草稿')
 await disconnect();await bulk(sender,direct,125,'单聊离线');await bulk(sender,group,125,'群聊离线')
 expect(await rows(a).count()).toBe(0)
 holdSync=true;await reconnect();await expect.poll(()=>held.length,{timeout:15000}).toBeGreaterThanOrEqual(2)
 await expect(a.getByText('正在补齐消息…已收到的消息和草稿会保留')).toBeVisible()
 // 第一页尚未返回时，序号 126 实时先到；游标仍为 0。
 await bulk(sender,direct,1,'补齐交错实时');await expect(a.getByText('补齐交错实时 0',{exact:true})).toBeVisible({timeout:30000});expect(await cursor(a)).toBe('0')
 await a.screenshot({path:path.join(evidence,'stage5-syncing.png'),fullPage:true})
 holdSync=false;await releaseHeld();await idle(a);await exactRows(a,direct);expect(await cursor(a)).toBe('126');await expect(a.getByLabel('输入消息')).toHaveValue('单聊草稿')
 await selected(a,group);await exactRows(a,group);expect(await cursor(a)).toBe('125');await expect(a.getByLabel('输入消息')).toHaveValue('')
 steps.push('真实断开 WebSocket，单聊和非当前群聊各发送 125 条；重连分批补齐，实时 126 先到时游标仍为 0；两会话最终全部 ID 与数据库一致，草稿不串')
 // 阅读旧消息时补齐新消息，不改变当前可见锚点。
 await a.locator('.message-list').evaluate(el=>{el.scrollTop=200;el.dispatchEvent(new Event('scroll'))})
 const anchor=await a.locator('.message-list').evaluate(el=>{const row=[...el.querySelectorAll('[data-message-id]')].find(r=>r.getBoundingClientRect().bottom>el.getBoundingClientRect().top);return {id:row.dataset.messageId,top:row.getBoundingClientRect().top}})
 await a.getByLabel('输入消息').fill('群聊草稿');await disconnect();await bulk(sender,group,7,'第二次离线');failSync=true;await reconnect()
 await expect(a.locator('.sync-banner')).toHaveAttribute('data-sync-state','failed');expect(await cursor(a)).toBe('125');await expect(a.getByRole('button',{name:'重试补齐'})).toBeVisible()
 await a.screenshot({path:path.join(evidence,'stage5-failed.png'),fullPage:true})
 failSync=false;await a.getByRole('button',{name:'重试补齐'}).click();await idle(a);await exactRows(a,group)
 const drift=await a.locator(`[data-message-id="${anchor.id}"]`).evaluate((el,top)=>Math.abs(el.getBoundingClientRect().top-top),anchor.top);scrollChecks.push(drift);expect(drift).toBeLessThanOrEqual(3)
 await expect(a.getByLabel('输入消息')).toHaveValue('群聊草稿')
 steps.push('第二次断线和真实补齐 HTTP 503：游标不推进、已收消息/草稿保留；手动重试成功，阅读旧消息锚点偏移不超过 3px')
 // 确认丢失但数据库保存；补齐也暂时失败，让未知状态真实出现，然后由补齐自行恢复。
 await selected(a,direct);dropConfirmation=true;failSync=true
 const content=`补齐找回已保存${suffix}`;await a.getByLabel('输入消息').fill(content);await a.getByRole('button',{name:'发送',exact:true}).click()
 await expect.poll(()=>lostId).toBeTruthy();await expect.poll(()=>sql(`SELECT COUNT(*) FROM messages WHERE client_message_id='${lostId}'`)).toBe('1')
 await expect(a.locator(`[data-client-id="${lostId}"]`).getByText('结果未知',{exact:true})).toBeVisible({timeout:12000})
 const original=sql(`SELECT id,seq FROM messages WHERE client_message_id='${lostId}'`),lostRequest=attempts.at(-1)
 failSync=false;dropConfirmation=false;await a.getByRole('button',{name:'重试补齐'}).click();await idle(a)
 await expect(a.locator(`[data-client-id="${lostId}"]`).getByText('已保存',{exact:true})).toBeVisible();expect(attempts.filter(r=>r.clientMessageId===lostId)).toHaveLength(1)
 // 主动重复原编号也只返回原记录。
 const retryPage=await contexts[0].newPage();await retryPage.goto(`${base}/health`);await rawConnect(retryPage,contexts[0])
 await retryPage.evaluate(body=>{window.raw.ws.send('SUBSCRIBE\ndestination:/user/queue/receipts\nid:receipts\n\n\0');window.raw.ws.send(`SEND\ndestination:/app/chat/send\n\n${JSON.stringify(body)}\0`)},lostRequest)
 await expect.poll(()=>retryPage.evaluate(id=>window.raw.frames.some(f=>f.includes(id)&&f.includes('SAVED')),lostId)).toBe(true)
 expect(sql(`SELECT id,seq FROM messages WHERE client_message_id='${lostId}'`)).toBe(original);expect(sql(`SELECT COUNT(*) FROM messages WHERE client_message_id='${lostId}'`)).toBe('1');await retryPage.close()
 steps.push('真实丢保存确认和消息回显，8 秒结果未知；恢复补齐后自动变已保存且没有重发；原编号重复提交数据库仍一条')
 // 补齐等待期间切换到群聊，迟到单聊响应不能污染当前历史/草稿。
 await selected(a,group);await a.getByLabel('输入消息').fill('切换时保留的群草稿');await disconnect();await bulk(sender,direct,6,'切换会话补齐');holdSync=true;await reconnect();await expect.poll(()=>held.length).toBeGreaterThan(0)
 await a.locator(`[data-conversation-id="${group}"]`).click();holdSync=false;await releaseHeld();await idle(a);await exactRows(a,group);await expect(a.getByLabel('输入消息')).toHaveValue('切换时保留的群草稿')
 await selected(a,direct);await exactRows(a,direct)
 // 第6B阶段刷新恢复同份缓存；分页与同步游标依然彼此独立。
 const retained=await rows(a).count();await a.reload();await selected(a,direct);expect(await rows(a).count()).toBe(retained);const baseline=await cursor(a)
 while(await a.getByRole('button',{name:'加载更早消息',exact:true}).count()){await a.getByRole('button',{name:'加载更早消息',exact:true}).click();await expect(a.getByRole('button',{name:'正在加载…'})).toHaveCount(0)}
 await exactRows(a,direct);expect(await cursor(a)).toBe(baseline)
 steps.push('补齐期间切换会话，迟到响应不串屏；刷新恢复已加载范围，加载更早历史后全量 ID 一致且补齐游标不倒退')
 // 真实 Java 重启，浏览器不刷新，自动重连并继续补齐。
 await stop(backend);await expect(a.getByRole('button',{name:'重新连接',exact:true})).toBeVisible();backend=startBackend();await ready('http://127.0.0.1:8080/api/health')
 await expect(a.getByText('实时在线',{exact:true})).toBeVisible({timeout:20000});await idle(a);await exactRows(a,direct)
 await rawConnect(sender,contexts[1]);await bulk(sender,direct,2,'Java 重启后');await exactRows(a,direct)
 steps.push('实际停止并重启 Java，页面不刷新自动重连，原消息保留并继续接收新消息')
 // 不发 CLOSE，只吞服务端心跳/数据，实际验证客户端能发现静默失联并重新连接。
 const beforeHeartbeat=connectionCount,heartbeatStarted=Date.now();blackhole=true
 await expect.poll(()=>connectionCount,{timeout:40000,intervals:[500,1000]}).toBeGreaterThan(beforeHeartbeat)
 heartbeatDetectMs=Date.now()-heartbeatStarted;blackhole=false
 await expect(a.getByText('实时在线',{exact:true})).toBeVisible({timeout:15000});await idle(a)
 steps.push('服务端帧含心跳被实际吞掉且不发 CLOSE：心跳检测触发重连，放行后恢复在线和补齐')
 // c 的补齐响应在途中被移除；列表撤权后放行旧响应不得重新灌入。
 const cHeld=[];let blockC=true
 await c.route(/\/api\/conversations\/\d+\/sync\?/,async route=>{if(blockC&&route.request().url().includes(`/${group}/`)){const response=await route.fetch();cHeld.push({route,response});return}await route.continue()})
 await bulk(sender,group,2,'撤权前待处理补齐')
 // 触发重新连接，明确建立补齐中的旧响应。
 await c.evaluate(async()=>{window.dispatchEvent(new Event('online'))})
 await expect.poll(()=>cHeld.length,{timeout:15000}).toBeGreaterThan(0)
 expect((await api(contexts[0],`groups/${group}/members/${ids[2]}`,'DELETE')).status()).toBe(204)
 await expect(c.locator(`[data-conversation-id="${group}"]`)).toHaveCount(0,{timeout:10000})
 blockC=false;for(const item of cHeld)await item.route.fulfill({response:item.response}).catch(()=>{})
 await expect(c.locator('.message-row')).toHaveCount(0)
 expect((await api(contexts[2],`conversations/${group}/sync?afterSeq=0&membershipVersion=1`)).status()).toBe(404)
 expect((await api(contexts[3],`conversations/${group}/sync?afterSeq=0&membershipVersion=1`)).status()).toBe(404)
 expect((await api(contexts[0],`groups/${group}/members`,'POST',{userId:ids[2]})).status()).toBe(200)
 expect((await api(contexts[2],`conversations/${group}/sync?afterSeq=0&membershipVersion=1`)).status()).toBe(409)
 const rejoin=(await (await api(contexts[2],`conversations/${group}/sync?afterSeq=0&membershipVersion=2`)).json());expect(rejoin.messages).toEqual([])
 await selected(c,group);await bulk(sender,group,1,'本次加入可见');await expect(c.getByText('本次加入可见 0',{exact:true})).toBeVisible();expect(await rows(c).count()).toBe(1)
 expect((await api(contexts[2],`groups/${group}/leave`,'POST')).status()).toBe(204)
 expect((await api(contexts[2],`conversations/${group}/sync?afterSeq=0&membershipVersion=2`)).status()).toBe(404)
 steps.push('补齐响应延迟到移除之后：旧响应被丢弃；非成员 404；重新加入旧版本 409，新版本伪造零游标仍只看本次加入消息；退出后补齐拒绝')
 // 解散中的补齐旧响应、退出登录中的响应同样不得污染页面。
 await selected(a,group);holdSync=true;await bulk(sender,group,1,'解散前补齐');await a.evaluate(()=>window.dispatchEvent(new Event('online')));await a.getByRole('button',{name:'群详情',exact:true}).click();await expect.poll(()=>held.length,{timeout:15000}).toBeGreaterThan(0)
 expect((await api(contexts[0],`groups/${group}/dissolve`,'POST')).status()).toBe(204)
 await expect(a.locator(`[data-conversation-id="${group}"]`)).toHaveCount(0,{timeout:10000});holdSync=false;await releaseHeld()
 expect((await api(contexts[0],`conversations/${group}/sync?afterSeq=0&membershipVersion=1`)).status()).toBe(404)
 await selected(a,direct);holdSync=true;await bulk(sender,direct,1,'退出前补齐');await a.evaluate(()=>window.dispatchEvent(new Event('online')));await expect.poll(()=>held.length,{timeout:15000}).toBeGreaterThan(0)
 const oldCookies=await contexts[0].cookies();await a.getByRole('button',{name:'退出登录',exact:true}).click();await expect(a.getByRole('button',{name:'登录',exact:true})).toBeVisible();holdSync=false;await releaseHeld();await expect(a.locator('.message-row')).toHaveCount(0)
 const replay=await browser.newContext();await replay.addCookies(oldCookies);expect((await api(replay,`conversations/${direct}/sync?afterSeq=0&membershipVersion=1`)).status()).toBe(401);await replay.close()
 await login(a,names[0]);await selected(a,direct)
 const helperOutput=execFileSync(process.execPath,[path.join(root,'scripts/send-demo-messages.mjs'),'--user',names[1],'--conversation',direct,'--count','3','--label','手动助手验收'],{cwd:root,encoding:'utf8',windowsHide:true,timeout:60000})
 expect(helperOutput).toContain('完成：3 条');await expect(a.getByText('手动助手验收 第3条',{exact:true})).toBeVisible()
 await a.setViewportSize({width:390,height:844});expect(await a.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
 await a.screenshot({path:path.join(evidence,'stage5-mobile.png'),fullPage:true});expect(pageErrors).toEqual([])
 steps.push('解散和退出登录时取消补齐并忽略旧响应；解散接口 404、旧登录重放 401；手工发送助手真实发送 3 条并收到保存确认；390px 无横向溢出、页面异常 0')
 result={passed:true,mqDrainWaits,checkedAt:new Date().toISOString(),browser:browser.version(),steps,scrollChecks,heartbeatDetectMs,syncRequestCount:syncRequests.length,pageErrors,legacyDataUnchanged:true}
} catch(error) {await a?.screenshot({path:path.join(root,'.tools/stage5-failure.png'),fullPage:true}).catch(()=>{});console.log(JSON.stringify({steps,pageErrors,mqDrainWaits,held:held.length,lastSyncRequests:syncRequests.slice(-8)},null,2));throw error}
finally {
 holdSync=false;await releaseHeld();await browser?.close();await Promise.all([stop(backend),stop(vite)]);await log?.close()
 if(ids.length){const all=ids.join(','),convs=sql(`SELECT DISTINCT conversation_id FROM conversation_members WHERE user_id IN (${all})`).split('\n').filter(Boolean);for(const id of convs)sql(`DELETE FROM messages WHERE conversation_id=${id};DELETE FROM conversation_members WHERE conversation_id=${id};DELETE FROM conversations WHERE id=${id}`);sql(`DELETE FROM friendships WHERE user_id IN (${all}) OR friend_id IN (${all});DELETE FROM friend_requests WHERE from_user_id IN (${all}) OR to_user_id IN (${all});DELETE FROM websocket_tickets WHERE user_id IN (${all});DELETE FROM login_sessions WHERE user_id IN (${all});DELETE FROM users WHERE id IN (${all})`)}
 if(originals)expect(digests()).toEqual(originals)
 if(result){await writeFile(path.join(evidence,'stage5-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2))}
}
