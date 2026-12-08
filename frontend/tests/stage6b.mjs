import { chromium, expect } from '@playwright/test'
import { javaExe, evidenceDirectory } from './runtime.mjs'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, writeFile, open, rm } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const frontend=fileURLToPath(new URL('../',import.meta.url)),root=path.resolve(frontend,'..'),base='http://127.0.0.1:5173'
const evidence=evidenceDirectory,env={...process.env,SPRING_PROFILES_ACTIVE:'local'}
for(const line of (await readFile(path.join(root,'.tools/database.env'),'utf8')).split(/\r?\n/)) {const m=/^([A-Z_]+)=(.+)$/.exec(line);if(m)env[m[1]]=m[2]}
const compose=['compose','--env-file',path.join(root,'.tools/database.env'),'-f',path.join(root,'deploy/compose.yaml')]
const suffix=Date.now().toString(),names=['a','b','c'].map(s=>`s6b_${s}_${suffix}`),ids=[],steps=[],pageErrors=[],requests=[],attempts=[]
const recordStep=steps.push.bind(steps);steps.push=(...items)=>{for(const item of items)console.log(`[通过] ${item}`);return recordStep(...items)}
const headers={'X-Requested-With':'fetch','Content-Type':'application/json'},profile=path.join(root,'.tools/playwright',`stage6b-${suffix}`)
let backend,vite,browser,persistent,a1,a2,b,c,log,originals,result,direct,group,dropConfirmation=false,dropSend=false,failSync=false,lostId,holdSync=false,held=[],releaseOldAuth
function sql(query){return execFileSync('docker',[...compose,'exec','-T','mysql','sh','-c','MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u chat_app -D chat_dev --batch --skip-column-names --raw -e "$1"','sh',query],{encoding:'utf8',windowsHide:true,timeout:15000}).trim()}
const queries=[
 'SELECT id,username,nickname,password_hash,created_at FROM users ORDER BY id',
 'SELECT id,type,direct_pair_key,last_seq,group_name,owner_id,status FROM conversations ORDER BY id',
 'SELECT conversation_id,user_id,role,status,joined_seq,membership_version FROM conversation_members ORDER BY conversation_id,user_id',
 'SELECT id,conversation_id,seq,sender_id,client_message_id,payload_hash,HEX(content),created_at FROM messages ORDER BY id',
 'SELECT user_id,friend_id,created_at FROM friendships ORDER BY user_id,friend_id',
 'SELECT id,from_user_id,to_user_id,client_request_id,status,created_at,decided_at FROM friend_requests ORDER BY id',
 'SELECT id,user_id,client_device_key,name,created_at,revoked_at FROM devices ORDER BY id',
 'SELECT token_hash,user_id,device_id,browser_state_id,created_at,expires_at,revoked_at FROM login_sessions ORDER BY token_hash',
]
const digests=()=>queries.map(q=>createHash('sha256').update(sql(q)).digest('hex'))
async function ready(url){await expect.poll(async()=>{try{return(await fetch(url,{signal:AbortSignal.timeout(1000)})).ok}catch{return false}},{timeout:45000}).toBe(true)}
async function stop(child){if(child&&child.exitCode===null&&child.signalCode===null){const done=once(child,'exit');child.kill();await done}}
const api=(ctx,url,method='GET',data)=>ctx.request.fetch(`${base}/api/${url}`,{method,headers,data})
const me=async ctx=>{const r=await api(ctx,'auth/me');expect(r.status()).toBe(200);return r.json()}
async function login(page,name){await page.goto(base);await page.getByLabel('账号',{exact:true}).fill(name);await page.getByLabel('密码',{exact:true}).fill('ChatDemo!2026');await page.getByRole('button',{name:'登录',exact:true}).click();await expect(page.getByRole('navigation',{name:'主导航'})).toBeVisible()}
async function idle(page){await expect(page.locator('.sync-banner')).toHaveAttribute('data-sync-state','idle',{timeout:30000});await expect(page.locator('.chat-placeholder').filter({hasText:'正在加载'})).toHaveCount(0)}
async function selected(page,id){await page.getByRole('button',{name:'消息',exact:true}).click();await expect(page.locator(`[data-conversation-id="${id}"]`)).toBeVisible({timeout:15000});await page.locator(`[data-conversation-id="${id}"]`).click();await expect(page.getByText('实时在线',{exact:true})).toBeVisible({timeout:15000});await idle(page)}
const rows=page=>page.locator('.message-row[data-message-id]')
const expectedIds=(id,min=0)=>sql(`SELECT id FROM messages WHERE conversation_id=${id} AND seq>=${min} ORDER BY seq`).split('\n').filter(Boolean)
async function exactRows(page,id,min=0){await expect.poll(async()=>JSON.stringify(await rows(page).evaluateAll(es=>es.map(e=>e.dataset.messageId)))===JSON.stringify(expectedIds(id,min)),{timeout:30000,message:'页面ID列表/顺序应与当前MySQL逐项一致'}).toBe(true)}
async function rawConnect(page,ctx){const grant=await(await api(ctx,'ws-tickets','POST')).json();return page.evaluate(ticket=>new Promise(resolve=>{const ws=new WebSocket(`ws://${location.host}/ws`);window.raw={ws,frames:[]};const timer=setTimeout(()=>resolve('TIMEOUT'),5000);ws.onopen=()=>ws.send(`CONNECT\naccept-version:1.2\nhost:localhost\nx-chat-ticket:${ticket}\n\n\0`);ws.onmessage=e=>{const text=String(e.data);window.raw.frames.push(text);if(text.startsWith('CONNECTED')){for(const q of ['ready','errors','messages','receipts'])ws.send(`SUBSCRIBE\ndestination:/user/queue/${q}\nid:${q}\n\n\0`);ws.send('SEND\ndestination:/app/chat/ready\n\n{}\0')}if(text.includes('READY')||text.startsWith('ERROR')){clearTimeout(timer);resolve(text.includes('READY')?'READY':'ERROR')}}}),grant.ticket)}
async function bulk(page,id,n,label){const before=Number(sql(`SELECT last_seq FROM conversations WHERE id=${id}`));await page.evaluate(({id,n,label})=>{for(let i=0;i<n;i++)window.raw.ws.send(`SEND\ndestination:/app/chat/send\ncontent-type:application/json\n\n${JSON.stringify({conversationId:id,clientMessageId:crypto.randomUUID(),content:`${label} ${i}`})}\0`)},{id,n,label});await expect.poll(()=>Number(sql(`SELECT last_seq FROM conversations WHERE id=${id}`)),{timeout:30000}).toBe(before+n)}
async function send(page,text){await page.getByLabel('输入消息').fill(text);await page.getByRole('button',{name:'发送',exact:true}).click();await expect(page.getByText(text,{exact:true})).toBeVisible()}
async function dbRows(page,store){return page.evaluate(store=>new Promise((resolve,reject)=>{const r=indexedDB.open('chujian-cache-v1',1);r.onerror=()=>reject(r.error?.message);r.onsuccess=()=>{const db=r.result,tx=db.transaction(store);const q=tx.objectStore(store).getAll();q.onsuccess=()=>resolve(q.result);tx.oncomplete=()=>db.close()}}),store)}
async function snapshot(page,id){return(await dbRows(page,'conversations')).find(r=>r.conversation.id===id)}
async function durable(page,id,count){await expect.poll(async()=>{const s=await snapshot(page,id);return s?.messages.length},{timeout:30000}).toBe(count)}
async function routeFaults(page){
 page.on('pageerror',e=>pageErrors.push(e.message))
 await page.addInitScript(()=>{const put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(...args){const request=put.apply(this,args);if(window.abortCacheWrites&&this.name==='conversations'){window.actualCacheAborts=(window.actualCacheAborts||0)+1;this.transaction.abort()}return request}})
 await page.routeWebSocket('**/ws',ws=>{const server=ws.connectToServer();ws.onMessage(raw=>{const text=raw.toString();if(text.startsWith('SEND\n')&&text.includes('destination:/app/chat/send\n')){const body=JSON.parse(text.slice(text.indexOf('\n\n')+2).replace(/\0$/,''));attempts.push(body);if(dropConfirmation)lostId=body.clientMessageId;if(dropSend)return}server.send(raw)});server.onMessage(raw=>{if(dropConfirmation&&lostId&&raw.toString().startsWith('MESSAGE')&&raw.toString().includes(lostId))return;ws.send(raw)})})
 await page.route(/\/api\/conversations\/\d+\/sync\?/,async route=>{requests.push(route.request().url());if(failSync){await route.fulfill({status:503,contentType:'application/json',body:'{"message":"验收补齐失败"}'});return}if(holdSync){held.push({route,response:await route.fetch()});return}await route.continue()})
}
async function reopen(){persistent=await chromium.launchPersistentContext(profile,{headless:true,channel:'msedge',viewport:{width:1440,height:960},locale:'zh-CN'});a2=persistent.pages()[0]||await persistent.newPage();await routeFaults(a2);return a2}
async function release(){for(const item of held.splice(0))await item.route.fulfill({response:item.response}).catch(()=>{})}
try{
 for(const url of [base,'http://127.0.0.1:8080/api/health']){let active=false;try{await fetch(url);active=true}catch{}if(active)throw new Error('先停止开发服务，8080/5173 必须空闲')}
 originals=digests();await mkdir(evidence,{recursive:true});log=await open(path.join(root,'.tools/stage6b-services.log'),'w')
 for(const name of names){sql(`INSERT INTO users(username,password_hash,nickname) SELECT '${name}',password_hash,'缓存验收' FROM users WHERE username='alice'`);ids.push(sql(`SELECT id FROM users WHERE username='${name}'`))}
 sql(`INSERT INTO friendships(user_id,friend_id) VALUES(${ids[0]},${ids[1]}),(${ids[1]},${ids[0]})`)
 backend=spawn(javaExe,['-jar',path.join(root,'backend/target/chat-backend-0.0.1-SNAPSHOT.jar')],{cwd:root,env,stdio:['ignore',log.fd,log.fd],windowsHide:true})
 vite=spawn(process.execPath,[path.join(frontend,'node_modules/vite/bin/vite.js')],{cwd:frontend,env,stdio:['ignore',log.fd,log.fd],windowsHide:true});await Promise.all([ready(base),ready('http://127.0.0.1:8080/api/health')])
 browser=await chromium.launch({headless:true,channel:'msedge'});const [ca1,cb,cc]=await Promise.all([0,1,2].map(()=>browser.newContext({viewport:{width:1440,height:960},locale:'zh-CN'})))
 ;[a1,b,c]=await Promise.all([ca1.newPage(),cb.newPage(),cc.newPage()]);for(const p of [a1,b,c])p.on('pageerror',e=>pageErrors.push(e.message))
 await reopen();await Promise.all([login(a1,names[0]),login(a2,names[0]),login(b,names[1]),login(c,names[2])]);const initialA2=await me(persistent)
 direct=(await(await api(ca1,`friends/${ids[1]}/conversation`,'POST')).json()).id
 group=(await(await api(cb,'groups','POST',{name:`缓存群${suffix}`,memberIds:[ids[0]],clientRequestId:randomUUID()})).json()).id
 await Promise.all([a1,a2,b].map(p=>p.reload()));await Promise.all([a1,a2,b].map(p=>selected(p,direct)))
 const sender=await cb.newPage();await sender.goto(`${base}/health`);expect(await rawConnect(sender,cb)).toBe('READY')
 await bulk(sender,direct,65,'初始单聊');await bulk(sender,group,65,'初始群聊');await exactRows(a1,direct);await exactRows(a2,direct);await durable(a2,direct,65);await durable(a2,group,65)
 await a2.getByLabel('输入消息').fill('关闭后仍保留的单聊草稿');await expect.poll(async()=>(await dbRows(a2,'ui')).some(r=>r.kind==='draft'&&r.value==='关闭后仍保留的单聊草稿')).toBe(true)
 const originalDirect=await snapshot(a2,direct),originalGroup=await snapshot(a2,group)
 // 冷缓存保持最新一页，随后向前翻页；这个身份不与 A2 共用 IndexedDB。
 const cold=await browser.newContext(),coldPage=await cold.newPage();await login(coldPage,names[0]);await selected(coldPage,direct);expect(await rows(coldPage).count()).toBe(50)
 await coldPage.getByRole('button',{name:'加载更早消息',exact:true}).click();await exactRows(coldPage,direct);await durable(coldPage,direct,65);await coldPage.reload();await selected(coldPage,direct);await exactRows(coldPage,direct);await expect(coldPage.locator('.cache-banner')).toContainText('IndexedDB')
 // 实际破坏本测试缓存的连续范围，旧cursor必须被丢弃，随后重新建立最新50条基线。
 await coldPage.goto(`${base}/health`);await coldPage.evaluate(id=>new Promise(resolve=>{const r=indexedDB.open('chujian-cache-v1');r.onsuccess=()=>{const db=r.result,tx=db.transaction('conversations','readwrite'),store=tx.objectStore('conversations'),q=store.getAll();q.onsuccess=()=>{for(const row of q.result)if(row.conversation.id===id){row.messages=row.messages.slice(1);store.put(row)}};tx.oncomplete=()=>{db.close();resolve()}}}),direct)
 await coldPage.goto(base);await selected(coldPage,direct);expect(await rows(coldPage).count()).toBe(50);await cold.close()
 steps.push('无缓存首次只取50条；加载更早65条并刷新仍65条；实际损坏缓存形成孤立cursor，拒绝恢复并重建最新50条基线')
 await a2.reload();await selected(a2,direct);await exactRows(a2,direct);await expect(a2.getByLabel('输入消息')).toHaveValue('关闭后仍保留的单聊草稿')
 // 关闭整个持久配置文件进程，A1 在线，B 为单聊/非当前群各发125条。
 await persistent.close();persistent=undefined
 await bulk(sender,direct,125,'A2关闭单聊');await bulk(sender,group,125,'A2关闭群聊');await exactRows(a1,direct);await expect(a1.getByText('实时在线',{exact:true})).toBeVisible()
 const requestStart=requests.length;await reopen()
 let allowConversationCheck;const checking=new Promise(resolve=>allowConversationCheck=resolve)
 await a2.route('**/api/conversations',async route=>{await checking;await route.continue()})
 await a2.goto(base);await expect(a2.locator('.cache-banner')).toContainText('确认会话权限');expect(await rows(a2).count()).toBe(0)
 allowConversationCheck();await selected(a2,direct);await exactRows(a2,direct);await durable(a2,direct,190);await expect(a2.getByLabel('输入消息')).toHaveValue('关闭后仍保留的单聊草稿')
 expect((await me(persistent)).loginId).toBe(initialA2.loginId);expect((await me(persistent)).deviceId).toBe(initialA2.deviceId)
 await selected(a2,group);await exactRows(a2,group);await durable(a2,group,190)
 const resumed=requests.slice(requestStart);for(const [id,s] of [[direct,originalDirect],[group,originalGroup]]){const pages=resumed.filter(u=>u.includes(`/${id}/sync?`));expect(pages.some(u=>new URL(u).searchParams.get('afterSeq')===s.cursor)).toBe(true);expect(pages.length).toBeGreaterThanOrEqual(3)}
 steps.push('实际关闭并重开同一个Edge持久配置文件；登录/设备编号不变；权限确认前零气泡；单聊及非当前群各125条从原65位置分批补齐，共190条与MySQL逐条一致，A1始终在线')
 await a2.screenshot({path:path.join(evidence,'stage6b-restored.png'),fullPage:true})
 // 重开网络不可用：已有磁盘缓存仍不展示。
 await persistent.close();persistent=undefined;await reopen();await a2.route('**/api/auth/me',route=>route.abort('internetdisconnected'));await a2.goto(base)
 await expect(a2.getByRole('alert')).toContainText('无法完成登录及权限确认');expect(await rows(a2).count()).toBe(0);expect((await dbRows(a2,'conversations')).length).toBeGreaterThan(0)
 await a2.unroute('**/api/auth/me');await a2.getByRole('button',{name:'重新连接',exact:true}).click();await selected(a2,direct);await exactRows(a2,direct)
 steps.push('磁盘有缓存但/auth/me网络实际失败：提示无法确认权限，零聊天气泡；恢复网络后校验并恢复')
 // 真正中止IDB事务：内存继续接收，磁盘消息和cursor一起保持旧值。
 const beforeAbort=await snapshot(a2,direct);await a2.evaluate(()=>window.abortCacheWrites=true);await bulk(sender,direct,3,'本地事务失败');await exactRows(a2,direct)
 await expect(a2.locator('.cache-banner')).toHaveAttribute('data-cache-state','failed');expect(await a2.evaluate(()=>window.actualCacheAborts)).toBeGreaterThan(0)
 const afterAbort=await snapshot(a2,direct);expect(afterAbort.cursor).toBe(beforeAbort.cursor);expect(afterAbort.messages).toEqual(beforeAbort.messages)
 await a2.reload();await selected(a2,direct);await exactRows(a2,direct);await durable(a2,direct,193)
 steps.push('实际调用IDBTransaction.abort：真实Java/MySQL已保存3条，内存可见，磁盘消息和连续游标一起回滚；刷新后从旧游标补齐193条并落盘')
 // 存储不可用安全降级，仍可发真实消息；不能显示为已持久化。
 const unavailable=await browser.newContext();await unavailable.addInitScript(()=>{const original=window.indexedDB;Object.defineProperty(window,'indexedDB',{get(){if(window.disableIDB!==false)throw new DOMException('验收禁止IndexedDB','SecurityError');return original}});const put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(...args){if(window.quotaFail&&this.name==='conversations')throw new DOMException('验收配额不足','QuotaExceededError');return put.apply(this,args)}})
 const up=await unavailable.newPage();await login(up,names[0]);await selected(up,direct);await expect(up.locator('.cache-banner')).toHaveAttribute('data-cache-state','failed');await send(up,'存储不可用仍真实发送');await expect(b.getByText('存储不可用仍真实发送',{exact:true})).toBeVisible();expect(await up.locator('.message-list').getAttribute('data-persisted-cursor')).toBeNull()
 await up.evaluate(()=>window.disableIDB=false);await up.getByRole('button',{name:'重试本地保存',exact:true}).click();await expect(up.locator('.cache-banner')).toHaveAttribute('data-cache-state','ready');await durable(up,direct,51)
 const quotaUser=await me(unavailable),quotaBefore=await snapshot(up,direct);await up.evaluate(()=>window.quotaFail=true)
 const quotaResult=await up.evaluate(async({user,snapshot})=>{const{LocalCache}=await import('/src/api/localCache.ts');return new LocalCache(user,message=>window.dispatchEvent(new CustomEvent('chat-cache-warning',{detail:message}))).saveSnapshot(snapshot)},{user:quotaUser,snapshot:quotaBefore})
 expect(quotaResult).toBeNull();await expect(up.locator('.cache-banner')).toContainText('配额不足');expect((await snapshot(up,direct)).cursor).toBe(quotaBefore.cursor)
 await up.evaluate(()=>window.quotaFail=false);await up.getByRole('button',{name:'重试本地保存',exact:true}).click();await expect(up.locator('.cache-banner')).toHaveAttribute('data-cache-state','ready');await durable(up,direct,51);await unavailable.close()
 steps.push('IndexedDB实际拒绝访问时告警并降级；解除限制按钮重试51条落盘；注入QuotaExceededError使真实本地事务回滚/提示，未填满物理磁盘，恢复后可重试')
 // 丢确认后刷新。暂阻补齐以单独验收原编号重试。
 await selected(a2,direct);dropConfirmation=true;failSync=true;await send(a2,'刷新后原编号重试');await expect.poll(()=>lostId).toBeTruthy();const retryId=lostId
 await expect(a2.locator(`[data-client-id="${retryId}"]`).getByText('结果未知',{exact:true})).toBeVisible({timeout:12000})
 await expect.poll(async()=>(await dbRows(a2,'ui')).some(r=>r.value?.clientMessageId===retryId)).toBe(true)
 await a2.reload();await expect(a2.locator(`[data-client-id="${retryId}"]`).getByText('结果未知',{exact:true})).toBeVisible({timeout:15000})
 await expect(a2.getByText('实时在线',{exact:true})).toBeVisible({timeout:15000});dropConfirmation=false
 await a2.locator(`[data-client-id="${retryId}"]`).getByRole('button',{name:'原编号重试'}).click();await expect(a2.locator(`[data-client-id="${retryId}"]`).getByText('已保存',{exact:true})).toBeVisible()
 expect(attempts.filter(a=>a.clientMessageId===retryId)).toHaveLength(2);expect(sql(`SELECT COUNT(*) FROM messages WHERE client_message_id='${retryId}'`)).toBe('1')
 failSync=false;await a2.getByRole('button',{name:'重试补齐'}).click();await idle(a2);await exactRows(a2,direct)
 // 再丢一次确认，关闭整个配置文件后仅用补齐恢复，未重发。
 dropConfirmation=true;failSync=true;await send(a2,'关闭后补齐确认原消息');await expect.poll(()=>lostId!==retryId).toBe(true);const syncId=lostId
 await expect(a2.locator(`[data-client-id="${syncId}"]`).getByText('结果未知',{exact:true})).toBeVisible({timeout:12000});await durable(a2,direct,195)
 await persistent.close();persistent=undefined;dropConfirmation=false;failSync=false;await reopen();await a2.goto(base);await selected(a2,direct)
 await expect(a2.locator(`[data-client-id="${syncId}"]`).getByText('已保存',{exact:true})).toBeVisible();expect(attempts.filter(a=>a.clientMessageId===syncId)).toHaveLength(1);expect(sql(`SELECT COUNT(*) FROM messages WHERE client_message_id='${syncId}'`)).toBe('1')
 await exactRows(a2,direct)
 steps.push('确认/回显真实丢失后刷新，原编号重试2次仍MySQL1条；再次丢确认并关闭配置文件，重开仅补齐即恢复已保存，原请求没有重发')
 // 多标签并行写：一个标签只有最新50条，另一个保存全历史；最终取并集。
 let tab=await persistent.newPage();tab.on('pageerror',e=>pageErrors.push(e.message));await tab.goto(base);await selected(tab,direct)
 await Promise.all([send(a2,'同设备标签一发送'),send(tab,'同设备标签二发送')]);await exactRows(a2,direct);await exactRows(tab,direct)
 await durable(a2,direct,198);const parallel=await snapshot(a2,direct);expect(parallel.messages.map(m=>m.id)).toEqual(expectedIds(direct));expect(new Set(parallel.messages.map(m=>m.id)).size).toBe(198)
 const reduced=structuredClone(parallel);reduced.messages=reduced.messages.slice(-50);reduced.baselineSeq=(BigInt(reduced.messages[0].seq)-1n).toString();reduced.hasMore=true;reduced.nextBeforeSeq=reduced.messages[0].seq
 await tab.evaluate(async({user,snapshot})=>{const{LocalCache}=await import('/src/api/localCache.ts');await new LocalCache(user,()=>{}).saveSnapshot(snapshot)},{user:initialA2,snapshot:reduced});await durable(a2,direct,198)
 await a2.getByLabel('输入消息').fill('标签一独立会话草稿');await tab.getByLabel('输入消息').fill('标签二最后修改草稿');await expect.poll(async()=>(await dbRows(tab,'ui')).some(r=>r.value==='标签二最后修改草稿')).toBe(true)
 steps.push('同设备两个标签并行收发、写相同IndexedDB，最终198条ID并集和连续位置与MySQL一致，无重复；草稿采用同会话最后一次实际修改')
 // 中间缺口+实时交错；页面切换/读旧消息不跳动。
 await a2.evaluate(()=>window.dispatchEvent(new Event('offline')));await bulk(sender,direct,5,'补齐缺口');holdSync=true
 await a2.evaluate(()=>window.dispatchEvent(new Event('online')));await expect.poll(()=>held.length).toBeGreaterThan(0)
 const gapCursor=await a2.locator('.message-list').getAttribute('data-sync-cursor');await bulk(sender,direct,1,'实时先到更大序号')
 await expect(a2.getByText('实时先到更大序号 0',{exact:true})).toBeVisible();expect(await a2.locator('.message-list').getAttribute('data-sync-cursor')).toBe(gapCursor)
 await a2.locator('.message-list').evaluate(e=>e.scrollTop=200);await expect(a2.getByRole('button',{name:'回到最新消息',exact:true})).toBeVisible();const anchor=await rows(a2).evaluateAll(es=>{const list=document.querySelector('.message-list');const e=es.find(e=>e.getBoundingClientRect().bottom>list.getBoundingClientRect().top);return{id:e.dataset.messageId,top:e.getBoundingClientRect().top}})
 holdSync=false;await release();await idle(a2);await exactRows(a2,direct);await durable(a2,direct,204)
 const anchorDelta=Math.abs(await a2.locator(`[data-message-id="${anchor.id}"]`).evaluate(e=>e.getBoundingClientRect().top)-anchor.top);expect(anchorDelta).toBeLessThanOrEqual(3)
 steps.push('补齐响应延迟时更大实时序号先到，内存及持久游标不越过5条缺口；放行后204条与MySQL一致，阅读锚点偏移≤3px')
 // 非成员和成员版本变化，缓存必须清除；旧写入由持久墓碑拒绝。
 expect((await api(cc,`conversations/${group}/messages`)).status()).toBe(404);expect((await dbRows(c,'conversations')).some(r=>r.conversation.id===group)).toBe(false)
 await selected(a2,group);await a2.getByLabel('输入消息').fill('旧群成员草稿');const oldGroup=await snapshot(a2,group)
 expect((await api(cb,`groups/${group}/members/${ids[0]}`,'DELETE')).status()).toBe(204)
 await expect(a2.locator(`[data-conversation-id="${group}"]`)).toHaveCount(0,{timeout:12000});await expect.poll(async()=>(await dbRows(a2,'conversations')).some(r=>r.conversation.id===group)).toBe(false)
 // 用生产缓存入口尝试迟到旧快照，不伪造成功。
 const lateResult=await a2.evaluate(async({user,snapshot})=>{const{LocalCache}=await import('/src/api/localCache.ts');return new LocalCache(user,()=>{}).saveSnapshot(snapshot)},{user:initialA2,snapshot:oldGroup});expect(lateResult).toBeNull()
 expect((await api(cb,`groups/${group}/members`,'POST',{userId:ids[0]})).status()).toBe(200);await bulk(sender,group,1,'重新加入范围')
 await selected(a2,group);await expect(a2.getByLabel('输入消息')).toHaveValue('');await exactRows(a2,group,191);await durable(a2,group,1)
 const newGroup=await snapshot(a2,group);expect(newGroup.conversation.membershipVersion).not.toBe(oldGroup.conversation.membershipVersion)
 await a2.reload();await selected(a2,group);await exactRows(a2,group,191);expect((await dbRows(a2,'ui')).some(r=>r.value==='旧群成员草稿')).toBe(false)
 expect((await api(cb,`groups/${group}/dissolve`,'POST')).status()).toBe(204);await expect(a2.locator(`[data-conversation-id="${group}"]`)).toHaveCount(0,{timeout:12000});await expect.poll(async()=>(await dbRows(a2,'conversations')).some(r=>r.conversation.id===group)).toBe(false)
 steps.push('非成员无群缓存且接口404；移除后旧缓存清除、迟到旧版本保存返回拒绝；重入新版本只缓存新加入后1条，旧草稿删除；解散再清除群缓存')
 // 未到Java的原文也必须能从真正关闭后的IndexedDB恢复，而非依赖旧sessionStorage。
 await selected(a2,direct);dropSend=true;await send(a2,'未到服务端的持久待确认消息');await expect.poll(()=>attempts.some(a=>a.content==='未到服务端的持久待确认消息')).toBe(true);const unsaved=attempts.find(a=>a.content==='未到服务端的持久待确认消息').clientMessageId
 await expect(a2.locator(`[data-client-id="${unsaved}"]`).getByText('结果未知',{exact:true})).toBeVisible({timeout:12000});expect(sql(`SELECT COUNT(*) FROM messages WHERE client_message_id='${unsaved}'`)).toBe('0')
 await persistent.close();persistent=undefined;dropSend=false;await reopen();await a2.goto(base);await selected(a2,direct)
 await expect(a2.locator(`[data-client-id="${unsaved}"]`).getByText('结果未知',{exact:true})).toBeVisible();await a2.locator(`[data-client-id="${unsaved}"]`).getByRole('button',{name:'原编号重试'}).click()
 await expect(a2.locator(`[data-client-id="${unsaved}"]`).getByText('已保存',{exact:true})).toBeVisible();expect(sql(`SELECT COUNT(*) FROM messages WHERE client_message_id='${unsaved}'`)).toBe('1')
 tab=await persistent.newPage();tab.on('pageerror',e=>pageErrors.push(e.message));await tab.goto(base);await selected(tab,direct)
 steps.push('真实吞掉发往Java的请求，MySQL零条；关闭整个配置文件后从IndexedDB恢复原文/原编号/未知状态，再原编号发送成功且仅一条')
 // 退出一个标签，另一标签停止并清缓存；延迟补齐不得写回。
 await selected(a2,direct);await selected(tab,direct);holdSync=true;await a2.evaluate(()=>window.dispatchEvent(new Event('online')));await expect.poll(()=>held.length).toBeGreaterThan(0)
 const oldScope=(await dbRows(a2,'scopes')).find(s=>s.loginId===initialA2.loginId).key,lateSnapshot=await snapshot(a2,direct)
 await tab.getByRole('button',{name:'退出登录',exact:true}).click();await expect(tab.getByRole('button',{name:'登录',exact:true})).toBeVisible();await expect(a2.getByRole('button',{name:'登录',exact:true})).toBeVisible({timeout:12000})
 holdSync=false;await release();await expect.poll(async()=>(await dbRows(a2,'conversations')).filter(r=>r.scope===oldScope).length).toBe(0)
 const lateLogin=await a2.evaluate(async({user,snapshot})=>{const{LocalCache}=await import('/src/api/localCache.ts');return new LocalCache(user,()=>{}).saveSnapshot(snapshot)},{user:initialA2,snapshot:lateSnapshot});expect(lateLogin).toBeNull();expect((await dbRows(a2,'ui')).filter(r=>r.scope===oldScope)).toEqual([])
 await login(a2,names[1]);await selected(a2,direct);await expect(a2.getByLabel('输入消息')).toHaveValue('');expect((await dbRows(a2,'conversations')).some(r=>r.scope===oldScope)).toBe(false)
 await a2.getByRole('button',{name:'退出登录',exact:true}).click();await login(a2,names[0]);await selected(a2,direct);await expect(a2.getByLabel('输入消息')).toHaveValue('');expect((await me(persistent)).loginId).not.toBe(initialA2.loginId)
 steps.push('同设备一个标签退出：另一个通过广播返回登录；迟到补齐及生产入口旧快照都不能复活已清范围；切账号/重新登录不复用旧草稿和游标')
 // 同Cookie换新登录时，旧标签的失效清理只能针对旧scope，不能清掉新scope。
 const oldTab=await persistent.newPage();oldTab.on('pageerror',e=>pageErrors.push(e.message));await oldTab.goto(base);await selected(oldTab,direct)
 const oldLogin=(await me(persistent)).loginId,clientDeviceKey=await a2.evaluate(()=>localStorage.getItem('chat-device-key'))
 const rotated=await api(persistent,'auth/login','POST',{username:names[0],password:'ChatDemo!2026',clientDeviceKey,deviceName:'缓存轮换验收'});expect(rotated.status()).toBe(200)
 await a2.reload();await selected(a2,direct);await expect(oldTab.getByRole('button',{name:'登录',exact:true})).toBeVisible({timeout:12000});const fresh=await me(persistent)
 expect(fresh.loginId).not.toBe(oldLogin);await durable(a2,direct,50);expect((await dbRows(a2,'scopes')).find(s=>s.loginId===fresh.loginId).closed).toBe(false)
 steps.push('相同设备轮换新登录，旧标签失效清理不影响新登录缓存；新scope仍有效并保存50条冷基线')
 // 实际Java返回旧Cookie的401，延迟到新登录缓存建立后再交给刷新中的旧页面。
 let authHeld=false;const authGate=new Promise(resolve=>releaseOldAuth=resolve)
 await oldTab.route('**/api/auth/me',async route=>{const response=await route.fetch({headers:{...route.request().headers(),cookie:'CHAT_SESSION=invalid-old-cache-test'}});expect(response.status()).toBe(401);authHeld=true;await authGate;await route.fulfill({response})})
 await oldTab.reload();await expect.poll(()=>authHeld).toBe(true)
 expect((await api(persistent,'auth/login','POST',{username:names[0],password:'ChatDemo!2026',clientDeviceKey,deviceName:'迟到401验收'})).status()).toBe(200)
 await a2.reload();await selected(a2,direct);await durable(a2,direct,50);const newest=await me(persistent)
 releaseOldAuth();await expect(oldTab.getByRole('button',{name:'登录',exact:true})).toBeVisible({timeout:12000})
 expect((await dbRows(a2,'scopes')).find(s=>s.loginId===newest.loginId).closed).toBe(false);await expect(a2.getByLabel('输入消息')).toBeVisible()
 steps.push('刷新旧页面的真实401延迟至新登录建缓存后返回，只清请求开始前的旧范围，新登录缓存及聊天保持有效')
 // 新登录A2被A1设备页退出后清理；A1/B仍在线。
 const current=await me(persistent),beforeDeviceScope=(await dbRows(a2,'scopes')).find(s=>s.loginId===current.loginId).key
 expect((await api(ca1,`devices/${current.deviceId}/revoke`,'POST')).status()).toBe(204)
 await expect(a2.getByRole('button',{name:'登录',exact:true})).toBeVisible({timeout:12000});await expect.poll(async()=>(await dbRows(a2,'conversations')).some(r=>r.scope===beforeDeviceScope)).toBe(false)
 expect((await api(persistent,`conversations/${direct}/sync?afterSeq=0&membershipVersion=1`)).status()).toBe(401)
 await selected(a1,direct);await send(a1,'退出缓存设备后仍可聊天');await expect(b.getByText('退出缓存设备后仍可聊天',{exact:true})).toBeVisible()
 steps.push('指定退出A2后识别401、返回登录、清理本次登录缓存；旧补齐401，A1/B仍能真实聊天')
 // 清除站点缓存允许新的50条基线，不带孤立旧游标。
 await login(a2,names[0]);await selected(a2,direct);expect(await rows(a2).count()).toBe(50)
 await a2.setViewportSize({width:390,height:844});expect(await a2.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await a2.screenshot({path:path.join(evidence,'stage6b-mobile.png'),fullPage:true})
 await a2.setViewportSize({width:1440,height:960});await a2.screenshot({path:path.join(evidence,'stage6b-desktop.png'),fullPage:true})
 expect(pageErrors).toEqual([])
 result={passed:true,checkedAt:new Date().toISOString(),browser:browser.version(),steps,profileReallyClosedAndReopened:true,offlineMessagesPerConversation:125,conversationKinds:['DIRECT','GROUP'],syncRequestCount:requests.length,anchorDelta,pageErrors,legacyDataUnchanged:true,originalDemoMessagesAdded:0,temporaryMessages:Number(sql(`SELECT COUNT(*) FROM messages WHERE conversation_id IN (${direct},${group})`))}
}catch(error){await a2?.screenshot({path:path.join(root,'.tools/stage6b-failure.png'),fullPage:true}).catch(()=>{});console.log(JSON.stringify({steps,pageErrors,held:held.length},null,2));throw error}
finally{
 releaseOldAuth?.();holdSync=false;await release();await persistent?.close();await browser?.close();await Promise.all([stop(backend),stop(vite)]);await log?.close()
 if(ids.length){const all=ids.join(','),convs=sql(`SELECT DISTINCT conversation_id FROM conversation_members WHERE user_id IN (${all})`).split('\n').filter(Boolean);for(const id of convs)sql(`DELETE FROM messages WHERE conversation_id=${id};DELETE FROM conversation_members WHERE conversation_id=${id};DELETE FROM conversations WHERE id=${id}`);sql(`DELETE FROM friendships WHERE user_id IN (${all}) OR friend_id IN (${all});DELETE FROM friend_requests WHERE from_user_id IN (${all}) OR to_user_id IN (${all});DELETE FROM websocket_tickets WHERE user_id IN (${all});DELETE FROM login_sessions WHERE user_id IN (${all});DELETE FROM users WHERE id IN (${all})`)}
 if(originals)expect(digests()).toEqual(originals)
 // 仅删除本次测试创建的持久浏览器配置文件。
 if(path.dirname(profile)===path.join(root,'.tools/playwright')&&path.basename(profile)===`stage6b-${suffix}`)await rm(profile,{recursive:true,force:true,maxRetries:4,retryDelay:200})
 if(result){await writeFile(path.join(evidence,'stage6b-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2))}
}
